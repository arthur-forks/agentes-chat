/** An agent's turn on a computer whose runner is the real one, on a disk of its own, with a build behind the tools (ADR 0412 §2). */
import { afterAll, afterEach, beforeEach, expect } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createMemoryBlobStore, createMemoryRateLimiter, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import {
  APP_FOLDER_PROTOCOL,
  type MachineReplies,
  type MachineRequest,
  type RunnerAccess,
} from "@agenteschat/adapters/machine-protocol";
import { schema } from "@agenteschat/db";
import {
  createAgentRuns,
  createAppDatabases,
  createAppToolSource,
  createToolGateway,
  insertMessage,
  type MachineCaller,
  MachineRequestError,
  setAppsOn,
  type ToolContext,
} from "@agenteschat/engine";
import { APP } from "../../../../packages/adapters/test/app-build-contract";
import { type Fixture, setup } from "../../../../packages/engine/test/fixtures";
import type { RunnerError } from "../../runner/errors";
import { type HandlerContext, handleRequest } from "../../runner/handlers";
import { removeDirs, tempDir } from "./helpers";

interface Answer {
  content: string;
  isError?: boolean;
  data?: { code?: string; path?: string };
}
export const codeOf = ({ isError, data }: Answer) => (isError ? data?.code : "done");
const at = (folder: string, file: string) => path.join(folder, file);
export const read = (folder: string, file: string) => readFileSync(at(folder, file), "utf8");
export function put(folder: string, file: string, text: string) {
  mkdirSync(path.dirname(at(folder, file)), { recursive: true });
  writeFileSync(at(folder, file), text);
}
/** Every file under a folder, with what it holds. */
export const everything = (folder: string) =>
  Object.fromEntries(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((one) => one.isFile())
      .map((one) => path.join(one.parentPath, one.name))
      .map((file) => [path.relative(folder, file), readFileSync(file, "utf8")]),
  );
/** A file more, which no other of the app's asks for. */
export const EXTRA = "export const extra = 1;\n";

export type OnComputer = ReturnType<typeof onComputer>;
/** Called once by a test file: each of its tests gets a workspace, a computer and an agent that builds apps on it. */
export function onComputer() {
  const sandbox = createFakeAppSandbox();
  let gateway: ReturnType<typeof createToolGateway>;
  const it = {
    ...({} as { f: Fixture; machine: typeof schema.machines.$inferSelect; ws: string }),
    /** What the computer's runner is this time, and what happens on it before it answers. */
    runner: { protocol: APP_FOLDER_PROTOCOL, online: true } as {
      protocol: number;
      online: boolean;
      before?: (request: MachineRequest) => void;
    },
    turn,
    call,
    change,
    fetched,
    versions,
    listed: async (ctx: ToolContext) => (await gateway.list(ctx)).map(({ name }) => name),
  };

  afterAll(() => sandbox.close());
  beforeEach(async () => {
    setAppsOn(true);
    it.f = await setup();
    it.ws = tempDir("ws-");
    it.runner = { protocol: APP_FOLDER_PROTOCOL, online: true };
    const { db, pglite, org, owner, agent } = it.f;
    const [machine] = await db
      .insert(schema.machines)
      .values({
        ...{ orgId: org.id, name: "Studio", pairedByUserId: owner.id, protocol: APP_FOLDER_PROTOCOL },
        ...{ online: true, lastSeenAt: new Date() },
        access: { folders: [], tools: { claude: true, codex: false, commands: true } },
      })
      .returning();
    it.machine = machine as typeof it.machine;
    await db.insert(schema.agentScopes).values({ orgId: org.id, agentId: agent.id, scope: "apps:build" });
    const blobs = singleStoreResolver(createMemoryBlobStore());
    const connections = createFakeAppConnections(pglite as NonNullable<typeof pglite>);
    const appDatabases = createAppDatabases({ db, connections, login: null, blobs: () => blobs });
    await appDatabases.start();
    const deps = { blobs, appSandbox: sandbox, appDatabases, rateLimiter: createMemoryRateLimiter() };
    gateway = createToolGateway({ sources: [createAppToolSource({ ...deps, computers: { hub: hub() } })] });
  }, 60_000);
  afterEach(async () => {
    setAppsOn(false);
    removeDirs([it.ws]);
    await it.f.close();
  });

  /** The server's hub, with that computer's runner behind it. */
  function hub(): MachineCaller {
    const access = (): RunnerAccess => ({ folders: [], tools: { claude: true, codex: false, commands: true } });
    const context = {
      ...{ workspaceReal: it.ws, exec: true, token: "agm_x", secretsDir: path.join(it.ws, ".secrets") },
      ...{ access, paused: () => false },
    } as HandlerContext;
    return {
      status: async () => ({
        ...{ id: it.machine.id, orgId: it.f.org.id, name: "Studio", execAllowed: true, os: "linux", executors: {} },
        ...{ online: it.runner.online, protocol: it.runner.protocol, access: access() },
      }),
      call: async (_machine, request, options) => {
        it.runner.before?.(request);
        const signal = options?.signal ?? new AbortController().signal;
        return handleRequest(context, request, { signal, output: () => {} }).catch((error) => {
          throw new MachineRequestError((error as RunnerError).code, (error as Error).message);
        }) as Promise<MachineReplies[typeof request.op]>;
      },
    };
  }

  /** A turn of an agent's on the computer, which the workspace's owner asked for. */
  async function turn(agentId = it.f.agent.id): Promise<ToolContext> {
    const { db, org, general, owner } = it.f;
    const trigger = await insertMessage(db, {
      ...{ orgId: org.id, channelId: general.id, body: "Change our app" },
      author: { type: "person", userId: owner.id },
    });
    const [run] = await db.transaction((tx) => createAgentRuns(tx, trigger, [agentId], "mention"));
    if (!run) throw new Error("no run");
    return {
      ...{ db, orgId: org.id, agentId, runId: run.id, channelId: general.id },
      ...{ threadRootId: trigger.id, triggerMessageId: trigger.id, bridge: { machineId: it.machine.id } },
    };
  }
  async function call(ctx: ToolContext, name: string, input: Record<string, unknown>) {
    const answer = await gateway.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name, input });
    if (answer.type !== "result") throw new Error(`not a result: ${answer.type}`);
    return answer.output as Answer;
  }
  /** A change made from the chat. */
  function change(ctx: ToolContext, app: string, files: Record<string, string>, base?: number) {
    const changes = Object.entries(files).map(([file, text]) => ({ op: "write", path: file, text }));
    return call(ctx, "change_app", { app, message: "It keeps orders", base_version: base, changes });
  }
  /** An app with its first Version, and the folder it was fetched to. */
  async function fetched(name = "Orders", source: Record<string, string> = APP) {
    const ctx = await turn();
    const app = name.toLowerCase();
    await call(ctx, "create_app", { name, handle: app });
    const built = await change(ctx, app, source);
    if (built.isError && !built.content.includes("is built and kept")) throw new Error(built.content);
    const fetch = (more = {}) => call(ctx, "fetch_app", { app, ...more });
    const answer = await fetch();
    const folder = answer.data?.path ?? "";
    expect(folder).not.toBe("");
    const submit = (more = {}) => call(ctx, "submit_app", { app, message: "It counts them too", ...more });
    return { ctx, app, folder, answer, submit, fetch };
  }
  /** The numbers of the Versions there are. */
  async function versions() {
    const all = await it.f.db.select().from(schema.workspaceAppVersions);
    return all.map(({ number }) => number).sort((a, b) => a - b);
  }
  return it;
}
