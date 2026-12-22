// The memory numbers as decided: 384 MB watched every 50 ms, V8's heap at 256 MB, 2 GiB on the process's data; and the
// data limit under which workerd no longer starts.
import { start, stop, call, out, ms, sleep, med } from "/bench/sbx";
import { REPS, status } from "./shared";
const CAP = 384, HEAP = "--max-old-space-size=256", code = "/arm64/mem-app.js", P = "rules";
const STEP = +(process.env.STEP ?? 32), TRIES = +(process.env.TRIES ?? 3);
const data = (m: number) => ["prlimit", `--data=${m * 2 ** 20}`];
const say = (e: string) => (/heap out of memory|heap limit/i.test(e) ? "V8 said: heap out of memory" : /CodeRange/.test(e) ? "V8 said: cannot reserve its code range" : e.split("\n").find((l) => /fatal|failed|error/i.test(l))?.trim().slice(0, 110) ?? "nothing on stderr");

console.log("## Where workerd starts under a data limit (" + TRIES + " tries at each)");
for (const gate of [false, true]) { const line: string[] = []; let why = "";
  for (let m = STEP; m <= 640; m += STEP) { let ok = 0; for (let i = 0; i < TRIES; i++) { const a = await start("f", { profile: P, pre: data(m), gate, v8: [HEAP] }); if (a.up > 0) ok++; else why = a.err(); await stop(a); } line.push(`${m}:${ok}/${TRIES}`); if (ok === TRIES && line.slice(-4).length === 4 && line.slice(-4).every((x) => x.endsWith(`:${TRIES}/${TRIES}`))) break; }
  out(gate ? "with the key" : "no key", line.join(" ")); out("  the last refusal", why.slice(0, 160)); }
if (process.env.FLOOR_ONLY) process.exit(0);

type End = { r: string; by: string; peak: number; at: number; t: number };
async function fill(path: string, o: { watch?: boolean; heap?: boolean | number; data?: number; gate?: boolean }): Promise<End> {
  const a = await start("m", { profile: P, code, gate: o.gate ?? true, pre: o.data ? data(o.data) : [], v8: o.heap ? [o.heap === true ? HEAP : `--max-old-space-size=${o.heap}`] : [] }); if (a.up < 0) { await stop(a); return { r: "did not start", by: a.err(), peak: 0, at: 0, t: 0 }; }
  let err = ""; a.p.stderr!.on("data", (d) => (err += d)); let peak = 0, killed = 0; const t0 = performance.now(); await sleep(Math.random() * 50);
  const see = setInterval(() => { peak = Math.max(peak, status(a.pid, "VmRSS")); }, 4);
  const watch = o.watch ? setInterval(() => { const r = status(a.pid, "VmRSS"); if (r > CAP && !killed) { killed = r; a.p.kill("SIGKILL"); } }, 50) : undefined;
  const r = await call(a, path, 60_000); const t = performance.now() - t0; await sleep(60); clearInterval(see); clearInterval(watch);
  for (let i = 0; i < 40 && killed && !a.dead(); i++) await sleep(5);
  const by = killed ? "the watch" : a.dead() ? `by itself (${a.dead()}; ${say(err || a.err())})` : "alive";
  await stop(a); return { r: r.slice(0, 60), by, peak: Math.max(peak, killed), at: killed, t };
}
const range = (a: number[]) => (a.length ? `${Math.min(...a).toFixed(0)} / ${med(a).toFixed(0)} / ${Math.max(...a).toFixed(0)}` : "-");
async function many(title: string, n: number, path: string, o: Parameters<typeof fill>[1]) {
  const e: End[] = []; for (let i = 0; i < n; i++) e.push(await fill(path, o));
  const ends = new Map<string, number>(); for (const x of e) ends.set(x.by, (ends.get(x.by) ?? 0) + 1);
  out(title, [...ends].map(([k, v]) => `${v} of ${n}: ${k}`).join("; "));
  out("  peak memory seen, MB min / median / max; time", `${range(e.map((x) => x.peak))}; ${ms(med(e.map((x) => x.t)))}${e.some((x) => x.at) ? `; past ${CAP} MB by ${range(e.filter((x) => x.at).map((x) => x.at - CAP))} MB when killed` : ""} | the caller got "${e[0].r}"`);
}
const n = Math.max(3, Math.round(REPS / 2));
console.log("\n## V8's heap flag at 256 MB alone, no watch, no data limit"); for (const s of ["arrays", "objects", "strings"]) await many(`heap filled with ${s}`, 3, `/?mode=${s}`, { heap: true });
console.log("\n## Which heap flag ends the process before 384 MB, no watch, with a key"); for (const h of [128, 160, 192, 224]) for (const s of ["arrays", "objects", "strings"]) await many(`flag at ${h} MB, ${s}`, 3, `/?mode=${s}`, { heap: h });
console.log("\n## The three together, each app with a key");
for (const s of ["arrays", "objects", "strings"]) await many(`heap filled with ${s}`, n, `/?mode=${s}`, { heap: true, watch: true, data: 2048 });
await many("typed arrays, 16 MB at a time", REPS, "/?mode=typed&mb=8192", { heap: true, watch: true, data: 2048 });
await many("typed arrays, 256 MB at a time", REPS, "/?mode=typed&mb=8192&step=256", { heap: true, watch: true, data: 2048 });
console.log("\n## What an honest app may hold under the three");
for (const s of ["arrays", "objects", "strings"]) for (const mb of [150, 200, 230]) { const e = await fill(`/?mode=${s}&mb=${mb}`, { heap: true, watch: true, data: 2048 }); out(`${mb} rounds of about 1 MB of ${s}`, `${e.by}, peak ${e.peak.toFixed(0)} MB, "${e.r.slice(0, 40)}"`); }
for (const mb of [192, 256, 288, 320]) { const e = await fill(`/?mode=typed&mb=${mb}`, { heap: true, watch: true, data: 2048 }); out(`${mb} MB of typed arrays`, `${e.by}, peak ${e.peak.toFixed(0)} MB, "${e.r.slice(0, 40)}"`); }
console.log("\n## The 2 GiB backstop alone, the watch taken away");
await many("typed arrays, 16 MB at a time", 3, "/?mode=typed&mb=8192", { heap: true, data: 2048 });
await many("typed arrays, no limit of any kind, to 2,048 MB", 2, "/?mode=typed&mb=2048", {});
process.exit(0);
