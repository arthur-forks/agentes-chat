/** A person takes an app's data out (ADR 0404 §12). The same read as a real server's user: `app-database/postgres.test.ts`. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { eq, schema } from "@agenteschat/db";
import {
  type AppDatabases,
  appDownloadFile,
  appsWithData,
  appTables,
  askAppDownload,
  createAppDatabases,
  createJobHandlers,
  createRole,
  processOutbox,
  removeWorkspaceApp,
  setAppsOn,
  setMemberRoles,
} from "../src/index";
import { readZip } from "../src/zip";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
let databases: AppDatabases;
let deps: { db: Fixture["db"]; blobs: NonNullable<Fixture["artifactDeps"]["blobs"]> };
beforeEach(async () => {
  f = await setup();
  deps = { db: f.db, blobs: f.artifactDeps.blobs };
  databases = createAppDatabases({
    db: f.db,
    connections: createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>),
    login: null,
  });
  await databases.start();
});
afterEach(async () => {
  setAppsOn(false);
  await f.close();
});

/** An app of `owner`'s with these tables. */
async function appOf(owner: string, handle: string, ...tables: string[]) {
  const [app] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle, name: handle.toUpperCase(), ownerUserId: owner })
    .returning();
  const made = app as { id: string; orgId: string };
  await databases.changeTables(made, tables);
  return made;
}
const write = (app: { id: string; orgId: string }, text: string, ...values: string[]) =>
  databases.run(app, [{ text, values }], { readOnly: false });
const by = (userId: string, app: { id: string }) => ({ orgId: f.org.id, userId, appId: app.id });
/** The jobs due at a time, run as the server's workers do. */
const work = (at = new Date()) =>
  processOutbox(f.db, createJobHandlers({ ...f.jobDeps, artifacts: f.artifactDeps }), { workerId: "t", now: at });
/** Every file of the person's zip, as they would open it. */
async function opened(userId: string, app: { id: string }) {
  const file = await appDownloadFile(deps, by(userId, app));
  const bytes = (await file.store.get(file.key))?.body as Uint8Array;
  expect(bytes.length).toBe(file.size);
  const files = readZip(bytes, { maxFiles: 100, maxBytes: 100 * 1024 * 1024 });
  return Object.fromEntries(
    files.map(({ path, data }) => {
      const lines = new TextDecoder().decode(data).split("\n");
      expect(lines.pop()).toBe("");
      return [path, lines.map((line) => JSON.parse(line))];
    }),
  );
}

test("the owner gets every table, whatever its rows hold", async () => {
  const app = await appOf(
    f.owner.id,
    "orders",
    "create type size as enum ('small', 'big')",
    "create table items (id int primary key, r text, size size, tags text[], extra jsonb, at timestamptz, file bytea)",
    "create table empty (id int)",
    'create table "Empty" (id int)',
    "create table wide (id int, body text)",
    "create view seen as select id from items",
  );
  await write(
    app,
    `insert into items values (1, $1, 'big', array['a', 'b"'], '{"n": 12345678901234567890}', '2026-12-23 10:00+00', '\\x00ff'), (2, null, null, null, null, null, null)`,
    'ação\n"—" 😀',
  );
  // More rows than one fetch, and one that comes in pieces, cut inside its characters.
  await write(app, "insert into wide select i, 'x' from generate_series(1, 1200) i");
  await write(app, "insert into wide values (0, $1)", `a${"é".repeat(150_000)}`);

  const asked = await askAppDownload(deps, by(f.owner.id, app));
  expect(asked).toMatchObject({ state: "making", size: null });
  expect(appDownloadFile(deps, by(f.owner.id, app))).rejects.toMatchObject({ code: "workspace_app.no_download" });
  // Asked again while it is being made, it is the same one.
  expect((await askAppDownload(deps, by(f.owner.id, app))).id).toBe(asked.id);
  await work();

  const files = await opened(f.owner.id, app);
  expect(Object.keys(files).sort()).toEqual(["Empty.jsonl", "empty_2.jsonl", "items.jsonl", "wide.jsonl"]);
  expect(files["items.jsonl"]).toEqual([
    {
      id: 1,
      r: 'ação\n"—" 😀',
      size: "big",
      tags: ["a", 'b"'],
      // biome-ignore lint/correctness/noPrecisionLoss: the file holds every digit; this reader rounds it.
      extra: { n: 12345678901234567890 },
      at: "2026-12-23T10:00:00+00:00",
      file: "\\x00ff",
    },
    { id: 2, r: null, size: null, tags: null, extra: null, at: null, file: null },
  ]);
  expect(files["empty_2.jsonl"]).toEqual([]);
  expect(files["wide.jsonl"]).toHaveLength(1201);
  expect((files["wide.jsonl"] as { id: number; body: string }[]).at(-1)?.body).toBe(`a${"é".repeat(150_000)}`);

  const said = await f.db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, app.id));
  expect(said).toMatchObject([
    { action: "workspace_app.data_downloaded", actorId: f.owner.id, details: { app: "ORDERS", handle: "orders" } },
  ]);
});

test("only its owner and whoever manages the workspace's apps may, each a zip of their own", async () => {
  const [ana, bia, caio] = [
    await addMember(f.db, f.org.id, "member", "Ana"),
    await addMember(f.db, f.org.id, "member", "Bia"),
    await addMember(f.db, f.org.id, "member", "Caio"),
  ];
  const keepers = await createRole(f.db, f.owner.id, f.org.id, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(f.db, f.owner.id, f.org.id, caio.id, [keepers.id]);
  const app = await appOf(ana.id, "crm", "create table people (id int)");
  // One that has no table has nothing to take out.
  await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "bare", name: "bare", ownerUserId: ana.id });

  const seen = async (userId: string) => (await appsWithData(f.db, { orgId: f.org.id, userId })).map((a) => a.handle);
  expect(await seen(ana.id)).toEqual(["crm"]);
  expect(await seen(f.owner.id)).toEqual(["crm"]);
  expect(await seen(caio.id)).toEqual(["crm"]);
  expect(await seen(bia.id)).toEqual([]);
  expect(askAppDownload(deps, by(bia.id, app))).rejects.toMatchObject({ code: "workspace_app.not_found" });

  await askAppDownload(deps, by(ana.id, app));
  await askAppDownload(deps, by(f.owner.id, app));
  await work();
  expect(await opened(ana.id, app)).toEqual({ "people.jsonl": [] });
  expect(await opened(f.owner.id, app)).toEqual({ "people.jsonl": [] });
  expect(appDownloadFile(deps, by(bia.id, app))).rejects.toMatchObject({ code: "workspace_app.no_download" });
});

test("what it keeps is read by the same people: its tables, their rows and bytes, and no row", async () => {
  setAppsOn(true);
  const [ana, bia] = [
    await addMember(f.db, f.org.id, "member", "Ana"),
    await addMember(f.db, f.org.id, "member", "Bia"),
  ];
  const app = await appOf(ana.id, "crm", "create table people (id int)", 'create table "Notes" (id int, body text)');
  await write(app, "insert into people select i from generate_series(1, 1200) i");
  await f.db.insert(schema.workspaceAppAudience).values({ orgId: f.org.id, appId: app.id, level: "edit" });
  const read = (userId: string) => appTables(f.db, { orgId: f.org.id, userId, app: "crm" });

  const { tables, download } = await read(ana.id);
  expect(tables).toMatchObject([
    { name: "Notes", rows: 0, more: false },
    { name: "people", rows: 1200, more: false },
  ]);
  expect(tables?.[1]?.bytes).toBeGreaterThan(tables?.[0]?.bytes ?? 0);
  expect(download).toBeNull();
  await askAppDownload(deps, by(ana.id, app));
  expect(await read(ana.id)).toMatchObject({ download: { state: "making" } });
  // Whoever manages the apps reads it too, with no zip of theirs, and the edit level doesn't.
  expect(await read(f.owner.id)).toMatchObject({ tables, download: null });
  expect(read(bia.id)).rejects.toMatchObject({ code: "workspace_app.not_found" });

  await f.db.update(schema.workspaceAppDatabases).set({ broken: "a table of another role" });
  expect(await read(ana.id)).toMatchObject({ tables: null });
});

test("counting stops at a number, and an app with no table has none", async () => {
  setAppsOn(true);
  const app = await appOf(f.owner.id, "big", "create table lots (id int)");
  await write(app, "insert into lots select i from generate_series(1, 100001) i");
  await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "bare", name: "bare", ownerUserId: f.owner.id });
  const read = (handle: string) => appTables(f.db, { orgId: f.org.id, userId: f.owner.id, app: handle });
  expect((await read("big")).tables).toMatchObject([{ rows: 100_000, more: true }]);
  expect(await read("bare")).toMatchObject({ tables: [], download: null });
});

test("a hold and a deletion on its way leave it open, a suspension doesn't", async () => {
  const app = await appOf(f.owner.id, "crm", "create table people (id int)");
  const stands = (set: Partial<typeof schema.organizations.$inferInsert>) =>
    f.db.update(schema.organizations).set(set).where(eq(schema.organizations.id, f.org.id));
  await stands({ standing: "hold", deletionRequestedAt: new Date(), deletionDueAt: new Date(Date.now() + 86_400_000) });
  await askAppDownload(deps, by(f.owner.id, app));
  await work();
  expect(await opened(f.owner.id, app)).toEqual({ "people.jsonl": [] });

  // Suspended while another is on its way: that one is never written.
  await askAppDownload(deps, by(f.owner.id, app));
  await stands({ standing: "suspended" });
  await work();
  expect(askAppDownload(deps, by(f.owner.id, app))).rejects.toMatchObject({ code: "org.suspended" });
  await stands({ standing: "active" });
  const [data] = await appsWithData(f.db, { orgId: f.org.id, userId: f.owner.id });
  expect(data?.download).toMatchObject({ state: "failed" });
});

test("a zip goes after a day, when another is asked for, and with its app", async () => {
  const app = await appOf(f.owner.id, "crm", "create table people (id int)");
  const make = async () => {
    await askAppDownload(deps, by(f.owner.id, app));
    await work();
    const { store, key } = await appDownloadFile(deps, by(f.owner.id, app));
    return async () => (await store.get(key)) !== null;
  };
  const first = await make();
  const second = await make();
  await work();
  expect([await first(), await second()]).toEqual([false, true]);
  await work(new Date(Date.now() + 25 * 3600_000));
  expect(await second()).toBe(false);
  expect(appDownloadFile(deps, by(f.owner.id, app))).rejects.toMatchObject({ code: "workspace_app.no_download" });
  const third = await make();
  await removeWorkspaceApp(deps, app);
  expect(await third()).toBe(false);
});

test("one cut short is written again, and a table that can't be read says so in the end", async () => {
  const app = await appOf(f.owner.id, "crm", "create table people (id int)");
  const { store } = await deps.blobs.forOrg(f.org.id);
  const put = store.parts.put;
  let left = 1;
  store.parts.put = (...args) => (left-- > 0 ? Promise.reject(new Error("the bucket is out")) : put(...args));
  await askAppDownload(deps, by(f.owner.id, app));
  await work();
  await work(new Date(Date.now() + 60_000));
  expect(await opened(f.owner.id, app)).toEqual({ "people.jsonl": [] });

  left = Number.POSITIVE_INFINITY;
  await askAppDownload(deps, by(f.owner.id, app));
  for (let hour = 0; hour < 4; hour++) await work(new Date(Date.now() + hour * 3600_000));
  const [data] = await appsWithData(f.db, { orgId: f.org.id, userId: f.owner.id });
  expect(data?.download).toMatchObject({ state: "failed" });
});

test("nothing leaves an app whose database isn't as the server made it", async () => {
  const app = await appOf(f.owner.id, "orders", "create table t (id int)");
  await f.db.update(schema.workspaceAppDatabases).set({ broken: "its role may log in", brokenAt: new Date() });
  await askAppDownload(deps, by(f.owner.id, app));
  await work();
  const [data] = await appsWithData(f.db, { orgId: f.org.id, userId: f.owner.id });
  expect(data?.download).toMatchObject({ state: "failed" });
});
