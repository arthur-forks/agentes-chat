// Replacement by itself: one app in a container large enough for the ceiling to stay out of it (or a small one, if named).
//   work=churn   8 callers without a pause, 1 MiB of rows each   work=mixed   the honest load, 4 callers
//   work=keeps   an honest app that keeps `keep` MB, which every new process reads again; 4 callers, a small call every 50 ms
//   listener=1   the app has a Listener   deaf=1   which does not heed its signal     secs=  rounds=  app=  and sup.ts's names
import { args, raw, now, sleep, count, kernelKills } from "./lib";
import { Sup, rules } from "./sup";
import { Tally, honest, told, whole } from "./loads";
const o = rules(args), secs = +(args.secs ?? 120), keep = +(args.keep ?? 200), first = +(args.round ?? 1);
for (let round = first; round < first + +(args.rounds ?? 1); round++) {
  const s = new Sup(o), a = s.of("app", "one", args.app ?? "bare"), t = new Tally(), end = now() + secs * 1000, on = () => now() < end; const rss: number[] = [], see = setInterval(() => { if (a.cur && !a.cur.ended) rss.push(a.cur.mb); }, 500), kills = kernelKills();
  if (args.listener === "1") void s.listen(a, `client=1${args.deaf === "1" ? "&deaf=1" : ""}`, on); await s.wake(a);
  if (args.work === "churn") await Promise.all(Array.from({ length: 8 }, async () => { while (on()) await t.use(s, a, "read?kb=1024&ms=5"); }));
  if (args.work === "mixed") await honest(s, a, t, on);
  if (args.work === "keeps") await Promise.all(Array.from({ length: 4 }, async (_, i) => { while (on()) { await t.use(s, a, `cached?mb=${keep}&id=${i}`); await sleep(50); } }));
  clearInterval(see); while (a.replacing) await sleep(50); await sleep(200); const say = told(s, [a], t), x = [...rss].sort((p, q) => p - q);
  for (const w of s.swaps) console.log("SWAP " + JSON.stringify({ round, ...w, t0: undefined, t1: undefined })); for (const e of s.ends) if (e.by !== "replaced") console.log("END " + JSON.stringify({ round, ...e }));
  raw({ what: "replace", round, ...o, app: a.kind, work: args.work, secs, keep: args.work === "keeps" ? keep : 0, listener: args.listener === "1", deaf: args.deaf === "1", rss50: x[x.length >> 1], rssMost: x.at(-1), kernel: kernelKills() - kills, heldMost: s.top, ...say, ...whole(s) });
  await s.close(); await sleep(500);
}
console.log("DONE"); process.exit(0);
