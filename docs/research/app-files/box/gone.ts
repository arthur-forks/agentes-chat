// A call whose caller has gone, with a body on its way out: does the code go on? Raw sockets on both sides, so nothing
// but workerd is asked. The code writes 1 MiB every 1/16 s; the caller leaves after 700 ms. Run inside the sandbox's
// container.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { bare, caged, config } from "./cage";
await Promise.all([true, false].map(async (gate) => {
  const dir = "/tmp/p/gone-" + gate, key = "k".repeat(40); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); copyFileSync("/bench/box/app.js", dir + "/app.js"); writeFileSync(dir + "/config.capnp", gate ? config(dir, key, 192) : bare(dir, 192));
  let n = 0, ticks = 0, end = "open"; const s = net.createServer({ allowHalfOpen: true }, (c) => { c.on("data", (d) => { n += d.length; if (d.includes("GET ")) { ticks++; c.write("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok"); } }); c.on("end", () => (end = "closed by the app's side")); c.on("error", (e) => (end = "reset")); }); s.listen(dir + "/out.sock");
  const p = spawn(caged(dir)[0], caged(dir).slice(1), { stdio: "ignore" }); while (!existsSync(dir + "/app.sock")) await Bun.sleep(5); await Bun.sleep(100);
  for (const length of process.env.CONTROL ? [] : [1, 0]) for (const [how, leave] of [["destroys the socket", (c: net.Socket) => c.destroy()], ["closes its own half", (c: net.Socket) => c.end()], ["fetch, aborted", null]] as const) {
    n = 0; end = "open"; const path = `/?mode=write&path=x&mb=32&length=${length}&pace=${16 * 2 ** 20}`; const mb = () => (n / 2 ** 20).toFixed(1);
    if (leave) { const c = net.connect(dir + "/app.sock"); c.on("error", () => {}); c.write(`GET ${path} HTTP/1.1\r\nhost: app\r\nx-key: ${key}\r\n\r\n`); await Bun.sleep(700); leave(c); } else { const a = new AbortController(); fetch("http://app" + path, { unix: dir + "/app.sock", headers: { "x-key": key }, signal: a.signal } as RequestInit).catch(() => {}); await Bun.sleep(700); a.abort(); }
    const at = mb(); await Bun.sleep(300); const soon = mb(), e1 = end; await Bun.sleep(1700); console.log(`${gate ? "with the key " : "without a key"} length ${length ? "told    " : "not told"} the caller ${how.padEnd(20)} ${at} MiB had come; .3 s later ${soon} (${e1}); 2 s later ${mb()} (${end})`);
  }
  // the control: a call with no body on its way, only small requests, one every 62 ms for 2 s
  for (const how of ["destroys the socket", "closes its own half"]) { ticks = 0; const c = net.connect(dir + "/app.sock"); c.on("error", () => {}); c.write(`GET /?mode=ticks&n=32 HTTP/1.1\r\nhost: app\r\nx-key: ${key}\r\n\r\n`); await Bun.sleep(700); how === "destroys the socket" ? c.destroy() : c.end(); const at = ticks; await Bun.sleep(1700); console.log(`${gate ? "with the key " : "without a key"} small requests: the caller ${how}: ${at} had come, 1.7 s later ${ticks}`); }
  p.kill("SIGKILL"); s.close();
}));
process.exit(0);
