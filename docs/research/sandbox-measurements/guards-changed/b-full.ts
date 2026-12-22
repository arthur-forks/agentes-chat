// A full server where one or two apps grow without end (after ../guards-together/t2-ceiling.ts). One case a container.
//   mix=wafull  WhatsApp apps, each with a client, a Listener and calls, until a start is refused: nothing is idle
//   mix=wa      the same up to 60% of the ceiling, idle bare apps above
//   grow=typed|objects|two   what grows: one app in that shape, or two with typed arrays, the worst shape, at the same moment
// Every app that is not one of those did nothing wrong: `innocent` counts how many of them were ended, and by whom.
import { args, raw, count, kernelKills, now, sleep, pct } from "./lib";
import { Sup, rules, type AppOf } from "./sup";
import { Tally, whole, most, count as words } from "./loads";
const o = rules(args), WS = ["one", "two", "three"], s = new Sup({ ...o, wait: 0 }), before = count.held(); let on = true;
const growers: AppOf[] = [], others: AppOf[] = [], t0s = new Tally(), late = new Tally(), theirs = new Tally(), loads: Promise<void>[] = []; let growing = false;
const work = (a: AppOf, mine: boolean) => loads.push((async () => { while (on) { await (mine ? theirs : growing ? late : t0s).use(s, a, "read?kb=77&ms=40", { t: 20_000 }); await sleep(20); } })());
const wa = async (name: string, ws: string, list: AppOf[]) => { const a = s.of(name, ws, "wa"); if ((await s.wake(a)) === "rate_limited") return false; void s.listen(a, "client=1", () => on); await sleep(300); work(a, list === growers); list.push(a); return true; };
for (let i = 0; i < (args.grow === "two" ? 2 : 1); i++) await wa("grower" + i, "one", growers);
let refusedAt = 0; for (let i = 0; i < 60; i++) { if (args.mix === "wa" && count.held() > 0.6 * s.ceiling) break; if (!(await wa("wa" + i, WS[i % 3], others))) { refusedAt = i; break; } await sleep(150); }
if (args.mix === "wa") for (let k = 0; k < 300 && s.ceiling - count.held() > 20 && !s.stops; k++) await s.wake(s.of("idle" + k, WS[k % 3]));
s.o.wait = o.wait; await sleep(1500);
const s0 = { apps: s.live().length, waApps: s.live().filter((p) => p.a.kind === "wa").length, idle: s.idle().length, heldBefore: count.held(), refusedAt }, kills = kernelKills(), ends0 = s.ends.length; s.top = 0; growing = true; const t0 = now();
const said = await Promise.all(growers.map(async (a) => (await s.use(a, `fill?shape=${args.grow === "two" ? "typed" : args.grow}`, { t: 25_000 })).to || "answered")); const ms = now() - t0; await sleep(6000); on = false; growing = false; await sleep(300);
const ends = s.ends.slice(ends0), names = new Set(growers.map((a) => a.name)), bad = ends.filter((e) => !["stopped", "replaced"].includes(e.by)), inn = bad.filter((e) => !names.has(e.app));
for (const e of bad) console.log("END " + JSON.stringify(e)); for (const w of s.swaps) console.log("SWAP " + JSON.stringify({ ...w, t0: undefined, t1: undefined }));
raw({ what: "full", round: +(args.round ?? 1), ...o, mix: args.mix, grow: args.grow, before, ceiling: s.ceiling, ...s0, kernel: kernelKills() - kills, growersEnded: said, growerMb: most(bad.filter((e) => names.has(e.app)).map((e) => e.mb)), innocent: inn.length, innocentBy: words(inn.map((e) => e.by)), byLast: ends.filter((e) => e.by === "last").length, lost: late.lost, lostServer: inn.reduce((x, e) => x + e.flying, 0), lostTo: late.lostTo, noStart: late.noStart, limited: late.limited, calls: late.calls, over1: late.slow.length, over3: late.slow.filter((c) => c.ms > 3000).length, swaps: s.swaps.length, p99: pct(t0s.ok, 99), growP99: pct(late.all(), 99), said: late.said, ms, ...whole(s) });
console.log("DONE"); process.exit(0);
