import { afterEach, describe, expect, test } from "bun:test";
import type { AppSandboxStatus } from "@agenteschat/adapters/app-sandbox";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { watchAppSandbox } from "../src/app-sandbox";
import { createLogger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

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
    expect(await (await owner(PATH)).json()).toEqual({ state: "off", kernel: null });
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
