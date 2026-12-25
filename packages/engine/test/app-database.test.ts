/** An app's own database (ADR 0404) on PGlite. What a real server adds is in `app-database/postgres.test.ts`. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { type AppProgram, AppRefusal, appDatabaseError } from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { sent } from "@agenteschat/app/sql";
import { eq, rowsOf, schema, sql } from "@agenteschat/db";
import {
  type AppDatabases,
  accountsAsked,
  answerApp,
  createAppDatabases,
  purgeWorkspace,
  removeWorkspaceApp,
  requestReset,
  resetWorkspace,
  storedBytes,
} from "../src/index";
import { ORDINARY } from "./app-database/ordinary";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
let databases: AppDatabases;
const serve = () =>
  createAppDatabases({
    db: f.db,
    connections: createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>),
    login: null,
  });
beforeEach(async () => {
  f = await setup();
  databases = serve();
  expect(await databases.start()).toEqual({ state: "on" });
});
afterEach(() => f.close());

async function appOf(handle: string) {
  const [app] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle, name: handle, ownerUserId: f.owner.id })
    .returning({ id: schema.workspaceApps.id, orgId: schema.workspaceApps.orgId });
  return app as { id: string; orgId: string };
}
type App = Awaited<ReturnType<typeof appOf>>;

const run = async (app: App, statements: [string, ...(string | null)[]][], readOnly = false) =>
  JSON.parse(
    await databases.run(
      app,
      statements.map(([text, ...values]) => ({ text, values })),
      { readOnly },
    ),
  );
/** The refusal an app's code would meet. */
const refused = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error) => (error instanceof AppRefusal ? error.failure : Promise.reject(error)),
  );

describe("an app's statements", () => {
  test("make, write and read tables that are its alone", async () => {
    const [orders, contacts] = [await appOf("orders"), await appOf("contacts")];
    await databases.changeTables(orders, ["create table items (id int primary key, name text)"]);
    await databases.changeTables(contacts, ["create table items (id int primary key)"]);
    expect(await run(orders, [["insert into items values (1, $1), (2, null)", "Bolt; drop table items"]])).toEqual([
      { count: 2 },
    ]);
    expect(await run(orders, [["select * from items order by id"]], true)).toEqual([
      {
        types: ["integer", "text"],
        names: ["id", "name"],
        rows: [
          ["1", "Bolt; drop table items"],
          ["2", null],
        ],
        count: 2,
      },
    ]);
    expect((await run(contacts, [["select * from items"]]))[0].count).toBe(0);
  });

  test("are read, written and shaped by everything on the list", async () => {
    const app = await appOf("crm");
    const [database] = await f.db.select({ id: schema.workspaceAppDatabases.id }).from(schema.workspaceAppDatabases);
    expect(database).toBeUndefined();
    await run(app, [["select 1 as one"]]);
    const [made] = await f.db.select({ id: schema.workspaceAppDatabases.id }).from(schema.workspaceAppDatabases);
    const own = `app_${made?.id.replaceAll("-", "")}`;
    const failed: unknown[] = [];
    for (const [mode, text, values = []] of ORDINARY) {
      const statement = text.replaceAll("{own}", own);
      const failure = await refused(
        mode === "migration"
          ? databases.changeTables(app, [statement])
          : databases.run(app, [{ text: statement, values: values.map(sent) }], { readOnly: mode === "read" }),
      );
      // One with several columns it left unnamed ran, and answers no rows an object could hold.
      if (failure && failure.code !== "ambiguous_columns") failed.push([statement, failure]);
    }
    expect(failed).toEqual([]);
  });
});

describe("an error of PostgreSQL's", () => {
  const refusedWith = async (error: { code: string; message: string; file?: string }, readOnly = false) => {
    const app = await appOf("crm");
    await run(app, [["select 1 as one"]]);
    const real = createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>);
    const logged: unknown[] = [];
    const log = { info: () => {}, warn: (...line: unknown[]) => void logged.push(line), error: () => {} };
    databases = createAppDatabases({
      db: f.db,
      connections: {
        ...real,
        trip: (trip, work) =>
          real.trip(trip, (query) =>
            work((text, params) => (params ? Promise.reject(appDatabaseError(error)) : query(text, params))),
          ),
      },
      login: null,
      log,
    });
    await databases.start();
    const failure = await refused(run(app, [["select 1 as one"]], readOnly));
    return { failure, logged: JSON.stringify(logged) };
  };

  /** One of each class that says what is wrong with the statement: its words are the author's to read. */
  const STATEMENT: [string, string, string?][] = [
    ["0A000", "FOR UPDATE is not allowed with DISTINCT clause"],
    ["10608", "invalid XPath expression"],
    ["21000", "more than one row returned by a subquery used as an expression"],
    ["22012", "division by zero"],
    ["23505", 'duplicate key value violates unique constraint "t_pkey"'],
    ["25001", "CREATE INDEX CONCURRENTLY cannot run inside a transaction block"],
    ["27000", "tuple to be updated was already modified by an operation triggered by the current command"],
    ["2BP01", "cannot drop table t because other objects depend on it"],
    ["42703", 'column "no_such" does not exist'],
    ["44000", 'new row violates check option for view "v"'],
    ["54000", 'index row size 2832 exceeds btree version 4 maximum 2704 for index "t_v"', "nbtutils.c"],
    ["54001", "stack depth limit exceeded", "stack_depth.c"],
    ["54011", "target lists can have at most 1664 entries", "parse_target.c"],
    ["55000", 'cannot insert into view "v"', "rewriteHandler.c"],
    ["55006", 'cannot ALTER TABLE "t" because it has pending trigger events', "tablecmds.c"],
    ["55P04", 'unsafe use of new value "glad" of enum type "mood"', "enum.c"],
  ];
  test.each(STATEMENT)("%s says what is wrong with the statement: %s", async (code, message, file) => {
    const { failure, logged } = await refusedWith({ code, message, file });
    expect(failure).toEqual({ code: "sql_error", what: message, reason: code, retryable: false });
    expect(logged).toBe("[]");
  });

  /** One of each class that speaks of the server, of its own functions or of its trip: only its log says what it was. */
  const SERVER: [string, string, string?][] = [
    ["01000", "a warning"],
    ["02000", "no data"],
    ["03000", "SQL statement not yet complete"],
    ["08006", "could not receive data from client: Connection reset by peer"],
    ["09000", "triggered action exception"],
    ["0B000", "invalid transaction initiation"],
    ["0F000", "locator exception"],
    ["0LP01", 'role "app_owner" cannot grant'],
    ["0P000", 'role "app_owner" is a member of role "app_1"'],
    ["0Z002", "GET STACKED DIAGNOSTICS cannot be used outside an exception handler"],
    ["20000", "case not found"],
    ["24000", 'cursor "<unnamed portal 1>" already in use'],
    ["25006", "cannot execute INSERT during recovery"],
    ["25P02", "current transaction is aborted, commands ignored until end of transaction block"],
    ["25P03", "terminating connection due to idle-in-transaction timeout"],
    ["26000", 'prepared statement "~q" does not exist'],
    ["28P01", 'password authentication failed for user "agentes_apps_1"'],
    ["2D000", "invalid transaction termination"],
    ["2F005", "control reached end of function without RETURN"],
    ["34000", 'cursor "c" does not exist'],
    ["38000", "external routine exception"],
    ["39P01", "trigger protocol violated"],
    ["3B001", 'savepoint "s" does not exist'],
    ["3D000", 'database "agentes" does not exist'],
    ["3F000", 'schema "app_1" does not exist'],
    ["40003", "statement completion unknown"],
    ["53000", "insufficient resources"],
    ["53100", 'could not extend file "base/16384/17001": No space left on device', "md.c"],
    ["53200", "out of memory"],
    ["53200", "out of shared memory", "dynahash.c"],
    ["53300", "remaining connection slots are reserved for roles with the SUPERUSER attribute"],
    ["53400", "all replication slots are in use", "slot.c"],
    ["54000", 'database is not accepting commands that assign new transaction IDs in database "agentes"', "varsup.c"],
    ["55000", "recovery is in progress", "xlogfuncs.c"],
    ["55006", 'database "agentes" is being accessed by other users', "dbcommands.c"],
    ["55P02", 'parameter "shared_buffers" cannot be changed without restarting the server'],
    ["57000", "operator intervention"],
    ["57P01", "terminating connection due to administrator command"],
    ["58030", 'could not read blocks 0..0 in file "base/16384/17001": Input/output error'],
    ["58P01", 'could not open file "base/16384/17001": No such file or directory'],
    ["F0000", 'configuration file "/etc/postgresql/postgresql.conf" contains errors'],
    ["HV000", "foreign data wrapper error"],
    ["P0001", "raised by a function of the server's"],
    ["XX000", "could not open relation with OID 17001"],
    ["XX001", 'invalid page in block 3 of relation "base/16384/17001"'],
    ["XX002", 'index "t_pkey" contains unexpected zero page at block 3'],
    ["ZZ999", "a class PostgreSQL has yet to add"],
    ["EPIPE", "write EPIPE 10.0.0.3:5432"],
  ];
  test.each(SERVER)("%s is the server's to read: %s", async (code, message, file) => {
    const { failure, logged } = await refusedWith({ code, message, file });
    expect(failure).toEqual({ code: "unreachable", reason: "database", retryable: true });
    expect(logged).toContain(JSON.stringify(message));
  });

  test.each([
    ["25P04", "terminating connection due to transaction timeout"],
    ["40001", "could not serialize access due to concurrent update"],
    ["40P01", "deadlock detected"],
    ["55P03", "canceling statement due to lock timeout"],
    ["57014", "canceling statement due to statement timeout"],
  ])("%s ended at a limit of time or at others' locks: %s", async (code, message) => {
    expect((await refusedWith({ code, message })).failure).toEqual({ code: "timed_out", retryable: true });
  });

  test.each([
    ["53100", 'could not write to file "base/pgsql_tmp/pgsql_tmp137.7": No space left on device', "buffile.c"],
    ["53100", 'could not resize shared memory segment "/PostgreSQL.1" to 8 bytes: No space left', "dsm_impl.c"],
    ["53400", "temporary file size exceeds temp_file_limit (1024kB)", "fd.c"],
  ])("%s from the room a statement works in says what to do, and no path: %s", async (code, message, file) => {
    const { failure, logged } = await refusedWith({ code, message, file });
    expect(failure).toEqual({
      code: "sql_error",
      what: "it needs more room to sort or gather rows than the server has: ask for less, or for a part at a time",
      reason: code,
      retryable: false,
    });
    expect(logged).toContain(JSON.stringify(message));
  });

  test("a write refused as one in a read is the call's only where the call is a read", async () => {
    const error = { code: "25006", message: "cannot execute INSERT in a read-only transaction" };
    expect((await refusedWith(error, true)).failure).toEqual({ code: "read_only", retryable: false });
  });
});

describe("the code of an app", () => {
  const sandbox = createFakeAppSandbox();
  afterAll(() => sandbox.close());

  const INDEX = `import { defineApp, mutation, z } from "@agenteschat/app";
const input = z.object({});
const said = (e: any) => ({ name: e.name, code: e.code, what: e.what, reason: e.reason, retryable: e.retryable });
export default defineApp({ name: "Types", description: "Every type there and back", language: "en", tools: {
  back: mutation({ description: "Writes a row and reads it", input }, async ({ sql }) => {
    const at = new Date("2026-02-03T04:05:06.789Z");
    const given = ["9007199254740993", "0.10", 7, 1.5, true, at, new Uint8Array([0, 92, 255]), { a: [1, "é"] }, ["x,\\"y\\\\", null], [1n, 9007199254740993n], null];
    const { rows: [row], count } = await sql.exec<Record<string, any>>("insert into kinds values (" + given.map((_, i) => "$" + (i + 1)).join(", ") + ") returning *", ...given);
    return { count, row: { ...row, bytes: [...row!.bytes], isBytes: row!.bytes instanceof Uint8Array } };
  }),
  batches: mutation({ description: "Several at once", input }, async ({ sql }) => {
    const kept = await sql.batch([["insert into n values (1), (2)"], ["select count(*) as many from n where i < $1", 3]]);
    const lost = await sql.batch([["insert into n values (3)"], ["insert into n values (1)"]]).catch(said);
    return { kept, lost, left: (await sql.exec("select i from n order by i")).rows };
  }),
  wrong: mutation({ description: "What each mistake says", input }, async ({ sql }) => {
    const say = (query: string, ...params: unknown[]) => sql.exec(query, ...params).then(() => "ran", said);
    return [
      await say("select pg_sleep(1)"),
      await say("select no_such from n"),
      await say("select 1 as a, 2 as a"),
      await say("create table more (i int)"),
      await say("insert into n values ($1)", "ação — é um texto"),
      await say("delete from n"),
      await say("select repeat('x', 5000000)"),
      await say("select generate_series(1, 10001)"),
    ];
  }),
  outside: mutation({ description: "Anything else it fetches", input }, () => fetch("https://example.com/").then(() => "went", said)),
} });`;
  let program: AppProgram;
  let app: App;
  beforeAll(async () => {
    const files = [{ path: "index.ts", data: new TextEncoder().encode(INDEX) }];
    const answer = await sandbox.build({ orgId: "org", appId: "app-1", files });
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    program = answer.built.program;
  });
  beforeEach(async () => {
    app = await appOf("types");
    await databases.changeTables(app, [
      "create table kinds (long bigint, exact numeric, whole int, broken float8, yes boolean, at timestamptz, bytes bytea, doc jsonb, texts text[], longs bigint[], nothing text)",
      "create table n (i int primary key)",
    ]);
  });
  const call = async (name: string, readOnly = false) => {
    const answer = await sandbox.call({
      version: { id: `types-${app.id}`, appId: app.id, orgId: app.orgId },
      program: () => program,
      kind: "tool",
      name,
      input: {},
      caller: { via: "agent" },
      ask: answerApp({ appDatabases: databases }, app, {
        readOnly,
        called: { kind: "tool", name: "sql" },
        hosts: [],
        asksViews: false,
        places: [],
        makes: [],
        ...accountsAsked({ accounts: {} }, { via: "agent" }),
      }),
    });
    return answer.ok ? answer.value : answer;
  };

  test("reads back what it wrote, each value as its type", async () => {
    expect(await call("back")).toEqual({
      count: 1,
      row: {
        long: "9007199254740993",
        exact: "0.10",
        whole: 7,
        broken: 1.5,
        yes: true,
        at: "2026-02-03T04:05:06.789Z",
        bytes: [0, 92, 255],
        isBytes: true,
        doc: { a: [1, "é"] },
        texts: ['x,"y\\', null],
        longs: ["1", "9007199254740993"],
        nothing: null,
      },
    });
  });

  test("keeps all of a batch or none", async () => {
    expect(await call("batches")).toEqual({
      kept: [
        { rows: [], count: 2 },
        { rows: [{ many: "2" }], count: 1 },
      ],
      lost: {
        name: "PlatformError",
        code: "sql_error",
        what: 'statement 2: duplicate key value violates unique constraint "n_pkey"',
        reason: "23505",
        retryable: false,
      },
      left: [{ i: 1 }, { i: 2 }],
    });
  });

  test("hears by its code what was wrong with a statement", async () => {
    const said = (code: string, more = {}) => ({ name: "PlatformError", code, retryable: false, ...more });
    const type = 'invalid input syntax for type integer: "ação — é um texto"';
    expect(await call("wrong")).toEqual([
      said("sql_refused", { what: "the function pg_sleep()" }),
      said("sql_error", { what: 'column "no_such" does not exist', reason: "42703" }),
      said("ambiguous_columns", { what: "a" }),
      said("sql_refused", { what: "CREATE outside an App migration" }),
      said("sql_error", { what: type, reason: "22P02" }),
      "ran",
      said("answer_too_large", { reason: "bytes" }),
      said("answer_too_large", { reason: "rows" }),
    ]);
    // The same code, called as a read: what may change something is refused before it runs.
    expect((await call("wrong", true)) as unknown[]).toContainEqual(said("read_only"));
    expect(await call("batches", true)).toMatchObject({ ok: false, error: { code: "read_only" } });
  });

  test("reaches nothing else yet", async () => {
    expect(await call("outside")).toMatchObject({ code: "host_not_approved", what: "example.com" });
  });
});

describe("an app's database", () => {
  /** What the server's database holds of apps: their schemas, each with its app; the roles; the functions. */
  const held = async () => {
    const [row] = rowsOf<Record<string, unknown>>(
      await f.db.execute(sql`select
        (select json_agg(a.handle order by a.handle) from pg_namespace n
          left join workspace_app_databases d on n.nspname = 'app_' || replace(d.id::text, '-', '')
          left join workspace_apps a on a.id = d.app_id where n.nspname like 'app\\_%') as schemas,
        (select count(*)::int from pg_roles where rolname like 'app\\_%') as roles,
        (select count(*)::int from pg_proc where pronamespace = 'agentes_apps_run'::regnamespace
          and proname like 'app\\_%') as functions`),
    );
    return row;
  };
  const make = async (handle: string) => {
    const app = await appOf(handle);
    await databases.changeTables(app, ["create type size as enum ('s')", "create table t (i int primary key, s size)"]);
    return app;
  };

  test("belongs to a registered app, which owns nothing outside it", async () => {
    await make("orders");
    await make("crm");
    expect(await held()).toEqual({ schemas: ["crm", "orders"], roles: 2, functions: 4 });
    // What is owned by a role with the name of an app's schema, and stands in another.
    const outside = await f.db.execute(sql`
      select c.relname from pg_class c join pg_roles r on r.oid = c.relowner
      where r.rolname like 'app\\_%' and c.relnamespace::regnamespace::text <> r.rolname
        and c.relnamespace <> 'pg_toast'::regnamespace`);
    expect(rowsOf(outside)).toEqual([]);
    expect(await databases.check()).toEqual([]);
    // A schema nobody registered is found, and has every app stopped.
    await f.db.execute(sql.raw(`create schema app_${"0".repeat(32)}`));
    expect(await databases.check()).toMatchObject([{ id: null }]);
    expect(databases.status()).toEqual({ state: "off", reason: "unsafe" });
  });

  test("goes with the app, and with a workspace that starts over or is deleted", async () => {
    const orders = await make("orders");
    await make("crm");
    const { db, pubsub, artifactDeps } = f;
    const blobs = artifactDeps.blobs as NonNullable<typeof artifactDeps.blobs>;
    await removeWorkspaceApp({ db }, orders);
    expect(await held()).toEqual({ schemas: ["crm"], roles: 1, functions: 2 });
    await requestReset(db, f.owner.id, f.org.id);
    expect(await resetWorkspace({ db, pubsub, artifacts: artifactDeps, blobs }, f.org.id)).toBe(true);
    expect(await held()).toEqual({ schemas: null, roles: 0, functions: 0 });

    await make("again");
    const day = 24 * 3600_000;
    await db
      .update(schema.organizations)
      .set({ deletionRequestedAt: new Date(Date.now() - 8 * day), deletionDueAt: new Date(Date.now() - day) })
      .where(eq(schema.organizations.id, f.org.id));
    expect(await purgeWorkspace({ db }, f.org.id)).toBe(true);
    expect(await held()).toEqual({ schemas: null, roles: 0, functions: 0 });
  });

  test("counts in the workspace's storage, and takes no more once it is full", async () => {
    const app = await make("orders");
    const before = await storedBytes(f.db, f.org.id);
    await run(app, [["insert into t select i, 's' from generate_series(1, 5000) i"]]);
    await databases.check();
    const after = await storedBytes(f.db, f.org.id);
    expect(after.platformBytes - before.platformBytes).toBeGreaterThan(100_000);
    expect(after.ownBucketBytes).toBe(0);

    const full = async (limits: { workspace: number | null; app: number }) => {
      await f.db.update(schema.organizations).set({ limitStorageBytes: limits.workspace });
      await f.db.update(schema.workspaceAppDatabases).set({ bytes: limits.app });
      // As another process would, which has nothing of them in mind.
      databases = serve();
      await databases.start();
      await f.db.update(schema.workspaceAppDatabases).set({ bytes: limits.app });
      const grown = await refused(run(app, [["insert into t values (0)"]]));
      // Reads and deletes go on, or it could never be emptied.
      expect(await run(app, [["delete from t where i = 0"], ["select 1 as one"]])).toHaveLength(2);
      return grown;
    };
    const store = { code: "store_full", retryable: false };
    expect(await full({ workspace: 1000, app: 5000 })).toEqual({ ...store, what: "workspace" });
    expect(await full({ workspace: null, app: 5 * 1024 ** 3 })).toEqual({ ...store, what: "app" });
    expect(await full({ workspace: null, app: 5000 })).toBeNull();
  });
});
