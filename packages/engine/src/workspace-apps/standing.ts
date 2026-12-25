/**
 * Whether a Workspace app acts now (ADR 0401 §7, ADR 0414 §1): the one rule, in SQL over a row of `workspace_apps`, for
 * everything that runs, starts, lists or shows an app. What pauses one is worked out from where it is written, so that a
 * pause ends with its cause and never takes another one's place.
 */
import { APP_PROTOCOLS } from "@agenteschat/adapters";
import { and, type Executor, eq, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { ForbiddenError } from "../errors";
import { appsPauseSql, standingRefusal } from "../standing";
import { enqueueAppChanged } from "./database/changes";
import { feedPaused } from "./operator-feed";
import { isAppSql, isDraftSql } from "./seen";

const { workspaceApps } = schema;

/** Over a row of `workspace_apps`: whether the operator holds it. */
export const heldSql = sql<boolean>`(workspace_apps.operator_hold_at is not null)`;
/**
 * Over a row of `workspace_apps`: what `what` says of the app whose Version it tests, over that app's own row. Null where
 * the row is no test's. The first `from` still means the row outside, whose name the second one has from there on.
 */
export const ofTested = <T>(what: SQL<T>): SQL<T | null> => sql<T | null>`(select ${what}
  from (select workspace_apps.test_of as id) tested join workspace_apps on workspace_apps.id = tested.id)`;
/** `heldSql`, of a test's row too, which is held with its app. */
export const heldWithTestsSql = sql<boolean>`(${heldSql} or coalesce(${ofTested(heldSql)}, false))`;

const ofOrg = (what: SQL) => sql`(select ${what} from organizations where organizations.id = workspace_apps.org_id)`;
const when = (is: SQL, reason: string) => sql`case when ${is} then ${sql.raw(`'${reason}'`)} end`;

/**
 * Each word of the list with where it comes from. A page says the first that holds, in this order. Made as it is asked
 * for, here and below: the modules it is made of load this one.
 */
const pauses = () => {
  const own = itsPauses();
  // A test of a Version does nothing that its app doesn't, for the same reason (ADR 0412 §5).
  const tested = ofTested(
    sql`coalesce(${sql.join(
      own.map(([, why]) => why),
      sql`, `,
    )})`,
  );
  return [["tested", sql`case when workspace_apps.test_of is not null then ${tested} end`] as const, ...own] as const;
};
const itsPauses = () =>
  [
    // The operator's stop, before all else: with it nothing of the app is shown (ADR 0414 §10). Until the operator lets it go.
    ["app_hold", when(heldSql, "app_hold")],
    // `deleting` or `workspace_hold`.
    ["workspace", ofOrg(appsPauseSql)],
    // Its database failed the standing check (ADR 0404). Until the check passes.
    [
      "database",
      when(
        sql`exists (select 1 from workspace_app_databases d where d.app_id = workspace_apps.id and d.broken is not null)`,
        "database",
      ),
    ],
    // The storage lost what it runs on (ADR 0404 §13). Until that is back, built again, or not the live Version's any more.
    [
      "files",
      when(
        sql`exists (select 1 from workspace_app_version_files vf join workspace_app_files file on file.id = vf.file_id
        where vf.version_id = workspace_apps.live_version_id and vf.role in ('program', 'page') and file.lost_at is not null)`,
        "files",
      ),
    ],
    // Built for a protocol number that isn't kept any more (ADR 0403 §10). Until a Version built since is live.
    [
      "outdated",
      when(
        sql`exists (select 1 from workspace_app_versions v where v.id = workspace_apps.live_version_id
        and v.protocol not in (${sql.raw(APP_PROTOCOLS.join(", "))}))`,
        "outdated",
      ),
    ],
    // Its code kept being ended at a limit (ADR 0402 §8). Until a person resumes it.
    ["killed", when(sql`workspace_apps.killed_at is not null`, "killed")],
    // The workspace's apps used the day's computing (ADR 0413). Until the day turns, or the limit is raised.
    ["computing", ofOrg(when(sql`organizations.apps_paused_until > now()`, "computing"))],
    // A Draft whose owner left. Until a person resumes it.
    ["owner_left", when(sql`workspace_apps.owner_left_at is not null`, "owner_left")],
    // A Draft whose owner is blocked or waits for their account's deletion. Until that ends.
    [
      "owner_away",
      when(
        sql`${isDraftSql} and exists (select 1 from users u where u.id = workspace_apps.owner_user_id
        and (u.blocked_at is not null or u.deletion_due_at is not null))`,
        "owner_away",
      ),
    ],
    ["person", when(sql`workspace_apps.paused_at is not null`, "person")],
  ] as const;

export const APP_PAUSE_REASONS = [
  "app_hold",
  "deleting",
  "workspace_hold",
  "database",
  "files",
  "outdated",
  "killed",
  "computing",
  "owner_left",
  "owner_away",
  "person",
] as const;
/** Why an app is Paused: a word of ADR 0414's list. `deleting`: the notice is the workspace's own line. */
export type AppPauseReason = (typeof APP_PAUSE_REASONS)[number];

/** The platform's own reasons for one app: each is written down as it begins and ends (`notePauses`). */
const NOTED = ["database", "files", "outdated", "killed", "computing", "owner_left", "owner_away"] as const;
export type AppPlatformPause = (typeof NOTED)[number];

const listOf = (some: readonly (readonly [string, SQL])[]) =>
  sql`to_jsonb(array_remove(array[${sql.join(
    some.map(([, why]) => why),
    sql`, `,
  )}]::text[], null))`;

/** Everything that pauses the app now, first what its page says. */
export const pausesSql = () => listOf(pauses()) as SQL<AppPauseReason[]>;
const notedSql = () =>
  listOf(pauses().filter(([word]) => (NOTED as readonly string[]).includes(word))) as SQL<AppPlatformPause[]>;

/** Whether the app does anything by itself or for anyone but people who read it. */
export const actsSql = () =>
  sql<boolean>`(workspace_apps.archived_at is null and coalesce(${sql.join(
    pauses().map(([, why]) => why),
    sql`, `,
  )}) is null)`;

export type AppStateWord = "live" | "paused" | "archived";
/** What a call, a start or a page is told: `reason` is why it is Paused, as its page says it. Archived: an App hold alone. */
export interface AppStanding {
  state: AppStateWord;
  reason?: AppPauseReason;
}
/** All that stands of it, for the notice on its page and its row in the list of every app. */
export interface AppState extends AppStanding {
  /** Every reason it is Paused for. */
  reasons: AppPauseReason[];
  /** Whether a person's resume ends one of them. */
  resumable: boolean;
  /** Who paused it, or who archived it, and when. Null `name`: their account is gone. */
  by: { name: string | null; at: Date } | null;
  /** Of an App hold, whether the app's owner was told of it (ADR 0414 §10). */
  ownerTold: boolean;
}

/** For a query over `workspace_apps`: what `stateOf` reads. */
export const stateColumns = () => ({
  pauses: pausesSql(),
  pausedAt: workspaceApps.pausedAt,
  archivedAt: workspaceApps.archivedAt,
  ownerTold: sql<boolean>`coalesce(workspace_apps.operator_hold_notice = 'shown', false)`,
  stateBy: sql<string | null>`(select u.name from users u where u.id = case
    when workspace_apps.archived_at is not null then workspace_apps.archived_by_user_id
    else workspace_apps.paused_by_user_id end)`,
});
interface StateRow {
  pauses: AppPauseReason[];
  pausedAt: Date | null;
  archivedAt: Date | null;
  ownerTold: boolean;
  stateBy: string | null;
}

/** What a person's resume ends. Everything else ends with its own cause. */
export const RESUME_ENDS: readonly AppPauseReason[] = ["person", "killed", "owner_left"];

export function stateOf({ pauses, pausedAt, archivedAt, ownerTold, stateBy: name }: StateRow): AppState {
  if (archivedAt) {
    const archived = { state: "archived", resumable: false, by: { name, at: archivedAt } } as const;
    // An archive ends no App hold: what whoever looks after it is shown stays as closed as before.
    if (!pauses.includes("app_hold")) return { ...archived, reasons: [], ownerTold: false };
    return { ...archived, reason: "app_hold", reasons: ["app_hold"], ownerTold };
  }
  const [reason] = pauses;
  if (!reason) return { state: "live", reasons: [], resumable: false, by: null, ownerTold: false };
  const resumable = pauses.some((one) => RESUME_ENDS.includes(one));
  return { state: "paused", reason, reasons: pauses, resumable, by: pausedAt && { name, at: pausedAt }, ownerTold };
}

/** Nothing of the app is shown to anyone: its page, its files, its tools and skills, what it notified. */
export const isAppHeld = ({ reason }: AppStanding): boolean => reason === "app_hold";
/** `isAppHeld` and `heldSql`, of a row that is at hand whole. */
export const isRowHeld = ({ operatorHoldAt }: Pick<typeof workspaceApps.$inferSelect, "operatorHoldAt">): boolean =>
  operatorHoldAt !== null;

export const appHeld = () => new ForbiddenError("agentes.chat paused this app", "workspace_app.held");

/**
 * Why nobody may add to the app now, or null: its workspace may not work (`standingRefusal`), or the operator holds it.
 * Under either, people take away and do not add (ADR 0414 §2, §10).
 */
export async function appRefusal(
  db: Executor,
  { id, orgId }: { id: string; orgId: string },
  agentId?: string | null,
): Promise<ForbiddenError | null> {
  const refused = await standingRefusal(db, orgId, agentId);
  if (refused) return refused;
  const its = and(eq(workspaceApps.id, id), heldSql);
  const [held] = await db.select({ id: workspaceApps.id }).from(workspaceApps).where(its);
  return held ? appHeld() : null;
}
/** Throws `appRefusal`. */
export async function assertAppCanWork(...asked: Parameters<typeof appRefusal>): Promise<void> {
  const refused = await appRefusal(...asked);
  if (refused) throw refused;
}

/** The word a refusal carries (`paused` + `reason`), or null while the app acts. */
export const pauseReason = ({ state, reason }: AppStanding): string | null =>
  state === "archived" ? state : (reason ?? null);

/**
 * Writes down what the platform began or stopped pausing apps for, in the transaction of what changed it: an audit entry
 * for each, and everyone who looks at the app is told once that is kept. `which`: over `workspace_apps`. Nothing new,
 * and nothing is written, so whatever may have changed one asks.
 */
export async function notePauses(tx: Executor, which: SQL | undefined): Promise<void> {
  const changed = await tx
    .select({
      id: workspaceApps.id,
      orgId: workspaceApps.orgId,
      handle: workspaceApps.handle,
      name: workspaceApps.name,
      noted: workspaceApps.notedPauses,
      now: notedSql(),
    })
    .from(workspaceApps)
    .where(and(which, isAppSql, isNull(workspaceApps.archivedAt), sql`${workspaceApps.notedPauses} <> ${notedSql()}`))
    .orderBy(workspaceApps.id)
    .for("no key update");
  for (const { noted, now, name, handle, ...app } of changed) {
    await tx.update(workspaceApps).set({ notedPauses: now }).where(eq(workspaceApps.id, app.id));
    // All the workspace's apps at once, which the workspace has one entry of, and the operator one event.
    const own = <R extends string>(reasons: R[]) => reasons.filter((reason) => reason !== "computing");
    const begun = own(now.filter((one) => !noted.includes(one)));
    for (const reason of begun) await feedPaused(tx, app, reason);
    const told = (action: "paused" | "resumed", reasons: string[]) =>
      reasons.map((reason) => ({ action: `workspace_app.${action}`, reason }));
    for (const { action, reason } of [
      ...told("paused", begun),
      ...told("resumed", own(noted.filter((one) => !(now as string[]).includes(one)))),
    ])
      await recordAudit(tx, {
        orgId: app.orgId,
        actor: { type: "system", id: null },
        action,
        target: { type: "workspace_app", id: app.id },
        details: { app: name, handle, reason },
      });
    await enqueueAppChanged(tx, app, { state: true });
  }
}
