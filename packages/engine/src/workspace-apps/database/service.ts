/**
 * Every app's own database, as the server serves it (ADR 0404): whether this server can keep any, the statements apps
 * ask for, and the check that what holds them apart still stands.
 */
import {
  APP_COLUMNS,
  APP_DATABASE_BYTES,
  APP_DATABASE_READ_EVERY_MS,
  APP_INDEXES,
  APP_MIGRATION_LOCK_MS,
  APP_MIGRATION_MS,
  APP_MIGRATION_STATEMENT_MS,
  APP_SQL_ANSWER_BYTES,
  APP_SQL_ANSWER_ROWS,
  APP_SQL_BATCH,
  APP_SQL_BATCH_BYTES,
  APP_SQL_LOCK_MS,
  APP_SQL_STATEMENT_MS,
  APP_SQL_TRIP_MS,
  APP_TABLES,
  type AppConnections,
  AppDatabaseError,
  type AppTripLimits,
  type AppTripQuery,
} from "@agenteschat/adapters";
import { type Database, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { ConflictError } from "../../errors";
import { assertStorageRoom } from "../../limits";
import {
  countAnswer,
  databaseRefusal,
  isOfServer,
  isOwnFault,
  notSafe,
  type Place,
  placed,
  refusal,
  rowsAnswer,
} from "./answers";
import { type Finding, findDrift } from "./check";
import { type AppDatabaseRecord, type AppRef, appDatabaseOf, ensureAppDatabase, sweepAppDatabases } from "./records";
import {
  type AppsLogin,
  createFunctionsSchema,
  FUNCTIONS_SCHEMA,
  lockShapes,
  namesOf,
  prepareServer,
  quoted,
  rebuildShape,
  schemaNameOf,
} from "./shape";
import { type CheckedStatement, checkStatement, type KnownNames, type StatementMode } from "./statement";

const { workspaceAppDatabases } = schema;

/**
 * Why this server's database keeps no apps, for the people who run it. `roles`: its user may not make roles or schemas.
 * `open`: what is open to everyone there can't be closed. `pooler`: a pooler that keeps no session. `pooler_small`:
 * three callers at once got no connection. `unsafe`: the standing check found something changed.
 */
export const APP_DATABASE_REASONS = [
  "built_in",
  "version",
  "roles",
  "open",
  "pooler",
  "pooler_small",
  "unreachable",
  "unsafe",
] as const;
export type AppDatabaseReason = (typeof APP_DATABASE_REASONS)[number];
export type AppDatabaseStatus = { state: "on" } | { state: "starting" } | { state: "off"; reason: AppDatabaseReason };

/** A session's limits and a role's rights as apps need them came with it. */
const OLDEST_POSTGRES = 170_000;

/** One statement as an app's code asks for it: its values as PostgreSQL reads them, and null. */
export interface AskedStatement {
  text: string;
  values: (string | null)[];
}

export interface AppDatabasesOptions {
  db: Database;
  /** Null: a database built into the server, which has one session and no login role. */
  connections: AppConnections | null;
  /** The apps' login role. Null only in tests on PGlite. */
  login: AppsLogin | null;
  log?: { [level in "info" | "warn" | "error"]: (message: string, fields?: Record<string, unknown>) => void };
}

export interface AppDatabases {
  status(): AppDatabaseStatus;
  /**
   * Puts right what roles don't bring along in a restore, then looks whether apps can run. Until it ended once, and
   * again whenever it finds a reason why not, no statement runs. To be called again while `status` isn't `on`.
   */
  start(): Promise<AppDatabaseStatus>;
  /** The standing check, and every database's size read again. Never repairs: an app it finds a fault with stops. */
  check(): Promise<Finding[]>;
  /**
   * The statements of one call in one transaction, all or none, as JSON: a list with an answer for each. Throws the
   * `AppRefusal` the app's code meets. `whole` is handed the running of them once their turn has come, and what it
   * answers is what comes back once they are kept.
   */
  run<T = string>(app: AppRef, statements: AskedStatement[], call: AppStatementsCall<T>): Promise<T>;
  /**
   * Makes and changes an app's tables, views, indexes and enums, all or none: the one way to (ADR 0404 §7). It is what
   * running a Version's App migrations stands on.
   */
  changeTables(app: AppRef, statements: string[]): Promise<void>;
  close(): Promise<void>;
}

export interface AppStatementsCall<T> {
  /** Decided by what is called, never by the app's code. */
  readOnly: boolean;
  signal?: AbortSignal;
  whole?: (run: () => Promise<string>) => Promise<T>;
}

/** How long what is known of one app's database stands: another process may have found a fault with it. */
const KNOWN_MS = 5000;
interface Known {
  record: AppDatabaseRecord;
  at: number;
  enums?: ReadonlySet<string>;
  /** Whether the workspace's storage is full, as last asked. */
  full?: { yes: boolean; at: number };
}

export function createAppDatabases({ db, connections, login, log }: AppDatabasesOptions): AppDatabases {
  const role = login?.name ?? null;
  let status: AppDatabaseStatus = connections ? { state: "starting" } : { state: "off", reason: "built_in" };
  let postgres: Pick<KnownNames, "types" | "functions"> = { types: new Set(), functions: new Set() };
  const known = new Map<string, Known>();

  let told = "";
  /** What it is now, and once in the log that it changed: it is asked again and again while apps are off. */
  const become = (now: AppDatabaseStatus, because?: string) => {
    status = now;
    const reason = now.state === "off" ? now.reason : null;
    if (told === `${now.state} ${reason}`) return now;
    told = `${now.state} ${reason}`;
    if (reason) log?.error("Workspace apps are off: this server's database can't keep their data", { reason, because });
    else log?.info("Workspace apps keep their data in this server's database");
    return now;
  };
  const off = (reason: AppDatabaseReason, because?: string) => become({ state: "off", reason }, because);

  /** Marks the apps a check found a fault with, and the ones that pass again. */
  const mark = async (findings: Finding[]) => {
    const wrong = new Map(findings.flatMap(({ id, wrong }) => (id ? [[id, wrong] as const] : [])));
    const records = await db
      .select({
        id: workspaceAppDatabases.id,
        appId: workspaceAppDatabases.appId,
        broken: workspaceAppDatabases.broken,
      })
      .from(workspaceAppDatabases);
    for (const { id, appId, broken } of records) {
      const now = wrong.get(id) ?? null;
      if ((now === null) === (broken === null)) continue;
      await db
        .update(workspaceAppDatabases)
        .set({ broken: now, brokenAt: now ? new Date() : null })
        .where(eq(workspaceAppDatabases.id, id));
      known.delete(appId);
      if (now)
        log?.error("an app's database isn't as the server made it: the app's calls are refused", { appId, wrong: now });
      else log?.info("an app's database is as the server made it again", { appId });
    }
  };
  /** What concerns every app, and none may run with. */
  const ofAll = (findings: Finding[]) => findings.filter(({ id }) => id === null);

  /** By PostgreSQL's own ids: the server can't name an app's table. */
  const measure = async (id?: string) => {
    await db.execute(sql`
      update workspace_app_databases d set bytes = sizes.bytes, measured_at = now()
      from (
        select a.id, coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint as bytes
        from workspace_app_databases a
        left join pg_namespace n on n.nspname = ${schemaNameOf(sql`a.id`)}
        left join pg_class c on c.relnamespace = n.oid and c.relkind = 'r'
        ${id ? sql`where a.id = ${id}` : sql``}
        group by a.id
      ) sizes where sizes.id = d.id`);
  };

  /** The names PostgreSQL has of its own. Read again by every check: an extension may have added some. */
  const readPostgres = async () => {
    const rows = rowsOf<{ name: string; type: boolean }>(
      await db.execute(sql`
        select typname as name, true as type from pg_type where typnamespace = 'pg_catalog'::regnamespace
        union all
        select distinct proname, false from pg_proc where pronamespace = 'pg_catalog'::regnamespace
          and pronargs > 0 and (pronargs - pronargdefaults <= 1 or provariadic <> 0)`),
    );
    const namesWhere = (type: boolean) => new Set(rows.flatMap((row) => (row.type === type ? [row.name] : [])));
    postgres = { types: namesWhere(true), functions: namesWhere(false) };
  };

  const prepare = async (): Promise<AppDatabaseStatus> => {
    const [server] = rowsOf<{ version: number; roles: boolean; schemas: boolean }>(
      await db.execute(sql`
        select current_setting('server_version_num')::int as version, rolsuper or rolcreaterole as roles,
          has_database_privilege(current_database(), 'create') as schemas
        from pg_roles where rolname = current_user`),
    );
    if (!server || server.version < OLDEST_POSTGRES) return off("version");
    if (!server.roles || !server.schemas) return off("roles");
    try {
      await db.transaction(async (tx) => {
        await lockShapes(tx);
        if (login) await prepareServer(tx, login);
        else await createFunctionsSchema(tx, null);
      });
    } catch (error) {
      if (stateOf(error) !== "42501") throw error;
      return off("roles", String(causeOf(error)));
    }
    const swept = await sweepAppDatabases(db);
    if (swept > 0) log?.info("databases of apps that are gone were dropped", { databases: swept });

    let findings = await findDrift(db, role);
    const wrong = [...new Set(findings.flatMap(({ id }) => id ?? []))];
    if (wrong.length > 0) {
      // A restore brings no roles, and may leave everything the server's own.
      for (const id of wrong)
        await db
          .transaction(async (tx) => {
            await lockShapes(tx);
            await rebuildShape(tx, namesOf(id), role);
          })
          .catch((error) => log?.error("an app's database can't be rebuilt", { id, error: String(causeOf(error)) }));
      findings = await findDrift(db, role);
      log?.info("apps' databases were rebuilt", { databases: wrong.length, stillWrong: findings.length });
    }
    await mark(findings);
    const [all] = ofAll(findings);
    if (all) return off(all.open ? "open" : "unsafe", all.wrong);
    const sessions = await (connections as AppConnections).sessions();
    if (sessions !== "kept") return off(sessions);
    await readPostgres();
    await measure();
    await reportLockRoom();
    return become({ state: "on" });
  };

  /** A dump or a deletion locks every table it touches, and the room for locks is the whole server's (ADR 0404 §10). */
  const reportLockRoom = async () => {
    const [row] = rowsOf<{ tables: number; room: number }>(
      await db.execute(sql`
        select (select count(*)::int from pg_class where relkind in ('r', 'p')) as tables,
          current_setting('max_locks_per_transaction')::int * current_setting('max_connections')::int as room`),
    );
    if (row && row.tables > row.room / 2)
      log?.warn("the database's tables pass half of its room for locks: raise max_locks_per_transaction", { ...row });
  };

  let starting: Promise<AppDatabaseStatus> | null = null;
  const start = () => {
    if (!connections) return Promise.resolve(off("built_in"));
    starting ??= prepare()
      .catch((error) => off("unreachable", String(causeOf(error))))
      .finally(() => {
        starting = null;
      });
    return starting;
  };

  const check = async () => {
    const findings = await findDrift(db, role);
    await mark(findings);
    const [all] = ofAll(findings);
    if (all) off("unsafe", all.wrong);
    await readPostgres();
    await measure();
    return findings;
  };

  const databaseOf = async (app: AppRef): Promise<Known> => {
    if (status.state !== "on") throw refusal("unreachable", { reason: "database", retryable: true });
    const now = known.get(app.id);
    if (now && performance.now() - now.at < KNOWN_MS) return now;
    const record = (await appDatabaseOf(db, app)) ?? (await ensureAppDatabase(db, app, role));
    const fresh = { ...now, record, at: performance.now() };
    known.set(app.id, fresh);
    return fresh;
  };

  const enumsOf = async ({ record }: Known) =>
    new Set(rowsOf<{ name: string }>(await db.execute(sql.raw(enumsOwnedBy(record.id)))).map(({ name }) => name));
  /** Within a trip, which sees what it made itself, and holds a connection already. */
  const enumsWithin = async (query: AppTripQuery, { record }: Known) =>
    new Set((await query(enumsOwnedBy(record.id), [])).map(([name]) => String(name)));

  const checked = async (
    database: Known,
    { text, values }: AskedStatement,
    mode: StatementMode,
    place: Place,
    readEnums = enumsOf,
  ): Promise<CheckedStatement> => {
    const { schema: name } = namesOf(database.record.id);
    const known = (): KnownNames => ({ ...postgres, enums: database.enums ?? new Set() });
    let verdict = await checkStatement(text, values, { mode, schema: name, known: known() });
    if (!verdict.ok && verdict.type && !database.enums?.has(verdict.type)) {
      // An enum of the app's is made by a migration, on any process: read again once a name isn't known.
      database.enums = await readEnums(database);
      if (database.enums.has(verdict.type))
        verdict = await checkStatement(text, values, { mode, schema: name, known: known() });
    }
    if (verdict.ok) return verdict;
    const { what, inRead } = verdict;
    throw inRead ? refusal("read_only") : refusal("sql_refused", { what: placed(what, place) });
  };

  /** Refuses what may grow an app's data past its own limit, or past its workspace's. */
  const requireRoom = async (app: AppRef, database: Known) => {
    if (database.record.bytes >= APP_DATABASE_BYTES) throw refusal("store_full", { what: "app" });
    if (!database.full || performance.now() - database.full.at > KNOWN_MS) {
      const yes = await assertStorageRoom(db, app.orgId, 1, { daily: false }).then(
        () => false,
        (error) => {
          if (error instanceof ConflictError) return true;
          throw error;
        },
      );
      database.full = { yes, at: performance.now() };
    }
    if (database.full.yes) throw refusal("store_full", { what: "workspace" });
  };

  /** One checked statement through the app's own function. `left`: what the trip may still answer. */
  const ask = async (
    query: AppTripQuery,
    { record }: Known,
    { text, rows }: CheckedStatement,
    left: { rows: number; bytes: number },
    place: Place,
  ): Promise<string> => {
    const names = namesOf(record.id);
    try {
      if (!rows)
        return countAnswer((await query(`select ${FUNCTIONS_SCHEMA}.${quoted(names.run)}($1)`, [text]))[0]?.[0]);
      const lines = (
        await query(`select * from ${FUNCTIONS_SCHEMA}.${quoted(names.rows)}($1, $2, $3)`, [
          text,
          left.rows,
          left.bytes,
        ])
      ).map(([line]) => line as string);
      const answer = rowsAnswer(lines, place);
      left.rows -= Math.max(0, lines.length - 2);
      left.bytes = Math.max(0, left.bytes - Buffer.byteLength(answer));
      return answer;
    } catch (error) {
      throw error instanceof AppDatabaseError ? tell(error, place, record.appId) : error;
    }
  };

  /** What the app's code hears of it, and the log where that isn't all. */
  const tell = (error: AppDatabaseError, place: Place, appId: string) => {
    if (error.kind === "no_room" || isOfServer(error, place))
      log?.warn("an app's statement failed on the database's side", {
        appId,
        state: error.state,
        error: error.message,
      });
    // A fault of the server's own part is looked into at once.
    if (isOwnFault(error)) void check().catch(() => {});
    return databaseRefusal(error, place);
  };

  const trip = async <T>(
    app: AppRef,
    limits: AppTripLimits,
    { readOnly, signal }: { readOnly: boolean; signal?: AbortSignal },
    work: (query: AppTripQuery) => Promise<T>,
  ): Promise<T> => {
    try {
      return await (connections as AppConnections).trip({ app: app.id, readOnly, limits, signal }, work);
    } catch (error) {
      throw error instanceof AppDatabaseError ? tell(error, { at: 0, of: 1, readOnly }, app.id) : error;
    }
  };

  return {
    status: () => status,
    start,
    check,

    async run<T = string>(
      app: AppRef,
      statements: AskedStatement[],
      { readOnly, signal, whole = (run) => run() as Promise<T> }: AppStatementsCall<T>,
    ) {
      const of = statements.length;
      if (of > APP_SQL_BATCH)
        throw refusal("sql_refused", { what: `a batch of more than ${APP_SQL_BATCH} statements` });
      const database = await databaseOf(app);
      if (database.record.broken !== null) throw notSafe();
      const mode = readOnly ? "read" : "write";
      const ready: CheckedStatement[] = [];
      for (const [at, statement] of statements.entries())
        ready.push(await checked(database, statement, mode, { at, of, readOnly }));
      if (ready.reduce((sum, { text }) => sum + Buffer.byteLength(text), 0) > APP_SQL_BATCH_BYTES)
        throw refusal("sql_refused", { what: `a batch of more than ${APP_SQL_BATCH_BYTES / 1024 / 1024} MB` });
      if (ready.some(({ grows }) => grows)) await requireRoom(app, database);
      const limits = { statementMs: APP_SQL_STATEMENT_MS, lockMs: APP_SQL_LOCK_MS, tripMs: APP_SQL_TRIP_MS };
      const answer = await trip(app, limits, { readOnly, signal }, (query) =>
        whole(async () => {
          const left = { rows: APP_SQL_ANSWER_ROWS, bytes: APP_SQL_ANSWER_BYTES };
          const answers: string[] = [];
          for (const [at, statement] of ready.entries())
            answers.push(await ask(query, database, statement, left, { at, of, readOnly }));
          return `[${answers.join(",")}]`;
        }),
      );
      const read = database.record.measuredAt?.getTime() ?? 0;
      if (!readOnly && Date.now() - read > APP_DATABASE_READ_EVERY_MS) {
        // At once for this process, so that the next write doesn't read it too.
        database.record.measuredAt = new Date();
        void measure(database.record.id)
          .then(() => known.delete(app.id))
          .catch(() => {});
      }
      return answer;
    },

    async changeTables(app, statements) {
      const database = await databaseOf(app);
      if (database.record.broken !== null) throw notSafe();
      const of = statements.length;
      const limits = {
        statementMs: APP_MIGRATION_STATEMENT_MS,
        lockMs: APP_MIGRATION_LOCK_MS,
        tripMs: APP_MIGRATION_MS,
      };
      await requireRoom(app, database);
      await trip(app, limits, { readOnly: false }, async (query) => {
        for (const [at, text] of statements.entries()) {
          const place = { at, of, readOnly: false };
          const statement = await checked(database, { text, values: [] }, "migration", place, (its) =>
            enumsWithin(query, its),
          );
          await ask(query, database, statement, { rows: APP_SQL_ANSWER_ROWS, bytes: APP_SQL_ANSWER_BYTES }, place);
          // What a statement of it may name depends on the ones before, which nobody else sees yet.
          if (/\btype\b/i.test(text)) database.enums = await enumsWithin(query, database);
        }
        const [counts = []] = await query(COUNTS, [namesOf(database.record.id).schema]);
        const [tables, indexes, columns] = counts.map(Number);
        const over =
          (tables ?? 0) > APP_TABLES
            ? `more than ${APP_TABLES} tables`
            : (indexes ?? 0) > APP_INDEXES
              ? `more than ${APP_INDEXES} indexes`
              : (columns ?? 0) > APP_COLUMNS && `a table of more than ${APP_COLUMNS} columns`;
        if (over) throw refusal("sql_refused", { what: over });
      }).finally(() => {
        known.delete(app.id);
      });
    },

    async close() {
      await connections?.close();
    },
  };
}

const enumsOwnedBy = (id: string) => `select t.typname::text as name from pg_catalog.pg_type t
  join pg_catalog.pg_namespace n on n.oid = t.typnamespace where n.nspname = '${namesOf(id).schema}' and t.typtype = 'e'`;
const COUNTS = `select count(*) filter (where c.relkind = 'r'), count(*) filter (where c.relkind = 'i'),
    coalesce(max((select count(*) from pg_catalog.pg_attribute a
      where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)) filter (where c.relkind = 'r'), 0)
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = $1`;

/** The driver's error, under the one Drizzle wraps it in. */
const causeOf = (error: unknown) => (error instanceof Error && error.cause) || error;
const stateOf = (error: unknown) => (causeOf(error) as { code?: string } | null)?.code;
