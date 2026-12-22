// A stream cut in the middle, on each store. After every cut: does anything read as the file, was the file already at
// the path left as it was, and what is left lying about. And a read cut in the middle: does the code see an error, or
// a file that ends early and looks whole.
import { box, call, slay, done, health, MB, must, now, op, pids, restart, say, server, sh, sleep, start, sup, title } from "./lib";
import { statSync } from "node:fs";
await health("server", 8080); await health("sandbox", 8081); await op("setup");
const L = +(process.env.LARGE ?? 256), PACE = +(process.env.PACE ?? 128) * MB, reps = +(process.env.CUTS ?? 5), OLD = 3 * MB, SETTLE = +(process.env.SETTLE ?? 2000);
const part = process.env.PART ?? "writes,answers,reads,today";
const kind = (n: number | null, none: string) => (n === null ? none : n === OLD ? "the old file kept" : n === L * MB ? "the whole new file (it had finished)" : "HALF A FILE");
type Cut = { name: string; q?: Record<string, unknown>; act?: () => Promise<unknown>; after?: () => Promise<unknown>; whole?: boolean };
const cuts: Cut[] = [
  { name: "the code gives up (abort)", q: { cut: Math.floor(L / 2), way: "abort" } },
  { name: "the code closes early", q: { cut: Math.floor(L / 2), way: "close" } },
  { name: "the call's time is up: its connection is closed", q: { within: 0 } },
  { name: "the same, and the server ends what the call had open", q: { within: 0, ends: 1 } },
  { name: "the app's process is killed", act: () => sup("/kill"), after: async () => {} },
  { name: "the supervisor is killed", act: async () => slay("sandbox", "bun"), after: () => health("sandbox", 8081) },
  { name: "the server is killed", act: async () => slay("server", "bun"), after: () => health("server", 8080) },
];
const time = (L * MB) / PACE * 1000;
if (part.includes("writes")) for (const store of (process.env.STORES ?? "folder,bucket").split(",")) for (const how of (process.env.HOWS ?? "copy,http").split(",")) for (const length of [1, 0]) {
  title(`${store}, ${how}, length ${length ? "told" : "not told"}: ${L} MiB cut in the middle, ${reps} times each`);
  for (const c of cuts) {
    const seen = new Map<string, number>(), left = new Map<string, number>(), hear = new Map<string, number>(); const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    for (let i = 0; i < reps; i++) {
      await op("set", { store }); await start(how); await op("seed", { path: "a/cut.bin", bytes: OLD, seed: 11 }); await op("del", { path: "a/new.bin" }); await op("sweep");
      const at = time * (0.25 + 0.5 * Math.random()), q = { mode: "write", mb: L, length, pace: PACE, ...c.q, ...(c.q?.within !== undefined ? { within: Math.round(at) } : {}) };
      // one over a file that is there, one at a path of its own
      const two = [call({ ...q, path: "a/cut.bin" }), call({ ...q, path: "a/new.bin" })].map((p) => p.then((r: any) => (r.failed ? "no answer" : r.status === 200 && r.body?.includes?.("sha256") ? "200, a file value" : r.caught ? "an error thrown" : `${r.status} ${/"code":"(\w+)"/.exec(r.body ?? "")?.[1] ?? ""}`), () => "no answer"));
      if (c.act) { await sleep(at); await c.act(); } for (const x of await Promise.all(two)) add(hear, x); await sleep(200); if (c.after) await c.after(); await sleep(SETTLE); await op("set", { store });
      const old = await op("size", { path: "a/cut.bin" }), fresh = await op("size", { path: "a/new.bin" });
      add(seen, `over a file: ${kind(old, "GONE")}; at a new path: ${kind(fresh, "nothing")}`);
      for (const x of (await op("left")) as string[]) add(left, x.replace(/part-\S+/, "part").replace(/\([^)]*\)/, "").trim());
    }
    const halves = [...seen.keys()].some((k) => /HALF|GONE/.test(k)); say(c.name, [...seen].map(([k, n]) => `${n} of ${reps}: ${k}`).join(" | ")); say("    the code or the caller hears", [...hear].map(([k, n]) => `${n}: ${k}`).join(", ")); say("    left lying about", left.size ? [...left].map(([k, n]) => `${n}: ${k}`).join(", ") : "nothing");
    if (halves) say("    HALF A FILE READS AS WHOLE", "yes"); await op("sweep");
  }
}
if (part.includes("answers")) {
  title(`The body is an outside answer, or carries an end mark; ${L} MiB, broken off after half, ${reps} times each`); await op("set", { store: "folder" });
  for (const how of (process.env.HOWS ?? "copy,http").split(",")) for (const mode of ["write-response", "write-marked"]) for (const told of [1, 0]) for (const cut of [L / 2, 0]) { const seen = new Map<string, number>(); await start(how); for (let i = 0; i < reps; i++) { await op("seed", { path: "a/o.bin", bytes: OLD }); const r = await call({ mode, path: "a/o.bin", from: `https://service.test/file?bytes=${L * MB}&told=${told}&cut=${cut * MB}` }); await sleep(300); const k = `${kind(await op("size", { path: "a/o.bin" }), "GONE")}; the code hears ${r.caught ? "an error" : r.status}`; seen.set(k, (seen.get(k) ?? 0) + 1); if (!cut) must(k.startsWith("the whole") && r.status === 200, "an uncut answer: " + k); }
    say(`${how}, ${mode === "write-marked" ? "with an end mark" : "as it is"}, the service ${told ? "told" : "did not tell"} the length, ${cut ? "cut" : "not cut"}`, [...seen].map(([k, n]) => `${n}: ${k}`).join(" | ")); }
  for (const way of ["abort", "close"]) { const r = await call({ mode: "write-marked", path: "a/m.bin", mb: L, length: 0, cut: L / 2, way }); say(`the code ${way === "abort" ? "gives up" : "closes early"}, with an end mark, no length`, `${kind(await op("size", { path: "a/m.bin" }), "nothing written")}; the code hears ${r.caught ?? r.status}`); await op("del", { path: "a/m.bin" }); }
}
if (part.includes("reads")) title(`A read of ${L} MiB cut in the middle: what the code sees, ${reps} times each`);
if (part.includes("reads")) for (const how of (process.env.HOWS ?? "copy,http").split(",")) for (const length of [1, 0]) for (const [name, act, after] of [["the server is killed", () => slay("server", "bun"), () => health("server", 8080)], ["the bucket is killed", () => slay("bucket", "minio"), () => health("bucket", 9000)], ["the server's machine vanishes", () => sh("docker", "kill", box("server")), () => restart("server", 8080)]] as const) {
  const hear = new Map<string, number>(); const store = name.includes("bucket") ? "bucket" : "folder";
  for (let i = 0; i < reps; i++) { await op("set", { store }); await start(how); await op("seed", { path: "a/read.bin", bytes: L * MB });
    // the caller dies with the server, so the call is made to the supervisor from here
    const p = sup(`/call?app=a&mode=read&path=a/read.bin&pace=${PACE}&opts=${encodeURIComponent("length=" + length)}`); await sleep(time * (0.3 + 0.4 * Math.random())); act(); const r = await Promise.race([p, sleep(time + 8000).then(() => JSON.stringify({ hung: true }))]).then((t) => { try { return JSON.parse(t); } catch { return { caught: t.slice(0, 80) }; } }, (e) => ({ caught: "no answer: " + e })); const k = r.hung ? "still waiting 8 s later" : r.caught ? "an error" : r.bytes === L * MB ? "the whole file" : "A SHORT FILE, NO ERROR"; hear.set(k, (hear.get(k) ?? 0) + 1); await after(); }
  say(`${how}, length ${length ? "told" : "not told"}, ${name}`, [...hear].map(([k, n]) => `${n}: ${k}`).join(", "));
}
if (part.includes("today")) { title("today's put, whole and in place: the server killed while it writes"); const seen = new Map<string, number>(); await op("set", { store: "folder" }); const b = new Uint8Array(L * MB).fill(7), root = sh("docker", "volume", "inspect", "-f", "{{.Mountpoint}}", box("files")) + "/files"; for (let i = 0; i < reps * 2; i++) { const p = server(`/ops/put?path=today/${i}.bin`, { method: "PUT", body: b }).catch(() => null); const pid = pids().server, end = now() + 5000; let n = 0; while (now() < end) { try { n = statSync(`${root}/today/${i}.bin`).size; } catch {} if (n > (i % 5) * 40 * MB) break; if (i % 2) await sleep(0); else await new Promise((r) => setImmediate(r)); } try { process.kill(pid, "SIGKILL"); } catch { slay("server", "bun"); } await p; await health("server", 8080); const r = await op("put-read", { path: `today/${i}.bin` }); const k = r.stream === null ? "no file" : r.stream === L * MB && r.sevens === r.stream ? "the whole file" : `half a file: stream() gives it, get() ${r.get === null ? "says there is none" : "gives it"}`; seen.set(k, (seen.get(k) ?? 0) + 1); await op("del", { path: `today/${i}.bin` }); } say("after the restart", [...seen].map(([k, n]) => `${n}: ${k}`).join(", ")); }
done();
