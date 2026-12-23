import { afterEach, describe, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import type { AppSandboxStatus } from "@agenteschat/adapters/app-sandbox";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { watchAppSandbox } from "../src/app-sandbox";
import { createLogger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import { type Browser, browser, createTestServer, signUp, type TestServer } from "./harness";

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
    expect(await (await owner(PATH)).json()).toEqual({ state: "off", kernel: null });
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
    expect(await read()).toEqual({ state: "unreachable", kernel: null });
    sandbox.up();
    expect(await read()).toMatchObject({ state: "on" });
    status = async () => OLD;
    expect(await read()).toEqual({ state: "unsupported", kernel: "6.1.0" });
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

test("the operator reads which case of the kernel floor it runs under", async () => {
  t = await createTestServer();
  const TOKEN = "t".repeat(40);
  const health = async (appSandbox?: Parameters<typeof createOperatorApp>[0]["appSandbox"]) => {
    const server = t as TestServer;
    const app = createOperatorApp(
      {
        db: server.db,
        config: server.config,
        version: "test",
        log: createLogger("error"),
        pubsub: server.adapters.pubsub,
        blobs: server.adapters.platformBlobs,
        appSandbox,
      },
      TOKEN,
    );
    const res = await app.request("/api/operator/v1/health", { headers: { authorization: `Bearer ${TOKEN}` } });
    return ((await res.json()) as { appSandbox: unknown }).appSandbox;
  };
  expect(await health()).toMatchObject({ state: "off", sockets: null });
  expect(await health({ latest: () => null })).toMatchObject({ state: null, at: null });
  const at = new Date();
  const { killed: _, ...told } = OLD;
  expect(await health({ latest: () => ({ status: OLD, at }) })).toEqual({ ...told, at: at.toISOString() });
});

describe("an app's page", () => {
  const FILES = {
    "index.ts": `import { defineApp, mutation, query, z } from "@agenteschat/app";
export default defineApp({ name: "Front desk", description: "Who came", language: "pt-BR", tools: {
  list: query({ description: "Who came", input: z.object({}), output: z.array(z.string()) }, async () => ["Ana Souza"]),
  add: mutation({ description: "Someone came", input: z.object({ name: z.string() }), output: z.string() },
    async (ctx, { name }) => name + ", said " + ctx.caller.person?.name),
} });
`,
    "page.tsx": `import { DateInput } from "@agenteschat/app-kit/date";
export default function Page() { return <p title={typeof DateInput}>here</p>; }
`,
  };

  const newOrg = async (b: Browser) =>
    ((await (await b("/api/app/organizations", { json: { name: "Acme" } })).json()) as { organization: { id: string } })
      .organization;

  test("is written with this server's kit, and what it asks for is answered as its person", async () => {
    const sandbox = createFakeAppSandbox();
    t = await createTestServer({ appSandbox: sandbox });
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
    const blobs = t.adapters.platformBlobs;
    const kept = await submitAppVersion(
      { db: t.db, blobs: singleStoreResolver(blobs), appSandbox: sandbox, rateLimiter: t.adapters.rateLimiter },
      { orgId: org.id, appId: app.id, base: null, files: source(FILES), message: "First", by: { userId: user.id } },
    );
    expect(kept.ok).toBe(true);

    const path = `/api/app/organizations/${org.id}/workspace-apps/front-desk/page`;
    const { page, viewer } = (await (await owner(path)).json()) as {
      page: { kit: { frame: string; scripts: [string, string]; styles: [string, string] } };
      viewer: { id: string };
    };
    expect(viewer).toMatchObject({ id: user.id, level: "edit" });
    expect(page).toMatchObject({ version: 1, language: "pt-BR", reads: ["list"], kit: { major: 1 } });
    // The core, then the one piece it takes. Its files are for anyone, and for good.
    expect(page.kit.scripts).toHaveLength(2);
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
    expect(frame.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const policy = frame.headers.get("content-security-policy")?.split("; ") ?? [];
    for (const rule of ["default-src 'none'", "sandbox allow-scripts allow-forms", "frame-ancestors 'self'"])
      expect(policy).toContain(rule);

    const call = async (body: object) => (await owner(`${path}/call`, { method: "POST", json: body })).json();
    expect(await call({ tool: "add", input: { name: "Bruno" }, watch: false })).toEqual({
      ok: true,
      value: `Bruno, said ${user.name}`,
    });
    expect(await call({ tool: "gone", watch: true })).toMatchObject({ ok: false, error: { code: "unknown_tool" } });
    const error = { version: 1, kind: "draw", message: "total is undefined", route: "/7" };
    expect(await (await owner(`${path}/errors`, { method: "POST", json: error })).json()).toEqual({ kept: true });

    // While the workspace is being deleted its page still reads, and changes nothing.
    await t.db.update(schema.organizations).set({ deletionDueAt: new Date(Date.now() + 86_400_000) });
    expect(await call({ tool: "list", input: {}, watch: true })).toEqual({ ok: true, value: ["Ana Souza"] });
    expect(await call({ tool: "add", input: { name: "Bruno" }, watch: false })).toMatchObject({
      error: { code: "paused", reason: "deleting" },
    });
    await sandbox.close();
  });

  test("isn't there where the server runs no apps, nor for whoever isn't signed in", async () => {
    t = await createTestServer();
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const org = await newOrg(owner);
    const path = `/api/app/organizations/${org.id}/workspace-apps/front-desk/page`;
    expect(await (await owner(path)).json()).toMatchObject({ error: { code: "workspace_app.off" } });
    expect((await browser(t)(path)).status).toBe(401);
  });
});
