/**
 * The connections Workspace apps' statements run on (ADR 0404 §6): a pool of their own, signed in with a role that may
 * only call apps' functions, so that nothing a statement leaves on a session meets a query of the server's. What runs on
 * one is the engine's to say (`packages/engine/src/workspace-apps/database`).
 */
import postgres from "postgres";
import { APP_SQL_AT_ONCE, APP_SQL_CONNECTION_CALLS, APP_SQL_KEPT_FREE, APP_SQL_WAIT_MS } from "./app-guards";

export interface AppTripLimits {
  statementMs: number;
  lockMs: number;
  /** The whole trip: PostgreSQL ends the session at it. */
  tripMs: number;
}

export interface AppTrip {
  /** Whose trip it is, for its turn. */
  app: string;
  /** In a transaction that may only read. */
  readOnly: boolean;
  limits: AppTripLimits;
  /** Whoever asked is gone: it leaves the line, and what it did so far is taken back. */
  signal?: AbortSignal;
}

/** One statement of the server's own on a trip, its rows as lists. */
export type AppTripQuery = (text: string, params?: (string | number | null)[]) => Promise<unknown[][]>;

/**
 * `timed_out`: at a limit of its own, for a lock, or for a connection. `sql`: PostgreSQL refused the statement, in
 * `state` and a message about the statement alone. `no_room`: the statement filled the room PostgreSQL sorts and gathers
 * in. `unreachable`: any other error, of the server and not of the statement; its message, as `no_room`'s, may name
 * files, roles and databases, and is for the server's log.
 */
export class AppDatabaseError extends Error {
  constructor(
    readonly kind: "timed_out" | "sql" | "no_room" | "unreachable",
    message: string,
    readonly state: string | null = null,
    /** The connection was lost while the trip was being kept: nobody knows whether it was. */
    readonly unsure = false,
  ) {
    super(message);
    this.name = "AppDatabaseError";
  }
}

/**
 * Whether a session stays a caller's own. `pooler`: another caller is let in before the session is cleaned up, as
 * through a pooler in transaction mode. `pooler_small`: three callers at once got no answer.
 */
export type AppSessions = "kept" | "pooler" | "pooler_small" | "unreachable";

export interface AppConnections {
  /** `work` in one transaction, kept when it ends and taken back when it throws. Its queries only inside it. */
  trip<T>(trip: AppTrip, work: (query: AppTripQuery) => Promise<T>): Promise<T>;
  sessions(): Promise<AppSessions>;
  close(): Promise<void>;
}

export interface AppConnectionsOptions {
  /** Where the database is. The user and the password in it are not used. */
  url: string;
  username: string;
  password: string;
  size: number;
  applicationName?: string;
  /** For tests: how long a trip waits for a connection. */
  waitMs?: number;
}

const CONNECT_S = 5;
const SESSIONS_MS = 5000;
/** A connection nobody used for so long is closed: a server whose apps rest holds none. */
const IDLE_S = 60;

/** A place in the pool, with the connection that stands in it once one was needed. */
interface Slot {
  session: Session | null;
  calls: number;
}

/**
 * One connection and never a second: the driver would open another by itself when the first ends, and a statement sent
 * then would run on it outside any transaction.
 */
class Session {
  ended = false;
  private readonly sql: postgres.Sql;

  constructor(options: AppConnectionsOptions) {
    this.sql = postgres(options.url, {
      username: options.username,
      password: options.password,
      max: 1,
      max_lifetime: null,
      idle_timeout: IDLE_S,
      connect_timeout: CONNECT_S,
      fetch_types: false,
      prepare: false,
      onnotice: () => {},
      onclose: () => this.end(),
      connection: { application_name: (options.applicationName ?? "agentes:apps").slice(0, 63) },
    });
  }

  async query(text: string, params?: (string | number | null)[]): Promise<unknown[][]> {
    if (this.ended) throw new AppDatabaseError("unreachable", "the connection has ended");
    try {
      // With no parameters the driver sends a text whole, which may then hold several statements.
      return (await (params ? this.sql.unsafe(text, params) : this.sql.unsafe(text)).values()) as unknown[][];
    } catch (error) {
      throw appDatabaseError(error);
    }
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    this.sql.end({ timeout: 0 }).catch(() => {});
  }
}

/**
 * By PostgreSQL's code: a cancel at the statement's limit, a wait on a lock, the transaction's own limit, and two that
 * waited on each other or changed the same rows.
 */
const TIMED_OUT = new Set(["57014", "55P03", "25P04", "40P01", "40001"]);

/**
 * The classes that say what is wrong with a statement, and so may be read by whoever wrote it. A class that isn't here
 * speaks of the server, of its functions or of the transaction it runs a statement in.
 *
 * 0A not supported, 10 XPath, 21 cardinality, 22 a value, 23 a constraint, 27 a row changed twice, 2B something depends
 * on it, 42 syntax and names, 44 a view's check, 54 PostgreSQL's fixed limits, AP the apps' own functions'.
 */
const OF_THE_STATEMENT = /^(0A|10|21|22|23|27|2B|42|44|54|AP)/;
/** And three codes: what can't run in a transaction, or in one that only reads, and an enum's value used too soon. */
const ALSO_OF_THE_STATEMENT = new Set(["25001", "25006", "55P04"]);

// Some codes are used for both. Which it is shows in the file of PostgreSQL's source the error comes from, sent with
// every error: the words may be in the server's language.
/** 55, an object in the wrong state: here a view that can't be written to, or a table a migration still uses. */
const STATEMENT_FILES = new Set(["rewriteHandler.c", "execMain.c", "tablecmds.c"]);
/** 54, a limit: here the whole server's transaction ids, or the transaction's commands. */
const SERVER_LIMIT_FILES = new Set(["varsup.c", "multixact.c", "xact.c"]);
/** 53, no room: here in the files or the shared memory a statement sorts and gathers in, or at `temp_file_limit`. */
const WORKING_ROOM = new Set([
  "53100 buffile.c",
  "53100 logtape.c",
  "53100 sharedtuplestore.c",
  "53100 dsm_impl.c",
  "53400 fd.c",
]);

function kindOf(state: string | null, file: string): AppDatabaseError["kind"] {
  if (!state) return "unreachable";
  if (TIMED_OUT.has(state)) return "timed_out";
  if (WORKING_ROOM.has(`${state} ${file}`)) return "no_room";
  if (state.startsWith("54") && SERVER_LIMIT_FILES.has(file)) return "unreachable";
  if (OF_THE_STATEMENT.test(state) || ALSO_OF_THE_STATEMENT.has(state)) return "sql";
  return state.startsWith("55") && STATEMENT_FILES.has(file) ? "sql" : "unreachable";
}

export function appDatabaseError(error: unknown): AppDatabaseError {
  const { code, message, file } = error as { code?: unknown; message?: unknown; file?: unknown };
  const state = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null;
  const words = typeof message === "string" ? message : String(error);
  return new AppDatabaseError(kindOf(state, String(file)), words, state);
}

interface Waiting {
  trip: AppTrip;
  take(slot: Slot): void;
  refuse(error: unknown): void;
}

export function createAppConnections(options: AppConnectionsOptions): AppConnections {
  const { size, waitMs = APP_SQL_WAIT_MS } = options;
  const free: Slot[] = Array.from({ length: size }, () => ({ session: null, calls: 0 }));
  /** In the order they came; an app's oldest stands for it. */
  const line: Waiting[] = [];
  const held = new Map<string, number>();
  const served = new Map<string, number>();
  let turns = 0;
  let closed = false;

  // The last ones free go to an app that holds none. A pool of a few has none to keep.
  const keptFree = Math.min(APP_SQL_KEPT_FREE, size - 1);
  const holds = (app: string) => held.get(app) ?? 0;
  const may = (app: string) => holds(app) < APP_SQL_AT_ONCE && (holds(app) === 0 || free.length > keptFree);

  /** Gives each free connection to the app that holds the fewest, then to the one served longest ago. */
  const serve = () => {
    while (free.length > 0) {
      const seen = new Set<string>();
      let next: Waiting | undefined;
      for (const waiting of line) {
        const { app } = waiting.trip;
        if (seen.has(app)) continue;
        seen.add(app);
        if (!may(app)) continue;
        const other = next?.trip.app;
        const before =
          other === undefined ||
          holds(app) < holds(other) ||
          (holds(app) === holds(other) && (served.get(app) ?? 0) < (served.get(other) ?? 0));
        if (before) next = waiting;
      }
      if (!next) return;
      const { app } = next.trip;
      line.splice(line.indexOf(next), 1);
      held.set(app, holds(app) + 1);
      served.set(app, ++turns);
      next.take(free.pop() as Slot);
    }
    // Nobody waits: who was served when says nothing any more.
    if (line.length === 0 && held.size === 0) served.clear();
  };

  const wait = async (trip: AppTrip): Promise<Slot> => {
    trip.signal?.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers<Slot>();
    const leave = (error: unknown) => {
      const at = line.indexOf(waiting);
      if (at < 0) return;
      line.splice(at, 1);
      reject(error);
    };
    const waiting: Waiting = { trip, take: resolve, refuse: leave };
    const timer = setTimeout(() => leave(new AppDatabaseError("timed_out", "no connection was free in time")), waitMs);
    const gone = () => leave(trip.signal?.reason);
    trip.signal?.addEventListener("abort", gone, { once: true });
    line.push(waiting);
    serve();
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      trip.signal?.removeEventListener("abort", gone);
    }
  };

  /** Whatever a statement left on the session goes before another app has it; one that can't be cleaned is closed. */
  const giveBack = async (slot: Slot, app: string) => {
    try {
      if (slot.session && !slot.session.ended) {
        await slot.session.query("rollback");
        await slot.session.query("discard all");
        // A new one alone gives back the memory a session grew by.
        if (++slot.calls >= APP_SQL_CONNECTION_CALLS) slot.session.end();
      }
    } catch {
      slot.session?.end();
    }
    if (closed || slot.session?.ended) {
      slot.session?.end();
      slot.session = null;
      slot.calls = 0;
    }
    if (holds(app) > 1) held.set(app, holds(app) - 1);
    else held.delete(app);
    free.push(slot);
    serve();
  };

  return {
    async trip(trip, work) {
      if (closed) throw new AppDatabaseError("unreachable", "the server is stopping");
      const slot = await wait(trip);
      const { statementMs, lockMs, tripMs } = trip.limits;
      let started = Number.POSITIVE_INFINITY;
      /** At its limit PostgreSQL ends the session, and the driver may say only that it ended. */
      const told = (error: unknown, unsure = false) => {
        if (!(error instanceof AppDatabaseError) || error.kind !== "unreachable") return error;
        if (performance.now() - started >= tripMs - 50)
          return new AppDatabaseError("timed_out", "the trip took too long", "25P04", unsure);
        return new AppDatabaseError("unreachable", error.message, error.state, unsure);
      };
      try {
        if (!slot.session || slot.session.ended) {
          slot.session = new Session(options);
          slot.calls = 0;
        }
        const { session } = slot;
        // Set outside the function a statement runs in, where the statement can't lift them.
        await session.query(
          `begin${trip.readOnly ? " read only" : ""}; set local statement_timeout = ${statementMs}; set local lock_timeout = ${lockMs}; set local transaction_timeout = ${tripMs}`,
        );
        started = performance.now();
        const result = await work((text, params) =>
          session.query(text, params).catch((error) => {
            throw told(error);
          }),
        );
        trip.signal?.throwIfAborted();
        await session.query("commit").catch((error) => {
          throw told(error, true);
        });
        return result;
      } finally {
        void giveBack(slot, trip.app);
      }
    },

    async sessions() {
      const sessions = Array.from({ length: 3 }, () => new Session(options));
      const ask = async (): Promise<AppSessions> => {
        const backends: unknown[][] = sessions.map(() => []);
        for (let round = 0; round < 3; round++)
          // In turn, with all three open: a pooler with nothing else to do gives each the same connection.
          for (const [i, session] of sessions.entries())
            backends[i]?.push((await session.query("select pg_backend_pid()"))[0]?.[0]);
        const own = backends.every((seen) => new Set(seen).size === 1);
        return own && new Set(backends.map((seen) => seen[0])).size === sessions.length ? "kept" : "pooler";
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<AppSessions>((resolve) => {
        timer = setTimeout(() => resolve("pooler_small"), SESSIONS_MS);
      });
      try {
        return await Promise.race([ask().catch((): AppSessions => "unreachable"), late]);
      } finally {
        clearTimeout(timer);
        for (const session of sessions) session.end();
      }
    },

    async close() {
      closed = true;
      for (const waiting of [...line]) waiting.refuse(new AppDatabaseError("unreachable", "the server is stopping"));
      for (const slot of free) slot.session?.end();
    },
  };
}
