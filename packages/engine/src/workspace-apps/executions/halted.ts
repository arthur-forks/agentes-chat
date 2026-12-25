/**
 * Who is told of what is Halted, and what becomes of it where nobody decides (ADR 0405 §6, ADR 0406 §5): executions, and the
 * calls kept for a webhook. So are a schedule's failed firings
 * (§2), the changes of its accounts it never took (ADR 0408 §7) and the messages an app's code was never told of (§6), with nothing to decide. What Halted on one thing is one notice in the inbox of whoever looks after the app, however many
 * it is. It says how many are left, and goes with the last of them.
 */
import { APP_HALTED_MS, APP_HALTED_REMIND_MS } from "@agenteschat/adapters";
import { and, desc, type Executor, eq, inArray, isNull, like, lte, type SQL, schema, sql } from "@agenteschat/db";
import { adminsOf } from "../../notification-producers";
import {
  type NotificationDeps,
  type NotificationLatest,
  type NotificationSource,
  notify,
  remindNotifications,
  resolveNotifications,
  rewriteNotification,
} from "../../notifications";
import { getMembership } from "../../organizations";
import { enqueue } from "../../outbox";
import { haltedChangeGroups } from "../account-changes/halted";
import type { AppRef } from "../database";
import { haltedKeys } from "../listeners/halted";
import { failingMessages } from "../messages/halted";
import { failingSchedules } from "../schedules/halted";
import { actsSql } from "../standing";
import { haltedCallGroups } from "../webhooks/halted";
import { cancelThese } from "./cancel";
import { type AppExecutionDeps, type Execution, executions, holdApp, lockStarts, workspaceApps } from "./state";

const { notifications } = schema;

export const APP_HALTED_JOB = "workspace_app.halted";
const KIND = "workspace_app_halted";

/** Why an execution is Halted. */
export const APP_HALTED_WHY = [
  "step_failed",
  "another_path",
  "body_failed",
  "too_many_steps",
  "too_old",
  "restored",
  "files_lost",
] as const satisfies readonly schema.WorkspaceAppExecutionHalt["why"][];
export type AppHaltedWhy = (typeof APP_HALTED_WHY)[number];

/** What Halted together, which one notice tells of: executions of one function, on one Step or for one reason. */
export interface AppHaltedOn {
  name: string;
  why: AppHaltedWhy;
  op?: string | null;
}

/** The Halted of the app that Halted on this. */
export const haltedOn = (app: AppRef, { name, why, op }: AppHaltedOn): SQL | undefined =>
  and(
    eq(executions.appId, app.id),
    eq(executions.state, "halted"),
    isNull(executions.endedAt),
    eq(executions.name, name),
    sql`${executions.halt}->>'why' = ${why}`,
    op ? sql`${executions.halt}->>'op' = ${op}` : sql`${executions.halt}->>'op' is null`,
  );

/** What Halted or was decided within so long is told together. */
const TOGETHER_MS = 2000;
/** Not told by then, it was put away by whoever it is for: a server that ended meanwhile is long back. */
const TOLD_BY_MS = 10 * 60_000;

/** Has the inboxes say what is Halted of the app now, in a moment: with what else changes meanwhile. */
export async function tellOfHalted(
  { db, now }: Pick<AppExecutionDeps, "db" | "now">,
  { id, orgId }: AppRef,
): Promise<void> {
  const at = Math.floor((now?.() ?? new Date()).getTime() / TOGETHER_MS) + 1;
  await enqueue(db, {
    orgId,
    kind: APP_HALTED_JOB,
    payload: { appId: id },
    dedupeKey: `${APP_HALTED_JOB}:${id}:${at}`,
    runAt: new Date(at * TOGETHER_MS),
  });
}

const groupsOf = (appId = "") => `app-halted:${appId}`;

/** What Halted on one thing, of one app. */
export interface HaltedGroup {
  appId: string;
  orgId: string;
  /** What tells it from the app's other groups. */
  key: string;
  /** What its notice says of it, beside how many. */
  says: NotificationLatest;
  count: number;
  newest: Date;
  /** Since when the first of those waits that nobody was reminded of. */
  unreminded: Date | null;
  /** False: nobody has to decide on it. Else it waits for them. */
  waits?: false;
  /** The app acts: neither the reminder nor the end of the 30 days comes before that. */
  acts: boolean;
  /** Writes down that people were reminded of all there is of it. */
  remindedNow(now: Date): PromiseLike<unknown>;
}
const keyOf = ({ appId, key }: HaltedGroup) => `${groupsOf(appId)}:${key}`;

/** When whoever is to decide on it is to be reminded. Never while the app does nothing. */
const isToRemind = ({ acts, unreminded }: HaltedGroup, now: Date) =>
  acts && unreminded !== null && unreminded.getTime() + APP_HALTED_REMIND_MS <= now.getTime();

/** What is Halted or failed of one app, or of all of them, by what it did on. */
const haltedGroups = async (db: Executor, app?: AppRef): Promise<HaltedGroup[]> => [
  ...(await haltedExecutions(db, app)),
  ...(await haltedCallGroups(db, app)),
  ...(await haltedChangeGroups(db, app)),
  ...(await failingSchedules(db, app)),
  ...(await haltedKeys(db, app)),
  ...(await failingMessages(db, app)),
];

/** Of an Archived app nothing waits for anybody. */
async function haltedExecutions(db: Executor, app?: AppRef): Promise<HaltedGroup[]> {
  const why = sql<AppHaltedWhy>`${executions.halt}->>'why'`;
  const op = sql<string | null>`${executions.halt}->>'op'`;
  const { appId, orgId, name, haltedAt, remindedAt } = executions;
  const rows = await db
    .select({
      ...{ appId, orgId, name, why, op, acts: actsSql() },
      count: sql<number>`count(*)::int`,
      only: sql<string | null>`case when count(*) = 1 then min(${executions.id}::text) end`,
      newest: sql<Date>`max(${haltedAt})`.mapWith(haltedAt),
      unreminded: sql<Date | null>`min(${haltedAt}) filter (where ${remindedAt} is null)`.mapWith(haltedAt),
    })
    .from(executions)
    .innerJoin(workspaceApps, eq(workspaceApps.id, appId))
    .where(
      and(
        eq(executions.state, "halted"),
        isNull(executions.endedAt),
        isNull(workspaceApps.archivedAt),
        app && and(eq(appId, app.id), eq(orgId, app.orgId)),
      ),
    )
    .groupBy(appId, orgId, name, why, op, workspaceApps.id);
  return rows.map(({ name, why, op, only, ...group }) => ({
    ...group,
    // The function's name and why have no colon, so what comes after them is the Step's name.
    key: `${name}:${why}:${op ?? ""}`,
    says: { function: name, reason: why, ...(op ? { step: op } : {}), ...(only ? { execution: only } : {}) },
    remindedNow: (now) =>
      db
        .update(executions)
        .set({ remindedAt: now })
        .where(
          and(haltedOn({ id: group.appId, orgId: group.orgId }, { name, why, op }), isNull(executions.remindedAt)),
        ),
  }));
}

/** What the platform cancelled, or dropped of a webhook's calls, as its job tells it on. */
export interface HaltedOver {
  cancelled: number;
  function?: string | null;
  webhook?: string | null;
  /** They are calls to webhooks, one's or several's. */
  calls?: boolean;
  /** They are changes of accounts that the app's code never took, of `account` or of several. */
  changes?: boolean;
  account?: string | null;
  at: string;
}

/**
 * Job `APP_HALTED_JOB`: makes the inboxes say what is Halted of the app now, and reminds of what has waited for a day.
 * Run again it comes to the same. The app's owner is told, or whoever manages the workspace's apps where it has none who is
 * there.
 */
export async function tellOfHaltedNow(
  deps: NotificationDeps,
  app: AppRef,
  over: Partial<HaltedOver> = {},
): Promise<void> {
  const { db } = deps;
  const [found] = await db
    .select({ name: workspaceApps.name, ownerUserId: workspaceApps.ownerUserId })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId)));
  const groups = found ? await haltedGroups(db, app) : [];
  const owner = found?.ownerUserId;
  const people =
    owner && (await getMembership(db, owner, app.orgId)) ? [owner] : await adminsOf(deps, app.orgId, "manage_apps");
  const stays = await rowsThatStay(deps, app, groups, people);
  if (!found) return;
  const source = { workspaceAppId: app.id, label: found.name };
  for (const group of groups) await tellOfGroup(deps, app, group, { people, stays, source });
  if (over.cancelled)
    await notify(deps, {
      orgId: app.orgId,
      userIds: people,
      kind: "workspace_app_halted_over",
      groupKey: `app-halted-over:${app.id}:${over.calls ? "calls:" : over.changes ? "changes:" : ""}${over.at}`,
      source,
      latest: {
        halted: over.cancelled,
        ...(over.function ? { function: over.function } : {}),
        ...(over.calls ? { webhook: over.webhook ?? "" } : {}),
        ...(over.changes ? { account: over.account ?? "" } : {}),
      },
    });
}

type HaltedRow = typeof notifications.$inferSelect;
const rowKey = (userId: string, groupKey: string) => `${userId} ${groupKey}`;

/** The rows of the inboxes that tell of these groups, by person and group. Whatever else tells of the app's goes. */
async function rowsThatStay(deps: NotificationDeps, app: AppRef, groups: HaltedGroup[], people: string[]) {
  const open = await deps.db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, app.orgId),
        eq(notifications.kind, KIND),
        like(notifications.groupKey, `${groupsOf(app.id)}:%`),
        isNull(notifications.doneAt),
      ),
    )
    .orderBy(desc(notifications.updatedAt), desc(notifications.id));
  const keys = new Set(groups.map(keyOf));
  const stays = new Map<string, HaltedRow>();
  const gone: string[] = [];
  for (const row of open) {
    const theirs = rowKey(row.userId, row.groupKey);
    if (keys.has(row.groupKey) && people.includes(row.userId) && !stays.has(theirs)) stays.set(theirs, row);
    else gone.push(row.id);
  }
  await resolveNotifications(deps, app.orgId, { ids: gone });
  return stays;
}

/** Has everyone's notice of one group say what it is now, and reminds of it once it has waited for a day. */
async function tellOfGroup(
  deps: NotificationDeps,
  app: AppRef,
  group: HaltedGroup,
  { people, stays, source }: { people: string[]; stays: Map<string, HaltedRow>; source: NotificationSource },
): Promise<void> {
  const groupKey = keyOf(group);
  const now = deps.now?.() ?? new Date();
  const remind = isToRemind(group, now);
  const says: NotificationLatest = { ...group.says, halted: group.count };
  const without: string[] = [];
  for (const userId of people) {
    const row = stays.get(rowKey(userId, groupKey));
    if (!row) {
      without.push(userId);
      continue;
    }
    const latest = row.latest as NotificationLatest;
    const more = group.newest > row.updatedAt;
    if (!more && latest.halted === group.count && row.source.label === source.label) continue;
    const reminder = latest.reminder && !more ? { reminder: true } : {};
    await rewriteNotification(deps, row.id, { count: 1, source, latest: { ...says, ...reminder }, unread: more });
  }
  const putAway = await putAwaySince(deps.db, app.orgId, groupKey, without, group.newest);
  if (remind)
    await remindNotifications(deps, app.orgId, groupKey, { reminder: true }, `halted:${group.unreminded?.getTime()}`);
  await notify(deps, {
    orgId: app.orgId,
    userIds: without.filter((id) => remind || !putAway.has(id)),
    kind: KIND,
    groupKey,
    waiting: group.waits ?? true,
    source,
    latest: { ...says, ...(remind ? { reminder: true } : {}) },
  });
  if (remind) await group.remindedNow(now);
}

/** Those of `userIds` who put this notice away with nothing more Halted since. */
async function putAwaySince(db: Executor, orgId: string, groupKey: string, userIds: string[], newest: Date) {
  if (userIds.length === 0) return new Set<string>();
  const rows = await db
    .selectDistinct({ userId: notifications.userId })
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, orgId),
        eq(notifications.groupKey, groupKey),
        inArray(notifications.userId, userIds),
        notifications.doneByUser,
        sql`${notifications.doneAt} >= ${newest.toISOString()}::timestamptz`,
      ),
    );
  return new Set(rows.map(({ userId }) => userId));
}

/** Every minute: has told what is to be told again, or never was. */
export async function sweepHalted(deps: AppExecutionDeps, now: Date): Promise<void> {
  const groups = await haltedGroups(deps.db);
  const open = await deps.db
    .selectDistinct({
      groupKey: notifications.groupKey,
      orgId: notifications.orgId,
      appId: sql<string>`${notifications.source}->>'workspaceAppId'`,
      halted: sql<number>`(${notifications.latest}->>'halted')::int`,
    })
    .from(notifications)
    .where(and(eq(notifications.kind, KIND), isNull(notifications.doneAt)));
  const told = new Map(open.map((row) => [row.groupKey, row]));
  const stale = new Map<string, AppRef>();
  for (const group of groups) {
    const row = told.get(keyOf(group));
    told.delete(keyOf(group));
    const untold = row ? row.halted !== group.count : group.newest.getTime() + TOLD_BY_MS > now.getTime();
    if (isToRemind(group, now) || untold) stale.set(group.appId, { id: group.appId, orgId: group.orgId });
  }
  for (const { appId, orgId } of told.values()) stale.set(appId, { id: appId, orgId });
  for (const app of stale.values()) await tellOfHalted(deps, app);
}

/**
 * Cancels what has been Halted for 30 days, its clean-up run and its owner told (ADR 0405 §6). Never before a day after the
 * reminder: the app may have been Paused all that time. Answers all that were cancelled by it, by their app.
 */
export async function cancelForgotten(
  deps: AppExecutionDeps,
  now: Date,
): Promise<{ app: AppRef; cancelled: Execution[] }[]> {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const forgotten = and(
    eq(executions.state, "halted"),
    isNull(executions.endedAt),
    lte(executions.haltedAt, before(APP_HALTED_MS)),
    lte(executions.remindedAt, before(APP_HALTED_REMIND_MS)),
  );
  const apps = await deps.db
    .selectDistinct({ id: executions.appId, orgId: executions.orgId })
    .from(executions)
    .innerJoin(workspaceApps, eq(workspaceApps.id, executions.appId))
    .where(and(forgotten, actsSql()));
  const ended: { app: AppRef; cancelled: Execution[] }[] = [];
  for (const app of apps) {
    const cancelled = await deps.db.transaction(async (tx) => {
      const held = await holdApp(tx, app);
      if (!held || held.pause) return [];
      await lockStarts(tx, app.id);
      const its = await tx
        .select({ id: executions.id, name: executions.name })
        .from(executions)
        .where(and(eq(executions.appId, app.id), forgotten));
      if (its.length === 0) return [];
      const cancelled = await cancelThese(
        tx,
        app,
        its.map(({ id }) => id),
        now,
      );
      const names = new Set(its.map(({ name }) => name));
      const over: HaltedOver = {
        cancelled: its.length,
        function: names.size === 1 ? (its[0]?.name ?? null) : null,
        at: now.toISOString(),
      };
      await enqueue(tx, { orgId: app.orgId, kind: APP_HALTED_JOB, payload: { appId: app.id, ...over } });
      return cancelled;
    });
    if (cancelled.length > 0) ended.push({ app, cancelled });
  }
  return ended;
}
