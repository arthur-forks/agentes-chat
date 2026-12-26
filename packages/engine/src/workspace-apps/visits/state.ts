/**
 * A Visit as the server keeps it (ADR 0411 §1, §6): a row from before its browser opens, which one try of a Step holds, or
 * that rests, kept for a later Step. `endVisits` is the one way one ends. The browser itself is closed after that, by whoever
 * ended it or by the tick, for as long as `isThere` says the computer may still have it.
 */
import {
  APP_HAND_OFF_CERTIFICATE_MS,
  APP_HAND_OFF_MS,
  APP_VISIT_CERTIFICATE_IDLE_MS,
  APP_VISIT_IDLE_MS,
  APP_VISIT_MS,
} from "@agenteschat/adapters";
import { and, type Executor, eq, inArray, isNotNull, isNull, lt, ne, or, type SQL, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { isLentNowSql } from "../accounts/own";
import { assignments, assignmentsMoved } from "../assignments/state";
import type { AppRef } from "../database";
import { stopHandOffs } from "../hand-offs/state";
import { addUse, dayOf } from "../usage/store";

export const { workspaceAppBrowsers: browsers, workspaceAppVisits: visits } = schema;
const { machines, workspaceAppExecutions: executions, workspaceApps } = schema;

export type VisitRow = typeof visits.$inferSelect;
export type VisitEnding = schema.WorkspaceAppVisitEnd;

/** No try of a Step holds it: that one ended, or its server did. */
export const isRestingSql = sql`not exists (select 1 from workspace_app_execution_work w
  where w.claim = ${visits.claim} and w.app_id = ${visits.appId})`;
/** The app whose approval a Visit has: of one that a test opened, the app it is a test of. */
const itselfSql = sql`coalesce((select a.test_of from workspace_apps a where a.id = ${visits.appId}), ${visits.appId})`;
/**
 * What its browser shows (ADR 0411 §9) is still the app's to show there: the account is connected, lent where it is a person's
 * own, and approved both by itself and for this browser.
 */
const mayShowSql = () => sql`(${visits.certificateAccountId} is null or exists (
  select 1 from workspace_app_accounts
  join workspace_app_account_reach r on r.app_id = workspace_app_accounts.app_id
    and r.account = workspace_app_accounts.account and r.own = (workspace_app_accounts.person_user_id is not null)
  join workspace_app_browsers b on b.app_id = workspace_app_accounts.app_id and b.need = ${visits.need}
    and b.certificates ? workspace_app_accounts.account
  where workspace_app_accounts.id = ${visits.certificateAccountId} and workspace_app_accounts.broken is null
    and (workspace_app_accounts.person_user_id is null or ${isLentNowSql})))`;
/** A person's word for it stands: its Need is on that computer still, and so is what it shows. */
export const isApprovedSql = () => sql`(exists (select 1 from workspace_app_browsers b
  join machines m on m.id = b.machine_id and m.deleted_at is null
  where b.app_id = ${itselfSql} and b.need = ${visits.need} and b.machine_id = ${visits.machineId})
  and ${mayShowSql()})`;
const before = (now: Date, ms: number) => new Date(now.getTime() - ms);
/** The key of a certificate is on its computer for as long as it is open (ADR 0411 §9). */
const showsSql = isNotNull(visits.certificateAccountId);
/**
 * Its time as a Visit is up. That stands still while somebody else has the browser, which has a longest time of its own
 * (ADR 0411 §6), or while a person is asked to come until `due_at` and nobody did. One that shows a certificate waits
 * for nobody longer than its own few minutes.
 */
export const outOfTime = (now: Date) => {
  const at = sql`${now.toISOString()}::timestamptz`;
  return sql`(case when ${visits.held} is null
    then ${visits.openedAt} + ${visits.heldMs} * interval '1 millisecond' < ${before(now, APP_VISIT_MS).toISOString()}::timestamptz
    else ${visits.heldAt} <= ${before(now, APP_HAND_OFF_MS).toISOString()}::timestamptz
      or (${showsSql} and ${visits.held} = 'waiting'
        and ${visits.heldAt} <= ${before(now, APP_HAND_OFF_CERTIFICATE_MS).toISOString()}::timestamptz)
      or exists (
      select 1 from workspace_app_hand_offs h where h.visit_id = ${visits.id} and h.state = 'waiting' and h.due_at <= ${at}) end)`;
};
/**
 * Nobody did anything in it. One that waits for somebody to come is let wait, and one an agent has goes by its work, unless a
 * certificate's key is there meanwhile. One that still waits for a free browser has none there yet.
 */
export const isIdle = (now: Date) =>
  or(
    and(or(isNull(visits.held), eq(visits.held, "person")), lt(visits.usedAt, before(now, APP_VISIT_IDLE_MS))),
    and(
      ...[showsSql, isNotNull(visits.openedAt), or(isNull(visits.held), ne(visits.held, "waiting"))],
      lt(visits.usedAt, before(now, APP_VISIT_CERTIFICATE_IDLE_MS)),
    ),
  );

/**
 * Ends the ones of these that are open, with whatever waited there for a person: an audit entry (§13) and its minutes for
 * each that had a browser. Answers with all of them.
 */
export async function endVisits(tx: Executor, which: SQL | undefined, ending: VisitEnding, now: Date) {
  const ended = await tx
    .update(visits)
    .set({ endedAt: now, ending, kept: false, held: null })
    .where(and(isNull(visits.endedAt), which))
    .returning();
  await stopHandOffs(
    tx,
    ended.map(({ id }) => id),
    ending,
    now,
  );
  await leftWithout(tx, ended);
  const had = ended.flatMap((one) => (one.openedAt ? [{ ...one, ms: now.getTime() - one.openedAt.getTime() }] : []));
  if (had.length === 0) return ended;
  const ids = (of: (row: VisitRow) => string) => [...new Set(had.map(of))];
  const [apps, computers, starts] = await Promise.all([
    tx
      .select({
        ...{ id: workspaceApps.id, name: workspaceApps.name, handle: workspaceApps.handle },
        testOf: workspaceApps.testOf,
      })
      .from(workspaceApps)
      .where(
        inArray(
          workspaceApps.id,
          ids(({ appId }) => appId),
        ),
      ),
    tx
      .select({ id: machines.id, name: machines.name })
      .from(machines)
      .where(
        inArray(
          machines.id,
          ids(({ machineId }) => machineId),
        ),
      ),
    tx
      .select({ id: executions.id, startedBy: executions.startedBy })
      .from(executions)
      .where(
        inArray(
          executions.id,
          ids(({ executionId }) => executionId),
        ),
      ),
  ]);
  for (const one of had) {
    const app = apps.find(({ id }) => id === one.appId);
    // A test's is the app's own to answer for, long after the test went.
    const appId = app?.testOf ?? one.appId;
    await recordAudit(tx, {
      orgId: one.orgId,
      actor: { type: "app", id: appId },
      onBehalfOfUserId: starts.find(({ id }) => id === one.executionId)?.startedBy.person?.id ?? null,
      action: "workspace_app.visit",
      target: { type: "workspace_app", id: appId },
      details: {
        ...{ app: app?.name, handle: app?.handle, sites: one.sites, ms: one.ms, commands: one.commands, ending },
        ...{ computer: computers.find(({ id }) => id === one.machineId)?.name, machineId: one.machineId },
        ...(app?.testOf ? { test: true } : {}),
      },
    });
  }
  await addUse(
    tx,
    had.map(({ orgId, appId, ms: amount }) => ({
      ...{ orgId, appId, day: dayOf(now), measure: "browser_ms" as const, word: "", amount },
    })),
  );
  return ended;
}

/** Work in line for an agent that was to be done in one of these is over with it (`endUntaken`). */
async function leftWithout(tx: Executor, ended: readonly VisitRow[]) {
  if (ended.length === 0) return;
  const its = inArray(
    assignments.visitId,
    ended.map(({ id }) => id),
  );
  const waits = await tx
    .selectDistinct({ id: assignments.appId, orgId: assignments.orgId })
    .from(assignments)
    .where(and(its, eq(assignments.state, "waiting")));
  await assignmentsMoved(tx, waits);
}

/** The ones of an app's that these Needs opened, whichever Step has them. */
export const visitsOf = ({ id }: AppRef, needs: readonly string[]) =>
  and(eq(visits.appId, id), inArray(visits.need, [...needs]));
