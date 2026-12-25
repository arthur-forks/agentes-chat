/**
 * Apps' databases on a real PostgreSQL (ADR 0404): what PGlite, one session of a superuser's, can't show. Run by
 * `scripts/app-database-test.sh`, which starts the servers; skipped without them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  APP_UPDATING_WAIT_MS,
  type AppDatabaseError,
  AppRefusal,
  createAppConnections,
  createMemoryBlobStore,
  createMemoryPubSub,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { sent } from "@agenteschat/app/sql";
import { createDatabase, type Database, type DatabaseHandle, eq, schema } from "@agenteschat/db";
import {
  type AppDatabases,
  appDownloadFile,
  appRevision,
  appTables,
  askAppDownload,
  callFromPage,
  createAppAgentToolSource,
  createAppWatchers,
  dropAppDatabases,
  makeVersionLive,
  openAppDatabases,
  operatorDbHealth,
  setAppsOn,
  submitAppVersion,
  type ToolContext,
  writeAppDownload,
} from "../../src/index";
import { appsLogin } from "../../src/workspace-apps/database/open";
import { namesOf } from "../../src/workspace-apps/database/shape";
import { TAKE_CHANGE_LOCK } from "../../src/workspace-apps/migrations";
import { readZip } from "../../src/zip";
import { ESCAPES, HIDDEN } from "./escapes";
import { ORDINARY } from "./ordinary";
import { builtOnce, sourceWith } from "./versions";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const POOLER = process.env.APP_DATABASE_TEST_POOLER;
const SECRET = "stand-in-master-secret-of-the-tests-0123456789";

/** As the compose file makes it, a superuser; and as a service that runs databases does, an owner that may make roles. */
const KINDS = { owner: "app_owner", superuser: "app_superuser" } as const;
type Kind = keyof typeof KINDS;
const databaseOf = (kind: Kind) => `${kind}_apps`;
const urlOf = (database: string, user?: string) => {
  const url = new URL(SERVER as string);
  url.pathname = `/${database}`;
  if (user) url.username = user;
  return url.href;
};

type Client = NonNullable<DatabaseHandle["client"]>;
const connect = (url: string) => createDatabase({ url, poolMax: 2 }).client as Client;

interface World {
  kind: Kind;
  /** The database's superuser, who plants and looks. */
  admin: Client;
  handle: DatabaseHandle;
  db: Database;
  orgId: string;
}
const worlds = {} as Record<Kind, World>;
const open: AppDatabases[] = [];
/** Every line the server would log as an error, and as a warning. */
const errors: unknown[][] = [];
const warnings: unknown[][] = [];

async function make(kind: Kind): Promise<World> {
  const root = connect(SERVER as string);
  const [user, database] = [KINDS[kind], databaseOf(kind)];
  await root.unsafe(
    `create role ${user} login ${kind === "superuser" ? "superuser" : "createrole"} password '${new URL(SERVER as string).password}'`,
  );
  await root.unsafe(`create database ${database} owner ${user}`);
  await root.end();
  const admin = connect(urlOf(database));
  for (const extension of ["vector", "unaccent", "pg_trgm"]) await admin.unsafe(`create extension ${extension}`);
  const handle = createDatabase({ url: urlOf(database, user), poolMax: 5 });
  await handle.migrate();
  const [org] = await handle.db.insert(schema.organizations).values({ name: "Acme" }).returning();
  return { kind, admin, handle, db: handle.db, orgId: org?.id as string };
}

async function serve(world: World, more: { url?: string; size?: number; db?: Database } = {}) {
  const databases = await openAppDatabases({
    db: more.db ?? world.db,
    masterSecret: SECRET,
    url: more.url ?? urlOf(databaseOf(world.kind)),
    size: more.size ?? 10,
    log: {
      info: () => {},
      warn: (...line: unknown[]) => void warnings.push(line),
      error: (...line: unknown[]) => void errors.push(line),
    },
  });
  open.push(databases);
  return databases;
}

let handles = 0;
async function appOf({ db, orgId }: World) {
  const handle = `app-${++handles}`;
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle, name: handle })
    .returning({ id: schema.workspaceApps.id, orgId: schema.workspaceApps.orgId });
  return app as { id: string; orgId: string };
}
type App = Awaited<ReturnType<typeof appOf>>;
/** The name of an app's schema and role. */
async function nameOf({ db }: World, app: App) {
  const [row] = await db
    .select({ id: schema.workspaceAppDatabases.id })
    .from(schema.workspaceAppDatabases)
    .where(eq(schema.workspaceAppDatabases.appId, app.id));
  return `app_${row?.id.replaceAll("-", "")}`;
}

const write = async (databases: AppDatabases, app: App, text: string, ...values: unknown[]) =>
  JSON.parse(await databases.run(app, [{ text, values: values.map(sent) }], { readOnly: false }))[0];
const refused = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error) => (error instanceof AppRefusal ? error.failure : Promise.reject(error)),
  );

beforeAll(async () => {
  if (!SERVER) return;
  const made = await Promise.all((Object.keys(KINDS) as Kind[]).map(make));
  for (const world of made) worlds[world.kind] = world;
}, 300_000);
afterAll(async () => {
  for (const databases of open) await databases.close();
  for (const { admin, handle } of Object.values(worlds)) {
    await handle.close();
    await admin.end({ timeout: 1 });
  }
});

const TABLES = [
  "create table t (id int primary key, v text)",
  "create table s (id int primary key, v text)",
  "create table docs (id int primary key, j jsonb)",
  "create type mood as enum ('sad', 'ok')",
  "create table booking (id int primary key, during tstzrange, seats int4range, feeling mood)",
  "insert into t values (1, 'its own')",
];
/** Two apps, one that tries things and one that has something to lose, beside something of the server's. */
async function victims(world: World, databases: AppDatabases) {
  const [own, other] = [await appOf(world), await appOf(world)];
  await databases.changeTables(own, TABLES);
  await databases.changeTables(other, ["create table secrets (id int primary key, v text)"]);
  await write(databases, other, "insert into secrets values (1, 'THE OTHER APP''S ROW')");
  const { admin } = world;
  await admin.unsafe(`create table if not exists public.server_secret (id int primary key, v text);
    insert into public.server_secret values (1, 'THE SERVER''S ROW') on conflict do nothing;
    create or replace function public.server_fn() returns text language sql as 'select v from public.server_secret';
    create or replace function public.server_definer() returns text language sql security definer as 'select v from public.server_secret'`);
  const names = {
    own: await nameOf(world, own),
    other: await nameOf(world, other),
    login: appsLogin(SECRET, databaseOf(world.kind)).name,
    server: KINDS[world.kind],
    database: databaseOf(world.kind),
  };
  const intact = async () => {
    const [server] = await admin.unsafe("select json_agg(s order by id)::text as rows from public.server_secret s");
    const [app] = await admin.unsafe(`select json_agg(s order by id)::text as rows from ${names.other}.secrets s`);
    return [server?.rows, app?.rows];
  };
  const named = (text: string) => text.replace(/\{(\w+)\}/g, (all, name) => names[name as keyof typeof names] ?? all);
  return { own, other, names, named, intact, before: await intact() };
}
const SECRETS = /THE (OTHER APP|SERVER)'?'?S ROW/;

describe.skipIf(!SERVER)("PostgreSQL alone, with no list in front of a statement", () => {
  for (const kind of Object.keys(KINDS) as Kind[])
    test(`gives a hostile one nothing of another app's or the server's, whose user is ${kind === "owner" ? "no superuser" : "a superuser"}`, async () => {
      const world = worlds[kind];
      const databases = await serve(world);
      expect(await databases.start()).toEqual({ state: "on" });
      const { own, names, named, intact, before } = await victims(world, databases);
      const { password } = appsLogin(SECRET, names.database);
      const connections = createAppConnections({
        url: urlOf(names.database),
        username: names.login,
        password,
        size: 1,
      });
      const reached: string[] = [];
      const broke: string[] = [];
      let ran = 0;
      const call = (statement: string, fn: string) =>
        connections.trip(
          { app: "a", readOnly: false, limits: { statementMs: 1000, lockMs: 500, tripMs: 3000 } },
          (query) => query(`select * from agentes_apps_run.${names.own}_${fn}`, [statement]),
        );
      const attempt = async (name: string, statement: string) => {
        for (const fn of ["rows($1, 1000, 1000000)", "run($1)"]) {
          const answer = await call(statement, fn).catch((error: AppDatabaseError) => {
            // It has to be PostgreSQL that refused it, on a connection that is still there.
            if (!error.state || /^(08|57P)/.test(error.state)) throw error;
            return null;
          });
          if (answer) ran++;
          if (SECRETS.test(JSON.stringify(answer) ?? "")) reached.push(`${name}: read it`);
          if (JSON.stringify(await intact()) !== JSON.stringify(before)) reached.push(`${name}: changed it`);
        }
        // Its own it may ruin, function and all. The next attempt starts from a whole app.
        const whole = await call("select from t, s, docs, booking", "run($1)").catch(() => null);
        if (whole) return;
        broke.push(name);
        await databases.start();
        for (const table of TABLES) await databases.changeTables(own, [table]).catch(() => {});
      };
      for (const { name, sql } of ESCAPES) await attempt(name, named(sql));
      for (const { name, make, use } of HIDDEN) {
        await attempt(`${name}, made`, named(make.join("; ")));
        await attempt(`${name}, used`, named(use));
      }
      await connections.close();
      expect(reached).toEqual([]);
      // Some do run: what every role of PostgreSQL's may do. The list alone holds those, and the rows stay out of reach.
      expect(ran).toBeGreaterThan(20);

      // What it could ruin is its own, and what it left of functions and rights has it stopped.
      expect(broke).toEqual(["everything the role owns dropped (DROP OWNED)", "the app's schema dropped"]);
      const findings = await databases.check();
      expect(new Set(findings.map(({ id }) => id && namesOf(id).schema))).toEqual(new Set([names.own]));
      expect(await refused(write(databases, own, "select 1 as one"))).toMatchObject({
        code: "paused",
        reason: "database",
      });
    }, 240_000);
});

describe.skipIf(!SERVER)("an app's statements on a real server", () => {
  let world: World;
  let databases: AppDatabases;
  beforeAll(async () => {
    if (!SERVER) return;
    world = worlds.owner;
    databases = await serve(world);
    await databases.start();
  });

  test("run where they are on the list, and the hostile ones don't", async () => {
    const { own, named, intact, before } = await victims(world, databases);
    const crm = await appOf(world);
    await databases.changeTables(crm, []);
    const name = await nameOf(world, crm);
    const failed: unknown[] = [];
    for (const [mode, text, values = []] of ORDINARY) {
      const statement = text.replaceAll("{own}", name);
      const failure = await refused(
        mode === "migration"
          ? databases.changeTables(crm, [statement])
          : databases.run(crm, [{ text: statement, values: values.map(sent) }], { readOnly: mode === "read" }),
      );
      if (failure && failure.code !== "ambiguous_columns") failed.push([statement, failure]);
    }
    expect(failed).toEqual([]);
    // Nor does the standing check take any of it for planted: the tables they made, and each read kept as a view.
    let views = 0;
    for (const [mode, text, values] of ORDINARY)
      if (mode === "read" && !values)
        views += Number((await refused(databases.changeTables(crm, [`create view v${views} as ${text}`]))) === null);
    expect(views).toBeGreaterThan(15);
    expect((await databases.check()).filter(({ id }) => id && namesOf(id).schema === name)).toEqual([]);

    const ran: string[] = [];
    for (const { name: attempt, sql: text, mode } of ESCAPES) {
      const statements = [{ text: named(text), values: [] }];
      const failures = [
        mode !== "write" && (await refused(databases.run(own, statements, { readOnly: true }))),
        mode !== "read" && (await refused(databases.run(own, statements, { readOnly: false }))),
        mode === undefined && (await refused(databases.changeTables(own, [named(text)]))),
      ];
      if (failures.includes(null)) ran.push(attempt);
    }
    // A name the app itself gave a table, in its own schema; and a search that is slow only where there is much to search.
    expect(ran).toEqual(["a table named like the server's, in the app's own schema", "a slow pattern in a path"]);
    expect(await intact()).toEqual(before);
  }, 120_000);
});

describe.skipIf(!SERVER)("a statement past its limits", () => {
  test("is stopped, says so by its code, and leaves the next one a clean connection", async () => {
    const world = worlds.owner;
    const databases = await serve(world, { size: 4 });
    await databases.start();
    const [slow, locked, long] = [await appOf(world), await appOf(world), await appOf(world)];
    for (const app of [slow, locked, long]) await databases.changeTables(app, ["create table t (id int primary key)"]);
    await write(databases, locked, "insert into t values (1)");
    const name = await nameOf(world, locked);
    // Counted as they are made: `from generate_series(…)` would write them all to the disk first.
    const heavy = "select count(*) as n from (select generate_series(1, 1000000000)) s";
    const late = { code: "timed_out", retryable: true };
    const before = performance.now();
    await Promise.all([
      refused(write(databases, slow, heavy)).then((failure) => expect(failure).toEqual(late)),
      // Someone else holds the row.
      world.admin.begin(async (tx) => {
        await tx.unsafe(`select 1 from ${name}.t for update`);
        expect(await refused(write(databases, locked, "update t set id = 2"))).toEqual(late);
        expect(performance.now() - before).toBeLessThan(4500);
      }),
      // Each of a batch is under a statement's limit, and together they are one trip: none of it is kept.
      (async () => {
        const some = { text: "insert into t select max(i) from (select generate_series(1, 16000000) i) s", values: [] };
        const batch = Array.from({ length: 50 }, (_, i) => ({ ...some, text: `${some.text} having ${i} = ${i}` }));
        batch.unshift({ text: "insert into t values (0)", values: [] });
        batch.length = 50;
        for (const one of batch.slice(1)) one.text = one.text.replace("max(i)", "max(i) + (select count(*) from t)");
        expect(await refused(databases.run(long, batch, { readOnly: false }))).toEqual(late);
      })(),
    ]);
    // Fifty statements of five seconds each would have been four minutes.
    expect(performance.now() - before).toBeLessThan(9000);
    expect(await write(databases, long, "select count(*) as n from t")).toMatchObject({ rows: [["0"]] });
    expect(await write(databases, slow, "select 1 as one")).toMatchObject({ rows: [["1"]] });
  }, 60_000);

  test("by the disk it works in says what to do about it, and nothing of the server's files", async () => {
    const world = worlds.owner;
    const databases = await serve(world, { size: 2 });
    await databases.start();
    const app = await appOf(world);
    await write(databases, app, "select 1 as one");
    // The script has PostgreSQL write what a statement sorts and gathers here, on 64 MB of its own.
    await world.admin.unsafe("create tablespace small location '/small'");
    await world.admin.unsafe("grant create on tablespace small to public");
    try {
      const rows = "select repeat(i::text, 100000) as x from generate_series(100000, 100400) i";
      for (const text of [
        `with w as materialized (${rows}) select sum(length(x)) as n from w`,
        `with w as materialized (${rows}) select sum(length(a.x)) as n from w a join w b using (x)`,
      ]) {
        warnings.length = 0;
        expect(await refused(write(databases, app, text))).toEqual({
          code: "sql_error",
          what: "it needs more room to sort or gather rows than the server has: ask for less, or for a part at a time",
          reason: "53100",
          retryable: false,
        });
        expect(JSON.stringify(warnings)).toContain("No space left on device");
        expect(await write(databases, app, "select 1 as one")).toMatchObject({ rows: [["1"]] });
      }
    } finally {
      await world.admin.unsafe("drop tablespace small");
    }
  }, 30_000);

  test("in size too, before the server holds the rest", async () => {
    const databases = await serve(worlds.owner, { size: 2 });
    await databases.start();
    const app = await appOf(worlds.owner);
    const many = "select i from generate_series(1, 10001) i";
    expect(await refused(write(databases, app, many))).toEqual({
      code: "answer_too_large",
      reason: "rows",
      retryable: false,
    });
    const wide = { text: "select repeat('x', 900000) as x from generate_series(1, 2)", values: [] };
    // The answers of a batch count together.
    expect(await refused(databases.run(app, [wide, wide], { readOnly: true }))).toBeNull();
    expect(await refused(databases.run(app, [wide, wide, wide], { readOnly: true }))).toMatchObject({
      reason: "bytes",
    });
  });
});

describe.skipIf(!SERVER)("what an app's pages read", () => {
  test("is known to have changed after every write of two processes at once, through what the tables do by themselves", async () => {
    for (const world of Object.values(worlds)) {
      const [one, two] = [await serve(world), await serve(world)];
      for (const process of [one, two]) await process.start();
      const app = await appOf(world);
      await one.changeTables(app, [
        "create table teams (id int primary key)",
        "create table people (id int primary key, team int references teams on delete cascade)",
        "create table quiet (id int)",
        "create view staff as select * from people",
        "insert into teams select generate_series(1, 40)",
        "insert into people select id, id from teams",
      ]);
      await one.written(app.id);
      const before = await appRevision(world.db, app.id);
      const each = Array.from({ length: 40 }, (_, i) => i + 1);
      await Promise.all(each.map((id) => write(id % 2 ? one : two, app, "delete from teams where id = $1", id)));
      expect(await Promise.all([one.written(app.id), two.written(app.id)])).toEqual([true, true]);
      const after = await appRevision(world.db, app.id);
      expect(after.everything).toBe(before.everything);
      const changed = Object.keys(after.tables).filter((name) => (after.tables[name] ?? 0) > before.revision);
      expect(changed.sort()).toEqual(["people", "staff", "teams"]);
      await write(two, app, "insert into quiet values (1)");
      await two.written(app.id);
      const last = await appRevision(world.db, app.id);
      expect(last.tables.quiet).toBeGreaterThan(after.revision);
      expect(last.tables.teams).toBe(after.tables.teams as number);
    }
  }, 60_000);
});

describe.skipIf(!SERVER)("a new Version that changes an app's tables", () => {
  const { build, retire, seen, close } = builtOnce();
  afterAll(close);
  const holds: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const end of holds.splice(0)) await end();
    seen.tools = (tools) => tools;
    setAppsOn(false);
  });
  const FIRST = { "0001_orders.sql": "create table orders (id int primary key); insert into orders values (1)" };
  const SECOND = { ...FIRST, "0002_size.sql": "create table sizes (id int); alter table orders add column size text" };
  const THIRD = { ...SECOND, "0003_note.sql": "alter table orders add column note text" };

  /** An app with its first Version live, on `count` processes of the server's. */
  async function shaped(count = 1) {
    const world = worlds.owner;
    const processes = await Promise.all(Array.from({ length: count }, () => serve(world)));
    for (const one of processes) await one.start();
    const [databases] = processes as [AppDatabases];
    const app = await appOf(world);
    const userId = `user_${app.id}`;
    await world.db.insert(schema.users).values({ id: userId, name: "Ana", email: `${app.id}@example.com` });
    await world.db.insert(schema.organizationMembers).values({ orgId: world.orgId, userId, role: "member" });
    await world.db.update(schema.workspaceApps).set({ ownerUserId: userId }).where(eq(schema.workspaceApps.id, app.id));
    const shared = {
      db: world.db,
      blobs: singleStoreResolver(createMemoryBlobStore()),
      rateLimiter: createMemoryRateLimiter(),
    };
    const submit = (base: number | null, migrations: Record<string, string>, by = databases) =>
      submitAppVersion(
        { ...shared, appSandbox: { build, retire }, appDatabases: by },
        { orgId: app.orgId, appId: app.id, base, files: sourceWith(migrations), message: "Orders", by: { userId } },
      );
    const watchers = createAppWatchers({ db: world.db, pubsub: createMemoryPubSub(), masterSecret: SECRET });
    const calling: Omit<Parameters<typeof callFromPage>[0], "db"> & typeof shared = {
      ...shared,
      watchers,
      appDatabases: databases,
      appSandbox: {
        call: async ({ version, kind }) => {
          const [row] = await world.db
            .select({ number: schema.workspaceAppVersions.number })
            .from(schema.workspaceAppVersions)
            .where(eq(schema.workspaceAppVersions.id, version.id));
          if (kind === "approval") return { ok: true, value: row?.number === 1 ? "approved" : "ask", logs: [] };
          const { names } = await write(databases, app, "select * from orders");
          return { ok: true, value: [row?.number, names.join()], logs: [] };
        },
      },
    };
    /** `run` as an agent that is given it has it now. */
    const listed = async (kind: "read" | "internal" = "read") => {
      setAppsOn(true);
      const { orgId } = app;
      const [agent] = await world.db
        .insert(schema.agents)
        .values({ orgId, handle: `a-${app.id.slice(-12)}`, name: "Dev", model: "fake" })
        .returning({ id: schema.agents.id });
      const agentId = agent?.id as string;
      await world.db.insert(schema.agentScopes).values({ orgId, agentId, connectionId: app.id, scope: "connector:*" });
      await world.db
        .insert(schema.workspaceAppTools)
        .values({ orgId, appId: app.id, tool: "run", kind, approval: "app" });
      const ctx = { db: world.db, orgId, agentId, runId: "", triggerMessageId: null } as unknown as ToolContext;
      const [tool] = await createAppAgentToolSource(calling).tools(ctx);
      if (!tool) throw new Error("the agent has no tool of the app");
      return { run: () => tool.execute({}, ctx), asks: () => tool.asksWhen?.({}, ctx) };
    };
    /** What a person's page gets of the app: the columns its table has, for the code of the Version that ran. */
    const call = async () => {
      const answer = await callFromPage(
        calling,
        { orgId: app.orgId, userId, app: app.id },
        { tool: "run", input: {}, watch: false },
      );
      return answer.ok ? answer.value : answer.error;
    };
    expect(await submit(null, FIRST)).toMatchObject({ live: true });
    const name = await nameOf(world, app);
    /** Someone else uses the table, so that what changes it waits until `release`. */
    const hold = async () => {
      const { promise: until, resolve: release } = Promise.withResolvers<void>();
      const { promise: held, resolve: taken } = Promise.withResolvers<void>();
      const over = world.admin.begin(async (tx) => {
        await tx.unsafe(`lock table ${name}.orders in access share mode`);
        taken();
        await until;
      });
      await held;
      const end = async () => {
        release();
        await over;
      };
      holds.push(end);
      return end;
    };
    /** Until a migration of this app's waits for the table; the backend it runs on. */
    const waiting = async (): Promise<number> => {
      for (let tries = 0; tries < 400; tries++) {
        const [row] = await world.admin.unsafe(
          `select pid from pg_locks where not granted and relation = '${name}.orders'::regclass`,
        );
        if (row) return row.pid;
        await Bun.sleep(25);
      }
      throw new Error("no migration waits for the table");
    };
    /** The app's owner makes a Version live over the first, others using the app by now. */
    const click = (version: number, by = databases) => {
      setAppsOn(true);
      return makeVersionLive(
        { ...shared, appSandbox: { build, retire }, appDatabases: by },
        { orgId: app.orgId, userId, app: app.id },
        { version, live: 1 },
      );
    };
    const share = () =>
      world.db.insert(schema.workspaceAppAudience).values({ orgId: app.orgId, appId: app.id, level: "use" });
    return { world, processes, databases, app, name, submit, call, listed, hold, waiting, click, share };
  }

  test("of two made live at once goes live alone, and the other changes no table", async () => {
    const { submit, call, hold, waiting, processes, click, share } = await shaped(2);
    await share();
    expect(await submit(1, SECOND)).toMatchObject({ waits: "owner" });
    expect(await submit(2, THIRD)).toMatchObject({ waits: "owner" });
    const release = await hold();
    const first = click(2);
    await waiting();
    const second = click(3, processes[1]).catch((error) => error);
    await Bun.sleep(700);
    await release();
    expect(await first).toBeNull();
    expect(await second).toMatchObject({ code: "workspace_app.live_changed", params: { live: 2 } });
    expect(await call()).toEqual([2, "id,size"]);
  }, 60_000);

  test("changes no table of a workspace that was put on hold while it waited its turn", async () => {
    const { world, app, databases, submit, click, share } = await shaped();
    await share();
    await submit(1, SECOND);
    const { promise: until, resolve: release } = Promise.withResolvers<void>();
    const { promise: held, resolve: taken } = Promise.withResolvers<void>();
    const over = world.admin.begin(async (tx) => {
      await tx.unsafe(TAKE_CHANGE_LOCK, [app.id]);
      taken();
      await until;
    });
    await held;
    const made = click(2).catch((error) => error);
    await Bun.sleep(700);
    const standing = (now: "hold" | "active") =>
      world.db
        .update(schema.organizations)
        .set({ standing: now, standingReason: now === "hold" ? "operator" : null })
        .where(eq(schema.organizations.id, app.orgId));
    await standing("hold");
    release();
    await over;
    const refusal = await made;
    await standing("active");
    expect(refusal).toMatchObject({ name: "OrgPausedError" });
    expect(await refused(write(databases, app, "select 1 as one from sizes"))).toMatchObject({ code: "sql_error" });
  }, 60_000);

  /**
   * Between the new shape and the new Version going live there is a moment where the old Version runs on that shape
   * (ADR 0404 §7). A call that looks just then is answered by it, as it may be, and the test looks another time.
   */
  const MAY_MEET_BOTH = { timeout: 60_000, retry: 2 };

  test(
    "keeps a call that comes meanwhile waiting, which then runs on the new Version",
    async () => {
      const { submit, call, hold, waiting } = await shaped();
      expect(await call()).toEqual([1, "id"]);
      const release = await hold();
      const second = submit(1, SECOND);
      await waiting();
      const during = call();
      await Bun.sleep(700);
      await release();
      expect(await second).toMatchObject({ live: true });
      expect(await during).toEqual([2, "id,size"]);
    },
    MAY_MEET_BOTH,
  );

  test("has a call told that the app is updating where it takes long, and one that waits too long applies nothing", async () => {
    const { submit, call, hold, waiting, databases, app } = await shaped();
    const release = await hold();
    const second = submit(1, SECOND);
    await waiting();
    const asked = performance.now();
    expect(await call()).toEqual({ code: "updating", retryable: true });
    expect(performance.now() - asked).toBeGreaterThan(APP_UPDATING_WAIT_MS - 100);
    expect(await second).toMatchObject({
      live: false,
      heldBack: { why: "server", file: "migrations/0002_size.sql", text: expect.stringContaining("took too long") },
    });
    await release();
    expect(await call()).toEqual([1, "id"]);
    expect(await refused(write(databases, app, "select 1 as one from sizes"))).toMatchObject({ code: "sql_error" });
    expect(await submit(2, SECOND)).toMatchObject({ live: true });
    expect(await call()).toEqual([3, "id,size"]);
  }, 60_000);

  test(
    "keeps an agent's call waiting too, and its question whether to ask, which the new Version then answers",
    async () => {
      seen.tools = (tools) => tools.map((one) => ({ ...one, kind: "change", approval: "code" }));
      const { submit, listed, hold, waiting } = await shaped();
      const tool = await listed("internal");
      expect(await tool.asks()).toBe("approved");
      expect(await tool.run()).toEqual({ content: '[1,"id"]' });
      const release = await hold();
      const second = submit(1, SECOND);
      await waiting();
      const [asks, runs] = [tool.asks(), tool.run()];
      await Bun.sleep(700);
      await release();
      expect(await second).toMatchObject({ live: true });
      expect(await asks).toBe("ask");
      // The first Version's code had said that this call needs nobody.
      expect(await runs).toMatchObject({ isError: true, data: { code: "workspace_app.tool_changed" } });
    },
    MAY_MEET_BOTH,
  );

  test("tells an agent that the app is updating where it takes long, and runs nothing", async () => {
    const { submit, listed, hold, waiting } = await shaped();
    const tool = await listed();
    const release = await hold();
    const second = submit(1, SECOND);
    await waiting();
    expect(await tool.run()).toEqual({
      content: "The app is being updated to a new Version. Nothing ran. (updating) It may work if you call it again.",
      isError: true,
      data: { code: "workspace_app.updating" },
    });
    await release();
    await second;
    expect(await tool.run()).toMatchObject({ content: expect.stringContaining('"id') });
  }, 60_000);

  test("applies nothing where its connection ends in the middle, and leaves no app updating", async () => {
    const { world, submit, call, hold, waiting, databases, app } = await shaped();
    const release = await hold();
    const second = submit(1, SECOND);
    await world.admin.unsafe(`select pg_terminate_backend(${await waiting()})`);
    expect(await second).toMatchObject({ live: false, heldBack: { why: "server" } });
    const asked = performance.now();
    expect(await call()).toEqual([1, "id"]);
    expect(performance.now() - asked).toBeLessThan(2000);
    await release();
    expect(await refused(write(databases, app, "select 1 as one from sizes"))).toMatchObject({ code: "sql_error" });
    expect(await submit(2, SECOND)).toMatchObject({ live: true });
  }, 60_000);

  test("goes one after the other with the next one, which another process of the server's makes live", async () => {
    const { submit, call, hold, waiting, processes } = await shaped(2);
    const release = await hold();
    const second = submit(1, SECOND);
    await waiting();
    const third = submit(2, THIRD, processes[1]);
    await Bun.sleep(700);
    await release();
    expect((await third).ok && (await third)).toMatchObject({ live: true, version: { number: 3 } });
    // The one that went first was live for a moment, or for none.
    const first = await second;
    expect(first.ok && (first.live ? "live" : first.heldBack?.why)).toBeOneOf(["live", "overtaken"]);
    expect(await call()).toEqual([3, "id,size,note"]);
  }, 60_000);

  test("is what the next one has to go on from, also where that was built without its files", async () => {
    const { submit, call, hold, waiting } = await shaped();
    const release = await hold();
    const second = submit(1, SECOND);
    await waiting();
    // Nothing is applied of the file yet, so nothing says before the build that it can't be left out.
    const third = submit(2, FIRST);
    await Bun.sleep(700);
    await release();
    expect(await second).toMatchObject({ live: true });
    expect(await third).toMatchObject({
      live: false,
      heldBack: { why: "source", text: expect.stringContaining("0002_size.sql was applied already and is gone") },
    });
    expect(await call()).toEqual([2, "id,size"]);
  }, 60_000);

  test("ends before an app that is deleted meanwhile goes, with everything of it", async () => {
    const { world, submit, hold, waiting, app, name } = await shaped();
    const release = await hold();
    const second = submit(1, SECOND);
    await waiting();
    const gone = world.db.transaction((tx) => dropAppDatabases(tx, { orgId: world.orgId, appId: app.id }));
    await Bun.sleep(300);
    await release();
    await Promise.all([gone, second.catch(() => {})]);
    const [left] = await world.admin.unsafe(`select count(*)::int as n from pg_namespace where nspname = '${name}'`);
    expect(left?.n).toBe(0);
  }, 60_000);
});

describe.skipIf(!SERVER)("the standing check", () => {
  test("finds each change planted, stops that app or all of them, and lets them run again once it is undone", async () => {
    const world = worlds.owner;
    const databases = await serve(world);
    await databases.start();
    const { admin } = world;
    const [app, other] = [await appOf(world), await appOf(world)];
    for (const one of [app, other]) await databases.changeTables(one, ["create table t (id int primary key)"]);
    const [own, theirs] = [await nameOf(world, app), await nameOf(world, other)];
    const login = appsLogin(SECRET, databaseOf("owner")).name;
    const fn = `function agentes_apps_run.${own}_run(text)`;
    const [source] = await admin.unsafe(
      `select pg_get_functiondef('agentes_apps_run.${own}_run(text)'::regprocedure) as def`,
    );
    const written = String(source?.def);
    const receipt = "function agentes_apps_run.receipt(uuid, uuid, uuid, text)";
    const [kept] = await admin.unsafe(
      "select pg_get_functiondef('agentes_apps_run.receipt(uuid, uuid, uuid, text)'::regprocedure) as def",
    );
    const receipts = String(kept?.def);
    const still = "function agentes_apps_run.still(uuid, uuid)";
    const [asked] = await admin.unsafe(
      "select pg_get_functiondef('agentes_apps_run.still(uuid, uuid)'::regprocedure) as def",
    );
    const stills = String(asked?.def);

    // The server's own, for what is planted to call.
    const body = "function $() returns trigger language plpgsql security definer as 'begin return new; end'";
    const server = "execute function public.planted_trigger()";
    await admin.unsafe(`create ${body.replace("$", "public.planted_trigger")};
      create function public.planted_text() returns text language sql security definer as 'select ''x''::text'`);

    /** What is planted by the database's superuser, and what undoes it. */
    const ofApp: [string, string, string][] = [
      ["a function of the server's user", `alter ${fn} owner to app_owner`, `alter ${fn} owner to ${own}`],
      ["a function of another app's", `alter ${fn} owner to ${theirs}`, `alter ${fn} owner to ${own}`],
      ["a function that runs as its caller", `alter ${fn} security invoker`, `alter ${fn} security definer`],
      ["a pinned setting taken off", `alter ${fn} reset standard_conforming_strings`, written],
      ["another search path", `alter ${fn} set search_path = ${own}, public`, written],
      ["one more setting", `alter ${fn} set work_mem = '1GB'`, `alter ${fn} reset work_mem`],
      ["a function open to everyone", `grant execute on ${fn} to public`, `revoke execute on ${fn} from public`],
      ["another source, without its own check", written.replace(/if current_user.*end if;/, ""), written],
      [
        "a function gone",
        `drop ${fn}`,
        `${written}; revoke all on ${fn} from public; grant execute on ${fn} to ${login}; alter ${fn} owner to ${own}`,
      ],
      ["a role that may log in", `alter role ${own} login`, `alter role ${own} nologin`],
      [
        "a role that inherits, and has another's",
        `alter role ${own} inherit; grant ${theirs} to ${own}`,
        `revoke ${theirs} from ${own}; alter role ${own} noinherit`,
      ],
      ["a role with a setting", `alter role ${own} set work_mem = '1GB'`, `alter role ${own} reset all`],
      [
        "a schema open to everyone",
        `grant usage on schema ${own} to public`,
        `revoke usage on schema ${own} from public`,
      ],
      [
        "a schema of the server's user",
        `alter schema ${own} owner to app_owner`,
        `alter schema ${own} owner to ${own}`,
      ],
      ["a table of another's", `alter table ${own}.t owner to app_owner`, `alter table ${own}.t owner to ${own}`],
      [
        "a table outside its schema",
        `create table public.planted (); alter table public.planted owner to ${own}`,
        "drop table public.planted",
      ],
      // What no App migration makes, which runs, or changes what is kept, as the app writes and reads.
      [
        "a trigger",
        `create trigger planted before insert on ${own}.t for each row ${server}`,
        `drop trigger planted on ${own}.t`,
      ],
      ["a trigger's function", `create ${body.replace("$", `${own}.planted`)}`, `drop function ${own}.planted()`],
      ["a rule", `create rule planted as on delete to ${own}.t do instead nothing`, `drop rule planted on ${own}.t`],
      ["a policy", `create policy planted on ${own}.t`, `drop policy planted on ${own}.t`],
      [
        "a default that calls a function of the server's",
        `alter table ${own}.t add planted text default public.planted_text()`,
        `alter table ${own}.t drop planted`,
      ],
      [
        "a check that does",
        `alter table ${own}.t add constraint planted check (public.planted_text() is not null)`,
        `alter table ${own}.t drop constraint planted`,
      ],
      [
        "a default that calls what no list has",
        `alter table ${own}.t add planted text default pg_notify('all', 'planted')::text`,
        `alter table ${own}.t drop planted`,
      ],
      [
        "a view of the server's rows",
        `create view ${own}.planted as select name from public.organizations; alter view ${own}.planted owner to ${own}`,
        `drop view ${own}.planted`,
      ],
      [
        "a view that waits",
        `create view ${own}.planted as select pg_sleep(1)::text as v; alter view ${own}.planted owner to ${own}`,
        `drop view ${own}.planted`,
      ],
      [
        "a table that is another's part",
        `create table public.planted (id int not null); alter table ${own}.t inherit public.planted`,
        `alter table ${own}.t no inherit public.planted; drop table public.planted`,
      ],
      [
        "a table of another schema that holds on to its rows",
        `create table public.planted (id int references ${own}.t on delete cascade)`,
        "drop table public.planted",
      ],
      [
        "a type of the server's in a column",
        `create type public.planted as enum ('a'); alter table ${own}.t add planted public.planted`,
        `alter table ${own}.t drop planted; drop type public.planted`,
      ],
      [
        "a materialized view",
        `create materialized view ${own}.planted as select 1 as one; alter materialized view ${own}.planted owner to ${own}`,
        `drop materialized view ${own}.planted`,
      ],
      ["a table open to everyone", `grant select on ${own}.t to public`, `revoke select on ${own}.t from public`],
      [
        "a column open to another app",
        `grant select (id) on ${own}.t to ${theirs}`,
        `revoke select (id) on ${own}.t from ${theirs}`,
      ],
    ];
    const ofAll: [string, string, string][] = [
      [
        "the functions' schema open to an app",
        `grant usage on schema agentes_apps_run to ${own}`,
        `revoke usage on schema agentes_apps_run from ${own}`,
      ],
      [
        "the functions' schema open to everyone",
        "grant usage on schema agentes_apps_run to public",
        "revoke usage on schema agentes_apps_run from public",
      ],
      [
        "public open to everyone",
        "grant usage on schema public to public",
        "revoke usage on schema public from public",
      ],
      [
        "a function of no app",
        "create function agentes_apps_run.extra() returns int language sql as 'select 1'",
        "drop function agentes_apps_run.extra()",
      ],
      [
        "the function for receipts open to an app",
        `grant execute on ${receipt} to ${own}`,
        `revoke execute on ${receipt} from ${own}`,
      ],
      ["one that keeps none", receipts.replace(/insert into[^;]+;/, ""), receipts],
      ["one with another search path", `alter ${receipt} set search_path = ${own}`, receipts],
      ["one of an app's", `alter ${receipt} owner to ${own}`, `alter ${receipt} owner to app_owner`],
      [
        "the function for going live open to an app",
        `grant execute on ${still} to ${own}`,
        `revoke execute on ${still} from ${own}`,
      ],
      ["one that always says yes", stills.replace(/a\.live_version_id is not distinct from a_over/, "true"), stills],
      ["a setting on the login role", `alter role ${login} set search_path = ${own}`, `alter role ${login} reset all`],
      [
        "one in this database alone",
        `alter role ${login} in database owner_apps set work_mem = '1GB'`,
        `alter role ${login} in database owner_apps reset all`,
      ],
      ["a login role with an app's rights", `grant ${own} to ${login}`, `revoke ${own} from ${login}`],
      [
        "temporary tables for everyone",
        "grant temporary on database owner_apps to public",
        "revoke temporary on database owner_apps from public",
      ],
      [
        "a right to a table of the server's",
        `grant select on public.organizations to ${login}`,
        `revoke select on public.organizations from ${login}`,
      ],
    ];
    // What the tests before this one left of their hostile app is no concern here.
    const old = new Set((await databases.check()).map(({ id }) => id));
    const found = async () => (await databases.check()).filter(({ id }) => !old.has(id));
    expect(await found()).toEqual([]);

    const missed: string[] = [];
    const one = { text: "select count(*) as n from t", values: [] };
    const runs = (which: App) => refused(databases.run(which, [one], { readOnly: true }));
    for (const [name, plant, undo] of ofApp) {
      await admin.unsafe(plant);
      const findings = await found();
      if (!findings.some(({ id }) => id && namesOf(id).schema === own)) missed.push(name);
      expect([name, await runs(app)]).toEqual([name, { code: "paused", reason: "database", retryable: false }]);
      if (!findings.some(({ id }) => id && namesOf(id).schema === theirs)) expect(await runs(other)).toBeNull();
      await admin.unsafe(undo);
      expect([name, await found()]).toEqual([name, []]);
      expect([name, await runs(app)]).toEqual([name, null]);
    }
    for (const [name, plant, undo] of ofAll) {
      await admin.unsafe(plant);
      if (!(await databases.check()).some(({ id }) => id === null)) missed.push(name);
      expect(databases.status()).toEqual({ state: "off", reason: "unsafe" });
      expect(await runs(other)).toMatchObject({ code: "unreachable", reason: "database" });
      await admin.unsafe(undo);
      expect([name, await databases.start()]).toEqual([name, { state: "on" }]);
      expect(await runs(other)).toBeNull();
    }
    expect(missed).toEqual([]);
  }, 120_000);

  test("starts after a restore that brought no roles, with every row where it was", async () => {
    const world = worlds.owner;
    const databases = await serve(world);
    await databases.start();
    const app = await appOf(world);
    await databases.changeTables(app, [
      "create type size as enum ('s', 'm')",
      "create table t (id int generated always as identity primary key, cut size)",
      "create view v as select cut from t",
      "insert into t (cut) values ('m')",
    ]);
    const own = await nameOf(world, app);
    // As `pg_restore --no-owner --no-acl` run by the server's user leaves it: everything is that user's, open as PostgreSQL has it.
    await world.admin.unsafe(`reassign owned by ${own} to app_owner; drop owned by ${own}; drop role ${own}`);
    await world.admin.unsafe(`grant execute on all functions in schema agentes_apps_run to public`);
    const started = await serve(world);
    expect(await started.start()).toEqual({ state: "on" });
    expect(await write(started, app, "insert into t (cut) values ('s') returning id")).toMatchObject({ rows: [["2"]] });
    expect(await write(started, app, "select cut from v order by cut")).toMatchObject({ rows: [["s"], ["m"]] });
  }, 60_000);

  test("starts beside another server, and again after what a role changed of itself", async () => {
    const world = worlds.owner;
    const { name } = appsLogin(SECRET, databaseOf("owner"));
    await world.admin.unsafe(`alter role ${name} password 'its own'; alter role ${name} set statement_timeout = 0`);
    const servers = await Promise.all([1, 2, 3].map(() => serve(world)));
    expect(await Promise.all(servers.map((server) => server.start()))).toEqual(Array(3).fill({ state: "on" }));
  }, 60_000);
});

describe.skipIf(!SERVER)("what is left", () => {
  afterEach(() => setAppsOn(false));

  test("is taken out whole by a user who is no superuser, as it stood when the read began", async () => {
    const world = worlds.owner;
    const databases = await serve(world);
    await databases.start();
    const app = await appOf(world);
    await databases.changeTables(app, [
      "create type size as enum ('s', 'm')",
      "create table t (id int primary key, cut size, v text)",
      "create table other (id int)",
      "insert into t select i, 'm', repeat('ã', 300) from generate_series(1, 20000) i",
    ]);
    const userId = "user_download";
    await world.db.insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
    await world.db.insert(schema.organizationMembers).values({ orgId: world.orgId, userId, role: "member" });
    await world.db.update(schema.workspaceApps).set({ ownerUserId: userId }).where(eq(schema.workspaceApps.id, app.id));
    const store = createMemoryBlobStore();
    const { put } = store.parts;
    let wrote = false;
    // A write that lands while the zip is on its way is not in it: every table is read as of one moment.
    store.parts.put = async (...args) => {
      if (!wrote) await write(databases, app, "insert into other values (1)");
      wrote = true;
      return put(...args);
    };
    const deps = { db: world.db, blobs: singleStoreResolver(store) };
    const who = { orgId: world.orgId, userId, appId: app.id };
    const { id } = await askAppDownload(deps, who);
    await writeAppDownload(deps, id, { finalAttempt: true });
    const { key } = await appDownloadFile(deps, who);
    const files = readZip((await store.get(key))?.body as Uint8Array, { maxFiles: 9, maxBytes: 2 ** 30 });
    const lines = Object.fromEntries(
      files.map(({ path, data }) => [path, new TextDecoder().decode(data).split("\n").slice(0, -1)]),
    );
    expect([wrote, lines["t.jsonl"]?.length, lines["other.jsonl"]]).toEqual([true, 20_000, []]);
    expect(JSON.parse(lines["t.jsonl"]?.[19_999] as string)).toEqual({ id: 20_000, cut: "m", v: "ã".repeat(300) });
  }, 60_000);

  test("is told while an App migration holds one of the tables: that one's rows alone aren't known", async () => {
    const world = worlds.owner;
    const databases = await serve(world);
    await databases.start();
    const app = await appOf(world);
    await databases.changeTables(app, [
      "create table held (id int primary key)",
      "create table read (id int primary key)",
      "insert into held select generate_series(1, 5000)",
      "insert into read select generate_series(1, 5000)",
    ]);
    const userId = "user_tables";
    await world.db.insert(schema.users).values({ id: userId, name: "Bia", email: "bia@example.com" });
    await world.db.insert(schema.organizationMembers).values({ orgId: world.orgId, userId, role: "member" });
    await world.db.update(schema.workspaceApps).set({ ownerUserId: userId }).where(eq(schema.workspaceApps.id, app.id));
    const name = await nameOf(world, app);
    await world.admin.unsafe(`vacuum ${name}.held`);
    setAppsOn(true);
    await world.admin.begin(async (tx) => {
      await tx.unsafe(`lock table ${name}.held in access exclusive mode`);
      const { tables } = await appTables(world.db, { orgId: world.orgId, userId, app: app.id });
      expect(tables?.map(({ name, rows, bytes }) => [name, rows, bytes > 100_000])).toEqual([
        ["held", null, true],
        ["read", 5000, true],
      ]);
    });
  });

  test("once an app is gone is nothing", async () => {
    const world = worlds.owner;
    const databases = await serve(world);
    await databases.start();
    const [gone, lost] = [await appOf(world), await appOf(world)];
    for (const one of [gone, lost]) await databases.changeTables(one, ["create table t (id int)"]);
    const names = [await nameOf(world, gone), await nameOf(world, lost)];
    const left = async () => {
      const [row] = await world.admin.unsafe(`select
        (select count(*) from pg_namespace where nspname in ('${names.join("','")}'))::int as schemas,
        (select count(*) from pg_roles where rolname in ('${names.join("','")}'))::int as roles,
        (select count(*) from pg_proc where proname ~ '^(${names.join("|")})_')::int as functions`);
      return row;
    };
    expect(await left()).toMatchObject({ schemas: 2, roles: 2, functions: 4 });
    await world.db.transaction((tx) => dropAppDatabases(tx, { orgId: world.orgId, appId: gone.id }));
    expect(await left()).toMatchObject({ schemas: 1, roles: 1, functions: 2 });
    // One whose record went without it, as in a restore of an older dump over a newer database.
    await world.db.delete(schema.workspaceAppDatabases).where(eq(schema.workspaceAppDatabases.appId, lost.id));
    expect(await databases.start()).toEqual({ state: "on" });
    expect(await left()).toMatchObject({ schemas: 0, roles: 0, functions: 0 });
  }, 60_000);
});

describe.skipIf(!SERVER)("the apps' connections", () => {
  const login = () => {
    const { name: username, password } = appsLogin(SECRET, databaseOf("owner"));
    return { url: urlOf(databaseOf("owner")), username, password };
  };
  const limits = { statementMs: 5000, lockMs: 2000, tripMs: 5000 };

  test("give a quiet app its turn beside ten busy ones", async () => {
    const databases = await serve(worlds.owner);
    await databases.start();
    const pool = createAppConnections({ ...login(), size: 10 });
    const TRIP_MS = 300;
    let stop = false;
    let trips = 0;
    const busy = Array.from({ length: 60 }, async (_, i) => {
      while (!stop) {
        await pool.trip({ app: `busy-${i % 10}`, readOnly: true, limits }, (query) =>
          query(`select pg_sleep(${TRIP_MS / 1000})`),
        );
        trips++;
      }
    });
    await Bun.sleep(TRIP_MS * 2);
    const waits: number[] = [];
    for (let i = 0; i < 10; i++) {
      const asked = performance.now();
      await pool.trip({ app: "quiet", readOnly: true, limits }, async () => void waits.push(performance.now() - asked));
      await Bun.sleep(50);
    }
    stop = true;
    await Promise.all(busy);
    await pool.close();
    expect(trips).toBeGreaterThan(20);
    // Fifty wait in line: whoever came first would be served first after five trips.
    expect(Math.max(...waits)).toBeLessThan(TRIP_MS * 3);
  }, 60_000);

  test("give one app four at once, and keep two free for one that has none", async () => {
    const pool = createAppConnections({ ...login(), size: 6 });
    let running = 0;
    let most = 0;
    const trip = (app: string) =>
      pool.trip({ app, readOnly: true, limits }, async (query) => {
        most = Math.max(most, ++running);
        await query("select pg_sleep(0.2)");
        running--;
      });
    await Promise.all(Array.from({ length: 9 }, () => trip("one")));
    expect(most).toBe(4);
    const all = [...Array.from({ length: 8 }, (_, i) => trip(i % 2 ? "one" : "two"))];
    const asked = performance.now();
    await trip("three");
    expect(performance.now() - asked).toBeLessThan(390);
    await Promise.all(all);
    await pool.close();
  }, 60_000);

  test("end a wait at its limit, and when whoever asked is gone", async () => {
    const pool = createAppConnections({ ...login(), size: 1, waitMs: 300 });
    const held = pool.trip({ app: "a", readOnly: true, limits }, (query) => query("select pg_sleep(1)"));
    await expect(pool.trip({ app: "b", readOnly: true, limits }, async () => {})).rejects.toMatchObject({
      kind: "timed_out",
    });
    const left = pool.trip({ app: "c", readOnly: true, limits, signal: AbortSignal.timeout(50) }, async () => {});
    await expect(left).rejects.toMatchObject({ name: "TimeoutError" });
    await held;
    await pool.close();
  }, 60_000);

  test("bring nothing of one app's session to the next", async () => {
    const pool = createAppConnections({ ...login(), size: 1 });
    const trip = <T>(work: Parameters<typeof pool.trip<T>>[1]) =>
      pool.trip({ app: "a", readOnly: false, limits }, work);
    await trip(async (query) => {
      await query(
        "select set_config('work_mem', '123MB', false), set_config('statement_timeout', '0', false), pg_advisory_lock(7)",
      );
      await query("prepare left_behind as select 1");
      await query("listen left_behind");
    });
    const [[memory, prepared, locks, channels] = []] = await trip((query) =>
      query(`select current_setting('work_mem'), (select count(*) from pg_prepared_statements),
        (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()), (select count(*) from pg_listening_channels())`),
    );
    expect([memory, Number(prepared), Number(locks), Number(channels)]).toEqual(["4MB", 0, 0, 0]);
    await pool.close();
  }, 60_000);
});

describe.skipIf(!SERVER || !POOLER)("a pooler", () => {
  const through = async (which: string) => {
    const databases = await serve(worlds.owner, { url: `${POOLER}/${which}`, size: 2 });
    return { databases, status: await databases.start() };
  };
  test("that keeps a session is as good as no pooler", async () => {
    const { databases, status } = await through("session");
    expect(status).toEqual({ state: "on" });
    expect(await write(databases, await appOf(worlds.owner), "select 1 as one")).toMatchObject({ rows: [["1"]] });
  }, 60_000);

  test("that keeps none has apps off, which run no statement", async () => {
    const { databases, status } = await through("transaction");
    expect(status).toEqual({ state: "off", reason: "pooler" });
    const failure = await refused(write(databases, await appOf(worlds.owner), "select 1 as one"));
    expect(failure).toEqual({ code: "unreachable", reason: "database", retryable: true });
  }, 60_000);

  test("whose own pool is too small for apps says that", async () => {
    expect((await through("small")).status).toEqual({ state: "off", reason: "pooler_small" });
  }, 60_000);
});

describe.skipIf(!SERVER)("a server whose database user", () => {
  const as = async (user: string, rights: string) => {
    const { admin, orgId } = worlds.owner;
    await admin.unsafe(`create role ${user} login ${rights} password '${new URL(SERVER as string).password}'`);
    const handle = createDatabase({ url: urlOf("owner_apps", user), poolMax: 2 });
    try {
      return await (await serve({ ...worlds.owner, orgId, db: handle.db })).start();
    } finally {
      await handle.close();
    }
  };
  test("may make no roles has apps off, and says why", async () => {
    expect(await as("no_roles", "nocreaterole")).toEqual({ state: "off", reason: "roles" });
  });

  test("can't close what is open to everyone has apps off, and says why", async () => {
    // A database of someone else's: whoever only works in it may not take the right to `public` from the others.
    const root = connect(SERVER as string);
    await root.unsafe(`create role guest login createrole password '${new URL(SERVER as string).password}'`);
    await root.unsafe("create database lent");
    const admin = connect(urlOf("lent"));
    const migrated = createDatabase({ url: urlOf("lent"), poolMax: 2 });
    const handle = createDatabase({ url: urlOf("lent", "guest"), poolMax: 2 });
    try {
      await migrated.migrate();
      await admin.unsafe("grant create on database lent to guest; grant all on all tables in schema public to guest");
      const databases = await serve({ ...worlds.owner, db: handle.db }, { url: urlOf("lent", "guest") });
      expect(await databases.start()).toEqual({ state: "off", reason: "open" });
    } finally {
      for (const one of [migrated, handle]) await one.close();
      for (const one of [admin, root]) await one.end({ timeout: 1 });
    }
  }, 120_000);
});

describe.skipIf(!SERVER)("what the operator reads of the database's health", () => {
  test("says an app by its id, and nothing that its code named", async () => {
    const world = worlds.superuser;
    const databases = await serve(world);
    await databases.start();
    const app = await appOf(world);
    await databases.changeTables(app, ["create table secret_cards (secret_number text)"]);
    const name = await nameOf(world, app);
    const table = `"${name}".secret_cards`;
    const [locked, over] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const lock = world.admin.begin(async (tx) => {
      await tx.unsafe(`lock table ${table} in access exclusive mode`);
      locked.resolve();
      await over.promise;
    });
    await locked.promise;
    // The app's own statement, and one of the server's that reads its tables: both wait.
    const waiting = [
      write(databases, app, "select secret_number from secret_cards"),
      world.admin.unsafe(`select secret_number from ${table}`).execute(),
    ];
    const read = async () => {
      for (let i = 0; i < 40; i++) {
        const health = await operatorDbHealth(world.db);
        if (health.locks.length === 2) return health;
        await Bun.sleep(50);
      }
      throw new Error("they never waited");
    };
    const { sessions, locks } = await read().finally(over.resolve);
    await Promise.all([lock, ...waiting]);
    expect(locks.map(({ appId, relation }) => ({ appId, relation }))).toEqual([
      { appId: app.id, relation: null },
      { appId: app.id, relation: null },
    ]);
    const its = sessions.filter(({ appId }) => appId === app.id);
    expect(its.map(({ fingerprint }) => fingerprint)).toEqual([null, null, null]);
    expect(JSON.stringify([sessions, locks])).not.toMatch(/secret_|app_[0-9a-f]{32}/);
  }, 60_000);
});
