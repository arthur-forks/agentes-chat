// A build beside running apps, 1 GB above all (after ../guards-together/t4-builds.ts). One case a container.
//   wa=<n>    WhatsApp apps with a client, a Listener and a call every 60 ms     busy=<n>  bare apps with the same calls
//   idle=1    idle bare apps up to the ceiling besides
//   grow=fast|slow   one more bare app that grows without end, 16 MB at a time without a pause or every 100 ms
//   when=start|heavy  it begins as the build starts, or once the build holds 300 MB
//   builds=1|2  app=huge|small  patience=<ms>  (5 minutes in the rules, shortened here: a build that gives up says so)
//   probe=1   every 100 ms somebody calls the next of six sleeping apps, each of which must be started for it
import { args, raw, count, kernelKills, LIMIT, now, sleep, pct } from "./lib";
import { Sup, rules, type AppOf } from "./sup";
import { Tally, whole, most, count as words } from "./loads";
import { build, prepare } from "./stages";
prepare(); const o = rules(args), WS = ["one", "two", "three"], s = new Sup(o), n = (k: string) => +(args[k] ?? 0), want = +(args.builds ?? 1), patience = +(args.patience ?? 25_000); let on = true, phase: "before" | "line" | "build" = "before";
const T = { before: new Tally(), line: new Tally(), build: new Tally() }, P = { before: new Tally(), line: new Tally(), build: new Tally() }, G = new Tally(), mine: AppOf[] = [];
const work = (a: AppOf) => void (async () => { while (on) { await T[phase].use(s, a, "read?kb=77&ms=40"); await sleep(20); } })();
for (let i = 0; i < n("wa"); i++) { const a = s.of("wa" + i, WS[i % 3], "wa"); if ((await s.wake(a)) === "rate_limited") continue; void s.listen(a, "client=1", () => on); await sleep(300); work(a); mine.push(a); }
for (let i = 0; i < n("busy"); i++) { const a = s.of("busy" + i, WS[i % 3]); work(a); mine.push(a); } await sleep(500);
if (args.idle === "1") for (let k = 0; k < 300 && s.ceiling - count.held() > 45 && !s.stops; k++) await s.wake(s.of("idle" + k, WS[k % 3]));
const probes = args.probe === "1" ? (async () => { for (let i = 0; on; i++) { void P[phase].use(s, s.of("sleeper" + (i % 6), WS[i % 3]), "read?kb=77&ms=20"); await sleep(100); } })() : null;
await sleep(1500); const s0 = { running: s.live().length, heldBefore: count.held() }, kills = kernelKills(), ends0 = s.ends.length, starts0 = s.starts.length; s.top = 0; phase = "line"; const t0 = now(); let most1 = 0;
const see = setInterval(() => { phase = s.building ? "build" : "line"; most1 = Math.max(most1, s.buildsHold()); }, 5);
const grower = args.grow ? (async () => { while (now() - t0 < patience && !(args.when === "heavy" ? s.buildsHold() > 300 : s.building)) await sleep(3); const x = await s.use(s.of("grower", "one"), args.grow === "slow" ? "climb?step=16&gap=100" : "fill?shape=typed", { t: 60_000 }); G.calls++; return x.to || x.r; })() : null;
const rs = await Promise.all(Array.from({ length: want }, (_, i) => s.build(() => build(s, "b" + i, (args.app ?? "huge") as "huge"), patience))), all = now() - t0; clearInterval(see); const said = grower ? await Promise.race([grower, sleep(15_000).then(() => "still growing")]) : ""; await sleep(300); on = false; await sleep(100);
const ends = s.ends.slice(ends0), bad = ends.filter((e) => !["stopped", "replaced"].includes(e.by)), inn = bad.filter((e) => e.app !== "grower"); for (const e of bad) console.log("END " + JSON.stringify(e));
const waits = s.starts.slice(starts0).filter((x) => x.waited > 60), of = (t: Tally) => ({ calls: t.calls, lost: t.lost, noStart: t.noStart, over1: t.slow.length, over3: t.slow.filter((c) => c.ms > 3000).length, p50: pct(t.all(), 50), p99: pct(t.all(), 99) });
raw({ what: "build", round: +(args.round ?? 1), ...o, wa: n("wa"), busy: n("busy"), idle: n("idle"), grow: args.grow ?? "", when: args.when ?? "", builds: want, app: args.app ?? "huge", patience, probe: args.probe === "1", ...s0, ok: rs.filter((r) => r.r?.ok).length, gaveUp: rs.filter((r) => !r.r).length, buildEnded: rs.map((r) => r.r?.ended ?? "gave up").sort().join(" + "), waitFirst: Math.min(...rs.map((r) => r.waited)), waitLast: Math.max(...rs.map((r) => r.waited)), took: Math.max(...rs.map((r) => r.r?.ms ?? 0)), all, buildMost: most1, kernel: kernelKills() - kills, grower: said, growerMb: most(bad.filter((e) => e.app === "grower").map((e) => e.mb)), innocent: inn.length, innocentBy: words(inn.map((e) => e.by)), lost: T.line.lost + T.build.lost, lostServer: inn.reduce((x, e) => x + e.flying, 0), awayMost: most(mine.flatMap((a) => a.heard.away)), before: of(T.before), inLine: of(T.line), inBuild: of(T.build), sleepLine: of(P.line), sleepBuild: of(P.build), startWaits: waits.length, startWaitMost: most(waits.map((x) => x.waited)), startRefused: waits.filter((x) => !x.ok).length, said: rs.map((r) => r.r?.said ?? "").join("").slice(0, 300), ...whole(s) });
console.log("DONE"); process.exit(0);
