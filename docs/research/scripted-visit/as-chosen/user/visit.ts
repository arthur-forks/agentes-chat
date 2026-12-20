// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: one Visit's browser, run as the OS user it belongs to (started by root through that user's launcher).
// Not product code. It starts Chrome with the runner's own flags, profile settings and start (`chromeLaunchArgs`,
// `prepareProfile`, `launchChrome`), drives it with the runner's agent-browser as the runner does (`--cdp <port>`),
// and keeps a socket of its own on Chrome's DevTools endpoint, as the runner keeps one to count traffic.
// It takes one JSON request per line on stdin and answers each with one JSON line.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  chromeLaunchArgs,
  chromeVersion,
  forgetTabs,
  launchChrome,
  type OwnChrome,
  prepareProfile,
} from "../../../../../apps/server/runner/browser";
import { browserPortsForUid } from "../../../../../apps/server/runner/browser-ports";
import { runnerVault } from "../../../../../apps/server/runner/vault";
import { AGENT_BROWSER_VERSION } from "../../../../../packages/adapters/src/machine-protocol";
import { openSecret, redactSecrets, type SecretBox } from "../../../../../packages/adapters/src/secret-box";

const AB = `/opt/agentes-runner/browser/agent-browser-${AGENT_BROWSER_VERSION}`;
const opts = JSON.parse(process.argv[2] ?? "{}") as { name?: string };
const name = opts.name ?? `visit-${process.pid}`;
const now = () => performance.now();
const uid = process.getuid?.() ?? 0;

let chrome: OwnChrome | null = null;
let abHome = "";
let downloads = "";
let ws: WebSocket | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let events: { at: number; method: string; params: any; sessionId?: string }[] = [];
/** Requests paused by `Fetch.enable`, answered here at once so a refusal costs no round trip to root. */
let refuse: { pattern: RegExp; seen: string[] } | null = null;

const cdp = (
  method: string,
  params: Record<string, unknown> = {},
  sessionId?: string,
  timeoutMs = 30_000,
): Promise<any> =>
  new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error("no DevTools socket"));
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} did not answer in ${timeoutMs} ms`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

function deepMerge(into: any, from: any): any {
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === "object" && !Array.isArray(v) && into[k] && typeof into[k] === "object")
      deepMerge(into[k], v);
    else into[k] = v;
  }
  return into;
}

/** `agent-browser` with the flags the runner sets on every command of a session. */
function ab(
  args: string[],
  timeoutMs = 60_000,
  stdin = "",
  mask = false,
): Promise<{ ms: number; exit: number | null; answer: any; raw?: string }> {
  return new Promise((resolve) => {
    if (!chrome) return resolve({ ms: 0, exit: null, answer: { success: false, error: "no browser" } });
    const t0 = now();
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env))
      if (v !== undefined && !k.startsWith("AGENT_BROWSER_")) env[k] = v;
    const child = spawn(
      AB,
      [
        "--cdp",
        String(chrome.port),
        "--namespace",
        `visit-${name}`,
        "--session",
        name,
        "--config",
        path.join(abHome, "config.json"),
        "--json",
        "--content-boundaries",
        "--max-output",
        "50000",
        "--idle-timeout",
        "900s",
        "--no-webmcp",
        "--download-path",
        downloads,
        "--screenshot-dir",
        abHome,
        ...args,
      ],
      { cwd: abHome, env, stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("close", (code) => {
      clearTimeout(timer);
      let answer: any;
      // Masked as text before it is read, as the runner masks what a command printed.
      if (mask) out = masked(out);
      try {
        answer = JSON.parse(out.trim().split("\n").at(-1) ?? "");
      } catch {
        answer = { success: false, error: (err || out).slice(0, 400) || `no answer (exit ${code})` };
      }
      resolve({ ms: now() - t0, exit: code, answer, raw: out.length > 400_000 ? undefined : out });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });
}

async function start(o: {
  profile: string;
  port?: "fixed" | "free" | number;
  chrome?: string;
  args?: string[];
  features?: string[];
  env?: Record<string, string>;
  prefs?: Record<string, unknown>;
  downloads?: string;
  page?: string;
}) {
  const t0 = now();
  const exe = o.chrome ?? "/opt/google/chrome/chrome";
  const version = chromeVersion(exe);
  mkdirSync(o.profile, { recursive: true, mode: 0o700 });
  abHome = `${o.profile}.ab`;
  mkdirSync(abHome, { recursive: true, mode: 0o700 });
  if (!existsSync(path.join(abHome, "config.json")))
    writeFileSync(path.join(abHome, "config.json"), "{}\n", { mode: 0o600 });
  downloads = o.downloads ?? `${o.profile}.downloads`;
  mkdirSync(downloads, { recursive: true, mode: 0o700 });
  prepareProfile(o.profile, downloads);
  if (o.prefs) {
    const file = path.join(o.profile, "Default", "Preferences");
    const prefs = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(deepMerge(prefs, o.prefs)), { mode: 0o600 });
  }
  await forgetTabs(o.profile);
  // The stand-in sites' made-up authority, trusted in the store this Chrome reads (a real site's is trusted already).
  trust(o.env?.HOME ?? (process.env.HOME as string));
  const port =
    o.port === "fixed" ? browserPortsForUid(uid).cdp : o.port === "free" || o.port === undefined ? 0 : o.port;
  const args = [
    ...chromeLaunchArgs(version, o.profile, "linux", "en-US", false, o.page ?? "about:blank", port),
    ...(o.args ?? []),
  ];
  // Chrome reads one `--disable-features` switch, the last: more of them join the runner's own list.
  if (o.features?.length) {
    const at = args.findIndex((a) => a.startsWith("--disable-features="));
    if (at >= 0) args[at] = `${args[at]},${o.features.join(",")}`;
    else args.push(`--disable-features=${o.features.join(",")}`);
  }
  const prepared = now();
  chrome = await launchChrome(
    exe,
    args,
    o.profile,
    o.env ? { ...(process.env as Record<string, string>), ...o.env } : undefined,
  );
  const launched = now();
  let wsPath = chrome.wsPath;
  if (!wsPath) wsPath = readFileSync(path.join(o.profile, "DevToolsActivePort"), "utf8").split("\n")[1]?.trim();
  ws = new WebSocket(`ws://127.0.0.1:${chrome.port}${wsPath}`);
  await new Promise<void>((resolve, reject) => {
    (ws as WebSocket).onopen = () => resolve();
    (ws as WebSocket).onerror = () => reject(new Error("DevTools socket failed"));
  });
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    if (msg.id) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p?.reject(new Error(msg.error.message));
      else p?.resolve(msg.result);
      return;
    }
    if (msg.method === "Fetch.requestPaused" && refuse) {
      const url = String(msg.params.request?.url ?? "");
      if (refuse.pattern.test(url)) {
        refuse.seen.push(url);
        void cdp(
          "Fetch.failRequest",
          { requestId: msg.params.requestId, errorReason: "BlockedByClient" },
          msg.sessionId,
        ).catch(() => undefined);
      } else
        void cdp("Fetch.continueRequest", { requestId: msg.params.requestId }, msg.sessionId).catch(() => undefined);
      return;
    }
    // Every page, tab and frame Chrome makes while the guard is on: paused at its start until its plain-HTTP
    // requests are set to stop here, then let go.
    if (msg.method === "Target.attachedToTarget" && guarded) void guardSession(msg.params.sessionId);
    events.push({
      at: Date.now(),
      method: msg.method,
      params: msg.params,
      ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
    });
    if (events.length > 20_000) events = events.slice(-10_000);
  };
  return {
    pid: chrome.pid,
    port: chrome.port,
    version,
    exe,
    prepareMs: prepared - t0,
    launchMs: launched - prepared,
    socketMs: now() - launched,
    args,
  };
}

/** Values typed as secrets in this Visit: masked in what it answers for as long as it lives (no time limit). */
const armed: { name: string; value: string }[] = [];
const masked = (text: string) => (armed.length ? redactSecrets(text, armed) : text);
/** The runner's own world in the page that is open, made once a document and found again by its number. */
let ownWorld: { sessionId: string; contextId: number } | null = null;
async function own(expression: string, timeoutMs = 30_000): Promise<{ value?: any; exception?: string; ms: number }> {
  const t0 = now();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!ownWorld) {
      const page = await pageSession(0);
      const tree = await cdp("Page.getFrameTree", {}, page.sessionId);
      const made = await cdp(
        "Page.createIsolatedWorld",
        { frameId: tree.frameTree.frame.id, worldName: "runner-visit" },
        page.sessionId,
      );
      ownWorld = { sessionId: page.sessionId, contextId: made.executionContextId };
    }
    try {
      const r = await cdp(
        "Runtime.evaluate",
        { expression, contextId: ownWorld.contextId, returnByValue: true, awaitPromise: true },
        ownWorld.sessionId,
        timeoutMs,
      );
      if (r.exceptionDetails)
        return {
          exception: String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split("\n")[0],
          ms: now() - t0,
        };
      return { value: r.result.value, ms: now() - t0 };
    } catch (error) {
      // The document changed under it: its world went with the old one.
      ownWorld = null;
      if (attempt === 1) throw error;
    }
  }
  return { ms: now() - t0 };
}

let guarded = false;
async function guardSession(sessionId: string) {
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "http://*" }] }, sessionId).catch(() => undefined);
  await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(
    () => undefined,
  );
  await cdp("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => undefined);
}
/**
 * Plain HTTP refused inside Chrome: every request to an `http://` address is paused before it is sent (`Fetch`) and
 * failed here, in this process, for the pages open now and every one made later.
 */
async function guard() {
  refuse = { pattern: /^http:/i, seen: [] };
  guarded = true;
  await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  const { targetInfos } = await cdp("Target.getTargets");
  let pages = 0;
  for (const t of targetInfos.filter((t: any) => t.type === "page")) {
    const { sessionId } = await cdp("Target.attachToTarget", { targetId: t.targetId, flatten: true });
    await guardSession(sessionId);
    pages++;
  }
  return { pages };
}

/** The NSS store under `home`, made when missing, with the trial's authority trusted for servers. */
function trust(home: string) {
  const dir = path.join(home, ".pki", "nssdb");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(path.join(dir, "cert9.db"))) spawnSync("certutil", ["-d", `sql:${dir}`, "-N", "--empty-password"]);
  if (spawnSync("certutil", ["-d", `sql:${dir}`, "-L", "-n", "trial-authority"]).status !== 0) {
    spawnSync("certutil", ["-d", `sql:${dir}`, "-A", "-n", "trial-authority", "-t", "C,,", "-i", "/certs/ca.crt"]);
  }
}

/** A session on the page that is open (the first one of type "page"), for page-level methods. */
async function pageSession(index = 0) {
  const { targetInfos } = await cdp("Target.getTargets");
  const pages = targetInfos.filter((t: any) => t.type === "page");
  const target = pages[index] ?? pages[0];
  const { sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  return { sessionId, targetId: target.targetId, url: target.url, pages: pages.map((p: any) => p.url) };
}

async function stop(o: { remove?: string[] } = {}) {
  const t0 = now();
  if (chrome) {
    await ab(["close"], 10_000).catch(() => undefined);
    try {
      ws?.close();
    } catch {
      // closed
    }
    chrome.kill();
    await Promise.race([chrome.exited, Bun.sleep(5000)]);
    chrome = null;
  }
  const stopped = now();
  for (const dir of o.remove ?? []) rmSync(dir, { recursive: true, force: true });
  return { stopMs: stopped - t0, removeMs: now() - stopped };
}

const handlers: Record<string, (o: any) => Promise<unknown> | unknown> = {
  start,
  stop,
  ab: (o: { args: string[]; timeoutMs?: number; stdin?: string; raw?: boolean; mask?: boolean }) =>
    ab(o.args, o.timeoutMs, o.stdin, o.mask).then((r) => (o.raw ? r : { ...r, raw: undefined })),
  arm: (o: { name: string; value: string }) => {
    armed.push({ name: o.name, value: o.value });
    return { armed: armed.length };
  },
  own: async (o: { expression: string; mask?: boolean; timeoutMs?: number }) => {
    const r = await own(o.expression, o.timeoutMs);
    return o.mask ? JSON.parse(masked(JSON.stringify(r))) : r;
  },
  /** A value typed into the one element the runner's own script marked, on the command's standard input. */
  typeMarked: async (o: { mark: string; value: string }) => {
    const r = await ab(
      ["batch", "--bail"],
      30_000,
      JSON.stringify([["fill", `[data-runner-fill="${o.mark}"]`, o.value]]),
      true,
    );
    const steps = Array.isArray(r.answer)
      ? r.answer
      : Array.isArray(r.answer?.data)
        ? r.answer.data
        : (r.answer?.data?.results ?? [r.answer]);
    const failed = steps.find((x: any) => x?.success !== true);
    return { typed: !failed, ...(failed ? { why: String(failed?.error ?? "no answer").slice(0, 200) } : {}), ms: r.ms };
  },
  cdp: async (o: { method: string; params?: Record<string, unknown>; sessionId?: string; timeoutMs?: number }) => {
    const t0 = now();
    const result = await cdp(o.method, o.params, o.sessionId, o.timeoutMs);
    return { ms: now() - t0, result };
  },
  page: (o: { index?: number }) => pageSession(o?.index),
  events: (o: { keep?: boolean; match?: string }) => {
    const got = o?.match ? events.filter((e) => e.method.includes(o.match as string)) : events;
    if (!o?.keep) events = [];
    return got;
  },
  refuse: (o: { pattern: string | null }) => {
    const seen = refuse?.seen ?? [];
    refuse = o.pattern ? { pattern: new RegExp(o.pattern), seen: [] } : null;
    return { seen };
  },
  refused: () => refuse?.seen ?? [],
  guard,
  // A one-use key in this process's memory, as the runner issues one for a Vault value (`vault.key`).
  key: (o: { id: string }) => runnerVault.issueKey(o.id),
  /**
   * A sealed .pfx into the NSS store under `home`: the key is taken (it opens nothing again), the box opened in
   * memory, and the bytes handed to `pk12util` on its standard input with the password on another pipe, so neither
   * is a file or an argument. `how: "file"` writes the .pfx into the folder first and names the password on the
   * command line, as the earlier trial did, for comparison.
   */
  store: async (o: {
    home: string;
    id: string;
    keyId: string;
    box: SecretBox;
    aad: string;
    password: string;
    how?: "pipe" | "file";
  }) => {
    const t0 = now();
    const dir = path.join(o.home, ".pki", "nssdb");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const made = spawnSync("certutil", ["-d", `sql:${dir}`, "-N", "--empty-password"]);
    const t1 = now();
    const priv = runnerVault.takeKey(o.id, o.keyId);
    if (!priv) throw new Error("the key is gone");
    const pfx = Buffer.from(await openSecret(priv, o.box, o.aad), "base64");
    const t2 = now();
    let p: ReturnType<typeof spawnSync>;
    if (o.how === "file") {
      const file = path.join(o.home, "client.pfx");
      writeFileSync(file, pfx, { mode: 0o600 });
      p = spawnSync("pk12util", ["-d", `sql:${dir}`, "-i", file, "-W", o.password]);
      rmSync(file);
    } else {
      p = spawnSync(
        "/bin/bash",
        ["-c", 'exec pk12util -d "sql:$1" -i /dev/stdin -w <(printf %s "$PFX_PASSWORD")', "bash", dir],
        { input: pfx, env: { ...process.env, PFX_PASSWORD: o.password } },
      );
    }
    const t3 = now();
    const again = runnerVault.takeKey(o.id, o.keyId);
    return {
      makeStoreMs: t1 - t0,
      openMs: t2 - t1,
      importMs: t3 - t2,
      made: made.status,
      imported: p.status,
      said: `${p.stdout ?? ""}${p.stderr ?? ""}`.trim().slice(0, 200),
      pfxBytes: pfx.length,
      keyOpensAgain: again !== null,
      filesystem: spawnSync("stat", ["-f", "-c", "%T", dir]).stdout.toString().trim(),
      files: spawnSync("sh", [
        "-c",
        `ls -la ${dir} | tail -n +2 | awk '{print $1, $5, $9}' | grep -v ' \\.\\.\\?$' | tr '\\n' ';'`,
      ]).stdout.toString(),
    };
  },
  trust: (o: { home?: string }) => trust(o?.home ?? (process.env.HOME as string)),
  sh: (o: { cmd: string[]; input?: string; env?: Record<string, string> }) => {
    const t0 = now();
    const p = spawnSync(o.cmd[0] as string, o.cmd.slice(1), {
      input: o.input,
      env: o.env ? { ...process.env, ...o.env } : process.env,
      maxBuffer: 64 * 1024 * 1024,
    });
    return {
      ms: now() - t0,
      code: p.status,
      out: (p.stdout ?? "").toString().trim(),
      err: (p.stderr ?? "").toString().trim(),
    };
  },
  who: () => ({
    uid,
    user: process.env.USER,
    home: process.env.HOME,
    tmp: process.env.TMPDIR ?? "/tmp",
    pid: process.pid,
    chrome: chrome?.pid ?? null,
    port: chrome?.port ?? null,
  }),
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
      const t0 = now();
      try {
        const { do: what, ...rest } = JSON.parse(line);
        const handler = handlers[what];
        if (!handler) throw new Error(`no ${what}`);
        const got = await handler(rest);
        console.log(
          JSON.stringify({ ok: true, took: now() - t0, ...(Array.isArray(got) ? { list: got } : (got as object)) }),
        );
      } catch (error) {
        console.log(
          JSON.stringify({
            ok: false,
            took: now() - t0,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    });
  }
});
process.stdin.on("end", async () => {
  await chain;
  await stop().catch(() => undefined);
  process.exit(0);
});
