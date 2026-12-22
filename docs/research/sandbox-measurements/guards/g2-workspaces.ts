// Which workspace pays when the instance is full. Three workspaces, one of them with most of the memory.
//   case=crowd   "large" has many idle apps, "middle" and "small" a few that were used longer ago; "small" starts 10 more
//   case=running "large" has running apps that hold 60 MB each and nothing idle; it starts 10 more, the others are idle
//   order=most (as decided) | lru | asker (sup.ts)
import { Guard, type Proc } from "./sup";
import { args, raw, LIMIT, now, sleep, med, pct, kernelKills, count } from "./lib";
const g = new Guard({ back: +args.back, by: "own", act: "start", order: args.order as "most" }), id = (() => { let n = 0; return () => "a" + n++; })();
const some = async (ws: string, n: number) => { const out: Proc[] = []; for (let i = 0; i < n; i++) { const p = await g.start(id(), ws); if (p === "rate_limited") break; out.push(p); } return out; };
const big = LIMIT > 1500 ? 2 : 1; let grown: Proc[] = [];
if (args.case === "crowd") { await some("small", 4 * big); await some("middle", 8 * big); }
else { await some("small", 6 * big); await some("middle", 10 * big); grown = await some("large", 6 * big); for (const p of grown) { void g.call(p, "fill?shape=typed&step=15&mb=60&stay=60000"); await sleep(80); } await sleep(500); }
while (g.size() + 30 < g.ceiling) { if (!(await some(args.case === "crowd" ? "large" : "middle", 1)).length) break; }
await sleep(300); const held = (ws: string) => g.live().filter((p) => p.ws === ws).length, first = Object.fromEntries(["large", "middle", "small"].map((w) => [w, held(w)])), early = g.stopped.length, full = g.size();
const asks = args.case === "crowd" ? "small" : "large"; let refused = 0; const startMs: number[] = [];
for (let i = 0; i < 10; i++) { const t = now(); const p = await g.start(id(), asks); if (p === "rate_limited") refused++; else { startMs.push(now() - t); if (args.case === "running") { void g.call(p, "fill?shape=typed&step=15&mb=60&stay=60000"); await sleep(150); } } }
await sleep(200); const paid = Object.fromEntries(["large", "middle", "small"].map((w) => [w, g.stopped.slice(early).filter((p) => p.ws === w).length]));
raw({ what: "workspaces", round: +args.round, limit: LIMIT, case: args.case, order: args.order, back: +args.back, ceiling: g.ceiling, full, end: count.own(), first, early, paid, refused, startP50: med(startMs), startMax: pct(startMs, 100), kernel: kernelKills(), left: Object.fromEntries(["large", "middle", "small"].map((w) => [w, held(w)])) });
console.log("DONE"); process.exit(0);
