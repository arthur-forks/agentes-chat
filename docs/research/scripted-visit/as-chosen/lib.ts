// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: what every probe of the Visit trial "as chosen" shares. Not product code.
// Root's side of a computer in system mode: the whole server on in-memory PGlite (the tests' harness), the product's
// own runner installed by its installer, paired with its own `pair` command and started as its systemd unit. A request
// goes server -> socket -> the root supervisor -> the worker of that OS user -> agent-browser -> Chrome.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type AgentUser, agentHome, readAgentUsers, systemLauncher } from "../../../../apps/server/runner/agent-users";
import { browserPortsForUid } from "../../../../apps/server/runner/browser-ports";
import {
  type Browser,
  createTestServer,
  listen,
  seedOrg,
  browser as signedIn,
  signUp,
} from "../../../../apps/server/test/harness";
import type { AgentScope, MachineRequest } from "../../../../packages/adapters/src/machine-protocol";

export const HERE = import.meta.dir;
export const RUNNER_HOME = "/var/lib/agentes-runner";
export const BUN = "/opt/agentes-runner/bin/bun";
export const CERTS = process.env.CERTS ?? "/certs";
export const now = () => performance.now();
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
export const ms = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;
export const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
export const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
export const row = (...cells: unknown[]) =>
  console.log(cells.map((c) => (typeof c === "string" ? c : JSON.stringify(c))).join(" | "));
export const section = (title: string) => console.log(`\n## ${title}`);
/** An answer on one line, without what the command says of its own start on every answer. */
export const brief = (v: unknown, n = 200) =>
  (JSON.stringify(v, (k, x) => (k === "lifecycle" ? undefined : x)) ?? "").slice(0, n);
export const sh = (
  cmd: string[],
  opts: { env?: Record<string, string>; input?: string | Uint8Array; timeout?: number } = {},
) => {
  const p = spawnSync(cmd[0] as string, cmd.slice(1), {
    env: opts.env ?? process.env,
    input: opts.input,
    timeout: opts.timeout ?? 120_000,
    maxBuffer: 256 * 1024 * 1024,
  });
  return { code: p.status ?? 1, out: (p.stdout ?? "").toString().trim(), err: (p.stderr ?? "").toString().trim() };
};
export const duBytes = (dir: string) => Number(sh(["du", "-sb", dir]).out.split("\t")[0] ?? 0);
/** A failed call as a line, so a probe goes on. */
export const tried = async <T>(run: () => Promise<T>): Promise<T | { failed: string }> => {
  try {
    return await run();
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) };
  }
};
/** Resident memory of a process now and at its highest, in bytes (`/proc/<pid>/status`). */
export function memoryOf(pid: number): { now: number; peak: number } {
  try {
    const text = readFileSync(`/proc/${pid}/status`, "utf8");
    const of = (key: string) => Number(new RegExp(`${key}:\\s+(\\d+) kB`).exec(text)?.[1] ?? 0) * 1024;
    return { now: of("VmRSS"), peak: of("VmHWM") };
  } catch {
    return { now: 0, peak: 0 };
  }
}
/** Forgets a process's highest memory so far, so the next reading is this step's own. */
export const resetPeak = (pid: number) => {
  try {
    writeFileSync(`/proc/${pid}/clear_refs`, "5");
  } catch {
    // gone, or not ours
  }
};
/** Proportional memory of every process of an OS user, in bytes (`smaps_rollup`: shared pages counted once). */
export function memoryOfUser(user: string): { processes: number; pss: number } {
  const pids = sh(["pgrep", "-u", user]).out.split("\n").filter(Boolean);
  let pss = 0;
  for (const pid of pids) {
    try {
      pss += Number(/^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0) * 1024;
    } catch {
      // gone meanwhile
    }
  }
  return { processes: pids.length, pss };
}

/** The server, a computer paired to it by the runner's own `pair`, and the runner started as its unit. */
export async function boot() {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  const server = listen(t);
  const http = `http://127.0.0.1:${server.port}`;
  const owner = signedIn(t);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  const api = (p: string, init?: Parameters<Browser>[1]) => owner(`/api/app/organizations/${org.orgId}${p}`, init);
  sh(["systemctl", "stop", "agentes-runner"]);
  // The pairing a person does: `pair` shows a code, the owner confirms it on the site.
  const stored = JSON.parse(readFileSync(`${RUNNER_HOME}/config.json`, "utf8"));
  writeFileSync(`${RUNNER_HOME}/config.json`, JSON.stringify({ mode: "system", agentUidRange: stored.agentUidRange }), {
    mode: 0o600,
  });
  const pair = spawn("/usr/local/bin/agentes-runner", ["pair", "--server", http, "--name", "trial", "--new"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  pair.stdout.on("data", (d: Buffer) => (said += d.toString()));
  pair.stderr.on("data", (d: Buffer) => (said += d.toString()));
  let confirmed = false;
  for (let i = 0; i < 400 && !confirmed; i++) {
    await Bun.sleep(50);
    const code = /[?&]code=([A-Z0-9]+)/.exec(said);
    if (!code) continue;
    const res = await api(`/machines/device/${code[1]}/confirm`, { json: { name: "trial" } });
    if (res.status !== 201) throw new Error(`confirm failed: ${res.status} ${await res.text()}`);
    confirmed = true;
  }
  if (!confirmed) throw new Error(`pair showed no code: ${said}`);
  const paired = await new Promise<number>((resolve) => pair.once("exit", (code) => resolve(code ?? 1)));
  if (paired !== 0) throw new Error(`pair failed (${paired}): ${said}`);
  for (const tool of ["browser"]) sh(["/usr/local/bin/agentes-runner", "tools", "enable", tool]);
  const installed = sh(["/usr/local/bin/agentes-runner", "service", "install", "--system"]);
  if (installed.code !== 0) throw new Error(`service install failed: ${installed.out} ${installed.err}`);
  const config = JSON.parse(readFileSync(`${RUNNER_HOME}/config.json`, "utf8")) as { machineId: string; token: string };
  const hub = t.engine.machineHub;
  /** One request to the computer through the server's hub, as the engine sends it. */
  const call = <T = any>(agent: AgentScope, request: Record<string, unknown>, timeoutMs = 120_000): Promise<T> =>
    hub.call(config.machineId, { agent, ...request } as unknown as MachineRequest as never, {
      timeoutMs,
    }) as Promise<T>;
  for (let i = 0; ; i++) {
    const up =
      sh(["systemctl", "is-active", "agentes-runner"]).out === "active" &&
      (hub as any).isConnected?.(config.machineId) !== false;
    const state = await tried(() =>
      hub.call(
        config.machineId,
        { op: "browser.profile.delete", profile: { id: "00000000-0000-4000-8000-000000000000" } } as never,
        { timeoutMs: 2000 },
      ),
    );
    // Root answers that op itself (in system mode with a refusal): any answer means the socket is up.
    if (up && !/not connected|offline|timed out|No computer/i.test((state as any).failed ?? "")) break;
    if (i === 200)
      throw new Error(
        `the runner did not connect: ${JSON.stringify(state)} ${sh(["journalctl", "-u", "agentes-runner", "-n", "30", "--no-pager"]).out}`,
      );
    await Bun.sleep(100);
  }
  type Extra = { profile?: { id: string }; allowedDomains?: string[] };
  const act = (agent: AgentScope, command: string, args: string[] = [], extra: Extra = {}, timeoutSeconds = 60) =>
    call<{ success: boolean; data: any; error?: string; code?: string }>(
      agent,
      { op: "browser.act", command, args, timeoutSeconds, ...extra },
      (timeoutSeconds + 30) * 1000,
    ).catch(
      // A request the runner refuses outright (a verb it doesn't take, a site off the agent's list) is an answer too.
      (e: { message?: string; code?: string }) => ({
        success: false,
        data: null,
        error: `refused by the runner: ${e.message ?? e}`,
        code: e.code,
      }),
    );
  const close = async () => {
    sh(["systemctl", "stop", "agentes-runner"]);
    server.stop(true);
    await t.close().catch(() => undefined);
  };
  const runnerPid = () => Number(sh(["systemctl", "show", "-p", "MainPID", "--value", "agentes-runner"]).out);
  return { t, org, owner, api, http, port: server.port, machineId: config.machineId, call, act, close, runnerPid };
}

/** The agent users the runner has made on this computer (`agents.json`). */
export const users = () => readAgentUsers(RUNNER_HOME);
export const userOf = (id: string): AgentUser => {
  const found = users().find((u) => u.id === id);
  if (!found) throw new Error(`no OS user for ${id}`);
  return found;
};
export const portsOf = (u: AgentUser) => browserPortsForUid(u.uid);
export const homeOf = (u: AgentUser) => agentHome(u.user);

/**
 * A command as that OS user, started as the runner starts everything of an agent's: through its launcher (its
 * slice, its mount view and own /tmp, then `setpriv` to the user), with exactly the launcher's environment.
 */
export function launch(u: AgentUser, cmd: string[], more: { env?: Record<string, string>; cwd?: string } = {}) {
  const l = systemLauncher(u);
  return { argv: [...l.prefix, ...cmd], env: { ...l.env, ...more.env }, cwd: more.cwd ?? l.home, tmp: l.tmp };
}
export function asUser(
  u: AgentUser,
  cmd: string[],
  more: { env?: Record<string, string>; cwd?: string; input?: string | Uint8Array; timeout?: number } = {},
) {
  const l = launch(u, cmd, more);
  const p = spawnSync(l.argv[0] as string, l.argv.slice(1), {
    env: l.env,
    cwd: l.cwd,
    input: more.input,
    timeout: more.timeout ?? 300_000,
    maxBuffer: 256 * 1024 * 1024,
  });
  return { code: p.status ?? 1, out: (p.stdout ?? "").toString().trim(), err: (p.stderr ?? "").toString().trim() };
}
/** The stand-in sites' made-up authority trusted in that user's own store, which the worker's Chrome reads. */
export const trustStandIns = (u: AgentUser) =>
  asUser(u, [
    "/bin/sh",
    "-c",
    `mkdir -p ~/.pki/nssdb && (certutil -d sql:$HOME/.pki/nssdb -L >/dev/null 2>&1 || certutil -d sql:$HOME/.pki/nssdb -N --empty-password) && (certutil -d sql:$HOME/.pki/nssdb -L -n trial-authority >/dev/null 2>&1 || certutil -d sql:$HOME/.pki/nssdb -A -n trial-authority -t C,, -i ${CERTS}/ca.crt)`,
  ]);
/** A probe's helper script (`user/<name>.ts`) run as that OS user; its last line is JSON. */
export function helper<T = any>(
  u: AgentUser,
  name: string,
  args: unknown = {},
  more: { env?: Record<string, string>; timeout?: number } = {},
): T {
  const r = asUser(u, [BUN, path.join(HERE, "user", `${name}.ts`), JSON.stringify(args)], { ...more, cwd: HERE });
  const last = r.out.split("\n").filter(Boolean).at(-1) ?? "";
  try {
    return JSON.parse(last) as T;
  } catch {
    throw new Error(`${name} as ${u.user} (exit ${r.code}): ${r.out.slice(-600)} ${r.err.slice(-1200)}`);
  }
}
/** The same, left running: the caller reads its lines and ends it. */
export function helperProcess(u: AgentUser, name: string, args: unknown = {}, env: Record<string, string> = {}) {
  const l = launch(u, [BUN, path.join(HERE, "user", `${name}.ts`), JSON.stringify(args)], { env, cwd: HERE });
  const child = spawn(l.argv[0] as string, l.argv.slice(1), {
    env: l.env,
    cwd: l.cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let err = "";
  const waiting: ((line: string) => void)[] = [];
  const lines: string[] = [];
  child.stdout.on("data", (d: Buffer) => {
    buffer += d.toString();
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      const next = waiting.shift();
      if (next) next(line);
      else lines.push(line);
    }
  });
  child.stderr.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
  const exited = new Promise<number>((resolve) => child.once("exit", (code) => resolve(code ?? 1)));
  /** The next line it prints, parsed. */
  const next = <T = any>(timeoutMs = 120_000): Promise<T> =>
    new Promise((resolve, reject) => {
      const parse = (line: string) => {
        try {
          resolve(JSON.parse(line) as T);
        } catch {
          reject(new Error(`${name}: ${line} ${err}`));
        }
      };
      const got = lines.shift();
      if (got !== undefined) return parse(got);
      const timer = setTimeout(() => reject(new Error(`${name} said nothing in ${timeoutMs} ms: ${err}`)), timeoutMs);
      waiting.push((line) => {
        clearTimeout(timer);
        parse(line);
      });
      void exited.then(() => {
        clearTimeout(timer);
        reject(new Error(`${name} ended: ${err}`));
      });
    });
  /** One request on its stdin, its answer on its stdout. */
  const ask = <T = any>(request: unknown, timeoutMs?: number): Promise<T> => {
    child.stdin.write(`${JSON.stringify(request)}\n`);
    return next<T>(timeoutMs);
  };
  const end = async () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 8000);
    await exited;
    clearTimeout(timer);
  };
  return { pid: child.pid ?? 0, next, ask, end, exited, stderr: () => err };
}

/** A made-up id, as the server names an agent or an app. */
export const scope = (id: string, handle: string, name = handle): AgentScope => ({ id, handle, name }) as AgentScope;
export const ensureDir = (dir: string) => {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
};

/** A process and everything it started: how many, and their memory with shared pages counted once (PSS). */
export function treeMemory(pid: number): { processes: number; pss: number } {
  const table = sh(["ps", "-eo", "pid=,ppid="])
    .out.split("\n")
    .map((l) => l.trim().split(/\s+/).map(Number));
  const all = new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [p, pp] of table)
      if (pp !== undefined && all.has(pp) && p !== undefined && !all.has(p)) grew = !!all.add(p);
  }
  let pss = 0;
  for (const p of all) {
    try {
      pss += Number(/^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))?.[1] ?? 0) * 1024;
    } catch {
      // gone meanwhile
    }
  }
  return { processes: all.size, pss };
}
/** One Visit's browser as that OS user (`user/visit.ts`), ready for requests. */
export async function visit(u: AgentUser, name: string) {
  const p = helperProcess(u, "visit", { name });
  await p.next(30_000);
  const ask = async <T = any>(
    what: string,
    more: Record<string, unknown> = {},
    timeoutMs = 180_000,
  ): Promise<T & { ok: boolean; took: number; error?: string }> => p.ask({ do: what, ...more }, timeoutMs);
  /** One agent-browser command; its answer's data, or the error as `{ failed }`. */
  const ab = async (args: string[], timeoutMs = 60_000, stdin?: string) => {
    const r = await ask<{ ms: number; answer: any }>(
      "ab",
      { args, timeoutMs, ...(stdin !== undefined ? { stdin } : {}) },
      timeoutMs + 10_000,
    );
    return {
      ms: r.ms,
      ok: r.answer?.success === true,
      data: r.answer?.data,
      error: r.answer?.error as string | undefined,
    };
  };
  return { ...p, ask, ab };
}
/** What the stand-in sites saw since the last reset. */
export async function siteAsked(reset = false): Promise<{
  asked: { listener: string; host: string; method: string; path: string; cert: string | null }[];
  shakes: { listener: string; cert: string | null }[];
}> {
  const r = sh(["curl", "-s", "--max-time", "10", `http://plain.test/${reset ? "reset" : "asked"}`]);
  return reset ? { asked: [], shakes: [] } : JSON.parse(r.out);
}
