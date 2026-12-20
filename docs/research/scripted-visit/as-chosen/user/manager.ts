// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: the runner's own browser manager (`BrowserManager`), built as an agent's worker builds it, run as the OS
// user it would serve. Not product code. It answers one JSON request per line: a command, a live view started or
// stopped, the idle sweep run now, and the clock moved forward (the manager reads the time through `now`), so the
// runner's real idle limit is tried without waiting for it.
import path from "node:path";
import { BROWSER_IDLE_MS, BrowserManager, launchChrome } from "../../../../../apps/server/runner/browser";
import { browserPortsForUid } from "../../../../../apps/server/runner/browser-ports";
import type { AgentScope } from "../../../../../packages/adapters/src/machine-protocol";

const o = JSON.parse(process.argv[2] ?? "{}") as {
  home: string;
  workspace: string;
  storeHome?: string;
  idleMs?: number;
};
const uid = process.getuid?.() ?? 0;
let skew = 0;
const frames: Record<string, number> = {};
const logs: string[] = [];
const manager = new BrowserManager({
  home: o.home,
  fixedPorts: browserPortsForUid(uid),
  installedByRoot: true,
  log: (line) => logs.push(line),
  send: (frame) => {
    const kind = String((frame as { type?: string; event?: string }).event ?? (frame as { type?: string }).type ?? "?");
    frames[kind] = (frames[kind] ?? 0) + 1;
    return true;
  },
  secret: async () => null,
  now: () => Date.now() + skew,
  ...(o.idleMs ? { idleMs: o.idleMs } : {}),
  // The store in a folder: HOME on the Chrome's process alone, through the hook a worker already starts Chrome by.
  ...(o.storeHome
    ? {
        startChrome: (exe: string, args: string[], profile: string, env?: Record<string, string>) =>
          launchChrome(exe, args, profile, {
            ...((env ?? process.env) as Record<string, string>),
            HOME: o.storeHome as string,
          }),
      }
    : {}),
});
const sessions = () =>
  (
    manager as unknown as {
      sessions: Map<string, { chrome?: { pid: number } | null; lastUsed: number; stream?: { mode: string } | null }>;
    }
  ).sessions;
const state = (agent: AgentScope) => {
  const s = sessions().get(String(agent.id));
  let alive = false;
  if (s?.chrome?.pid) {
    try {
      process.kill(s.chrome.pid, 0);
      alive = true;
    } catch {
      alive = false;
    }
  }
  return {
    session: !!s,
    chrome: s?.chrome?.pid ?? null,
    alive,
    watched: s?.stream?.mode ?? null,
    idleFor: s ? Math.round((Date.now() + skew - s.lastUsed) / 1000) : null,
  };
};

const handlers: Record<string, (r: any) => Promise<unknown> | unknown> = {
  act: (r: {
    agent: AgentScope;
    command: string;
    args?: string[];
    timeoutSeconds?: number;
    allowedDomains?: string[];
    person?: boolean;
  }) =>
    manager.act(r.agent, o.workspace, {
      command: r.command,
      args: r.args ?? [],
      timeoutSeconds: r.timeoutSeconds ?? 30,
      ...(r.allowedDomains ? { allowedDomains: r.allowedDomains } : {}),
      ...(r.person ? { person: true } : {}),
    } as never),
  stream: (r: { agent: AgentScope; mode: "watch" | "control" }) => manager.streamStart(r.agent, r.mode),
  streamStop: (r: { agent: AgentScope }) => manager.streamStop(r.agent),
  sweep: async (r: { agent: AgentScope }) => {
    await manager.sweep();
    await Bun.sleep(1500);
    return state(r.agent);
  },
  forward: (r: { minutes: number }) => {
    skew += r.minutes * 60_000;
    return { minutes: skew / 60_000 };
  },
  stop: (r: { agent: AgentScope }) => manager.stop(r.agent),
  state: (r: { agent: AgentScope }) => state(r.agent),
  frames: () => ({ frames: { ...frames } }),
  logs: () => ({ logs: logs.splice(0) }),
  limits: () => ({ idleMs: o.idleMs ?? BROWSER_IDLE_MS }),
  folder: (r: { agent: AgentScope }) => ({ folder: path.join(o.workspace, String(r.agent.handle)) }),
};

console.log(JSON.stringify({ ready: true, uid, pid: process.pid }));
let buffer = "";
let chain: Promise<void> = Promise.resolve();
process.stdin.on("data", (d: Buffer) => {
  buffer += d.toString();
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!line.trim()) continue;
    chain = chain.then(async () => {
      const t0 = performance.now();
      try {
        const { do: what, ...rest } = JSON.parse(line);
        const handler = handlers[what];
        if (!handler) throw new Error(`no ${what}`);
        const got = await handler(rest);
        console.log(JSON.stringify({ ok: true, took: performance.now() - t0, ...((got ?? {}) as object) }));
      } catch (error) {
        console.log(
          JSON.stringify({
            ok: false,
            took: performance.now() - t0,
            error: error instanceof Error ? error.message : String(error),
            code: (error as { code?: string }).code,
          }),
        );
      }
    });
  }
});
process.stdin.on("end", async () => {
  await chain;
  await manager.closeAll().catch(() => undefined);
  process.exit(0);
});
