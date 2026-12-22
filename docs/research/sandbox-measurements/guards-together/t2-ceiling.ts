// The ceiling with the whole set on. One case a container.
//   mix=idle    two apps that may grow, then idle bare apps up to the ceiling
//   mix=busy    the same with 3 bare apps (6 in 2 GB) that answer calls all the time
//   mix=wa      WhatsApp apps, each with a client, a Listener that never ends and calls, up to 60% of the ceiling; idle bare apps above
//   mix=wafull  the same WhatsApp apps until a start is refused: nothing is idle
//   mix=real    two WhatsApp apps, one 16 MiB app that answers calls and one that is idle, idle bare apps above
//   grow=typed|objects  one app grows without end   grow=two  two of them at the same moment   grow=file  250 MB kept for 1.5 s, honest
//   grow=none   nobody grows: how many fit, and what the calls beside them lose
// The apps that grow run from the start and have a Listener, so that nothing stops them first. In wa and wafull they are WhatsApp apps.
import { args, raw, count, kernelKills, LIMIT, now, sleep, pct } from "./lib";
import { Sup, refused, LISTENER, type Proc } from "./sup";
const o = { mix: args.mix, grow: args.grow, last: +(args.last ?? 0), weigh: args.weigh === "1", back: +(args.back ?? 500), early: args.early === "1" }, big = LIMIT > 1500, WS = ["one", "two", "three"], before = count.held(), s = new Sup(o);
let on = true, growing = false, calls = 0, lost = 0, limited = 0, listenersLost = 0, noStart = 0, restarts = 0; const lat: number[] = [], late: number[] = [], loads: Promise<void>[] = [], growers = new Set<Proc>(), working: Proc[] = [], why: string[] = [];
const listen = (p: Proc) => void s.call(p, LISTENER, { t: 9e7, listener: true }).then(() => { if (on && !growers.has(p)) listenersLost++; });
// a caller who calls again and again; when the app was stopped between two of the calls, the next one starts it again
const work = (p: Proc) => { working.push(p); loads.push((async () => { let q = p; while (on) { const t = now(), w = await s.wake(p.name, p.ws, p.kind); if (!on) break; if (w === "rate_limited") { noStart++; await sleep(50); continue; } if (w !== q) { restarts++; q = w; } const r = await s.call(q, "read?kb=77&ms=40", { t: 20_000 }); if (!on) break; calls++; if (r.startsWith("200")) (growing ? late : lat).push(now() - t); else if (refused(r)) limited++; else if (!growers.has(p)) { lost++; await sleep(5); why.push(s.why(q)); } if (growers.has(p) && p.app.dead()) break; await sleep(20); } })()); };
const add = async (name: string, ws: string, kind = "bare", busy = false): Promise<Proc | null> => { const p = await s.start(name, ws, kind); if (p === "rate_limited") return null; if (kind === "wa") { await s.call(p, "clients?n=1&ms=600"); listen(p); } if (busy) { if (kind !== "wa") await s.call(p, "fill?shape=rows&mb=4"); work(p); } return p; };
const wa = o.mix.startsWith("wa"), room = () => s.ceiling - count.held(); let refusedAt = 0;
for (let i = 0; i < (o.grow === "two" ? 2 : 1); i++) { const p = await add("grower" + i, "one", wa ? "wa" : "bare", wa); if (p) { growers.add(p); if (!wa) listen(p); } }
if (o.mix === "busy") for (let i = 0; i < (big ? 6 : 3); i++) await add("busy" + i, WS[i % 3], "bare", true);
if (o.mix === "real") { for (let i = 0; i < (big ? 2 : 1); i++) await add("wa" + i, WS[i + 1], "wa", true); await add("large-busy", "two", "g16", true); if (big) await add("large-idle", "three", "g16"); }
if (wa) for (let i = 0; i < 60; i++) { if (o.mix === "wa" && count.held() > 0.6 * s.ceiling) break; if (!(await add("wa" + i, WS[i % 3], "wa", true))) { refusedAt = i; break; } await sleep(100); }
if (o.mix !== "wafull") for (let k = 0; k < 300 && room() > 20 && !s.stopped.length; ) { const got = await Promise.all(Array.from({ length: room() > 90 ? 4 : 1 }, () => add("idle" + k, WS[k++ % 3]))); if (got.includes(null)) break; }
await sleep(1500);
const s0 = { apps: s.live().length, idle: s.idle().length, waApps: s.live().filter((p) => p.kind === "wa").length, held: count.held(), kills: kernelKills(), stoppedFirst: s.stopped.length, refusedAt }; s.top = 0;
growing = true; const t0 = now(), gone0 = s.stopped.length;
const path = o.grow === "file" ? "fill?shape=typed&step=10&mb=250&stay=1500" : `fill?shape=${o.grow === "two" ? "typed" : o.grow}`;
const ends = o.grow === "none" ? (await sleep(4000), []) : await Promise.all([...growers].map(async (p) => { const r = await s.call(p, path, { t: 25_000 }); await sleep(30); return r.startsWith("200") ? "answered" : s.why(p); }));
const ms = now() - t0; await sleep(400);
const others = s.procs.filter((p) => p.app.dead() && !p.ended && !growers.has(p)), after = await s.start("after", "two"), res = after === "rate_limited" ? after : (await s.call(after, "hello?id=9")).slice(0, 6);
await sleep(300); on = false; const kernel = kernelKills() - s0.kills;
raw({ what: "ceiling", limit: LIMIT, round: +args.round, ...o, before, ceiling: s.ceiling, ...s0, end: ends, at: [...growers].map((p) => p.at || p.peak), kernel, othersEnded: others.map((p) => p.kind + ": " + s.why(p)), lasted: s.lasted.map((p) => (growers.has(p) ? "grower" : p.kind)), stops: s.stopped.length - gone0, restarts, noStart, listenersLost, calls, lost, lostTo: why.join(), limited, top: s.top, room: LIMIT - s.top, ms, after: res, p50: pct(lat, 50), p99: pct(lat, 99), growP50: pct(late, 50), growP99: pct(late, 99), lateMax: Math.max(...s.late), tickP50: pct(s.tickMs, 50), tickMax: Math.max(...s.tickMs) });
await Promise.race([Promise.all(loads), sleep(500)]); console.log("DONE"); process.exit(0);
