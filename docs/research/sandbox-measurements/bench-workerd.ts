import { spawn } from "node:child_process";
import { kb, pss, mb, ms, sleep, med, out, timed } from "./lib";
const W = "/bench/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
const U = "http://127.0.0.1:8787";
const get = async (p: string, t = 30_000) => { const c = new AbortController(); const h = setTimeout(() => c.abort(), t); try { const r = await fetch(U + p, { signal: c.signal }); return r.status + " " + (await r.text()); } catch (e) { return "CLIENT " + (e as Error).name; } finally { clearTimeout(h); } };
async function start() {
  const t = performance.now();
  const p = spawn(W, ["serve", "--experimental", "/bench/workerd/config.capnp"], { stdio: ["ignore", "inherit", "inherit"] });
  let dead = false; p.on("exit", (c, s) => { dead = true; console.log(`[workerd exited code=${c} signal=${s}]`); });
  for (;;) { try { if ((await fetch(U + "/ping")).ok) break; } catch {} if (dead) throw new Error("workerd died"); await sleep(2); }
  return { p, up: performance.now() - t, dead: () => dead };
}
const stop = async (w: Awaited<ReturnType<typeof start>>) => { w.p.kill("SIGKILL"); await sleep(300); };

// 1. start-up and idle memory
const ups: number[] = [];
for (let i = 0; i < 5; i++) { const w = await start(); ups.push(w.up); await stop(w); }
out("workerd: process start to first answer (5 runs)", ups.map(ms).join(", "));
let w = await start(); await sleep(500);
const base = kb(w.p.pid!); out("workerd: idle, no loaded worker: RSS / PSS", mb(base) + " / " + mb(pss(w.p.pid!)));

// 2. one loaded worker, then fifty
const [cold1, r1] = await timed(() => get("/?id=a0&mode=hello")); out("first request to a new loaded worker", ms(cold1) + "  -> " + r1);
const warm: number[] = []; for (let i = 0; i < 50; i++) warm.push((await timed(() => get("/?id=a0&mode=hello")))[0]);
out("same worker again (median of 50)", ms(med(warm)));
await sleep(300); const one = kb(w.p.pid!); out("RSS with 1 loaded worker", mb(one) + "  (+" + mb(one - base) + ")");
const colds: number[] = []; for (let i = 1; i < 50; i++) colds.push((await timed(() => get(`/?id=a${i}&mode=hello`)))[0]);
out("first request to each of 49 more (median / max)", ms(med(colds)) + " / " + ms(Math.max(...colds)));
await sleep(300); const fifty = kb(w.p.pid!); out("RSS with 50 loaded workers", mb(fifty) + "  (" + mb((fifty - base) / 50) + " each)");
const [par] = await timed(() => Promise.all(Array.from({ length: 50 }, (_, i) => get(`/?id=a${i}&mode=hello`)))); out("50 loaded workers answered at once", ms(par));
await sleep(12_000); out("RSS 12 s later (unloading?)", mb(kb(w.p.pid!)));
out("globals a loaded worker sees (filtered)", await get("/?id=g&mode=globals"));

// 3. CPU limit
const [spinFree, rf] = await timed(() => get("/?id=s0&mode=spin&n=2000000000")); out("2e9-step loop, no limit", ms(spinFree) + " -> " + rf.slice(0, 60));
const [spinLim, rl] = await timed(() => get("/?id=s1&mode=spin&n=2000000000&cpu=50")); out("2e9-step loop, limits.cpuMs=50", ms(spinLim) + " -> " + rl.slice(0, 160));

// 4. subrequest limit and what the egress sees
out("fetch x1, globalOutbound = egress worker", (await get("/?id=e0&mode=fetch&n=1&out=egress&to=" + encodeURIComponent("https://api.example.com/v1/things"))).slice(0, 420));
const subs = JSON.parse((await get("/?id=e1&mode=fetch&n=8&out=egress&sub=3&to=" + encodeURIComponent("https://api.example.com/x"))).slice(4)) as string[];
out("8 fetches with limits.subRequests=3", subs.map((s) => s.slice(0, 40)));
out("fetch, globalOutbound = null", (await get("/?id=e2&mode=fetch&n=1&out=null&to=" + encodeURIComponent("https://api.example.com/x"))).slice(0, 200));
out("fetch 127.0.0.1, no globalOutbound given", (await get("/?id=e3&mode=fetch&n=1&to=" + encodeURIComponent("http://127.0.0.1:8787/ping"))).slice(0, 200));
out("connect() tcp, globalOutbound = egress", (await get("/?id=e4&mode=connect&out=egress&to=127.0.0.1:8787")).slice(0, 200));
out("connect() tcp, globalOutbound = null", (await get("/?id=e5&mode=connect&out=null&to=127.0.0.1:8787")).slice(0, 200));

// 5. a runaway loop in one loaded worker
const hang = get("/?id=r0&mode=forever", 6_000);
await sleep(300);
const [pingDuring, rp] = await timed(() => get("/ping", 4_000)); out("host worker /ping while another spins forever", ms(pingDuring) + " -> " + rp);
const [otherDuring, ro] = await timed(() => get("/?id=a1&mode=hello", 4_000)); out("another loaded worker while one spins forever", ms(otherDuring) + " -> " + ro);
out("the spinning request (client gave up at 6 s)", await hang);
const [after, ra] = await timed(() => get("/ping", 5_000)); out("/ping after the client gave up", ms(after) + " -> " + ra);
out("workerd still alive", String(!w.dead()));
await stop(w);

// 6. runaway loop with a CPU limit
w = await start();
const hang2 = get("/?id=r1&mode=forever&cpu=100", 6_000); await sleep(300);
const [p2, rp2] = await timed(() => get("/ping", 4_000)); out("limits.cpuMs=100: /ping while it spins forever", ms(p2) + " -> " + rp2);
out("limits.cpuMs=100: the spinning request", (await hang2).slice(0, 160));
await stop(w);

// 7. memory
w = await start();
out("hold 256 MB of typed arrays", await get("/?id=m0&mode=alloc&mb=256")); out("RSS after", mb(kb(w.p.pid!)));
out("fill the JS heap (up to 4000M slots)", (await get("/?id=m1&mode=heap&n=4000", 60_000)).slice(0, 200));
await sleep(500); out("workerd alive after heap fill", String(!w.dead())); if (!w.dead()) out("RSS after", mb(kb(w.p.pid!)));
if (!w.dead()) { out("typed arrays until something gives (limit 8 GB)", (await get("/?id=m2&mode=alloc&mb=8192", 60_000)).slice(0, 200)); await sleep(500); out("workerd alive after", String(!w.dead())); }
if (!w.dead()) await stop(w);

// 8. the bundled TypeScript app
w = await start();
out("bundled TS app with zod, valid input", await get("/?id=b0&src=bundle&name=ana&n=21"));
out("bundled TS app with zod, invalid input", await get("/?id=b0&src=bundle&name=&n=1.5"));
await stop(w);
process.exit(0);
