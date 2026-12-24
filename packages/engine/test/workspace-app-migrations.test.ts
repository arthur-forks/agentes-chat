/** App migrations (ADR 0404 §7) on PGlite. What takes two connections is in `app-database/postgres.test.ts`. */

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  APP_DATABASE_BYTES,
  APP_SQL_TRIP_MS,
  type AppConnections,
  AppDatabaseError,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { eq, schema } from "@agenteschat/db";
import {
  type AppDatabases,
  type AppSubmissionAnswer,
  createAppDatabases,
  freshGrantedKeys,
  grantKey,
  submitAppVersion,
  toolAllowScope,
} from "../src/index";
import { builtOnce, sourceWith } from "./app-database/versions";
import { type Fixture, setup } from "./fixtures";

const { build, retire, seen, close } = builtOnce();
afterAll(close);

let f: Fixture;
let store: ReturnType<typeof createMemoryBlobStore>;
let databases: AppDatabases;
let app: { id: string; orgId: string };
const real = () => createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>);
/** The server's part of it, as a process that starts has it. */
async function serve(connections: AppConnections = real()) {
  databases = createAppDatabases({ db: f.db, connections, login: null, blobs: () => singleStoreResolver(store) });
  expect(await databases.start()).toEqual({ state: "on" });
}
beforeEach(async () => {
  Object.assign(seen, { builds: 0, hosts: [], tools: (tools: unknown) => tools });
  f = await setup();
  store = createMemoryBlobStore();
  const [row] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "orders", name: "Orders", ownerUserId: f.owner.id })
    .returning({ id: schema.workspaceApps.id, orgId: schema.workspaceApps.orgId });
  app = row as typeof app;
  await serve();
});
afterEach(() => f.close());

const submit = (base: number | null, migrations: Record<string, string>) =>
  submitAppVersion(
    {
      db: f.db,
      blobs: singleStoreResolver(store),
      appSandbox: { build, retire },
      appDatabases: databases,
      rateLimiter: createMemoryRateLimiter(),
    },
    {
      orgId: app.orgId,
      appId: app.id,
      base,
      files: sourceWith(migrations),
      message: "It keeps orders",
      by: { userId: f.owner.id },
    },
  );
const problems = (answer: AppSubmissionAnswer) =>
  answer.ok ? "it was built" : answer.problems.map(({ text }) => text);
const live = async () => {
  const [row] = await f.db
    .select({ number: schema.workspaceAppVersions.number })
    .from(schema.workspaceApps)
    .leftJoin(schema.workspaceAppVersions, eq(schema.workspaceAppVersions.id, schema.workspaceApps.liveVersionId));
  return row?.number ?? null;
};
const run = async (text: string) =>
  JSON.parse(await databases.run(app, [{ text, values: [] }], { readOnly: false }))[0].rows as string[][];
const hasTable = (name: string) =>
  run(`select 1 from ${name}`).then(
    () => true,
    () => false,
  );

const FIRST = { "0001_orders.sql": "create table orders (id int primary key, name text not null);" };
const SECOND = {
  ...FIRST,
  "0002_size.sql": "-- a size, for some\nalter table orders add column size text;\ncreate index on orders (size);",
};

describe("a Version that brings App migrations", () => {
  test("has them applied as it goes live, and the next one brings only what is new", async () => {
    expect(await submit(null, FIRST)).toMatchObject({ ok: true, live: true });
    await run("insert into orders values (1, 'Bolts')");
    expect(await submit(1, SECOND)).toMatchObject({ ok: true, live: true });
    expect(await run("select id, name, size from orders")).toEqual([["1", "Bolts", null as unknown as string]]);
    // Nothing of the tables changes: it is live with its build.
    expect(await submit(2, SECOND)).toMatchObject({ ok: true, live: true });
    expect(await live()).toBe(3);
  });

  test("applies nothing where one fails, says which and why, and leaves the live one and its data", async () => {
    await submit(null, FIRST);
    await run("insert into orders values (1, 'Bolts')");
    const failed = await submit(1, {
      ...SECOND,
      "0003_people.sql":
        "create table people (id int);\n\n-- it is there already\nalter table orders add column name text;",
    });
    expect(failed).toMatchObject({
      ok: true,
      live: false,
      version: { number: 2 },
      heldBack: {
        file: "migrations/0003_people.sql",
        line: 4,
        text: 'migrations/0003_people.sql, line 4: the database refused it: column "name" of relation "orders" already exists (42701)',
        why: "source",
      },
    });
    expect(await live()).toBe(1);
    expect([await hasTable("people"), await run("select * from orders")]).toEqual([false, [["1", "Bolts"]]]);

    // It was never applied, so it may be mended where it stands.
    const mended = { ...SECOND, "0003_people.sql": "create table people (id int)" };
    expect(await submit(2, mended)).toMatchObject({ ok: true, live: true });
    expect([await live(), await hasTable("people")]).toEqual([3, true]);
  });

  test("names the file of what a table checks only at the end", async () => {
    const answer = await submit(null, {
      "0001_a.sql":
        "create table a (id int primary key); create table b (a int, foreign key (a) references a deferrable initially deferred); insert into b values (7);",
      "0002_b.sql": "create table c (id int)",
    });
    expect(answer).toMatchObject({ live: false, heldBack: { file: "migrations/0001_a.sql" } });
    expect(answer).toMatchObject({ heldBack: { text: expect.stringContaining("violates foreign key constraint") } });
  });

  test("holds a constraint to its own time in every file, as each would be alone", async () => {
    const answer = await submit(null, {
      "0001_a.sql":
        "create table a (id int primary key); create table b (a int, foreign key (a) references a deferrable)",
      // Checked at once, so nothing of it is still to be checked when the table changes.
      "0002_b.sql": "insert into a values (1); insert into b values (1); alter table b add column n int",
      // Checked at the end: the two rows name each other.
      "0003_c.sql": `create table c (id int primary key, other int, foreign key (other) references c deferrable initially deferred);
        insert into c values (1, 2); insert into c values (2, 1)`,
      "0004_d.sql": "alter table c add column n int; insert into c values (3, 4); insert into c values (4, 3)",
    });
    expect(answer).toMatchObject({ ok: true, live: true });
  });

  test("may still drop a table where the app's data has no room left", async () => {
    await submit(null, FIRST);
    await databases.check();
    await f.db.update(schema.workspaceAppDatabases).set({ bytes: APP_DATABASE_BYTES });
    expect(await submit(1, SECOND)).toMatchObject({ live: false, heldBack: { why: "full" } });
    expect(await submit(2, { ...FIRST, "0002_drop.sql": "drop table orders" })).toMatchObject({ live: true });
  });

  test("is kept without touching the data where the app was archived meanwhile", async () => {
    await submit(null, FIRST);
    const { get } = store;
    // What it does first once it is kept: its files are read.
    store.get = async (...asked) => {
      await f.db.update(schema.workspaceApps).set({ archivedAt: new Date() });
      return get(...asked);
    };
    expect(await submit(1, SECOND)).toMatchObject({ live: false, heldBack: { why: "archived" } });
    await expect(run("select size from orders")).rejects.toMatchObject({ failure: { code: "sql_error" } });
    expect(await live()).toBe(1);
  });

  test("is kept without touching the data while it waits for an approval", async () => {
    await submit(null, FIRST);
    seen.hosts = ["example.com"];
    expect(await submit(1, SECOND)).toMatchObject({ ok: true, live: false });
    await expect(run("select size from orders")).rejects.toMatchObject({ failure: { code: "sql_error" } });
    expect(await live()).toBe(1);
  });
});

test("the Building guide's own example makes its tables", async () => {
  const guide = await Bun.file(new URL("../../app/skills/data.md", import.meta.url)).text();
  const [, file, text] = /```sql\n-- migrations\/(\S+)\n([\s\S]*?)```/.exec(guide) ?? [];
  expect(await submit(null, { [file as string]: text as string })).toMatchObject({ ok: true, live: true });
  expect(await hasTable("visits")).toBe(true);
});

describe("before anything is built", () => {
  test.each<[string, Record<string, string>, string]>([
    ["a number left out", { "0001_a.sql": "select 1", "0003_c.sql": "select 1" }, "migrations/0002_… is missing"],
    ["a first that isn't 1", { "0002_a.sql": "select 1" }, "migrations/0001_… is missing"],
    ["one number twice", { "0001_a.sql": "select 1", "0001_b.sql": "select 1" }, "have one number"],
    ["another file among them", { "readme.md": "Hello" }, "holds App migrations alone"],
    [
      "a text that isn't SQL",
      { "0001_a.sql": "select 1;\ncreat table t ()" },
      'line 2: an App migration can\'t have this text: syntax error at or near "creat"',
    ],
    ["nothing in it", { "0001_a.sql": "-- soon" }, "no statement in it"],
    [
      "what no statement of an app's may be",
      { "0001_a.sql": "create table t (v text default pg_sleep(1)::text)" },
      "the function pg_sleep()",
    ],
    [
      "a mark of its own",
      { "0001_a.sql": "comment on schema app_1 is 'Shaped by Version 1'" },
      "a comment on a schema",
    ],
    ["a transaction of its own", { "0001_a.sql": "begin; create table t (id int); commit" }, "TRANSACTION"],
    ["one file too large", { "0001_a.sql": `select '${"x".repeat(1024 * 1024)}'` }, "larger than 1 MB"],
  ])("%s is refused, by its file", async (_, migrations, words) => {
    const answer = await submit(null, migrations);
    expect(problems(answer)).toEqual([expect.stringContaining(words)]);
    expect(answer).toMatchObject({ problems: [{ kind: "migration", file: expect.stringMatching(/^migrations\//) }] });
    expect(seen.builds).toBe(0);
  });

  test("an enum one file makes may be a column's type in the next", async () => {
    const answer = await submit(null, {
      "0001_mood.sql": "create type mood as enum ('sad', 'ok')",
      "0002_people.sql": "create table people (feels mood); alter type mood rename to feeling;",
      "0003_more.sql": "alter table people add column felt feeling;",
    });
    expect(answer).toMatchObject({ ok: true, live: true });
  });

  test("an applied one that is edited, renamed or gone is refused, whatever the newest source holds", async () => {
    await submit(null, SECOND);
    // The newest Version isn't what was applied: its own last one failed.
    await submit(1, { ...SECOND, "0003_bad.sql": "drop table gone" });
    const { "0002_size.sql": size, ...first } = SECOND;
    const cases: [Record<string, string>, string][] = [
      [
        { ...SECOND, "0002_size.sql": `${size} ` },
        "migrations/0002_size.sql was applied already, so it can't change. Put it back as it is in Version 1",
      ],
      [
        { ...first, "0002_sizes.sql": size },
        "migrations/0002_sizes.sql stands where migrations/0002_size.sql was applied already",
      ],
      [first, "migrations/0002_size.sql was applied already and is gone from the source"],
      [{}, "migrations/0001_orders.sql was applied already and is gone"],
    ];
    seen.builds = 0;
    for (const [migrations, words] of cases)
      expect(problems(await submit(2, migrations))).toContainEqual(expect.stringContaining(words));
    expect(seen.builds).toBe(0);
    expect(await submit(2, SECOND)).toMatchObject({ ok: true, live: true });
  });

  test("an app that is stopped builds nothing until it runs again", async () => {
    await submit(null, FIRST);
    await f.db.update(schema.workspaceAppDatabases).set({ broken: "a function of another app's" });
    seen.builds = 0;
    await expect(submit(1, SECOND)).rejects.toMatchObject({ code: "workspace_app.not_building" });
    expect(seen.builds).toBe(0);
  });

  test("a server whose database takes nothing now says so, and blames no source", async () => {
    databases = createAppDatabases({ db: f.db, connections: real(), login: null });
    await expect(submit(null, FIRST)).rejects.toMatchObject({ code: "workspace_app.not_building" });
    expect(seen.builds).toBe(0);
  });
});

/** `when`: just before the migrations are kept, or just after. What it was doing next never happens. */
const dies = (when: "before" | "after", how: () => Error = () => new Error("the process is gone")) => {
  const connections = real();
  return serve({
    ...connections,
    trip: async (trip, work) => {
      // Only the migrations' own trip.
      if (trip.limits.tripMs <= APP_SQL_TRIP_MS) return connections.trip(trip, work);
      await connections.trip(trip, async (query) => {
        await work(query);
        if (when === "before") throw how();
      });
      throw how();
    },
  });
};

describe("a server that ends as a Version goes live", () => {
  test("before they are kept leaves nothing of them, and the next Version applies them", async () => {
    await submit(null, FIRST);
    await dies("before");
    await expect(submit(1, SECOND)).rejects.toThrow("the process is gone");
    await serve();
    expect(await live()).toBe(1);
    await expect(run("select size from orders")).rejects.toMatchObject({ failure: { code: "sql_error" } });
    expect(await submit(2, SECOND)).toMatchObject({ ok: true, live: true });
    await run("select size from orders");
  });

  test("after they are kept leaves a Version that the next start makes live", async () => {
    await submit(null, FIRST);
    await dies("after");
    await expect(submit(1, SECOND)).rejects.toThrow("the process is gone");
    expect(await live()).toBe(1);
    await run("select size from orders");
    await serve();
    expect(await live()).toBe(2);
    expect(await databases.check()).toEqual([]);
  });

  test("or that the next change makes live first, and never runs twice", async () => {
    await submit(null, FIRST);
    await dies("after");
    await expect(submit(1, SECOND)).rejects.toThrow("the process is gone");
    // Another process of the server's, which was there all along.
    databases = createAppDatabases({ db: f.db, connections: real(), login: null });
    await expect(submit(2, { ...SECOND, "0002_size.sql": "select 1" })).resolves.toMatchObject({ ok: false });
    expect(await live()).toBe(2);
    // Whoever made the next change isn't who made this one live.
    const entries = await f.db
      .select({ actorId: schema.auditLog.actorId, details: schema.auditLog.details })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "workspace_app.version_live"));
    expect(entries.find(({ details }) => (details as { version: number }).version === 2)).toMatchObject({
      actorId: null,
    });
  });

  test("a connection lost as they were kept is asked again whether they were", async () => {
    await submit(null, FIRST);
    await dies("after", () => new AppDatabaseError("unreachable", "the connection has ended", "08006", true));
    expect(await submit(1, SECOND)).toMatchObject({ ok: true, live: true });
    expect(await live()).toBe(2);
  });
});

describe("a tool offered to agents that a Version with App migrations takes away", () => {
  const offers = () => f.db.select().from(schema.workspaceAppTools);
  const given = async () =>
    (await freshGrantedKeys(f.db, f.org.id, f.agent.id)).has(grantKey(app.id, toolAllowScope("orders_run")));
  beforeEach(async () => {
    await submit(null, FIRST);
    await f.db
      .insert(schema.workspaceAppTools)
      .values({ orgId: app.orgId, appId: app.id, tool: "run", kind: "read", approval: "app" });
    await f.db.insert(schema.agentScopes).values({
      orgId: app.orgId,
      agentId: f.agent.id,
      connectionId: app.id,
      scope: toolAllowScope("orders_run"),
    });
    seen.tools = () => [];
  });
  const withdrawn = async (actor: { actorType: string; actorId: string | null }) => {
    expect([await offers(), await given()]).toEqual([[], false]);
    const entries = await f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "workspace_app.tool_withdrawn"));
    expect(entries).toMatchObject([{ ...actor, details: { tool: "run", reason: "version" } }]);
  };

  test("is offered no longer once that is live, and until then it is", async () => {
    expect(await submit(1, { ...FIRST, "0002_bad.sql": "drop table gone" })).toMatchObject({ live: false });
    expect([await offers(), await given()]).toMatchObject([[{ tool: "run" }], true]);
    expect(await submit(2, SECOND)).toMatchObject({ live: true });
    await withdrawn({ actorType: "person", actorId: f.owner.id });
  });

  test("nor where the next start is what makes it live", async () => {
    await dies("after");
    await expect(submit(1, SECOND)).rejects.toThrow("the process is gone");
    expect(await offers()).toHaveLength(1);
    await serve();
    expect(await live()).toBe(2);
    // Whoever had it built is not whoever makes it live now.
    await withdrawn({ actorType: "system", actorId: null });
  });
});

describe("a name that leaves the server's lists", () => {
  test("has every applied migration checked again as a server with other lists starts", async () => {
    await submit(null, FIRST);
    const [file] = await f.db
      .select({ key: schema.workspaceAppFiles.blobKey })
      .from(schema.workspaceAppFiles)
      .innerJoin(
        schema.workspaceAppVersionFiles,
        eq(schema.workspaceAppVersionFiles.fileId, schema.workspaceAppFiles.id),
      )
      .where(eq(schema.workspaceAppVersionFiles.path, "migrations/0001_orders.sql"));
    const put = async (text: string) => {
      await store.put(file?.key as string, new TextEncoder().encode(text), { contentType: "text/plain" });
      await f.db
        .update(schema.workspaceAppFiles)
        .set({ sha256: createHash("sha256").update(text).digest("hex") })
        .where(eq(schema.workspaceAppFiles.blobKey, file?.key as string));
    };
    // As a server had it whose list still held the name, and that checked it then.
    await put("create table orders (id int primary key, name text default pg_backend_pid()::text)");
    const refused = () =>
      run("select 1 from orders").then(
        () => null,
        (error) => error.failure,
      );
    /** What the app is Paused for by the platform, as the check wrote it down. */
    const noted = async () => (await f.db.select().from(schema.workspaceApps))[0]?.notedPauses;
    await serve();
    expect(await refused()).toBeNull();
    await f.db.update(schema.workspaceAppDatabases).set({ checkedLists: "older" });
    await serve();
    expect(await refused()).toEqual({ code: "paused", reason: "database", retryable: false });
    expect(await noted()).toEqual(["database"]);
    const [row] = await f.db.select().from(schema.workspaceAppDatabases);
    // Which one, and nothing the app itself named.
    expect(row?.broken).toBe("its App migration 1 no longer passes the server's lists");
    // It stays so for every later look, until they pass.
    expect(await databases.check()).toHaveLength(1);
    await put(FIRST["0001_orders.sql"]);
    expect(await databases.check()).toEqual([]);
    await serve();
    expect(await refused()).toBeNull();
    expect(await noted()).toEqual([]);
  });
});
