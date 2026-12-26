import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { orgTopic, singleStoreResolver } from "@agenteschat/adapters";
import type { AppSandboxStatus } from "@agenteschat/adapters/app-sandbox";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { eq, like, schema } from "@agenteschat/db";
import {
  type AppDatabaseStatus,
  type AppDatabases,
  areAppsOn,
  createRole,
  enableProductEvents,
  forgetAppsUsed,
  PRODUCT_EVENT_JOB,
  type ProductEventPayload,
  setMemberRoles,
  setReleased,
  submitAppVersion,
} from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { until } from "../../../packages/engine/test/stream-fixtures";
import { watchAppDatabases } from "../src/app-database";
import { watchAppSandbox } from "../src/app-sandbox";
import { createLogger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, listen, ORIGIN, seedOrg, signUp, type TestServer } from "./harness";

const OLD = {
  state: "unsupported",
  kernel: "6.1.0",
  landlockAbi: 2,
  sockets: "none",
  runtime: "1.20261209.1",
  processes: 0,
  vanished: 0,
  killed: [],
} satisfies AppSandboxStatus;

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe("whether this server runs Workspace apps", () => {
  const PATH = "/api/app/workspace-apps";

  test("off with no App sandbox set, for the installation's owner alone", async () => {
    t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const other = browser(t);
    await signUp(other, "other@example.com");
    expect(await (await owner(PATH)).json()).toEqual({ state: "off", database: null, kernel: null });
    expect((await other(PATH)).status).toBe(404);
    expect((await browser(t)(PATH)).status).toBe(401);
  });

  test("on, down and back as the App sandbox is, and why where its Linux is too old", async () => {
    const sandbox = createFakeAppSandbox();
    let status = sandbox.status;
    t = await createTestServer({ appSandbox: { ...sandbox, status: () => status() } });
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const read = async () => (await owner(PATH)).json();
    expect(await read()).toMatchObject({ state: "on" });
    sandbox.down();
    expect(await read()).toEqual({ state: "unreachable", database: null, kernel: null });
    sandbox.up();
    expect(await read()).toMatchObject({ state: "on" });
    status = async () => OLD;
    expect(await read()).toEqual({ state: "unsupported", database: null, kernel: "6.1.0" });
    await sandbox.close();
  });

  test("off, and why, while the database can't keep their data: nobody is offered to build one", async () => {
    const sandbox = createFakeAppSandbox();
    let status: AppDatabaseStatus = { state: "off", reason: "pooler" };
    t = await createTestServer({
      appSandbox: sandbox,
      appDatabases: { status: () => status } as unknown as AppDatabases,
    });
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId } = await seedOrg(owner);
    const kernel = expect.any(String);
    // Drawn in the roles' editor; the key itself is an administrator's either way.
    const offered = async () => {
      const { areas } = (await (await owner(`/api/app/organizations/${orgId}/roles`)).json()) as { areas: object[] };
      return JSON.stringify(areas).includes("build_apps");
    };
    expect(await (await owner(PATH)).json()).toEqual({ state: "database", database: "pooler", kernel });
    expect([areAppsOn(), await offered()]).toEqual([false, false]);
    // As a server that is only starting does, whose apps are there in a moment.
    status = { state: "starting" };
    expect(await (await owner(PATH)).json()).toEqual({ state: "on", database: null, kernel });
    expect([areAppsOn(), await offered()]).toEqual([true, true]);
    await sandbox.close();
  });

  test("never on agentes.chat itself", async () => {
    t = await createTestServer({ env: { PUBLIC_URL: "https://app.agentes.chat", ALLOW_SIGNUP: "true" } });
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    expect((await owner(PATH)).status).toBe(404);
  });
});

test("the log hears once that the App sandbox went down and once that it is back, nothing of a restart, and which processes vanished", async () => {
  const lines: string[] = [];
  const ended: string[] = [];
  const log = {
    info: (msg: string) => void lines.push(`info ${msg}`),
    error: (msg: string, fields?: object) =>
      void lines.push(`error ${msg}${fields ? ` ${JSON.stringify(fields)}` : ""}`),
  };
  const on = { ...OLD, state: "on", sockets: "landlock" } as const;
  const down: AppSandboxStatus = { state: "unreachable" };
  // Three processes vanish, no more, and one again after a restart.
  const lost = (vanished: number) => ({ ...on, vanished });
  const killed = [{ appId: "an app", orgId: "a workspace", inARow: 1, reason: "memory" as const, times: [1] }];
  const again = { ...lost(1), killed };
  const readings: AppSandboxStatus[] = [on, on, down, lost(3), lost(3), down, down, down, again, lost(1)];
  const read = Promise.withResolvers<void>();
  const watch = watchAppSandbox(
    {
      status: async () => {
        const next = readings.shift();
        if (!next) {
          read.resolve();
          return lost(1);
        }
        return next;
      },
    },
    log,
    async (killed) => {
      ended.push(...killed.map(({ appId }) => appId));
      throw new Error("the database is away");
    },
    1,
  );
  await read.promise;
  watch.stop();
  const runs = "info the App sandbox runs Workspace apps";
  const gone = (processes: number) =>
    `error apps' processes in the App sandbox ended by themselves ${JSON.stringify({ processes })}`;
  expect(lines).toEqual([
    runs,
    gone(3),
    "error the App sandbox doesn't answer: Workspace apps don't run until it does",
    runs,
    gone(1),
    // What Pauses an app failed, and the readings go on: the next one tells of the same kills.
    `error an app whose code keeps being ended could not be Paused ${JSON.stringify({ error: "Error: the database is away" })}`,
  ]);
  expect(ended).toEqual(["an app"]);
});

test("the apps' databases are looked at again and again until apps can run, and then checked now and then", async () => {
  const done: string[] = [];
  const enough = Promise.withResolvers<void>();
  let status: AppDatabaseStatus = { state: "starting" };
  const databases = {
    status: () => status,
    start: async () => {
      done.push("start");
      // The database isn't there, then its pooler keeps no session, then all is well.
      if (done.length === 1) throw new Error("no answer");
      status = done.length === 2 ? { state: "off", reason: "pooler" } : { state: "on" };
      return status;
    },
    check: async () => {
      done.push("check");
      if (done.length === 5) status = { state: "off", reason: "unsafe" };
      if (done.length === 7) enough.resolve();
      return [];
    },
  };
  const watch = watchAppDatabases(databases, { error: () => {} }, { retryMs: 1, checkMs: 1 });
  await enough.promise;
  watch.stop();
  expect(done.slice(0, 7)).toEqual(["start", "start", "start", "check", "check", "start", "check"]);
});

test("the operator reads which case of the kernel floor it runs under", async () => {
  t = await createTestServer();
  const TOKEN = "t".repeat(40);
  type Deps = Parameters<typeof createOperatorApp>[0];
  const health = async (appSandbox?: Deps["appSandbox"]) => (await read({ appSandbox })).appSandbox;
  const read = async (apps: Pick<Deps, "appSandbox" | "appDatabases">) => {
    const server = t as TestServer;
    const app = createOperatorApp(
      {
        db: server.db,
        config: server.config,
        version: "test",
        log: createLogger("error"),
        pubsub: server.adapters.pubsub,
        blobs: server.adapters.platformBlobs,
        ...apps,
      },
      TOKEN,
    );
    const res = await app.request("/api/operator/v1/health", { headers: { authorization: `Bearer ${TOKEN}` } });
    return (await res.json()) as { appSandbox: unknown; appDatabase: unknown };
  };
  expect(await health()).toMatchObject({ state: "off", sockets: null });
  expect(await health({ latest: () => null })).toMatchObject({ state: null, at: null });
  const at = new Date();
  const { killed: _, ...told } = OLD;
  expect(await health({ latest: () => ({ status: OLD, at }) })).toEqual({ ...told, at: at.toISOString() });
  const small = { state: "off", reason: "pooler_small" } as const;
  expect((await read({ appDatabases: { status: () => small } })).appDatabase).toEqual(small);
  expect((await read({ appDatabases: { status: () => ({ state: "on" }) } })).appDatabase).toEqual({
    state: "on",
    reason: null,
  });
});

test("the owner takes an app's data out, also while the workspace waits to be deleted, and nobody else does", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  const owner = browser(t);
  const { user } = (await (await signUp(owner, "owner@example.com")).json()) as { user: { id: string } };
  const { orgId } = await seedOrg(owner);
  const other = browser(t);
  await signUp(other, "other@example.com");
  const { db } = t;
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "orders", name: "Orders", ownerUserId: user.id })
    .returning();
  const databases = await fakeAppDatabases().start(t);
  await databases.changeTables({ id: app?.id as string, orgId }, ["create table items (id int)"]);
  // A file it wrote while apps were on here.
  const file = {
    orgId,
    appId: app?.id as string,
    path: "scans/a.txt",
    state: "live" as const,
    contentType: "text/plain",
  };
  const said = { size: 5, sha256: "", crc: Bun.hash.crc32("hello"), blobKey: `orgs/${orgId}/a file`, partSize: 1024 };
  await db.insert(schema.workspaceAppStoredFiles).values({ ...file, ...said });
  await db.insert(schema.workspaceAppStoredTotals).values({ orgId, appId: file.appId, files: 1, platformBytes: 5 });
  await t.adapters.platformBlobs.put(said.blobKey, new TextEncoder().encode("hello"), { contentType: "text/plain" });
  await db.update(schema.organizations).set({ deletionDueAt: new Date(Date.now() + 86_400_000) });

  const LIST = `/api/app/organizations/${orgId}/workspace-app-data`;
  const ZIP = `/api/app/organizations/${orgId}/workspace-apps/${app?.id}/download`;
  const list = async () => (await owner(LIST)).json();
  expect(await list()).toMatchObject({
    apps: [{ name: "Orders", mine: true, tables: { download: null }, files: { count: 1, bytes: 5, download: null } }],
  });
  expect((await owner(ZIP)).status).toBe(404);
  expect((await other(ZIP, { json: {} })).status).toBe(403);
  const asked = await owner(ZIP, { json: {} });
  expect([asked.status, await asked.json()]).toEqual([202, expect.objectContaining({ state: "making", size: null })]);
  await t.drain();
  type Kept = { download: { state: string; size: number } };
  const { apps } = (await list()) as { apps: { tables: Kept; files: Kept }[] };
  expect(apps[0]?.tables.download.state).toBe("ready");
  const zip = await owner(ZIP);
  expect(zip.headers.get("content-disposition")).toMatch(/^attachment; filename="orders-\d{4}-\d\d-\d\d\.zip"/);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  expect(bytes.length).toBe(apps[0]?.tables.download.size as number);
  expect(new TextDecoder("latin1").decode(bytes)).toContain("items.jsonl");
  expect((await other(ZIP)).status).toBe(403);

  const FILES = `/api/app/organizations/${orgId}/workspace-apps/${app?.id}/files/download`;
  expect((await owner(FILES, { json: { folder: "scans" } })).status).toBe(400);
  expect((await other(FILES, { json: {} })).status).toBe(403);
  const folder = await owner(FILES, { json: { folder: "scans/" } });
  expect([folder.status, await folder.json()]).toEqual([
    202,
    expect.objectContaining({ state: "making", folder: "scans/" }),
  ]);
  await t.drain();
  const files = await owner(FILES);
  expect(files.headers.get("content-disposition")).toMatch(/^attachment; filename="orders-files-\d{4}-\d\d-\d\d\.zip"/);
  expect(new TextDecoder("latin1").decode(await files.arrayBuffer())).toContain("scans/a.txthello");
});

describe("an app's page", () => {
  const FILES = {
    "index.ts": `import { defineApp, mutation, query, z } from "@agenteschat/app";
export default defineApp({ name: "Front desk", description: "Who came", language: "pt-BR", tools: {
  list: query({ description: "Who came", input: z.object({}), output: z.array(z.string()) },
    async (ctx) => (await ctx.sql.exec<{ name: string }>("select name from visits")).rows.map(({ name }) => name)),
  add: mutation({ description: "Someone came", input: z.object({ name: z.string() }), output: z.string() },
    async (ctx, { name }) => {
      await ctx.sql.exec("insert into visits values ($1)", name);
      return name + ", said " + ctx.caller.person?.name;
    }),
} });
`,
    "page.tsx": `import { DateInput } from "@agenteschat/app-kit/date";
export default function Page() { return <p title={typeof DateInput}>here</p>; }
`,
  };

  const newOrg = async (b: Browser) =>
    ((await (await b("/api/app/organizations", { json: { name: "Acme" } })).json()) as { organization: { id: string } })
      .organization;

  /** A server with one app, live, and its owner signed in. */
  async function desk(webDir?: string) {
    const sandbox = createFakeAppSandbox();
    const { appDatabases, start } = fakeAppDatabases();
    t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" }, webDir });
    const databases = await start(t);
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const org = await newOrg(owner);
    const [user] = await t.db.select().from(schema.users);
    if (!user) throw new Error("no user");
    const [app] = await t.db
      .insert(schema.workspaceApps)
      .values({ orgId: org.id, handle: "front-desk", name: "Front desk", ownerUserId: user.id })
      .returning();
    if (!app) throw new Error("no app");
    const { db } = t;
    const { platformBlobs, rateLimiter } = t.adapters;
    const submit = (base: number | null, files: Record<string, string>, message: string) =>
      submitAppVersion(
        { db, blobs: singleStoreResolver(platformBlobs), appSandbox: sandbox, rateLimiter },
        { orgId: org.id, appId: app.id, base, files: source(files), message, by: { userId: user.id } },
      );
    expect((await submit(null, FILES, "First")).ok).toBe(true);
    await databases.changeTables({ id: app.id, orgId: org.id }, ["create table visits (name text)"]);
    await databases.written(app.id);
    const path = `/api/app/organizations/${org.id}/workspace-apps/front-desk/page`;
    const call = async (body: object) => (await owner(`${path}/call`, { method: "POST", json: body })).json();
    return { t, owner, user, app, path, call, submit, close: sandbox.close };
  }

  test("is written with the major it was built with, of the two this server has, and is told to its people once it has it no more", async () => {
    const webDir = mkdtempSync(join(tmpdir(), "two-kits-"));
    const partsOf = (major: number) =>
      Object.fromEntries(
        ["core", "date", "marks"].map((name) => {
          const [script, styles] = ["js", "css"].map((ending) => `${name}.${`${major}`.repeat(16)}.${ending}`);
          return [name, { script, styles }];
        }),
      );
    // As a release with a second major leaves them.
    const [now, before] = [2, 1].map((major) => ({ major, parts: partsOf(major) }));
    mkdirSync(join(webDir, "app-kit"));
    writeFileSync(join(webDir, "index.html"), "<title>The web app</title>");
    writeFileSync(join(webDir, "app-kit/kit.json"), JSON.stringify({ ...now, before }));
    for (const { script, styles } of [now, before].flatMap((kit) => Object.values(kit?.parts ?? {})))
      for (const file of [script, styles]) writeFileSync(join(webDir, "app-kit", file as string), `/* ${file} */`);
    const { t, owner, app, path, close } = await desk(webDir);
    const opened = async () =>
      (await (await owner(path)).json()) as {
        page: { kit: { major: number; scripts: string[] } } | null;
        without?: string;
      };
    const builtWith = (kitMajor: number) =>
      t.db.update(schema.workspaceAppVersions).set({ kitMajor }).where(eq(schema.workspaceAppVersions.appId, app.id));
    try {
      setReleased({ kit: [1, 2] });
      for (const major of [1, 2]) {
        await builtWith(major);
        const { page } = await opened();
        expect(page?.kit.major).toBe(major);
        expect(page?.kit.scripts).toHaveLength(3);
        for (const file of page?.kit.scripts ?? [])
          expect(await (await owner(file)).text()).toContain(`.${`${major}`.repeat(16)}.js`);
      }
      setReleased({ kit: [2, 3] });
      await builtWith(1);
      expect(await opened()).toMatchObject({ page: null, without: "needs_update" });
    } finally {
      setReleased();
      rmSync(webDir, { recursive: true, force: true });
      await close();
    }
  });

  test("is written with this server's kit, and what it asks for is answered as its person", async () => {
    const { t, owner, user, app, path, call, close } = await desk();
    const { page, viewer } = (await (await owner(path)).json()) as {
      page: { kit: { frame: string; scripts: [string, string]; styles: [string, string] } };
      viewer: { id: string };
    };
    expect(viewer).toMatchObject({ id: user.id, level: "edit" });
    expect(page).toMatchObject({ version: 1, language: "pt-BR", reads: ["list"], kit: { major: 1 } });
    // The core, the one piece it takes, and what marks an element, for whoever may have the app changed. Its files are for
    // anyone, and for good.
    expect(page.kit).toMatchObject({ marks: true });
    expect(page.kit.scripts).toHaveLength(3);
    const anyone = browser(t);
    for (const [file, type] of [
      [page.kit.scripts[0], "text/javascript"],
      [page.kit.styles[1], "text/css"],
    ] as const) {
      const res = await anyone(file);
      expect(res.headers.get("content-type")).toStartWith(type);
      expect(res.headers.get("cache-control")).toContain("immutable");
      expect(await res.text()).toContain(type === "text/css" ? "@layer kit" : "agentesKit");
    }
    expect((await anyone("/api/app-kit/core.0000000000000000.js")).status).toBe(404);
    // The frame it is drawn in: no connection of its own, no origin, and in no one else's site.
    const frame = await anyone(page.kit.frame);
    expect(frame.headers.get("content-type")).toStartWith("text/html");
    expect(frame.headers.get("connection-allowlist")).toBe("()");
    expect(frame.headers.get("permissions-policy")).toBe("focus-without-user-activation=()");
    expect(frame.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const policy = frame.headers.get("content-security-policy")?.split("; ") ?? [];
    for (const rule of ["default-src 'none'", "sandbox allow-scripts allow-forms", "frame-ancestors 'self'"])
      expect(policy).toContain(rule);

    expect(await call({ tool: "add", input: { name: "Bruno" }, watch: false })).toMatchObject({
      ok: true,
      value: `Bruno, said ${user.name}`,
    });
    expect(await call({ tool: "gone", watch: true })).toMatchObject({ ok: false, error: { code: "unknown_tool" } });
    const error = { version: 1, kind: "draw", message: "total is undefined", route: "/7" };
    expect(await (await owner(`${path}/errors`, { method: "POST", json: error })).json()).toEqual({ kept: true });

    // In their sidebar, where they put it and nowhere else.
    const lists = `/api/app/organizations/${app.orgId}`;
    const listed = { id: app.id, handle: "front-desk", name: "Front desk", draft: true, state: "live" };
    expect(await (await owner(`${lists}/workspace-apps`)).json()).toMatchObject({
      on: true,
      apps: [{ ...listed, place: "shown" }],
    });
    const put = (body: object) => owner(`${lists}/me/sidebar/workspace-apps`, { method: "PUT", json: body });
    expect(await (await put({ apps: [{ id: app.id, place: "hidden" }] })).json()).toMatchObject({
      apps: [{ ...listed, place: "hidden" }],
    });
    expect((await put({ apps: [{ id: app.id, place: "column" }] })).status).toBe(400);

    // Whom they may ask for one follows what an agent may use, on every screen that is open.
    const { agents } = (await (await owner(`${lists}/agents`)).json()) as {
      agents: { id: string; builtin: unknown }[];
    };
    const agent = agents[0];
    if (!agent) throw new Error("no agent");
    const heard: unknown[] = [];
    t.adapters.pubsub.subscribe(orgTopic(app.orgId), (event) => heard.push(event));
    const none = { all: false, connectors: {}, scopes: [], tools: { allow: [], deny: [] } };
    const saved = await owner(`${lists}/agents/${agent.id}/access`, { method: "PUT", json: none });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(heard)).toContain("workspace_apps.changed");

    // While the workspace is being deleted its page still reads, and changes nothing.
    await t.db.update(schema.organizations).set({ deletionDueAt: new Date(Date.now() + 86_400_000) });
    expect(await call({ tool: "list", input: {}, watch: true })).toMatchObject({ ok: true, value: ["Bruno"] });
    expect(await call({ tool: "add", input: { name: "Bruno" }, watch: false })).toMatchObject({
      error: { code: "paused", reason: "deleting" },
    });
    expect(await (await owner(`${path}/now`)).json()).toMatchObject({
      version: 1,
      standing: { state: "paused", reason: "deleting" },
    });
    await close();
  });

  test("a page given to a person is told to product analytics once a day, with the screen it came to", async () => {
    const { t, owner, path, close } = await desk();
    enableProductEvents(true);
    forgetAppsUsed();
    const queued = async () => {
      const jobs = await t.db.select().from(schema.outbox).where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB));
      return jobs.flatMap(({ payload }) => (payload as unknown as ProductEventPayload).items);
    };
    const phone = { headers: { "x-agentes-client": "mobile" }, origin: null };
    try {
      expect((await owner(path, phone)).status).toBe(200);
      await until(async () => (await queued()).length > 0, "the event is queued");
      expect((await owner(path)).status).toBe(200);
      const sent = await queued();
      expect(sent.map(({ event }) => event)).toEqual(["app_used", "first_app_used"]);
      expect(sent[0]?.props).toMatchObject({ surface: "phone" });
    } finally {
      enableProductEvents(false);
      await close();
    }
  });

  test("says who paused or archived the app, which its owner and whoever manages apps may, from the list of all", async () => {
    const { t, owner, user, app, path, call, close } = await desk();
    const lists = `/api/app/organizations/${app.orgId}`;
    const put = (b: Browser, act: string) =>
      b(`${lists}/workspace-apps/front-desk/state`, { method: "POST", json: { act } });
    const other = browser(t);
    const { user: them } = (await (await signUp(other, "other@example.com")).json()) as { user: { id: string } };
    await t.db.insert(schema.organizationMembers).values({ orgId: app.orgId, userId: them.id, role: "member" });
    expect((await put(other, "pause")).status).toBe(404);
    expect((await put(owner, "stop")).status).toBe(400);
    const by = { name: user.name, at: expect.any(String) };
    const paused = { state: "paused", reason: "person", reasons: ["person"], resumable: true, by, ownerTold: false };
    expect(await (await put(owner, "pause")).json()).toEqual(paused);
    expect(await (await owner(path)).json()).toMatchObject({
      page: { version: 1 },
      standing: paused,
      owner: { id: user.id, name: user.name },
    });
    expect(await call({ tool: "list", input: {}, watch: true })).toMatchObject({ ok: true });
    expect(await call({ tool: "add", input: { name: "Bruno" }, watch: false })).toMatchObject({
      error: { code: "paused", reason: "person" },
    });
    expect(await (await put(owner, "archive")).json()).toMatchObject({ state: "archived", by });
    expect(await (await owner(path)).json()).toMatchObject({ page: null, without: "archived" });
    const refused = await put(owner, "resume");
    expect([refused.status, await refused.json()]).toMatchObject([409, { error: { code: "workspace_app.archived" } }]);
    const all = async (b: Browser) =>
      ((await (await b(`${lists}/managed-workspace-apps`)).json()) as { apps: unknown[] }).apps;
    expect(await all(owner)).toMatchObject([
      { handle: "front-desk", owner: { id: user.id }, standing: { state: "archived" }, version: 1, tools: 2 },
    ]);
    expect(await all(other)).toEqual([]);
    await close();
  });

  test("is muted for the person, who reads its notifications in the inbox and by opening its pages", async () => {
    const { t, owner, user, app, path, close } = await desk();
    const org = `/api/app/organizations/${app.orgId}`;
    const from = (title: string, over: Partial<typeof schema.notifications.$inferInsert>) => ({
      orgId: app.orgId,
      userId: user.id,
      kind: "workspace_app_notice",
      groupKey: title,
      source: { workspaceAppId: app.id, label: app.name, appHandle: app.handle, appRoute: "/orders/12" },
      latest: { title },
      ...over,
    });
    await t.db
      .insert(schema.notifications)
      .values([from("Waits", { waiting: true }), from("One", {}), from("Another", {})]);
    const list = async (query: string) =>
      (await (await owner(`${org}/notifications${query}`)).json()) as { items: { group?: object }[] };
    expect((await list("")).items).toMatchObject([{ latest: { title: "Waits" }, group: { open: 3, waiting: 1 } }]);
    expect((await list(`?app=${app.id}`)).items).toHaveLength(3);
    const mute = (b: Browser, muted: unknown) =>
      b(`${org}/workspace-apps/front-desk/mute`, { method: "PUT", json: { muted } });
    expect(await (await mute(owner, true)).json()).toEqual({ waiting: 1, unread: 0, muted: true });
    expect((await mute(owner, "yes")).status).toBe(400);
    const apps = (await (await owner(`${org}/workspace-apps`)).json()) as { apps: object[] };
    expect(apps.apps).toMatchObject([{ handle: "front-desk", waiting: 1, unread: 0, muted: true }]);
    const opened = (b: Browser, route: string) => b(`${path}/opened`, { method: "POST", json: { route } });
    expect(await (await opened(owner, "/orders/13")).json()).toEqual({ read: 0 });
    expect(await (await opened(owner, "/orders/12")).json()).toEqual({ read: 2 });
    // Nobody the app isn't open to learns that it is there.
    const other = browser(t);
    const { user: them } = (await (await signUp(other, "other@example.com")).json()) as { user: { id: string } };
    await t.db.insert(schema.organizationMembers).values({ orgId: app.orgId, userId: them.id, role: "member" });
    expect([(await mute(other, true)).status, (await opened(other, "/")).status]).toEqual([404, 404]);
    await close();
  });

  test("hears on its person's connection which of its Watches to run again, and nothing of why", async () => {
    const { t, owner, app, call, close } = await desk();
    const server = listen(t);
    const heard: string[] = [];
    const connect = async () => {
      const url = `ws://127.0.0.1:${server.port}/api/ws?orgId=${app.orgId}`;
      const socket = new WebSocket(url, { headers: { cookie: owner.cookie(), origin: ORIGIN } } as unknown as string[]);
      const ready = Promise.withResolvers<void>();
      socket.onmessage = ({ data }) => {
        if (data.includes('"ready"')) ready.resolve();
        if (data.includes("app.") || data.includes('"error"')) heard.push(data);
      };
      await ready.promise;
      return socket;
    };
    const next = async () => {
      for (const until = Date.now() + 10_000; heard.length === 0; await Bun.sleep(10))
        if (Date.now() > until) throw new Error("it heard nothing");
      return JSON.parse(heard.shift() as string);
    };
    const hold = (socket: WebSocket, watches: [number, string][]) =>
      socket.send(JSON.stringify({ type: "app.watch", page: "p1", app: app.id, watches }));
    const run = async (id: number, tool: string): Promise<[number, string]> => [
      id,
      ((await call({ tool, input: {}, watch: true })) as { seen: string }).seen,
    ];
    const add = () => call({ tool: "add", input: { name: "Bruno" }, watch: false });

    const socket = await connect();
    const list = await run(7, "list");
    hold(socket, [list]);
    await add();
    expect(await next()).toEqual({ type: "app.stale", page: "p1", watches: [7] });
    // Its connection was lost while it changed again.
    const again = await run(7, "list");
    socket.close();
    await add();
    const back = await connect();
    hold(back, [again]);
    expect(await next()).toEqual({ type: "app.stale", page: "p1", watches: [7] });
    // A page that is gone hears nothing.
    hold(back, [await run(7, "list")]);
    back.send(JSON.stringify({ type: "app.unwatch", page: "p1" }));
    await Bun.sleep(100);
    await add();
    await Bun.sleep(300);
    expect(heard).toEqual([]);
    // More than a page may hold, or something that is no Watch, is held by nobody.
    hold(
      back,
      Array.from({ length: 30 }, (_, id) => [id, "x"]),
    );
    expect(await next()).toEqual({ type: "error", code: "bad_frame" });
    hold(back, [[1, "x"]]);
    expect(await next()).toEqual({ type: "app.stale", page: "p1", watches: [1] });
    // What it said too often is run again and not held, and leaves the room it had to what comes after.
    await Bun.sleep(1100);
    const seen = (await run(0, "list"))[1];
    const held = (from: number) => Array.from({ length: 11 }, (_, n): [number, string] => [from + n, seen]);
    for (let n = 0; n < 20; n++) hold(back, held(0));
    await Bun.sleep(1100);
    heard.length = 0;
    hold(back, held(100));
    await Bun.sleep(200);
    expect(heard).toEqual([]);
    await add();
    expect((await next()).watches).toHaveLength(11);
    // One that never stops is let go before it is read.
    const closed = new Promise<number>((done) => {
      back.onclose = ({ code }) => done(code);
    });
    for (let n = 0; n < 200; n++) back.send('{"type":"app.unwatch","page":"p1"}');
    expect(await closed).toBe(1008);
    await Promise.race([server.stop(true), Bun.sleep(500)]);
    await close();
  });

  test("its tools are read and offered to agents by whoever manages the workspace's apps", async () => {
    const sandbox = createFakeAppSandbox();
    t = await createTestServer({
      env: { ALLOW_SIGNUP: "true" },
      appSandbox: sandbox,
      appDatabases: { status: () => ({ state: "on" }) } as Partial<AppDatabases> as AppDatabases,
    });
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const org = await newOrg(owner);
    const [user] = await t.db.select().from(schema.users);
    const [app] = await t.db
      .insert(schema.workspaceApps)
      .values({ orgId: org.id, handle: "front-desk", name: "Front desk", ownerUserId: user?.id })
      .returning();
    const blobs = singleStoreResolver(t.adapters.platformBlobs);
    await submitAppVersion(
      { db: t.db, blobs, appSandbox: sandbox, rateLimiter: t.adapters.rateLimiter },
      { orgId: org.id, appId: app?.id ?? "", base: null, files: source(FILES), message: "First", by: { userId: null } },
    );

    const path = `/api/app/organizations/${org.id}`;
    const tools = `${path}/workspace-apps/front-desk/tools`;
    expect(await (await owner(`${path}/managed-workspace-apps`)).json()).toMatchObject({
      apps: [{ handle: "front-desk", owner: { name: user?.name }, tools: 2, offered: 0 }],
    });
    expect(await (await owner(tools)).json()).toMatchObject({
      manages: true,
      tools: [
        { tool: "list", kind: "read", offered: false },
        { tool: "add", kind: "internal", offered: false },
      ],
    });
    const decide = (body: object) => owner(`${tools}/add`, { method: "PUT", json: body });
    expect(await (await decide({ kind: "read", offered: true })).json()).toMatchObject({
      error: { code: "workspace_app.tool_changed" },
    });
    expect(await (await decide({ kind: "internal", offered: true, approval: "ask" })).json()).toMatchObject({
      tools: [{ offered: false }, { tool: "add", offered: true, choice: "ask" }],
    });

    // What a new agent could be given: an agent's own access lists it so, and nothing of it is given yet.
    const offers = `${path}/workspace-app-offers`;
    const tool = { name: "front-desk_add", label: expect.any(String), sensitive: true, readOnly: false, state: "off" };
    expect(await (await owner(offers)).json()).toMatchObject({
      connectors: [{ connectionId: app?.id, connector: "workspace_app", state: "off", scopes: [{ tools: [tool] }] }],
    });

    // One without a page is a Connector to whom it is open, and somebody who gives no agent anything learns of no offer.
    const member = browser(t);
    const { user: them } = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
    await t.db.insert(schema.organizationMembers).values({ orgId: org.id, userId: them.id, role: "member" });
    const connectors = async () => (await (await member(`${path}/workspace-app-connectors`)).json()) as object;
    await t.db.update(schema.workspaceAppVersions).set({ kitMajor: null });
    expect(await connectors()).toEqual({ apps: [] });
    await t.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: org.id, appId: app?.id ?? "", userId: them.id, level: "use" });
    expect(await connectors()).toMatchObject({
      apps: [{ handle: "front-desk", owner: { name: user?.name }, tools: 2, offered: 1, agents: 0, paused: false }],
    });
    expect(await (await member(offers)).json()).toEqual({ connectors: [] });

    const stranger = browser(t);
    await signUp(stranger, "stranger@example.com");
    expect((await stranger(tools)).status).toBe(403);
    expect((await browser(t)(tools)).status).toBe(401);
    await sandbox.close();
  });

  test("is opened to the workspace piece by piece, and closed again under whoever is in it", async () => {
    const sandbox = createFakeAppSandbox();
    t = await createTestServer({
      env: { ALLOW_SIGNUP: "true" },
      appSandbox: sandbox,
      appDatabases: { status: () => ({ state: "on" }) } as Partial<AppDatabases> as AppDatabases,
    });
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const org = await newOrg(owner);
    const [user] = await t.db.select().from(schema.users);
    const [app] = await t.db
      .insert(schema.workspaceApps)
      .values({ orgId: org.id, handle: "front-desk", name: "Front desk", ownerUserId: user?.id })
      .returning();
    const files = {
      ...FILES,
      "skills/greet/SKILL.md": "---\nname: greet\ndescription: How to greet\n---\nSay hello first.\n",
    };
    const kept = await submitAppVersion(
      {
        db: t.db,
        blobs: singleStoreResolver(t.adapters.platformBlobs),
        appSandbox: sandbox,
        rateLimiter: t.adapters.rateLimiter,
      },
      { orgId: org.id, appId: app?.id ?? "", base: null, files: source(files), message: "First", by: { userId: null } },
    );
    expect(kept).toMatchObject({ ok: true });
    const member = browser(t);
    const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
    await t.db.insert(schema.organizationMembers).values({ orgId: org.id, userId: joined.user.id, role: "member" });

    const path = `/api/app/organizations/${org.id}`;
    const access = `${path}/workspace-apps/front-desk/access`;
    const page = `${path}/workspace-apps/front-desk/page`;
    const everyone = (level: string | null) => ({ changes: [{ who: { type: "everyone" }, level }] });
    expect(await (await member(access)).json()).toMatchObject({ error: { code: "workspace_app.not_found" } });
    expect(await (await member(page)).json()).toMatchObject({ error: { code: "workspace_app.not_open" } });

    const { request } = (await (await owner(access, { json: { ...everyone("use"), tools: true } })).json()) as {
      request: { id: string; pieces: { id: string; kind: string }[]; decides: boolean };
    };
    expect(request).toMatchObject({
      decides: true,
      sent: false,
      pieces: [{ kind: "audience" }, { kind: "tool" }, { kind: "tool" }],
      skills: [{ name: "greet" }],
    });
    const asked = `${path}/workspace-app-requests/${request.id}`;
    expect((await member(asked)).status).toBe(404);
    expect(await (await owner(`${asked}/skills/greet`)).json()).toMatchObject({ text: "Say hello first." });
    const approve = request.pieces.slice(0, 1).map(({ id }) => ({ id }));
    expect((await member(`${asked}/decide`, { json: { approve } })).status).toBe(404);
    expect(await (await owner(`${asked}/decide`, { json: { approve } })).json()).toMatchObject({
      status: "approved",
      approved: ["audience:everyone"],
    });
    expect(await (await owner(`${asked}/decide`, { json: { approve } })).json()).toMatchObject({
      error: { code: "workspace_app.request_closed" },
    });

    const used = (await (await member(page)).json()) as { page: { kit: { marks?: boolean; scripts: string[] } } };
    expect(used).toMatchObject({ viewer: { level: "use" }, app: { draft: false } });
    // Who may only use it marks nothing on it.
    expect(used.page.kit.marks).not.toBe(true);
    const own = (await (await owner(page)).json()) as typeof used;
    expect(own.page.kit.scripts.filter((one) => !used.page.kit.scripts.includes(one))).toHaveLength(1);
    expect(await (await member(access)).json()).toMatchObject({ error: { code: "workspace_app.not_found" } });
    const closed = await owner(access, { json: everyone(null) });
    expect(await closed.json()).toMatchObject({ audience: [], request: null, app: { draft: true } });
    expect(await (await member(page)).json()).toMatchObject({ error: { code: "workspace_app.not_open" } });

    const approved = { orgId: org.id, appId: app?.id as string };
    await t.db.insert(schema.workspaceAppHosts).values({ ...approved, host: "api.example.com" });
    const hosts = [{ host: "api.example.com", postReads: false, approvedAt: expect.any(String), used: false }];
    expect(await (await owner(access)).json()).toMatchObject({ hosts });
    const narrowed = await owner(access, { json: { hostsOut: ["api.example.com"] } });
    expect(await narrowed.json()).toMatchObject({ hosts: [], request: null });
    // Someone it isn't open to, whom it may notify all the same once a person approves that.
    const notify = (on: boolean) => ({ notify: [{ person: joined.user.id, on }] });
    const { request: more } = (await (await owner(access, { json: notify(true) })).json()) as {
      request: { id: string; pieces: { id: string }[] };
    };
    expect(more.pieces).toMatchObject([{ kind: "notify", person: joined.user.id }]);
    await owner(`${path}/workspace-app-requests/${more.id}/decide`, {
      json: { approve: more.pieces.map(({ id }) => ({ id })) },
    });
    expect(await (await owner(access)).json()).toMatchObject({ notifies: [{ id: joined.user.id }] });
    expect(await (await owner(access, { json: notify(false) })).json()).toMatchObject({ notifies: [] });
    await sandbox.close();
  });

  test("has Versions that its owner reads, makes live and goes back from, and nobody who only uses it", async () => {
    const { t, owner, app, path: page, submit, close } = await desk();
    await t.db.insert(schema.workspaceAppAudience).values({ orgId: app.orgId, appId: app.id, level: "use" });
    const added = { ...FILES, "notes.txt": "Who comes to the front desk\n" };
    expect(await submit(1, added, "It has notes")).toMatchObject({ live: false, waits: "owner" });

    const path = `/api/app/organizations/${app.orgId}/workspace-apps/front-desk/versions`;
    const read = async (by: Browser, more = "") => (await by(`${path}${more}`)).json();
    expect(await read(owner)).toMatchObject({
      app: { handle: "front-desk", draft: false },
      manages: true,
      alone: false,
      live: 1,
      versions: [
        { number: 2, message: "It has notes", state: "ready", liveAt: null },
        { number: 1, state: "live" },
      ],
      next: null,
    });
    expect(await read(owner, "/2")).toMatchObject({
      against: 1,
      version: { number: 2 },
      tables: { runs: [], stays: [], problem: null },
      tools: [{ name: "list", does: "read" }, { name: "add" }],
      files: [{ path: "index.ts", change: null }, { path: "notes.txt", change: "added" }, { path: "page.tsx" }],
    });
    expect(await read(owner, "/2/file?path=notes.txt")).toMatchObject({
      now: { text: "Who comes to the front desk\n" },
      before: null,
    });
    expect(await (await owner(page)).json()).toMatchObject({ ready: 2 });

    const live = async (version: number, over: number | null) =>
      (await owner(`${path}/${version}/live`, { json: { live: over } })).json();
    expect(await live(2, null)).toMatchObject({ error: { code: "workspace_app.live_changed", params: { live: 1 } } });
    expect(await live(2, 1)).toEqual({ state: "live" });
    expect(await live(1, 2)).toEqual({ state: "live" });
    expect(await read(owner)).toMatchObject({ live: 1, versions: [{ state: "past" }, { state: "live" }] });

    // One gone back to after an address it calls was taken back is asked for instead, and is live once that is approved.
    const calls = {
      ...FILES,
      "index.ts": String(FILES["index.ts"]).replace("tools:", 'hosts: ["api.example.com"], tools:'),
    };
    expect(await submit(2, calls, "It calls out")).toMatchObject({ live: false, waits: "approval" });
    const asks = `/api/app/organizations/${app.orgId}/workspace-app-requests`;
    const approve = async (id: string) =>
      (await owner(`${asks}/${id}/decide`, { json: { approve: [{ id: "host:api.example.com" }] } })).json();
    const { request, waitsFor } = (await read(owner, "/3")) as { request: string; waitsFor: object[] };
    expect(waitsFor).toEqual([{ kind: "host", name: "api.example.com" }]);
    await approve(request);
    expect(await live(1, 3)).toEqual({ state: "live" });
    const access = `/api/app/organizations/${app.orgId}/workspace-apps/front-desk/access`;
    await owner(access, { json: { changes: [], hostsOut: ["api.example.com"] } });
    expect(await read(owner, "/3")).toMatchObject({ version: { state: "waits" }, request: null, mayAsk: true });
    const asked = (await live(3, 1)) as { state: string; request: string };
    expect(asked).toEqual({ state: "asked", request: expect.any(String) });
    await approve(asked.request);
    expect(await read(owner)).toMatchObject({ live: 3 });
    expect(await live(1, 3)).toEqual({ state: "live" });

    const alone = await owner(`${path}/alone`, { method: "PUT", json: { alone: true } });
    expect(await alone.json()).toMatchObject({ alone: true });

    const member = browser(t);
    const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
    await t.db.insert(schema.organizationMembers).values({ orgId: app.orgId, userId: joined.user.id, role: "member" });
    expect(await (await member(page)).json()).toMatchObject({ viewer: { level: "use" }, ready: null });
    for (const more of ["", "/1", "/1/file?path=index.ts"])
      expect(await read(member, more)).toMatchObject({ error: { code: "workspace_app.not_found" } });
    expect((await member(`${path}/2/live`, { json: { live: 1 } })).status).toBe(404);
    await close();
  });

  test("says what is in flight before a Version goes live, takes the choice, and has its owner decide on what Halted", async () => {
    const { t, owner, app, submit, close } = await desk();
    const of = { orgId: app.orgId, appId: app.id };
    const lasts = {
      ...FILES,
      "index.ts": String(FILES["index.ts"])
        .replace("defineApp,", "defineApp, durable,")
        .replace(
          "tools:",
          'durable: { renews: durable({ input: z.any(), moves: true }, async (step) => { await step.waitFor("go"); }) }, tools:',
        ),
    };
    expect(await submit(1, lasts, "Renewals")).toMatchObject({ ok: true, live: true });
    const [row] = await t.db.select().from(schema.workspaceApps);
    const versionId = row?.liveVersionId as string;
    const one = { ...of, versionId, name: "renews", startedBy: { via: "page" }, input: "{}", beganAt: new Date() };
    const halt = { why: "step_failed", op: "asks" } as const;
    const [waits, halted] = await t.db
      .insert(schema.workspaceAppExecutions)
      .values([
        { ...one, state: "waiting" },
        { ...one, state: "halted", haltedAt: new Date(), halt },
      ])
      .returning();
    await t.db.insert(schema.workspaceAppAudience).values({ ...of, level: "use" });
    expect(await submit(2, { ...lasts, "notes.txt": "Why\n" }, "Notes")).toMatchObject({ live: false });

    const at = `/api/app/organizations/${app.orgId}/workspace-apps/front-desk`;
    const executions = [{ name: "renews", count: 1, halted: 1, moves: true }];
    expect(await (await owner(`${at}/versions/3`)).json()).toMatchObject({ executions });
    const live = await owner(`${at}/versions/3/live`, { json: { live: 2, moving: { renews: false } } });
    expect(await live.json()).toEqual({ state: "live" });
    const read = async (id = "") => {
      const { workspaceAppExecutions: all } = schema;
      return (await t.db.select().from(all).where(eq(all.id, id)))[0];
    };
    expect(await read(waits?.id)).toMatchObject({ state: "waiting", versionId, movesToId: null });

    const decide = async (by: Browser, body: object) => by(`${at}/executions/decide`, { method: "POST", json: body });
    const all = { name: "renews", why: "step_failed", op: "asks" };
    const member = browser(t);
    const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
    await t.db.insert(schema.organizationMembers).values({ orgId: app.orgId, userId: joined.user.id, role: "member" });
    expect((await decide(member, { act: "cancel", which: all })).status).toBe(404);
    expect((await read(halted?.id))?.state).toBe("halted");
    expect(await (await decide(owner, { act: "cancel", which: all })).json()).toEqual({ count: 1 });
    expect((await read(halted?.id))?.state).toBe("cancelled");
    expect((await decide(owner, { act: "retry", which: { id: crypto.randomUUID() } })).status).toBe(404);
    await close();
  });

  describe("is managed", () => {
    /** The desk, where its owner is a member like the others, and what each of these people may do about it. */
    async function managed() {
      const made = await desk();
      const { t, app, user } = made;
      const { orgId } = app;
      const join = async (name: string, permission?: string) => {
        const b = browser(t);
        const { user: who } = (await (await signUp(b, `${name}@example.com`)).json()) as { user: { id: string } };
        await t.db.insert(schema.organizationMembers).values({ orgId, userId: who.id, role: "member" });
        if (permission) {
          const role = await createRole(t.db, user.id, orgId, { name, permissions: [permission] });
          await setMemberRoles(t.db, user.id, orgId, who.id, [role.id]);
        }
        return { b, id: who.id };
      };
      const people = {
        owner: await join("ana"),
        manager: await join("bia", "manage_apps"),
        editor: await join("caio"),
        user: await join("davi"),
      };
      await t.db.update(schema.workspaceApps).set({ ownerUserId: people.owner.id });
      const reach = { orgId, appId: app.id };
      await t.db.insert(schema.workspaceAppAudience).values([
        { ...reach, userId: people.editor.id, level: "edit" },
        { ...reach, level: "use" },
      ]);
      await t.db.insert(schema.workspaceAppHosts).values({ ...reach, host: "api.example.com" });
      await t.db.insert(schema.workspaceAppTools).values({ ...reach, tool: "list", kind: "read", approval: "never" });
      return { ...made, people, join, orgId, at: `/api/app/organizations/${orgId}/workspace-apps/front-desk` };
    }

    test("by its owner and whoever manages the workspace's apps alone, and either takes any piece back", async () => {
      const { t, people, at, app, orgId, close } = await managed();
      const reads = [
        `${at}/access`,
        `${at}/tools`,
        `${at}/tables`,
        `/api/app/organizations/${orgId}/workspace-apps/${app.id}/download`,
      ];
      const statuses = async ({ b }: { b: Browser }) => Promise.all(reads.map(async (path) => (await b(path)).status));
      // Neither has asked for a zip yet.
      expect(await statuses(people.owner)).toEqual([200, 200, 200, 404]);
      expect(await statuses(people.manager)).toEqual([200, 200, 200, 404]);
      expect(await (await people.owner.b(`${at}/tables`)).json()).toMatchObject({
        app: { handle: "front-desk" },
        tables: [{ name: "visits", rows: 0, more: false }],
      });

      const takes = {
        audience: { changes: [{ who: { type: "everyone" }, level: null }] },
        host: { hostsOut: ["api.example.com"] },
      };
      const tool = { kind: "read", offered: false };
      for (const { b } of [people.editor, people.user]) {
        expect(await statuses({ b })).toEqual([404, 404, 404, 404]);
        for (const change of Object.values(takes)) expect((await b(`${at}/access`, { json: change })).status).toBe(404);
        expect((await b(`${at}/tools/list`, { method: "PUT", json: tool })).status).toBe(404);
        expect((await b(`${at}/state`, { json: { act: "pause" } })).status).toBe(404);
      }
      expect(await (await people.owner.b(`${at}/access`)).json()).toMatchObject({
        audience: [{}, {}],
        hosts: [{}],
        tools: { offered: 1 },
      });

      // The one who owns it, then the one who manages apps: each piece goes at once.
      expect(await (await people.owner.b(`${at}/access`, { json: takes.audience })).json()).toMatchObject({
        audience: [{ who: { type: "person", id: people.editor.id } }],
      });
      expect((await people.user.b(`${at}/page`)).status).toBe(403);
      expect(await (await people.manager.b(`${at}/access`, { json: takes.host })).json()).toMatchObject({ hosts: [] });
      const back = await people.owner.b(`${at}/tools/list`, { method: "PUT", json: tool });
      expect(await back.json()).toMatchObject({ tools: [{ tool: "list", offered: false }, {}] });
      // Offering it again is for who manages the apps.
      const offer = { ...tool, offered: true };
      expect((await people.owner.b(`${at}/tools/list`, { method: "PUT", json: offer })).status).toBe(403);
      expect((await people.manager.b(`${at}/tools/list`, { method: "PUT", json: offer })).status).toBe(200);
      expect(await t.db.select().from(schema.workspaceAppHosts)).toEqual([]);
      await close();
    });

    test("its activity is read by its owner whole, and by who manages apps without its code's words until they join it", async () => {
      const { t, people, at, app, orgId, close } = await managed();
      const its = { orgId, appId: app.id };
      // Open to nobody else, so who manages apps isn't in its audience.
      await t.db.delete(schema.workspaceAppAudience);
      const [row] = await t.db.select().from(schema.workspaceApps);
      const [halted] = await t.db
        .insert(schema.workspaceAppExecutions)
        .values({
          ...{ ...its, versionId: row?.liveVersionId as string, name: "renews", title: "The Lima contract" },
          ...{ input: '"Lima input"', startedBy: { via: "page" }, state: "halted", haltedAt: new Date() },
          halt: { why: "step_failed", op: "asks", error: { code: "failed", message: "Lima error" } },
        })
        .returning();
      const execution = halted?.id as string;
      const [step] = await t.db
        .insert(schema.workspaceAppExecutionSteps)
        .values({
          ...{ orgId, executionId: execution, kind: "do", name: "asks", nth: 0, state: "failed", endedAt: new Date() },
          error: { code: "failed", message: "Lima error" },
        })
        .returning();
      const listed = `/api/app/organizations/${orgId}/workspace-app-executions`;
      const one = `${at}/executions/${execution}`;
      const reads = [`${at}/activity`, `${listed}?app=front-desk`, one, `${one}/steps`, `${one}/steps/${step?.id}`];
      const read = async ({ b }: { b: Browser }, path: string) => {
        const answer = await b(path);
        return { status: answer.status, text: await answer.text() };
      };

      for (const path of [...reads, listed]) expect((await read(people.user, path)).status).toBeOneOf([403, 404]);
      expect((await people.user.b(`${at}/audience/me`, { json: {} })).status).toBe(404);
      expect((await people.owner.b(`${at}/audience/me`, { json: {} })).status).toBe(403);
      expect((await read(people.owner, listed)).status).toBe(403);

      const [mine, theirs] = [
        await Promise.all(reads.map((path) => read(people.owner, path))),
        await Promise.all([...reads, listed].map((path) => read(people.manager, path))),
      ];
      expect([...mine, ...theirs].map(({ status }) => status)).toEqual(Array(11).fill(200));
      expect(JSON.parse(mine[2]?.text ?? "")).toMatchObject({
        title: "The Lima contract",
        input: { text: '"Lima input"' },
        halted: { stepId: null, failure: { cause: "threw", error: { message: "Lima error" } } },
        acts: { cancel: true },
      });
      expect(theirs.map(({ text }) => text).join()).not.toContain("Lima");
      expect(JSON.parse(theirs[4]?.text ?? "")).toMatchObject({ readsAll: false, failure: { cause: "threw" } });
      expect(JSON.parse(theirs[0]?.text ?? "")).toMatchObject({
        counts: { halted: 1, done: 0 },
        needs: { rows: [{ kind: "executions", function: "renews", step: "asks", only: execution }] },
      });

      expect((await people.manager.b(`${at}/audience/me`, { json: {} })).status).toBe(200);
      expect((await read(people.manager, `${listed}?title=lima`)).text).toContain("The Lima contract");
      await close();
    });

    test("its account is connected by its owner or who manages apps, others read whom to ask, and no answer holds what was filled in", async () => {
      const { t, people, at, app, orgId, close } = await managed();
      const account = {
        scope: "app",
        many: false,
        hosts: ["api.example.com"],
        auth: "secrets",
        fields: {
          token: { field: "secret", readable: false, label: "Token" },
          user: { field: "plain", label: "User name" },
        },
        check: false,
        onChange: false,
        order: ["user", "token"],
      };
      const [version] = await t.db.select().from(schema.workspaceAppVersions);
      const declaration = { ...(version?.declaration as object), accounts: { shop: account } };
      await t.db.update(schema.workspaceAppVersions).set({ declaration });
      const shop = async ({ b }: { b: Browser }) =>
        ((await (await b(`${at}/accounts`)).json()) as { accounts: object[] }).accounts[0];
      const secret = "a-token-nobody-reads-back";
      const connect = ({ b }: { b: Browser }, over: string | null, fields: object) =>
        b(`${at}/accounts/shop`, { method: "PUT", json: { over, fields } });
      const typed = { token: { value: secret }, user: { value: "ana" } };

      // Nobody approved it yet.
      expect(await shop(people.owner)).toMatchObject({ state: "not_connected", approved: false, mayConnect: false });
      expect((await connect(people.owner, null, typed)).status).toBe(409);
      await t.db.insert(schema.workspaceAppAccountReach).values({
        orgId,
        appId: app.id,
        account: "shop",
        hosts: account.hosts,
        readable: ["user"],
      });
      const owner = { id: people.owner.id, name: "ana" };
      for (const one of [people.user, people.editor]) {
        expect(await shop(one)).toMatchObject({ mayConnect: false, form: null, ask: { id: owner.id } });
        expect((await connect(one, null, typed)).status).toBe(403);
      }
      const connected = await connect(people.owner, null, typed);
      expect(connected.status).toBe(200);
      const said = await connected.text();
      expect(JSON.parse(said)).toMatchObject({
        check: null,
        accounts: [{ state: "connected", mayDisconnect: true, form: { fields: [{ kept: { vault: false } }, {}] } }],
      });
      const { over } = (JSON.parse(said) as { accounts: { form: { over: string } }[] }).accounts[0]?.form ?? {
        over: null,
      };
      // The second of two people who saw it unconnected.
      expect((await connect(people.manager, null, typed)).status).toBe(409);
      const manager = await connect(people.manager, over, { ...typed, token: { keep: true } });
      expect(manager.status).toBe(200);
      expect((await people.user.b(`${at}/accounts/shop`, { method: "DELETE" })).status).toBe(403);
      const all = await Promise.all(
        [`${at}/accounts`, `${at}/access`, `/api/app/organizations/${orgId}/audit`].map(async (path) =>
          (await people.manager.b(path)).text(),
        ),
      );
      for (const text of [said, ...all]) expect(text).not.toContain(secret);
      expect(await t.db.$count(schema.auditLog, like(schema.auditLog.action, "workspace_app.account_%"))).toBe(2);
      const gone = await people.manager.b(`${at}/accounts/shop`, { method: "DELETE" });
      expect(await gone.json()).toMatchObject({ accounts: [{ state: "not_connected" }] });
      expect(await t.db.$count(schema.workspaceAppAccountFields)).toBe(0);
      await close();
    });

    test("an agent gets its tools from who manages the agent, on the agent's own page", async () => {
      const { t, people, join, orgId, app, close } = await managed();
      const keeper = await join("eva", "manage_agents");
      const [agent] = await t.db
        .insert(schema.agents)
        .values({ orgId, name: "Dev", handle: "dev", model: "claude-sonnet-5-5" })
        .returning();
      const path = `/api/app/organizations/${orgId}/agents/${agent?.id}/access`;
      type Tree = { connectors: { connectionId: string; scopes: { tools: { name: string; state: string }[] }[] }[] };
      const toolsOf = ({ connectors }: Tree) =>
        connectors.find(({ connectionId }) => connectionId === app.id)?.scopes.flatMap(({ tools }) => tools);
      const give = ({ b }: { b: Browser }, name: string) =>
        b(path, {
          method: "PUT",
          json: {
            all: false,
            connectors: {},
            scopes: [],
            tools: { allow: [{ connectionId: app.id, name }], deny: [] },
          },
        });
      // She sees the one that is offered, and gives that one: the app isn't hers to manage.
      expect(toolsOf((await (await keeper.b(path)).json()) as Tree)).toMatchObject([
        { name: "front-desk_list", state: "off" },
      ]);
      for (const one of [people.owner, people.manager, people.editor])
        expect((await give(one, "front-desk_list")).status).toBe(403);
      const given = (await (await give(keeper, "front-desk_list")).json()) as Tree;
      expect(toolsOf(given)).toMatchObject([{ name: "front-desk_list", state: "granted" }]);
      expect((await keeper.b(`/api/app/organizations/${orgId}/workspace-apps/front-desk/tools`)).status).toBe(404);
      await close();
    });
  });

  test("isn't there where the server runs no apps, nor for whoever isn't signed in", async () => {
    t = await createTestServer();
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const org = await newOrg(owner);
    const path = `/api/app/organizations/${org.id}/workspace-apps/front-desk/page`;
    expect(await (await owner(path)).json()).toMatchObject({ error: { code: "workspace_app.off" } });
    expect((await browser(t)(path)).status).toBe(401);
    const apps = await owner(`/api/app/organizations/${org.id}/managed-workspace-apps`);
    expect(await apps.json()).toEqual({ apps: [] });
  });
});
