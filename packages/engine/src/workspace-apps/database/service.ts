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
  APP_TEST_DATABASE_BYTES,
  type AppConnections,
  AppDatabaseError,
  type AppFailure,
  AppRefusal,
  type AppTripLimits,
  type AppTripQuery,
  type BlobStoreResolver,
  type PubSub,
} from "@agenteschat/adapters";
import { and, type Database, eq, isNotNull, rowsOf, schema, sql } from "@agenteschat/db";
import { ConflictError } from "../../errors";
import { assertStorageRoom } from "../../limits";
import { checkFilesOfAll } from "../files";
import { type AppMigration, markOf, numberOf, settleShapes, TAKE_CHANGE_LOCK, versionMigrations } from "../migrations";
import { notePauses } from "../standing";
import {
  away,
  countAnswer,
  countedIn,
  databaseRefusal,
  isOfServer,
  isOwnFault,
  NONE_COUNTED,
  notSafe,
  type Place,
  placed,
  refusal,
  rowsAnswer,
} from "./answers";
import { addChanges, createAppChanges, type TableChanges } from "./changes";
import { type Finding, findDrift, STAND_IN } from "./check";
import { type AppDatabaseRecord, type AppRef, appDatabaseOf, ensureAppDatabase, sweepAppDatabases } from "./records";
import {
  type AppsLogin,
  ASK_HOLDS_COPY,
  ASK_STILL,
  BackupRunning,
  createFunctionsSchema,
  dropStrayFunctions,
  FUNCTIONS_SCHEMA,
  lockShapes,
  namesOf,
  prepareServer,
  quoted,
  rebuildShape,
  schemaNameOf,
  TAKE_RECEIPT,
  takeBackupTurn,
} from "./shape";
import {
  type CheckedStatement,
  checkStatement,
  type KnownNames,
  LISTS,
  type StatementMode,
  splitStatements,
  type TableWrite,
} from "./statement";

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
  /** Where the other processes hear that an app's tables changed. Left out: they don't. */
  pubsub?: PubSub;
  /** Where the Versions' files are, once the server has it. Left out: applied migrations can't be read again. */
  blobs?: () => BlobStoreResolver;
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
   * Done once every write of the app's that `run` kept so far has its revision (`appRevision`), so that what was read
   * before it can be told from what wasn't. False: it couldn't be written down yet.
   */
  written(appId: string): Promise<boolean>;
  /** Something of the app's that no table holds changed, by names no table has: whatever read it is out of date. */
  changed(app: AppRef, names: readonly string[]): void;
  /** Makes and changes an app's tables, views, indexes and enums, all or none. Tests alone call it: apps `migrate`. */
  changeTables(app: AppRef, statements: string[]): Promise<void>;
  /** What of an app's migrations is refused before any runs, null if nothing is. Reads the app's enums and changes nothing. */
  checkMigrations(app: AppRef, migrations: readonly AppMigration[]): Promise<MigrationFailure | null>;
  /**
   * Runs App migrations in one transaction, all or none, which marks the app's schema as `versionId`'s: the one way an
   * app's tables are made and changed (ADR 0404 §7). While they run the app is updating (`isUpdating`). Null: they are
   * kept. `moved`: the schema's mark isn't `mark` any more, the app's live Version isn't `over` (null: it had none) or
   * its workspace may not work, and nothing ran.
   */
  migrate(
    app: AppRef,
    migrations: readonly AppMigration[],
    change: { mark: string | null; versionId: string; over: string | null; until?: number; signal?: AbortSignal },
  ): Promise<MigrationFailure | "moved" | null>;
  close(): Promise<void>;
}

/** What stopped a migration, and where in it, if it was one of its statements. */
export interface MigrationFailure {
  failure: AppFailure;
  file?: string;
  line?: number;
}

export interface AppStatementsCall<T> {
  /** Decided by what is called, never by the app's code. */
  readOnly: boolean;
  signal?: AbortSignal;
  whole?: (run: () => Promise<string>) => Promise<T>;
  /** Hears the tables and views the statements name to read, before they run. */
  reads?: (tables: string[]) => void;
  /**
   * Hears how many rows they changed in each table, once that is kept: null where nothing counted them. What a try before
   * wrote isn't told again.
   */
  wrote?: (changes: TableChanges) => void;
  /** A test's alone: how each would run, line by line, and nothing runs (ADR 0404 §3). */
  explain?: boolean;
  /** A try of a Step asks: what they write is kept once, whichever try gets there, and answers the same after. */
  once?: StepWrite;
}

/** Which write of which Step, for its receipt (ADR 0405 §2). */
export interface StepWrite {
  step: string;
  /** The try's own, which the server alone knows. */
  claim: string;
  what: string;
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

export function createAppDatabases({ db, connections, login, log, pubsub, blobs }: AppDatabasesOptions): AppDatabases {
  const role = login?.name ?? null;
  /** The database was put right as a restored one is, and the apps' files weren't looked at yet. */
  let restored = false;
  let status: AppDatabaseStatus = connections ? { state: "starting" } : { state: "off", reason: "built_in" };
  let postgres: Pick<KnownNames, "types" | "functions"> = { types: new Set(), functions: new Set() };
  const known = new Map<string, Known>();
  const changes = createAppChanges(db, pubsub, (appId, error) =>
    log?.warn("a change of an app's data couldn't be told yet", { appId, error: String(causeOf(error)) }),
  );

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
    // All that is wrong with one, for whoever puts it right.
    const wrong = new Map<string, string>();
    for (const found of [...findings].sort((a, b) => (a.wrong < b.wrong ? -1 : 1)))
      if (found.id) wrong.set(found.id, [wrong.get(found.id) ?? [], found.wrong].flat().join("; "));
    const records = await db
      .select({
        id: workspaceAppDatabases.id,
        appId: workspaceAppDatabases.appId,
        broken: workspaceAppDatabases.broken,
      })
      .from(workspaceAppDatabases);
    for (const { id, appId, broken } of records) {
      const now = wrong.get(id) ?? null;
      if (now === broken) continue;
      await db.transaction(async (tx) => {
        await tx
          .update(workspaceAppDatabases)
          .set({ broken: now, ...(now && broken ? {} : { brokenAt: now ? new Date() : null }) })
          .where(eq(workspaceAppDatabases.id, id));
        await notePauses(tx, eq(schema.workspaceApps.id, appId));
      });
      known.delete(appId);
      if (now)
        log?.error("an app's database isn't as the server made it: the app's calls are refused", {
          appId,
          schema: namesOf(id).schema,
          wrong: now,
        });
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
      const strays = await db.transaction(async (tx) => {
        await lockShapes(tx);
        if (login) await prepareServer(tx, login);
        else await createFunctionsSchema(tx, null);
        return dropStrayFunctions(tx);
      });
      if (strays.length > 0)
        log?.warn("functions the server has no use for were dropped from among the apps'", { functions: strays });
    } catch (error) {
      if (stateOf(error) !== "42501") throw error;
      return off("roles", String(causeOf(error)));
    }
    const swept = await sweepAppDatabases(db, (schema, error) =>
      log?.error("a database of an app that is gone can't be dropped", { schema, error: String(causeOf(error)) }),
    );
    if (swept > 0) log?.info("databases of apps that are gone were dropped", { databases: swept });

    let findings = await findDrift(db, role);
    const wrong = [...new Set(findings.flatMap(({ id }) => id ?? []))];
    let rebuilt = 0;
    if (wrong.length > 0) {
      const paused = await db
        .select({ id: workspaceAppDatabases.id })
        .from(workspaceAppDatabases)
        .where(isNotNull(workspaceAppDatabases.broken));
      const isPaused = (id: string) => paused.some((one) => one.id === id);
      // A restore brings no roles, and may leave everything the server's own.
      for (const id of wrong)
        try {
          const again = await db.transaction(async (tx) => {
            await lockShapes(tx);
            // A server that starts beside this one may have been here first, and serve the app by now.
            if ((await findDrift(tx, role, id)).length === 0) return false;
            await takeBackupTurn(tx);
            await rebuildShape(tx, namesOf(id), role);
            return true;
          });
          if (!again) continue;
          rebuilt++;
          if (!isPaused(id)) restored = true;
        } catch (error) {
          if (error instanceof BackupRunning) {
            // An app that is Paused for it already holds up no other.
            if (isPaused(id)) continue;
            throw error;
          }
          log?.error("an app's database can't be rebuilt", { id, error: String(causeOf(error)) });
        }
      findings = await findDrift(db, role);
      if (rebuilt > 0) log?.info("apps' databases were rebuilt", { databases: rebuilt, stillWrong: findings.length });
    }
    await readPostgres();
    await settleAll();
    findings.push(...(await lookAgain()));
    await mark(findings);
    // A restored database, whose files may have come from another backup, or from none.
    if (restored) await checkFilesOfAll(db);
    restored = false;
    const [all] = ofAll(findings);
    if (all) return off(all.open ? "open" : "unsafe", all.wrong);
    const sessions = await (connections as AppConnections).sessions();
    if (sessions !== "kept") return off(sessions);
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
      .catch((error) => {
        if (!(error instanceof BackupRunning)) return off("unreachable", String(causeOf(error)));
        // Asked again until the dump ends, as while apps are off.
        if (told !== "backup") log?.info("Workspace apps wait for a backup of the database to end");
        told = "backup";
        status = { state: "starting" };
        return status;
      })
      .finally(() => {
        starting = null;
      });
    return starting;
  };

  const check = async () => {
    await readPostgres();
    await settleAll();
    const findings = [...(await findDrift(db, role)), ...(await lookAgain())];
    await mark(findings);
    const [all] = ofAll(findings);
    if (all) off("unsafe", all.wrong);
    await measure();
    return findings;
  };

  let looking = false;
  /** One look for however many statements fail at once: a database that is being dropped fails each that still comes. */
  const lookInto = () => {
    if (looking) return;
    looking = true;
    void check()
      .catch(() => {})
      .finally(() => {
        looking = false;
      });
  };

  const databaseOf = async (app: AppRef): Promise<Known> => {
    if (status.state !== "on") throw away();
    const now = known.get(app.id);
    if (now && performance.now() - now.at < KNOWN_MS) return now;
    const record = (await appDatabaseOf(db, app)) ?? (await ensureAppDatabase(db, app, role));
    const fresh = { ...now, record, at: performance.now() };
    known.set(app.id, fresh);
    return fresh;
  };

  const enumsOf = async ({ record }: Pick<Known, "record">) =>
    new Set(rowsOf<{ name: string }>(await db.execute(sql.raw(enumsOwnedBy(record.id)))).map(({ name }) => name));

  const checked = async (
    database: Known,
    { text, values }: AskedStatement,
    mode: StatementMode,
    place: Place,
  ): Promise<CheckedStatement> => {
    const { schema: name } = namesOf(database.record.id);
    const known = (): KnownNames => ({ ...postgres, enums: database.enums ?? new Set() });
    let verdict = await checkStatement(text, values, { mode, schema: name, known: known() });
    if (!verdict.ok && verdict.type && !database.enums?.has(verdict.type)) {
      // An enum of the app's is made by a migration, on any process: read again once a name isn't known.
      database.enums = await enumsOf(database);
      if (database.enums.has(verdict.type))
        verdict = await checkStatement(text, values, { mode, schema: name, known: known() });
    }
    if (verdict.ok) return verdict;
    const { what, inRead } = verdict;
    throw inRead ? refusal("read_only") : refusal("sql_refused", { what: placed(what, place) });
  };

  /**
   * The statements of migrations as they will run, or the first that is refused. Nothing runs, so that a source is held
   * to the lists before anything of it is built: an enum a statement makes counts for the ones after it.
   */
  const readMigrations = async (
    record: AppDatabaseRecord | null,
    migrations: readonly AppMigration[],
  ): Promise<{ ok: true; steps: Step[] } | ({ ok: false } & MigrationFailure)> => {
    // No statement can know the name of a schema that is still to be made.
    const { schema: name } = namesOf(record?.id ?? STAND_IN);
    const enums = record ? await enumsOf({ record }) : new Set<string>();
    const steps: Step[] = [];
    for (const { file, text } of migrations) {
      const refuse = (what: string, line?: number) => ({
        ok: false as const,
        file,
        line,
        failure: refusal("sql_refused", { what: placed(what, ALONE) }).failure,
      });
      const split = await splitStatements(text);
      if (!split.ok) return refuse(`this text: ${split.what}`, split.line);
      if (split.statements.length === 0) return refuse("no statement in it");
      for (const { text, line } of split.statements) {
        const verdict = await checkStatement(text, [], {
          mode: "migration",
          schema: name,
          known: { ...postgres, enums },
        });
        if (!verdict.ok) return refuse(verdict.what, line);
        if (verdict.makes) enums.add(verdict.makes);
        steps.push({ file, line, statement: verdict });
      }
    }
    return { ok: true, steps };
  };

  /** Runs what changes an app's tables, within a trip, and refuses more of them than an app may have. */
  const changeWithin = async <T>(
    query: AppTripQuery,
    database: Known,
    statements: T[],
    run: (one: T) => Promise<unknown>,
  ) => {
    for (const one of statements) await run(one);
    const [counts = []] = await query(COUNTS, [namesOf(database.record.id).schema]);
    const [tables, indexes, columns] = counts.map(Number);
    const over =
      (tables ?? 0) > APP_TABLES
        ? `more than ${APP_TABLES} tables`
        : (indexes ?? 0) > APP_INDEXES
          ? `more than ${APP_INDEXES} indexes`
          : (columns ?? 0) > APP_COLUMNS && `a table of more than ${APP_COLUMNS} columns`;
    if (over) throw refusal("sql_refused", { what: over });
  };
  const MIGRATION_LIMITS = {
    statementMs: APP_MIGRATION_STATEMENT_MS,
    lockMs: APP_MIGRATION_LOCK_MS,
    tripMs: APP_MIGRATION_MS,
  };
  /** What a statement of a migration that answers rows may answer: nobody reads them. */
  const room = () => ({ rows: APP_SQL_ANSWER_ROWS, bytes: APP_SQL_ANSWER_BYTES });

  /**
   * The apps whose applied migrations no longer pass, as a name left a list since they were checked (ADR 0404 §5). A
   * Version whose files can't be read counts as one: without them its code doesn't run either.
   */
  const lookAgain = async (): Promise<Finding[]> => {
    const { id, orgId, shapeVersionId, checkedLists } = workspaceAppDatabases;
    const old = await db
      .select()
      .from(workspaceAppDatabases)
      .where(and(isNotNull(shapeVersionId), sql`${checkedLists} is distinct from ${LISTS}`))
      .orderBy(orgId, id);
    const findings: Finding[] = [];
    for (const record of old) {
      const version = { orgId: record.orgId, id: record.shapeVersionId as string };
      try {
        if (!blobs) throw new Error("the server has no storage for them");
        const read = await readMigrations(record, await versionMigrations({ db, blobs: blobs() }, version));
        if (read.ok) await db.update(workspaceAppDatabases).set({ checkedLists: LISTS }).where(eq(id, record.id));
        else
          findings.push({
            id: record.id,
            wrong: `its App migration ${read.file && numberOf(read.file)} no longer passes the server's lists`,
          });
      } catch (error) {
        findings.push({ id: record.id, wrong: `its App migrations can't be read: ${causeOf(error)}` });
      }
    }
    return findings;
  };
  /** Finishes what a server that ended in the middle left, so that what follows looks at the tables' own Version. */
  const settleAll = () =>
    settleShapes(db, (appId, error) =>
      log?.error("a Version whose App migrations were applied can't be made live", {
        appId,
        error: String(causeOf(error)),
      }),
    );

  /** Refuses what may grow an app's data past its own limit, or past its workspace's. */
  const requireRoom = async (app: AppRef, database: Known) => {
    if (database.record.bytes >= (app.test ? APP_TEST_DATABASE_BYTES : APP_DATABASE_BYTES))
      throw refusal("store_full", { what: "app" });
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
    if (isOwnFault(error)) lookInto();
    return databaseRefusal(error, place);
  };

  /** `kept`: what it did stands, or nobody knows whether it does. */
  const trip = async <T>(
    app: AppRef,
    limits: AppTripLimits,
    {
      readOnly,
      signal,
      turn = app.id,
      kept,
    }: { readOnly: boolean; signal?: AbortSignal; turn?: string; kept?: () => void },
    work: (query: AppTripQuery) => Promise<T>,
  ): Promise<T> => {
    try {
      const answer = await (connections as AppConnections).trip({ app: turn, readOnly, limits, signal }, work);
      kept?.();
      return answer;
    } catch (error) {
      if (error instanceof AppDatabaseError && error.unsure) kept?.();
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
      { readOnly, signal, whole = (run) => run() as Promise<T>, reads, wrote, once, explain }: AppStatementsCall<T>,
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
      if (explain && !app.test) throw refusal("sql_refused", { what: "EXPLAIN of an app's own data" });
      if (!explain && ready.some(({ grows }) => grows)) await requireRoom(app, database);
      reads?.(ready.flatMap((statement) => statement.reads));
      const limits = { statementMs: APP_SQL_STATEMENT_MS, lockMs: APP_SQL_LOCK_MS, tripMs: APP_SQL_TRIP_MS };
      const writes: TableWrite[] = [];
      const counts: TableChanges = {};
      const kept = () => {
        if (Object.keys(counts).length > 0) wrote?.(counts);
        if (writes.length > 0) changes.changed(app, { schemaName: namesOf(database.record.id).schema, writes });
      };
      const answer = await trip(app, limits, { readOnly, signal, kept }, (query) =>
        whole(async () => {
          if (app.copy) await query(ASK_HOLDS_COPY, [app.copy.id, String(app.copy.generation)]);
          // Reads change nothing, and a Step that runs again reads afresh.
          const write = once && ready.some((statement) => statement.writes.length > 0) ? once : null;
          const receipt = async (answer: string | null) =>
            write && (await query(TAKE_RECEIPT, [write.step, write.claim, write.what, answer]))[0]?.[0];
          const before = await receipt(null);
          if (typeof before === "string") {
            // The try that wrote it may have ended before anybody was told.
            writes.push(...ready.flatMap((statement) => statement.writes));
            return before;
          }
          if (explain) {
            const plan = `select * from ${FUNCTIONS_SCHEMA}.${quoted(namesOf(database.record.id).plan)}($1)`;
            const plans: string[][] = [];
            for (const { text } of ready) plans.push((await query(plan, [text])).map(([line]) => String(line)));
            return JSON.stringify(plans);
          }
          const left = { rows: APP_SQL_ANSWER_ROWS, bytes: APP_SQL_ANSWER_BYTES };
          const answers: string[] = [];
          for (const [at, statement] of ready.entries()) {
            const answer = await ask(query, database, statement, left, { at, of, readOnly });
            if (!(statement.counted && answer.endsWith(NONE_COUNTED))) {
              writes.push(...statement.writes);
              const rows = statement.counted ? countedIn(answer) : null;
              // An upsert's two are the same rows.
              for (const table of new Set(statement.writes.map(({ table }) => table)))
                addChanges(counts, { [table]: rows });
            }
            answers.push(answer);
          }
          const all = `[${answers.join(",")}]`;
          await receipt(all);
          return all;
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

    written: changes.written,
    changed: (app, names) => changes.changed(app, names),

    async changeTables(app, statements) {
      const database = await databaseOf(app);
      if (database.record.broken !== null) throw notSafe();
      const of = statements.length;
      const steps: { place: Place; statement: CheckedStatement }[] = [];
      for (const [at, text] of statements.entries()) {
        const place = { at, of, readOnly: false };
        const statement = await checked(database, { text, values: [] }, "migration", place);
        if (statement.makes) database.enums = new Set(database.enums).add(statement.makes);
        steps.push({ place, statement });
      }
      await requireRoom(app, database);
      const kept = () => changes.changed(app, null);
      await trip(app, MIGRATION_LIMITS, { readOnly: false, kept }, (query) =>
        changeWithin(query, database, steps, ({ place, statement }) => ask(query, database, statement, room(), place)),
      ).finally(() => known.delete(app.id));
    },

    async checkMigrations(app, migrations) {
      if (status.state !== "on") return { failure: away().failure };
      const record = await appDatabaseOf(db, app);
      if (record && record.broken !== null) return { failure: notSafe().failure };
      const read = await readMigrations(record, migrations);
      return read.ok ? null : read;
    },

    async migrate(app, migrations, { mark, versionId, over, until, signal }) {
      /** Where it is, for a failure to say. */
      const at: { file?: string; line?: number } = {};
      const waits: { for: "a turn" | "the lock" | null } = { for: "a turn" };
      try {
        const database = await databaseOf(app);
        if (database.record.broken !== null) throw notSafe();
        const read = await readMigrations(database.record, migrations);
        if (!read.ok) return read;
        // What only takes away runs where there is no room: it is how there is some again.
        if (read.steps.some(({ statement }) => statement.grows)) await requireRoom(app, database);
        const { schema: name, run } = namesOf(database.record.id);
        const tripMs = Math.min(APP_MIGRATION_MS, Math.max(1, Math.floor((until ?? Infinity) - performance.now())));
        // Everyone's migrations wait in one line, so that they never hold more connections than one app may.
        const turn = "migrations";
        const kept = () => changes.changed(app, null);
        await trip(app, { ...MIGRATION_LIMITS, tripMs }, { readOnly: false, signal, turn, kept }, async (query) => {
          waits.for = "the lock";
          await query(TAKE_CHANGE_LOCK, [app.id]);
          waits.for = null;
          // Another Version's went first: which of these are still to run has to be asked again.
          const [[now] = []] = await query("select pg_catalog.obj_description($1::regnamespace, 'pg_namespace')", [
            name,
          ]);
          const [[still] = []] = await query(ASK_STILL, [app.id, over]);
          if (now !== mark || still !== "yes") throw new Moved();
          const asApp = (statement: string) => query(`select ${FUNCTIONS_SCHEMA}.${quoted(run)}($1)`, [statement]);
          // What a table checks only as a transaction ends is checked as each file does: past it, nothing would say
          // which file it was. By name, so that every other constraint, and one still to be made, stays as it is.
          const endFile = async () => {
            at.line = undefined;
            const [[late] = []] = await query(CHECKED_LATE, [name]);
            if (!late) return;
            await asApp(`set constraints ${late} immediate`);
            await asApp(`set constraints ${late} deferred`);
          };
          await changeWithin(query, database, read.steps, async ({ file, line, statement }) => {
            if (at.file !== undefined && at.file !== file) await endFile();
            Object.assign(at, { file, line });
            await ask(query, database, statement, room(), ALONE);
          });
          await endFile();
          at.file = undefined;
          await asApp(`comment on schema ${quoted(name)} is '${markOf(versionId, LISTS)}'`);
        });
        void measure(database.record.id).catch(() => {});
        return null;
      } catch (error) {
        if (error instanceof Moved) return "moved";
        if (!(error instanceof AppRefusal)) throw error;
        const { failure } = error;
        if (waits.for && failure.code === "timed_out")
          return { failure: waits.for === "the lock" ? { code: "updating", retryable: true } : away().failure };
        return { failure, ...at };
      } finally {
        known.delete(app.id);
      }
    },

    async close() {
      await changes.close();
      await connections?.close();
    },
  };
}

/** One statement of a migration, checked, and where it stands. */
interface Step {
  file: string;
  line: number;
  statement: CheckedStatement;
}
/** A migration's failure says its file and line, and no place among other statements. */
const ALONE: Place = { at: 0, of: 1, readOnly: false };
/** The app isn't as whoever began to change its tables knew it. */
class Moved extends Error {}

const enumsOwnedBy = (id: string) => `select t.typname::text as name from pg_catalog.pg_type t
  join pg_catalog.pg_namespace n on n.oid = t.typnamespace where n.nspname = '${namesOf(id).schema}' and t.typtype = 'e'`;
/** The constraints of a schema that wait for a transaction's end, less a name that one which can't wait has too. */
const CHECKED_LATE = `select string_agg(format('%I.%I', n.nspname, c.conname), ', ') from (
    select connamespace, conname from pg_catalog.pg_constraint group by connamespace, conname
    having bool_or(condeferred) and bool_and(condeferrable)
  ) c join pg_catalog.pg_namespace n on n.oid = c.connamespace where n.nspname = $1`;
const COUNTS = `select count(*) filter (where c.relkind = 'r'), count(*) filter (where c.relkind = 'i'),
    coalesce(max((select count(*) from pg_catalog.pg_attribute a
      where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)) filter (where c.relkind = 'r'), 0)
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = $1`;

/** The driver's error, under the one Drizzle wraps it in. */
const causeOf = (error: unknown) => (error instanceof Error && error.cause) || error;
const stateOf = (error: unknown) => (causeOf(error) as { code?: string } | null)?.code;
