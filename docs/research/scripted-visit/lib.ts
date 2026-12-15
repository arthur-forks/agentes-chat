// Throwaway: the pieces every probe of the scripted-Visit trial shares. Not product code.
// The whole server on in-memory PGlite (the tests' harness), a computer paired to it over HTTP, and the runner's own
// connection and BrowserManager on a real socket: a command goes server -> socket -> runner -> agent-browser -> Chrome.
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MACHINE_PROTOCOL_VERSION, type MachineRequest, type RunnerInfo } from "@agenteschat/adapters/machine-protocol";
import { BrowserManager } from "../runner/browser";
import { browserPortsForUid } from "../runner/browser-ports";
import { connectUrl } from "../runner/config";
import { RunnerConnection } from "../runner/connection";
import { type Browser, browser as signedIn, createTestServer, listen, pairComputer, seedOrg, signUp } from "../test/harness";

export const MODE = process.env.MODE === "system" ? "system" : "single";
export const SITE = "http://site.test:8080";
export const now = () => performance.now();
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
export const ms = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;
export const row = (...cells: unknown[]) => console.log(cells.map((c) => (typeof c === "string" ? c : JSON.stringify(c))).join(" | "));
export const section = (title: string) => console.log(`\n## ${title}`);
export const sh = (cmd: string[], opts: { env?: Record<string, string> } = {}) => {
  const p = Bun.spawnSync(cmd, { env: { ...process.env, ...opts.env }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
};
export const duBytes = (dir: string) => Number(sh(["du", "-sb", dir]).out.split("\t")[0] ?? 0);
export const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

const ACCESS = { folders: [], tools: { claude: false, codex: false, commands: true, desktop: false, terminal: false, browser: true } };

export async function boot(opts: { home?: string } = {}) {
  const home = opts.home ?? path.join(os.homedir(), "runner-home");
  const workspace = path.join(os.homedir(), "agentes");
  mkdirSync(home, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  const server = listen(t);
  const http = `http://127.0.0.1:${server.port}`;
  const owner = signedIn(t);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  const api = (p: string, init?: Parameters<Browser>[1]) => owner(`/api/app/organizations/${org.orgId}${p}`, init);
  const machine = await pairComputer(t, api, { os: "linux", arch: "x64", hostname: "trial", version: "0.1.0" });
  const logs: string[] = [];
  const uid = process.getuid?.() ?? 0;
  const manager = new BrowserManager({
    home,
    log: (line) => void logs.push(line),
    send: () => true,
    secret: async () => null,
    // System mode, as an agent's worker sets it: the Chrome root installed, never a copy, on the user's fixed ports.
    ...(MODE === "system" ? { fixedPorts: browserPortsForUid(uid), installedByRoot: true, chromeForTesting: false as const } : {}),
  });
  const info = {
    version: "0.1.0",
    protocol: MACHINE_PROTOCOL_VERSION,
    os: "linux",
    arch: "x64",
    hostname: "trial",
    workspace,
    exec: true,
    access: ACCESS,
  } as unknown as RunnerInfo;
  const runner = new RunnerConnection({
    url: connectUrl(http),
    token: machine.token,
    info,
    context: {
      workspaceReal: workspace,
      exec: true,
      token: machine.token,
      server: http,
      access: () => ACCESS as never,
      browser: manager,
    } as never,
  });
  void runner.run();
  const agent = { id: org.agentId, handle: "dev" };
  const hub = t.engine.machineHub;
  for (let i = 0; i < 200; i++) {
    try {
      await hub.call(machine.machineId, { op: "list", agent, path: "." } as never, { timeoutMs: 2000 });
      break;
    } catch (error) {
      if (i === 199) throw error;
      await Bun.sleep(50);
    }
  }
  type Extra = { profile?: { id: string }; allowedDomains?: string[] };
  /** One request to the computer through the server's hub, as the engine sends it. */
  const call = <T = any>(request: Record<string, unknown>, timeoutMs = 120_000): Promise<T> =>
    hub.call(machine.machineId, { agent, ...request } as unknown as MachineRequest as never, { timeoutMs }) as Promise<T>;
  const act = (command: string, args: string[] = [], extra: Extra = {}, timeoutSeconds = 60) =>
    call<{ success: boolean; data: any; error?: string; code?: string }>({ op: "browser.act", command, args, timeoutSeconds, ...extra });
  const batch = (commands: { command: string; args: string[] }[], extra: Extra = {}) =>
    call<{ answers: { success: boolean; data: any; error?: string }[] }>({
      op: "browser.batch",
      commands: commands.map((c) => ({ timeoutSeconds: 60, ...c })),
      ...extra,
    });
  const stop = (extra: Extra = {}) => call({ op: "browser.stop", ...extra }).catch((e) => ({ error: String(e) }));
  const close = async () => {
    await manager.closeAll().catch(() => undefined);
    runner.stop?.();
    server.stop(true);
    await t.close().catch(() => undefined);
  };
  return { t, org, machine, manager, agent, workspace, home, http, logs, call, act, batch, stop, close, owner, api };
}

/** A failed call as a line, so a probe goes on. */
export const tried = async <T>(run: () => Promise<T>): Promise<T | { failed: string }> => {
  try {
    return await run();
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) };
  }
};
