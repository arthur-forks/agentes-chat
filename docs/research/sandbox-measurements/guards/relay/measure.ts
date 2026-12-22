// Runs beside the relay (docker exec). Workspace A: four apps with up to 50 sockets each (200, the most a workspace
// may have). Workspace B: one app that sends a small message every 20 ms on two sockets and asks for 256 kB on a third.
// CASES=base,down1:off,... ROUNDS=5
import { readFileSync } from "node:fs";
const MiB = 2 ** 20, sleep = (n: number) => new Promise((r) => setTimeout(r, n)), now = () => performance.now();
const j = async (u: string) => { const r = await fetch(u, { timeout: false } as RequestInit); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const BOX = "http://guards-box:7800", RELAY = "http://127.0.0.1:7701", A = ["a1", "a2", "a3", "a4"];
const app = (a: string, name: string, q: object) => j(`${BOX}/call/${a}/${name}?` + new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])));
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null; };
const CHAT = "wss://chat.relay.example:5222", READER = "wss://chat.relay.example:5226", HOSTILE = "wss://hostile.relay.example:5230";
const S = +(process.env.SCALE ?? 1); // a small try on a small machine
const boxCount = () => { try { return +readFileSync("/sys/fs/cgroup/memory.current", "utf8") / MiB; } catch { return 0; } };
async function one(round: number, name: string) {
  const [kind, sum] = name.split(":"); await j(`${RELAY}/set?sumAt=${128 / S}&sum=${sum ?? "off"}&tooSlowRule=progress`); await j(`${RELAY}/sum?reset=1`); await j(`${RELAY}/reset`); await sleep(400);
  const t = `${round}${Math.random().toString(36).slice(2, 6)}`, HOLD = 8000, before = await j(`${RELAY}/sum`);
  const b = Promise.all([app("b", "steady", { to: CHAT + "/echo", ticket: "B:" + t, ms: 10_000 }), app("b", "steady", { to: CHAT + "/echo", ticket: "B:" + t, ms: 10_000 }), app("b", "steady", { to: CHAT + "/echo", ticket: "B:" + t, ms: 10_000, every: 50, what: "big:262144" })]);
  let a: Promise<any[]> = Promise.resolve([]); const t0 = now();
  const down = (size: number, n: number, k: number) => { a = Promise.all(A.map((x) => app(x, "sink", { to: `${CHAT}/flood?n=${n}&size=${size}&delay=1200&id=ID`, ticket: `A:${x}${t}`, k: Math.ceil(k / S), n, seconds: 60 }))); setTimeout(() => A.forEach((x) => void j(`${BOX}/stop/${x}?ms=${HOLD - 1000}`)), 1000); };
  if (kind === "down1") down(MiB, 16, 50);
  if (kind === "down8") down(8 * MiB, 4, 25);
  if (kind === "partial") a = Promise.all(A.map((x) => app(x, "many", { to: `${HOSTILE}/?attack=partial&bytes=${8 * MiB}&id=ID`, ticket: `A:${x}${t}`, n: Math.ceil(50 / S), seconds: 9 })));
  if (kind === "up1") a = Promise.all(A.map((x) => app(x, "pour", { to: `${READER}/?pauseAt=1000&pauseMs=${HOLD}&id=ID`, ticket: `A:${x}${t}`, k: Math.ceil(50 / S), n: 14, size: MiB, seconds: 60 })));
  const s = { rss: 0, own: 0, sockets: 0 }; let on = true; const see = (async () => { while (on) { const x = await j(`${RELAY}/sum`).catch(() => null); if (x?.rss) { s.rss = Math.max(s.rss, x.rss / MiB); s.sockets = Math.max(s.sockets, x.open); } s.own = Math.max(s.own, boxCount()); await sleep(40); } })();
  const bs = await b, as = await a; on = false; await see; const took = now() - t0, x = await j(`${RELAY}/sum`), mine = x.held?.A, small = [...bs[0].lat, ...bs[1].lat] as number[];
  console.log("RAW " + JSON.stringify({ what: "relay", round, kind, sum: sum ?? "off", heldMaxA: mine ? +(mine.max / MiB).toFixed(1) : 0, stops: mine?.stops ?? 0, stoppedMs: Math.round(mine?.ms ?? 0), rssBefore: +(before.rss / MiB).toFixed(0), rssMost: +s.rss.toFixed(0), containerMost: +s.own.toFixed(0), sockets: s.sockets, a: as.map((y) => (y.sockets ? `${y.whole}/${y.sockets} whole, ${y.bad ?? 0} out of order` + (y.closed?.length ? `, closed ${y.closed.length} (${y.closed[0]})` : "") : JSON.stringify(y.ends ?? y).slice(0, 120))), bClosed: bs.map((y) => y.closed).filter(Boolean).length, bN: small.length, bP50: pct(small, 50), bP99: pct(small, 99), bMax: pct(small, 100), b256P50: pct(bs[2].lat, 50), b256Max: pct(bs[2].lat, 100), tookMs: Math.round(took), load: readFileSync("/proc/loadavg", "utf8").split(" ")[0] }));
}
for (let r = 1; r <= +(process.env.ROUNDS ?? 5); r++) for (const c of (process.env.CASES ?? "base").split(",")) await one(r, c);
console.log("DONE"); process.exit(0);
