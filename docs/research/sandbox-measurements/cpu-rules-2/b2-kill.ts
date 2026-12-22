// What a kill by the first rule costs: what every call in flight reads, how long the app is away, and whether a batch
// of honest callers that was ended together passes when it is tried again one at a time, alone and in a crowd.
//   bun b2-kill.ts reads | again
import { start, stop, spawnApp, ready, call, out, raw, sleep, now, epoch, range, f1, rounds, load, beside, standIn, outside, memPeak, CPUS, ROOT, type App } from "./sbx";
import { Supervisor } from "./sup";
const RUNS = +(process.env.RUNS || 5), want = process.argv.slice(2);
const many = (n: string, k: number) => Promise.all(Array.from({ length: k }, (_, i) => start(n + i)));
const count = (a: string[]) => Object.entries(a.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {} as Record<string, number>)).map(([k, v]) => `${v} x "${k}"`).join("; ");

if (want.includes("reads")) {
  const texts = new Map<string, string[]>(), lates: number[] = [], ups: number[] = [], closes: number[] = [], kill: number[] = [];
  const add = (k: string, v: string) => (texts.get(k) ?? texts.set(k, []).get(k)!).push(v);
  for (let k = 0; k < RUNS; k++) {
    const a = await start("k" + k); await standIn(a); const n = await rounds(a, 1000); let killed = 0;
    const sup = new Supervisor({ kill: "wall", onKill: () => { killed = now(); } }); const p = sup.add(a); sup.start(); const l0 = load(), t0 = now();
    const seen = (kind: string) => (r: string) => { add(kind, r.replace(/id=\d+/, "").replace(/worked -?\d+/, "worked")); if (r.startsWith("CLIENT")) lates.push(now() - killed); };
    const ws = call(a, "/?mode=listen&n=1000&db=1&count=0&every=600000").then(seen("a Listener's call"));
    const wait = call(a, "/?mode=wait&ms=60000").then(seen("a call that waits, sent on a connection used before"));
    const fresh = fetch("http://app/?mode=wait&ms=60000", { unix: a.dir + "/app.sock", keepalive: false } as RequestInit).then((r) => r.status + "", (e) => "CLIENT " + e.name + " " + e.code + " " + e.message.slice(0, 80)).then(seen("a call that waits, sent with keepalive off"));
    // an answer already under way: its status came long before the kill
    const parts = fetch("http://app/?mode=parts", { unix: a.dir + "/app.sock" } as RequestInit).then(async (r) => { let n = 0; try { for await (const c of r.body as any) n += c.length; seen("an answer under way")("status " + r.status + ", then the body ended as if complete"); } catch (e) { seen("an answer under way")("CLIENT status " + r.status + ", then " + (e as Error).name + " " + ((e as any).code ?? "") + " " + (e as Error).message.slice(0, 80)); } });
    await sleep(300);
    const batch = Array.from({ length: 16 }, (_, i) => sup.call(p, `/?mode=work&n=${n}&id=${i}`).then(seen("16 calls of 1 s of work")));
    while (!killed && now() - t0 < 20_000) await sleep(1);
    const after = await Promise.race([call(a, "/?mode=hello&id=2"), sleep(3000).then(() => "nothing in 3 s")]); add("a call sent at once after the kill, to the old socket", after);
    const s = now(); await a.gone; kill.push(now() - killed); const b = spawnApp("k" + k); await ready(b); ups.push(now() - killed);
    await Promise.all([...batch, ws, wait, fresh, parts]); await sleep(100); const c = (await outside("/closes")).filter((x: any) => x.dir === a.dir);
    closes.push(c[0]?.code); raw({ case: "reads", killedAfter: killed - t0, gone: kill.at(-1), answersAgain: ups.at(-1), socketClosed: c[0]?.code, ...beside(l0, load()) });
    await sup.stop(); await stop(b);
  }
  // Bun's fetch sends a request again by itself when a connection it had used before closes with no answer. What that
  // means when a new process already listens at the same path: two processes, the same address, the first one killed.
  for (const keepalive of [true, false]) for (let k = 0; k < RUNS; k++) {
    const a = await start("r"), id = `r${k}`; await call(a, "/?mode=hello&id=1"); const r = fetch("http://app/?mode=late&ms=50", { unix: a.dir + "/app.sock", keepalive } as RequestInit); await r.then((x) => x.text()); await sleep(200);
    // the first process now loops; this call reaches its socket and is never answered by it
    const asked = fetch(`http://app/?mode=hello&id=${id}`, { unix: a.dir + "/app.sock", keepalive } as RequestInit).then(async (x) => "answered by the second process: " + (await x.text()).slice(0, 3), (e) => "CLIENT " + e.name + " " + e.code); await sleep(100);
    const b = await start("r"); a.p.kill("SIGKILL"); add(`a call held by the first of two processes at one path, keepalive ${keepalive ? "on (the default)" : "off"}`, await asked); await stop(b); }
  for (const [k, v] of texts) out(k, count(v)); out("the other end of the Listener's WebSocket saw it close with", count(closes.map(String)));
  out("ms from the kill to: the caller's error / the process gone / a new process answering", `${range(lates, f1)} of ${lates.length} calls / ${range(kill, f1)} / ${range(ups, f1)}`);
}
if (want.includes("again")) {
  // 16 callers of 1 s of work; in one kind one of the 16 loops. Ended together, then tried again one at a time in a new
  // process, which is ended and replaced whenever the rule says so.
  const rows = new Map<string, { first: number; ok: number; honest: number; loopEnded: number; kills: number; ms: number[] }[]>();
  for (let k = 0; k < RUNS; k++) for (const [crowd, read, bad] of [[0, "wall", false], [0, "wall", true], [20, "wall", false], [20, "free", false]] as const) {
    const title = `${bad ? "15 honest calls and a loop" : "16 honest calls"}, ${crowd ? `beside ${crowd} busy apps, sharing on, 5 s ${read === "wall" ? "by the clock" : "let run"}` : "alone"}`;
    const ls = await many("l", crowd); let a = await start("b"); const size = await rounds(a, 1000); const l0 = load();
    const sup = new Supervisor({ kill: read, sharing: crowd ? { line: 0.75, cpus: CPUS, how: "decided" } : undefined }); const lp = ls.map((x) => sup.add(x)); let p = sup.add(a); sup.start(); let on = true;
    const spins = lp.map(async (x) => { while (on) await sup.call(x, "/?mode=spin&ms=200"); }); if (crowd) await sleep(1500);
    const path = (i: number) => (bad && i === 7 ? "/?mode=forever" : `/?mode=work&n=${size}&id=${i}`);
    const first = await Promise.all(Array.from({ length: 16 }, (_, i) => sup.call(p, path(i)))); const n = first.filter((x) => x.startsWith("200")).length;
    let ok = 0, honest = 0, loopEnded = 0, kills = 0; const ms: number[] = [];
    for (let i = 0; i < (crowd ? 3 : 16); i++) { if (first[i].startsWith("200")) continue;
      if (p.ended) { sup.remove(p); await a.gone; a = await start("b"); p = sup.add(a); }
      const t = now(), r = await sup.call(p, path(i)); if (p.ended) kills++; const loop = bad && i === 7; if (loop) loopEnded += p.ended ? 1 : 0; else { honest++; ms.push(now() - t); if (r.startsWith("200")) ok++; } }
    on = false; await sup.stop(); for (const x of [...ls, a]) await stop(x); await Promise.all(spins);
    const row = { first: n, ok, honest, loopEnded, kills, ms }; (rows.get(title) ?? rows.set(title, []).get(title)!).push(row); raw({ case: title, ...row, ...beside(l0, load()) });
  }
  for (const [k, r] of rows) out(k, `answered the first time ${range(r.map((x) => x.first))} of 16; honest calls answered when tried again one at a time: ${r.reduce((s, x) => s + x.ok, 0)} of ${r.reduce((s, x) => s + x.honest, 0)}, each after ms ${range(r.flatMap((x) => x.ms))}; kills on the way ${range(r.map((x) => x.kills))}${k.includes("loop") ? `; the loop was ended alone in ${r.reduce((s, x) => s + x.loopEnded, 0)} of ${r.length}` : ""}`);
}
out("container's memory at its highest, MB", memPeak().toFixed(0));
process.exit(0);
