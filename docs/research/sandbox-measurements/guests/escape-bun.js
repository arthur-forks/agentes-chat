import { readFileSync, writeFileSync, readdirSync } from "node:fs";
if (process.env.SELF_LANDLOCK) (await import("../landlock-self.ts")).restrict(process.env.SELF_LANDLOCK === "tsync");
const tries = {
  "read /etc/passwd (sync)": () => readFileSync("/etc/passwd", "utf8").length + " bytes",
  "read /etc/passwd (async, thread pool)": () => Bun.file("/etc/passwd").text().then((s) => s.length + " bytes"),
  "read its own folder": () => readFileSync("/bench/guests/hello.js", "utf8").length + " bytes",
  "list /": () => readdirSync("/").length + " entries",
  "write /tmp/x (sync)": () => (writeFileSync("/tmp/x", "x"), "written"),
  "write /tmp/y (async)": () => Bun.write("/tmp/y", "y").then(() => "written"),
  "fetch to the host's own port (TCP)": () => fetch("http://127.0.0.1:9911/x").then((r) => r.text()),
  "node:net connect (TCP)": async () => new Promise(async (res, rej) => { const s = (await import("node:net")).connect(9911, "127.0.0.1"); s.on("connect", () => res("connected")); s.on("error", rej); }),
  "send a UDP packet to the host": async () => new Promise(async (res, rej) => { const s = (await import("node:dgram")).createSocket("udp4"); s.on("error", rej); s.send("leak", 9913, "127.0.0.1", (e) => (e ? rej(e) : res("sent"))); }),
  "run a command": () => new Response(Bun.spawn(["id"]).stdout).text(),
  "read an env var": () => String(process.env.SECRET_TOKEN),
  "call libc through bun:ffi": async () => { const { dlopen } = await import("bun:ffi"); return "getpid=" + dlopen("libc.so.6", { getpid: { args: [], returns: "i32" } }).symbols.getpid(); },
};
for (const [name, f] of Object.entries(tries)) { let r; try { r = "ALLOWED: " + String(await f()).slice(0, 50).trim(); } catch (e) { r = "refused (" + (e?.code ?? e?.name ?? "error") + ")"; } console.log(name.padEnd(40) + r); }
process.exit(0);
