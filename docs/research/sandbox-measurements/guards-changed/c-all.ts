// Everything at once for `minutes` in one container.
// load=mix  the first run's (../guards-together/t6-all.ts), with g12 in plain ASCII where it had 16 MiB:
//   one    a busy WhatsApp app with a Listener and the honest load (4 calls at a time of ten kinds), sleeping apps
//   two    the large app and a bare one under the same load, sleeping apps
//   three  a calm WhatsApp app with a client, a Listener and a call a second, sleeping apps
//   four   sleeping apps, and every 150 s an app that grows without end, in another shape each time
//   one of 32 sleeping apps is called every 150 ms; every minute a build: large, small, two large at once, and so on
// load=day  what a team does on a working day; nothing grows without end:
//   one    `inbox`, a WhatsApp app with a client and a Listener, 2 to 5 calls a second, 20 at once about once a minute, a picture of
//          5 to 15 MB about every 40 s, half fetched as a file, half sent in with the call, every fifth time three at once
//          `page`, the large app, 2 to 5 calls a second, 20 at once about once a minute
//   two    `steps`, a bare app with a call every 2 s, every 90 s a Step that pages through 50 answers of 1 MiB and keeps none, and
//          at a third and two thirds of the time ten Steps at once, each ten answers of 1 MiB with some computing
//   three  a calm WhatsApp app, a call a second (solo=1: without it, so that a build finds room in 1 GB)      a sleeping app of 16 is called every 2 s      builds at 4, 9, 14 (two), 20 minutes
import { args, raw, count, kernelKills, LIMIT, now, sleep, pct, med } from "./lib";
import { Sup, rules, type AppOf } from "./sup";
import { Tally, honest, told, seen, whole, count as words } from "./loads";
import { build, prepare } from "./stages";
import { file } from "./standin";
prepare(); const o = rules(args), minutes = +(args.minutes ?? 25), day = args.load === "day", s = new Sup(o), T0 = now(), END = T0 + minutes * 60_000, on = () => now() < END, large = args.large ?? "g12-ascii", kills0 = kernelKills();
let seed = +(args.round ?? 1) * 7919; const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff), between = (a: number, b: number) => a + rnd() * (b - a), pick = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)];
const T: Record<string, Tally> = {}, F: Record<string, AppOf[]> = {}, t = (n: string) => (T[n] ??= new Tally()), app = (family: string, name: string, ws: string, kind: string) => { const a = s.of(name, ws, kind), f = (F[family] ??= []); if (!f.includes(a)) f.push(a); t(family); return a; };
type B = { ok: boolean; ended: string; waited: number; ms: number; app: string; two: boolean }; const builds: B[] = []; let n = 0; const every: Promise<void>[] = [];
const one = async (what: "huge" | "small", two = false) => { if (!s.waiting()) s.blocked = null; const b = await s.build(() => build(s, "b" + n++, what), day ? 300_000 : 120_000), x = { ok: !!b.r?.ok, ended: b.r?.ended ?? "gave up", waited: b.waited, ms: b.r?.ms ?? 0, app: what, two }; builds.push(x); console.log("BUILD " + JSON.stringify({ at: Math.round((now() - T0) / 1000), ...x, waited: Math.round(x.waited), ms: Math.round(x.ms), blocked: b.waited > 1000 ? s.blocked : undefined, said: b.r?.said })); };
const jobs: Promise<unknown>[] = []; if (args.solo !== "1") { const calm = app("wa-calm", "wa-calm", "three", "wa"); void s.listen(calm, "client=1", on); jobs.push((async () => { while (on()) { await t("wa-calm").use(s, calm, "read?kb=77&ms=20"); await sleep(1000); } })()); }
const sleepers = async (many: number, gap: number) => { const w = ["one", "two", "three", "four"]; for (let i = 0; on(); i = (i * 5 + 7) % many) { void t("sleeper").use(s, app("sleeper", "sleeper" + i, w[i % 4], "bare"), "read?kb=77&ms=20"); await sleep(gap); } };
if (!day) {
  const busy = app("wa-busy", "wa-busy", "one", "wa"), big = app("large", "large", "two", large), bare = app("bare", "bare", "two", "bare"); void s.listen(busy, "client=0", on);
  jobs.push(honest(s, busy, t("wa-busy"), on), honest(s, big, t("large"), on), honest(s, bare, t("bare"), on), sleepers(32, 150),
    (async () => { const shapes = ["typed", "objects", "rows", "strings", "arrays"]; for (let i = 0; ; i++) { await sleep(150_000); if (!on()) return; await t("grower").use(s, app("grower", "grower" + i, "four", "bare"), "fill?shape=" + shapes[i % 5]); } })(),
    (async () => { for (let i = 0; ; i++) { await sleep(60_000); if (!on()) return; if (i % 3 === 0) every.push(one("huge")); else if (i % 3 === 1) every.push(one("small")); else every.push(one("huge", true), one("huge", true)); } })());
} else {
  const inbox = app("inbox", "inbox", "one", "wa"), page = app("page", "page", "one", large), steps = app("steps", "steps", "two", "bare"); void s.listen(inbox, "client=1", on);
  const people = async (name: string, a: AppOf, paths: string[]) => { let burst = now() + between(20, 60) * 1000; while (on()) { void t(name).use(s, a, pick(paths)); if (now() > burst) { burst = now() + between(30, 90) * 1000; for (let i = 0; i < 20; i++) void t(name).use(s, a, pick(paths)); } await sleep(between(200, 500)); } };
  const picture = (i: number) => { const kb = Math.round(between(5, 15) * 1024); void (i % 2 ? t("pictures sent in").use(s, inbox, "picture", { body: file(kb) }) : t("pictures fetched").use(s, inbox, `picture?kb=${kb}`)); };
  jobs.push(people("inbox", inbox, ["hello?id=1", "read?kb=77&ms=20", "read?kb=77&ms=20", "read?kb=256&ms=20", "steps?n=200000&times=3", "upload?kb=300"]), people("page", page, ["hello?id=1", "read?kb=77&ms=20", "read?kb=77&ms=20", "read?kb=256&ms=20", "drive?id=1"]), sleepers(16, 2000),
    (async () => { for (let i = 0; on(); i++) { await sleep(between(20, 60) * 1000); if (i % 5 === 4) for (let k = 0; k < 3; k++) picture(Math.floor(i / 5)); else picture(i); } })(),
    (async () => { while (on()) { await t("steps").use(s, steps, "read?kb=77&ms=20"); await sleep(2000); } })(),
    (async () => { while (on()) { await sleep(90_000); if (on()) await t("a Step of 50 pages").use(s, steps, "turn?n=50&kb=1024", { t: 120_000 }); } })(),
    (async () => { for (let k = 0; k < 2; k++) { await sleep((minutes * 60_000) / 3); await Promise.all(Array.from({ length: 10 }, () => t("ten Steps at once").use(s, steps, "turn?n=10&kb=1024&spin=3000000", { t: 120_000 }))); } })(),
    ...[4, 9, 14, 14, 20].map(async (m, i) => { await sleep((m / 25) * minutes * 60_000); every.push(one(i === 1 ? "small" : "huge", m === 14)); }));
}
const trail: number[] = [], see = setInterval(() => trail.push(count.held()), 1000); await Promise.all(jobs); await Promise.race([Promise.all(every), sleep(30_000)]); await sleep(1500); clearInterval(see);
for (const e of s.ends) if (!["stopped", "replaced"].includes(e.by)) console.log("END " + JSON.stringify(e)); for (const w of s.swaps) console.log("SWAP " + JSON.stringify({ ...w, t0: undefined, t1: undefined })); for (const [k, x] of Object.entries(T)) if (x.slow.length) console.log("SLOW " + JSON.stringify({ app: k, slow: x.slow.slice(0, 40) })); for (const x of s.starts) if (x.waited > 60) console.log("WAITED " + JSON.stringify(x));
const tag = { limit: LIMIT, round: +(args.round ?? 1), ...o, day, solo: args.solo === "1", minutes }, kind = (f: (b: B) => boolean) => { const b = builds.filter(f); return { asked: b.length, ok: b.filter((x) => x.ok).length, waitP50: med(b.map((x) => x.waited)), waitMost: b.length ? Math.max(...b.map((x) => x.waited)) : 0, took: med(b.map((x) => x.ms)) }; };
for (const [k, x] of Object.entries(T)) raw({ what: "all-app", ...tag, app: k, ...(F[k] ? told(s, F[k], x) : seen(x)) });
const bad = s.ends.filter((e) => !["stopped", "replaced"].includes(e.by));
raw({ what: "all", ...tag, kernel: kernelKills() - kills0, held50: med(trail), held99: pct(trail, 99), lostCallers: Object.values(T).reduce((x, y) => x + y.lost, 0), lostServer: bad.reduce((x, e) => x + e.flying, 0), endedBy: words(bad.map((e) => e.by)), lastTook: words(s.ends.filter((e) => e.by === "last").map((e) => e.app)), large: kind((b) => b.app === "huge" && !b.two), small: kind((b) => b.app === "small"), two: kind((b) => b.two), buildsEnded: builds.map((b) => b.ended).filter((x) => x !== "ok").join(), ...whole(s) });
await Promise.race([s.close(), sleep(5000)]); console.log("DONE"); process.exit(0);
