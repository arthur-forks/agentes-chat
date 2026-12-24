/**
 * Whether a Workspace app acts now (ADR 0401 §7, ADR 0414 §1): the one rule, in SQL over a row of `workspace_apps`, for
 * everything that runs, starts, lists or shows an app. What pauses one is worked out from where it is written, so that a
 * pause ends with its cause and never takes another one's place.
 */
import { APP_PROTOCOLS } from "@agenteschat/adapters";
import { and, type Executor, eq, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { appsPauseSql } from "../standing";
import { enqueueAppChanged } from "./database/changes";
import { isDraftSql } from "./seen";

const { workspaceApps } = schema;

const ofOrg = (what: SQL) => sql`(select ${what} from organizations where organizations.id = workspace_apps.org_id)`;
const when = (is: SQL, reason: string) => sql`case when ${is} then ${sql.raw(`'${reason}'`)} end`;

/**
 * Each word of the list with where it comes from. A page says the first that holds, in this order. Made as it is asked
 * for, here and below: the modules it is made of load this one.
 */
const pauses = () =>
  [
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
/** What a call, a start or a page is told: `reason` is why it is Paused, as its page says it. */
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
}

/** For a query over `workspace_apps`: what `stateOf` reads. */
export const stateColumns = () => ({
  pauses: pausesSql(),
  pausedAt: workspaceApps.pausedAt,
  archivedAt: workspaceApps.archivedAt,
  stateBy: sql<string | null>`(select u.name from users u where u.id = case
    when workspace_apps.archived_at is not null then workspace_apps.archived_by_user_id
    else workspace_apps.paused_by_user_id end)`,
});
interface StateRow {
  pauses: AppPauseReason[];
  pausedAt: Date | null;
  archivedAt: Date | null;
  stateBy: string | null;
}

/** What a person's resume ends. Everything else ends with its own cause. */
export const RESUME_ENDS: readonly AppPauseReason[] = ["person", "killed", "owner_left"];

export function stateOf({ pauses, pausedAt, archivedAt, stateBy: name }: StateRow): AppState {
  if (archivedAt) return { state: "archived", reasons: [], resumable: false, by: { name, at: archivedAt } };
  const [reason] = pauses;
  if (!reason) return { state: "live", reasons: [], resumable: false, by: null };
  const resumable = pauses.some((one) => RESUME_ENDS.includes(one));
  return { state: "paused", reason, reasons: pauses, resumable, by: pausedAt && { name, at: pausedAt } };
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
    .where(and(which, isNull(workspaceApps.archivedAt), sql`${workspaceApps.notedPauses} <> ${notedSql()}`))
    .orderBy(workspaceApps.id)
    .for("no key update");
  for (const { noted, now, name, handle, ...app } of changed) {
    await tx.update(workspaceApps).set({ notedPauses: now }).where(eq(workspaceApps.id, app.id));
    const told = (action: "paused" | "resumed", reasons: string[]) =>
      reasons
        // All the workspace's apps at once, which the workspace has one entry of.
        .filter((reason) => reason !== "computing")
        .map((reason) => ({ action: `workspace_app.${action}`, reason }));
    for (const { action, reason } of [
      ...told(
        "paused",
        now.filter((one) => !noted.includes(one)),
      ),
      ...told(
        "resumed",
        noted.filter((one) => !(now as string[]).includes(one)),
      ),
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
