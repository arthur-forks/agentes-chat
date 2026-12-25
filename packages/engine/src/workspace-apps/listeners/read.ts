/** An app's Listeners as whoever looks after the app reads them (ADR 0407 §10). */
import {
  APP_LISTENER_ENDINGS_SHOWN,
  APP_LISTENER_KEYS,
  APP_LISTENER_LOGS_SHOWN,
  type AppLogLine,
} from "@agenteschat/adapters";
import { and, asc, type Database, desc, eq, lt, type SQL, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { type AppFailureShown, activityReader, failureShown } from "../activity/reader";
import { linesBuiltAs } from "../in-source";
import { type AppState, stateColumns, stateOf } from "../standing";
import { type AskingListener, noListener } from "./decide";
import { type AppListenerEnd, approvedSql, endings, type ListenerRow, listeners, logs, workspaceApps } from "./state";

/** How a key stands. `waiting`: its copy ended, and another starts after a while. `paused`: with its app. */
export const APP_LISTENER_STATES = ["running", "starting", "waiting", "stopped", "halted", "paused"] as const;
export type AppListenerState = (typeof APP_LISTENER_STATES)[number];

/** One key, as the list has it. */
export interface AppListenerLine {
  id: string;
  listener: string;
  /** Null: it has none. */
  key: string | null;
  state: AppListenerState;
  since: Date;
  /** When its next copy starts, while it waits. */
  nextAt: Date | null;
  /** Who stopped it. `approval`: nobody lets it keep running any more. */
  stoppedBy: "person" | "app" | "approval" | null;
  /** Why the app's code stopped it, as it says. Null too for a reader outside its audience. */
  stopReason: string | null;
  haltedFor: ListenerRow["haltedFor"];
  /** How many copies of the last 24 hours ended with nobody stopping them. */
  restarts: number;
  last: { at: Date; reason: AppListenerEnd } | null;
  /** The copy's own line. Null too for a reader outside its audience. */
  status: string | null;
}

interface Found {
  row: ListenerRow;
  approved: boolean;
  restarts: number;
  lastAt: Date | null;
  lastFor: string | null;
}

/** Which of its states it is in, by the first that holds. */
function stateOfKey({ row, approved }: Found, app: AppState): AppListenerState {
  if (row.stoppedAt) return "stopped";
  if (row.haltedAt) return "halted";
  if (!approved) return "stopped";
  if (app.state !== "live") return "paused";
  if (row.holder) return row.upAt ? "running" : "starting";
  return row.startsFor === "ended" || row.startsFor === "killed" ? "waiting" : "starting";
}

function lineOf(found: Found, app: AppState, readsAll: boolean): AppListenerLine {
  const { row, restarts, lastAt, lastFor } = found;
  const state = stateOfKey(found, app);
  const since: Record<AppListenerState, Date | null> = {
    running: row.upAt,
    starting: row.claimedAt ?? row.dueAt,
    waiting: lastAt,
    stopped: row.stoppedAt ?? lastAt,
    halted: row.haltedAt,
    paused: lastAt,
  };
  return {
    ...{ id: row.id, listener: row.name, key: row.key || null, state, since: since[state] ?? row.createdAt },
    nextAt: state === "waiting" ? row.dueAt : null,
    stoppedBy: state === "stopped" ? (row.stoppedBy ?? "approval") : null,
    stopReason: readsAll ? row.stopReason : null,
    haltedFor: state === "halted" ? row.haltedFor : null,
    restarts,
    last: lastAt && lastFor ? { at: lastAt, reason: lastFor as AppListenerEnd } : null,
    status: readsAll && state === "running" ? row.status : null,
  };
}

const keysWhere = async (db: Database, which: SQL | undefined): Promise<Found[]> => {
  const last = (what: SQL) => sql`(select ${what} from workspace_app_listener_endings e
    where e.listener_id = workspace_app_listeners.id order by e.id desc limit 1)`;
  return (
    db
      .select({
        row: listeners,
        approved: approvedSql,
        restarts: sql<number>`(select count(*)::int from workspace_app_listener_endings e
        where e.listener_id = workspace_app_listeners.id and e.ended_at > now() - interval '1 day'
        and e.reason not in ('person', 'app'))`,
        lastAt: sql<Date | null>`${last(sql`e.ended_at`)}`.mapWith(endings.endedAt),
        lastFor: sql<string | null>`${last(sql`e.reason`)}`,
      })
      .from(listeners)
      .where(and(which, listeners.declared))
      // Those its app started, and as many of the ones that were stopped as there is room for.
      .orderBy(sql`${listeners.stoppedAt} is not null`, asc(listeners.name), asc(listeners.key))
      .limit(4 * APP_LISTENER_KEYS)
  );
};

/** What needs a look comes first. */
const ORDER: readonly AppListenerState[] = ["halted", "waiting", "starting", "running", "paused", "stopped"];
export async function listenersOfApp(
  db: Database,
  appId: string,
  { app, readsAll }: { app: AppState; readsAll: boolean },
): Promise<AppListenerLine[]> {
  const found = await keysWhere(db, eq(listeners.appId, appId));
  return found.map((one) => lineOf(one, app, readsAll)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}

export interface AppListenerPage extends AppListenerLine {
  app: { id: string; handle: string; name: string };
  /** False: the reader isn't in the app's audience, and what its code said is left out. */
  readsAll: boolean;
  standing: AppState;
  /** Keys that Halted with it, as the app's process kept being killed: a start of one starts them all. */
  together: number;
}

async function readable(db: Database, asking: AskingListener) {
  const reader = await activityReader(db, asking);
  const [found] = UUID.test(asking.listener)
    ? await keysWhere(db, and(eq(listeners.appId, reader.app.id), eq(listeners.id, asking.listener)))
    : [];
  if (!found) throw noListener();
  return { ...reader, found };
}

export async function appListenerPage(db: Database, asking: AskingListener): Promise<AppListenerPage> {
  const { app, readsAll, found } = await readable(db, asking);
  const [standing] = await db.select(stateColumns()).from(workspaceApps).where(eq(workspaceApps.id, app.id));
  if (!standing) throw noListener();
  const state = stateOf(standing);
  return {
    ...lineOf(found, state, readsAll),
    app: { id: app.id, handle: app.handle, name: app.name },
    readsAll,
    standing: state,
    together: isForKills(found.row) ? await db.$count(listeners, haltedTogether(app.id)) : 0,
  };
}

/** The Halted keys of an app whose process kept being killed. */
export const haltedTogether = (appId: string) =>
  and(eq(listeners.appId, appId), sql`${listeners.haltedFor} in ('memory', 'computing')`);
export const isForKills = ({ haltedFor }: Pick<ListenerRow, "haltedFor">) =>
  haltedFor === "memory" || haltedFor === "computing";

/** One copy that ended. */
export interface AppListenerEnding {
  id: string;
  startedAt: Date;
  endedAt: Date;
  reason: AppListenerEnd;
  /** Why its code stopped it, as it says. Null too for a reader outside its audience. */
  said: string | null;
  failure: AppFailureShown | null;
}

/** The newest first. `before`: the last one's id of the page before. */
export async function appListenerEndings(
  db: Database,
  asking: AskingListener,
  before?: string,
): Promise<{ endings: AppListenerEnding[]; next: string | null }> {
  const { found, readsAll } = await readable(db, asking);
  const rows = await db
    .select()
    .from(endings)
    .where(and(eq(endings.listenerId, found.row.id), before && UUID.test(before) ? lt(endings.id, before) : undefined))
    .orderBy(desc(endings.id))
    .limit(APP_LISTENER_ENDINGS_SHOWN + 1);
  const page = rows.slice(0, APP_LISTENER_ENDINGS_SHOWN);
  return {
    endings: page.map(({ id, startedAt, endedAt, reason, said, error }) => ({
      ...{ id, startedAt, endedAt, reason: reason as AppListenerEnd, said: readsAll ? said : null },
      failure: error && failureShown(error, readsAll),
    })),
    next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null,
  };
}

/** Its log lines, the newest last. Null: for the reader to be let in first. */
export async function appListenerLog(
  db: Database,
  asking: AskingListener,
  before?: string,
): Promise<{ lines: { level: AppLogLine["level"]; text: string; at: Date }[] | null; next: string | null }> {
  const { found, readsAll } = await readable(db, asking);
  if (!readsAll) return { lines: null, next: null };
  const rows = await db
    .select({ id: logs.id, versionId: logs.versionId, lines: logs.lines })
    .from(logs)
    .where(and(eq(logs.listenerId, found.row.id), before && UUID.test(before) ? lt(logs.id, before) : undefined))
    .orderBy(desc(logs.id))
    .limit(APP_LISTENER_LOGS_SHOWN + 1);
  const page = rows.slice(0, APP_LISTENER_LOGS_SHOWN);
  return {
    lines: page.reverse().flatMap((row) => linesBuiltAs(row).map((line) => ({ ...line, at: new Date(line.at) }))),
    next: rows.length > page.length ? (page.at(0)?.id ?? null) : null,
  };
}
