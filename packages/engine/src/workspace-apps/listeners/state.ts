/**
 * What a Workspace app's Listeners are at work with (ADR 0407), and what changes one as its app does, each within a
 * transaction of its caller's.
 *
 * Whatever takes several rows takes them in one order: the app (`holdApp`), its keys by their ids.
 */
import {
  APP_LISTENER_KEYS,
  APP_LISTENER_ORG_KEYS,
  type AppCopyStop,
  type AppKillReason,
  type AppSandbox,
} from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  rowsOf,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { cutText, pgSafeText } from "../../format";
import type { AppCallDeps } from "../call";
import type { AppDatabases, AppRef } from "../database";
import type { AppVersion } from "../versions";
import type { AppListenerDoor } from "./door";

export const {
  workspaceAppListeners: listeners,
  workspaceAppListenerEndings: endings,
  workspaceAppListenerLogs: logs,
  workspaceAppListenerReach: reach,
  workspaceAppListenerSends: sends,
  workspaceApps,
  workspaceAppVersions,
  organizations,
} = schema;

export interface AppListenerDeps extends Omit<AppCallDeps, "db" | "appSandbox" | "appDatabases"> {
  db: Database;
  appSandbox: Pick<AppSandbox, "call" | "status">;
  /** Null, or left out: this server's database keeps no apps' data. */
  appDatabases?: Pick<AppDatabases, "run" | "status"> | null;
  /** What an app's code reaches its Listeners by, here and in every other call (`AppAskDeps`). */
  listeners: AppListenerDoor;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  /** In place of the database's clock, which every server that shares it goes by. */
  now?: () => Date;
  /** In place of `APP_LISTENER_LEASE_MS`, for a test that waits for its end. */
  leaseMs?: number;
}

export type ListenerRow = typeof listeners.$inferSelect;

/**
 * Why a copy ended. `returned`, `threw`: by itself. A limit its process was killed at. `crashed`: its process ended with
 * nobody ending it. A word its code was told as it was stopped (`APP_COPY_STOPS`). `platform`: the server or the App sandbox
 * that ran it went away.
 */
export const APP_LISTENER_ENDS = [
  "returned",
  "threw",
  "memory",
  "computing",
  "crashed",
  "person",
  "app",
  "new_version",
  "new_process",
  "paused",
  "workspace_hold",
  "platform",
] as const satisfies readonly ("returned" | "threw" | "crashed" | "platform" | AppKillReason | AppCopyStop)[];
export type AppListenerEnd = (typeof APP_LISTENER_ENDS)[number];

/** The moment it is, by the one clock that all servers share: theirs may differ, and each may jump. */
export async function clock({ now }: { now?: () => Date }, db: Executor): Promise<Date> {
  if (now) return now();
  const [row] = rowsOf<{ ms: string | number }>(
    await db.execute(sql`select extract(epoch from clock_timestamp()) * 1000 as ms`),
  );
  return new Date(Number(row?.ms));
}

/** One of a workspace's keys at a time is started, by its app's code or as a copy: they are counted. */
export const lockCount = (tx: Transaction, orgId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace_app.listener_keys:${orgId}`}, 0))`);

/** A line of the app's words, as it is kept: one line, and no longer than what shows it has room for. */
export const oneLine = (text: string | undefined, chars: number): string | null =>
  cutText(pgSafeText((text ?? "").replace(/\s+/g, " ")), chars).trim() || null;

/** Whether a Version has the key: a Listener that no longer takes keys, or takes them now, is another. */
export const declares = (
  { listeners }: Pick<AppVersion["declaration"], "listeners">,
  { name, key }: Pick<ListenerRow, "name" | "key">,
): boolean => Object.hasOwn(listeners, name) && listeners[name]?.keyed === (key !== "");

/** Its copies start over: nothing counts of how the ones before ended. */
export const ANEW = { stoppedAt: null, stoppedBy: null, stopReason: null, haltedAt: null, haltedFor: null } as const;

/**
 * Another Version is live (ADR 0407 §4, §6): a Listener without keys that it brings starts, one it doesn't declare any more
 * stops, and what was Halted starts again. What was stopped on purpose stays so. A copy that runs is told by its server. The
 * caller holds the app.
 */
export async function settleListeners(
  tx: Transaction,
  { appId, orgId, declaration }: Pick<AppVersion, "appId" | "orgId" | "declaration">,
): Promise<void> {
  const now = await clock({}, tx);
  const known = await tx
    .select()
    .from(listeners)
    .where(eq(listeners.appId, appId))
    .orderBy(listeners.id)
    .for("no key update");
  for (const one of known) {
    const declared = declares(declaration, one);
    const starts = declared && !one.stoppedAt && !one.holder;
    await tx
      .update(listeners)
      .set({
        ...{ declared, haltedAt: null, haltedFor: null, remindedAt: null, endedInARow: 0 },
        dueAt: starts ? now : null,
        ...(starts ? { startsFor: "new_version" } : {}),
      })
      .where(eq(listeners.id, one.id));
  }
  const fresh = Object.entries(declaration.listeners).filter(
    ([name, { keyed }]) => !keyed && !known.some((one) => one.name === name && one.key === ""),
  );
  if (fresh.length > 0)
    await tx.insert(listeners).values(fresh.map(([name]) => ({ orgId, appId, name, key: "", dueAt: now })));
}

/** What becomes of a Listener as a Version goes live. */
export interface AppListenerMove {
  listener: string;
  /** Its keys that are to run and do so again on that Version, or no more. One that has none counts as one. */
  keys: number;
  does: "restarts" | "stops" | "starts";
}
/** What `settleListeners` would do now, for the person who makes it live. */
export async function listenersToMove(
  db: Executor,
  { appId, declaration }: Pick<AppVersion, "appId" | "declaration">,
): Promise<AppListenerMove[]> {
  const known = await db
    .select()
    .from(listeners)
    .where(and(eq(listeners.appId, appId), isNull(listeners.stoppedAt)))
    .orderBy(listeners.name);
  const stopped = await db
    .select({ name: listeners.name })
    .from(listeners)
    .where(and(eq(listeners.appId, appId), eq(listeners.key, ""), isNotNull(listeners.stoppedAt)));
  const moves = new Map<string, AppListenerMove>();
  for (const one of known) {
    const declared = declares(declaration, one);
    if (!declared && !one.declared) continue;
    const does = !declared ? "stops" : one.declared ? "restarts" : "starts";
    const move = moves.get(`${does} ${one.name}`) ?? { listener: one.name, keys: 0, does };
    moves.set(`${does} ${one.name}`, { ...move, keys: move.keys + 1 });
  }
  for (const [listener, { keyed }] of Object.entries(declaration.listeners)) {
    const isKnown = [...known, ...stopped].some(({ name }) => name === listener);
    if (!keyed && !isKnown) moves.set(`starts ${listener}`, { listener, keys: 1, does: "starts" });
  }
  return [...moves.values()];
}

/**
 * An app's process kept being killed: every key that was to run is Halted, whichever of them it was for. False: none was. A
 * copy that still runs is cut off by its server. The caller holds the app.
 */
export async function haltListeners(tx: Transaction, { id }: AppRef, haltedFor: AppKillReason, now: Date) {
  const its = tx
    .select({ id: listeners.id })
    .from(listeners)
    .where(and(eq(listeners.appId, id), wantedSql, approvedSql))
    .orderBy(listeners.id)
    .for("no key update");
  const halted = await tx
    .update(listeners)
    .set({ haltedAt: now, haltedFor, remindedAt: null, dueAt: null })
    .where(inArray(listeners.id, its))
    .returning({ id: listeners.id });
  return halted.length > 0;
}

/** One whose copies are to run: nobody stopped it, and it isn't Halted. Whether its app acts is another question. */
export const isWanted = (row: Pick<ListenerRow, "declared" | "stoppedAt" | "haltedAt">) =>
  row.declared && !row.stoppedAt && !row.haltedAt;
/*
 * In SQL, over a row of `workspace_app_listeners`. By whole names: in a query of one table a column is written without its
 * table, and would be the inner query's.
 */
export const wantedSql = sql<boolean>`(workspace_app_listeners.declared
  and workspace_app_listeners.stopped_at is null and workspace_app_listeners.halted_at is null)`;
/** Halted, with something still for a person to decide. */
export const haltedSql = sql<boolean>`(workspace_app_listeners.declared
  and workspace_app_listeners.stopped_at is null and workspace_app_listeners.halted_at is not null)`;
/** Fewer copies run than its app and its workspace may have: a Version, or an app that is restored, may bring more keys back. */
export const roomSql = sql<boolean>`((select count(*) from workspace_app_listeners h
    where h.app_id = workspace_app_listeners.app_id and h.holder is not null) < ${APP_LISTENER_KEYS}
  and (select count(*) from workspace_app_listeners h
    where h.org_id = workspace_app_listeners.org_id and h.holder is not null) < ${APP_LISTENER_ORG_KEYS})`;
/** A person lets it be kept running (ADR 0407 §2): in a test, what they let the app itself. */
export const approvedSql = sql<boolean>`exists (select 1 from workspace_app_listener_reach r
  where r.name = workspace_app_listeners.name and r.app_id = coalesce(
    (select a.test_of from workspace_apps a where a.id = workspace_app_listeners.app_id), workspace_app_listeners.app_id))`;
