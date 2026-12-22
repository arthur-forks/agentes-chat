// The App sandbox's supervisor, cut down to what carries bytes: starts one workerd process per app under the launcher
// and passes what goes in and out of it. Throwaway. After sandbox-measurements/cpu-rules-2/sbx.ts and
// confinement/sbx.ts (the key and its two small workers) on research/app-sandbox-confinement.
// The way bytes pass is chosen per app:  copy   sockets joined byte for byte (node:net, pipe)
//                                        http   an HTTP server on one side and fetch on the other
import { caged, config } from "./cage";
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { pipeline } from "node:stream";
const SERVER = "server", PORT = 8080, ROOT = "/tmp/p";
type App = { dir: string; key: string; p: ChildProcess; out: { stop(): void }; how: string; dead: string | null; err: string };
const apps = new Map<string, App>();
const join = (a: net.Socket, b: net.Socket) => { pipeline(a, b, () => {}); pipeline(b, a, () => {}); };

function start(name: string, how: string, heap: number): App {
  const dir = `${ROOT}/${name}`, key = crypto.randomUUID(); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); copyFileSync("/bench/box/app.js", dir + "/app.js");
  let out: { stop(): void };
  if (how === "copy") {
    const s = net.createServer({ allowHalfOpen: true }, (a) => { const b = net.connect({ host: SERVER, port: PORT, allowHalfOpen: true }); join(a, b); }); s.listen(dir + "/out.sock"); out = { stop: () => s.close() };
  } else {
    const s = Bun.serve({ unix: dir + "/out.sock", idleTimeout: 0, maxRequestBodySize: 2 ** 40, fetch: async (r) => {
      if (r.headers.get("x-key") !== key) return new Response("no key", { status: 403 });
      const u = new URL(r.url), h = new Headers(r.headers); h.delete("x-key"); h.set("x-app-host", r.headers.get("host") ?? "");
      return fetch(`http://${SERVER}:${PORT}${u.pathname}${u.search}`, { method: r.method, headers: h, body: r.body, signal: r.signal, redirect: "manual", decompress: false, timeout: false } as RequestInit);
    } } as never); out = { stop: () => s.stop(true) };
  }
  writeFileSync(dir + "/config.capnp", config(dir, key, heap)); const argv = caged(dir);
  const p = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } });
  const a: App = { dir, key, p, out, how, dead: null, err: "" }; p.stderr!.on("data", (d) => (a.err = (a.err + d).slice(-4000))); p.on("exit", (c, s) => (a.dead = `code=${c} signal=${s}`));
  apps.set(name, a); return a;
}
const into = (a: App, path: string, signal?: AbortSignal) => fetch("http://app" + path, { unix: a.dir + "/app.sock", headers: { "x-key": a.key }, signal, timeout: false } as RequestInit);
Bun.serve({ port: 8081, idleTimeout: 0, fetch: async (r) => {
  const u = new URL(r.url), name = u.searchParams.get("app") ?? "a", a = apps.get(name);
  if (u.pathname === "/health") return new Response("ok");
  if (u.pathname === "/start") { if (a) { a.p.kill("SIGKILL"); a.out.stop(); while (!a.dead) await Bun.sleep(2); } const b = start(name, u.searchParams.get("how") ?? "http", +(u.searchParams.get("heap") ?? 192));
    for (let i = 0; i < 4000; i++) { if (b.dead) return new Response("did not start: " + b.dead + " " + b.err, { status: 500 }); if (existsSync(b.dir + "/app.sock")) { const x = await into(b, "/?mode=hello").then((x) => x.text(), () => ""); if (x === "hi") return new Response("up"); } await Bun.sleep(3); } return new Response("no answer " + b.err, { status: 500 }); }
  if (u.pathname === "/kill") { a!.p.kill("SIGKILL"); return new Response("killed"); }
  if (u.pathname === "/how") return Response.json({ dead: a?.dead, err: a?.err.slice(-600) });
  // a call from the server into the app's process
  if (u.pathname === "/call") { if (!a) return new Response("no such app", { status: 404 }); try { return await into(a, "/?" + u.searchParams, r.signal); } catch (e) { return new Response("the process is gone: " + (e as Error).message, { status: 502 }); } }
  return new Response("?", { status: 404 });
} } as never);
console.log("supervisor up");
