import { afterEach, describe, expect, test } from "bun:test";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import type { AppSandboxStatus } from "@agenteschat/adapters/app-sandbox";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { type AppDatabaseStatus, type AppDatabases, areAppsOn, createAppDatabases } from "@agenteschat/engine";
import { watchAppDatabases } from "../src/app-database";
import { watchAppSandbox } from "../src/app-sandbox";
import { createLogger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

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
    await signUp(owner, "owner@acme.test");
    const other = browser(t);
    await signUp(other, "other@acme.test");
    expect(await (await owner(PATH)).json()).toEqual({ state: "off", database: null, kernel: null });
    expect((await other(PATH)).status).toBe(404);
    expect((await browser(t)(PATH)).status).toBe(401);
  });

  test("on, down and back as the App sandbox is, and why where its Linux is too old", async () => {
    const sandbox = createFakeAppSandbox();
    let status = sandbox.status;
    t = await createTestServer({ appSandbox: { ...sandbox, status: () => status() } });
    const owner = browser(t);
    await signUp(owner, "owner@acme.test");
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
    await signUp(owner, "owner@acme.test");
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
    await signUp(owner, "owner@acme.test");
    expect((await owner(PATH)).status).toBe(404);
  });
});

test("the log hears once that the App sandbox went down and once that it is back, nothing of a restart, and which processes vanished", async () => {
  const lines: string[] = [];
  const log = {
    info: (msg: string) => void lines.push(`info ${msg}`),
    error: (msg: string, fields?: object) =>
      void lines.push(`error ${msg}${fields ? ` ${JSON.stringify(fields)}` : ""}`),
  };
  const on = { ...OLD, state: "on", sockets: "landlock" } as const;
  const down: AppSandboxStatus = { state: "unreachable" };
  // Three processes vanish, no more, and one again after a restart.
  const lost = (vanished: number) => ({ ...on, vanished });
  const readings: AppSandboxStatus[] = [on, on, down, lost(3), lost(3), down, down, down, lost(1)];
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
  ]);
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
  const { user } = (await (await signUp(owner, "owner@acme.test")).json()) as { user: { id: string } };
  const { orgId } = await seedOrg(owner);
  const other = browser(t);
  await signUp(other, "other@acme.test");
  const { db } = t;
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "orders", name: "Orders", ownerUserId: user.id })
    .returning();
  const databases = createAppDatabases({
    db,
    connections: createFakeAppConnections(t.pglite as NonNullable<typeof t.pglite>),
    login: null,
  });
  await databases.start();
  await databases.changeTables({ id: app?.id as string, orgId }, ["create table items (id int)"]);
  await db.update(schema.organizations).set({ deletionDueAt: new Date(Date.now() + 86_400_000) });

  const LIST = `/api/app/organizations/${orgId}/workspace-app-data`;
  const ZIP = `/api/app/organizations/${orgId}/workspace-apps/${app?.id}/download`;
  const list = async () => (await owner(LIST)).json();
  expect(await list()).toMatchObject({ apps: [{ name: "Orders", mine: true, download: null }] });
  expect((await owner(ZIP)).status).toBe(404);
  expect((await other(ZIP, { json: {} })).status).toBe(403);
  const asked = await owner(ZIP, { json: {} });
  expect([asked.status, await asked.json()]).toEqual([202, expect.objectContaining({ state: "making", size: null })]);
  await t.drain();
  const { apps } = (await list()) as { apps: { download: { state: string; size: number } }[] };
  expect(apps[0]?.download.state).toBe("ready");
  const zip = await owner(ZIP);
  expect(zip.headers.get("content-disposition")).toMatch(/^attachment; filename="orders-\d{4}-\d\d-\d\d\.zip"/);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  expect(bytes.length).toBe(apps[0]?.download.size as number);
  expect(new TextDecoder("latin1").decode(bytes)).toContain("items.jsonl");
  expect((await other(ZIP)).status).toBe(403);
});
