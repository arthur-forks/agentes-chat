// A workspace with only running apps asks for ten more while the instance is full of the others' idle apps.
//   kind=wa    its apps are WhatsApp apps with a client and a Listener    kind=bare  bare apps that hold 60 MB in a call
//   first=<n>  how many of them it has before it asks for more
import { args, raw, count, kernelKills, LIMIT, now, sleep, med } from "./lib";
import { Sup, LISTENER } from "./sup";
const s = new Sup({ weigh: args.weigh === "1" }), kind = args.kind, big = LIMIT > 1500 ? 2.5 : 1, WS = ["large", "middle", "small"]; let n = 0, lost = 0, on = true;
const add = async (ws: string, k: string) => { const p = await s.start("a" + n++, ws, k); if (p === "rate_limited") return false; if (ws === "large") { if (k === "wa") { await s.call(p, "clients?n=1&ms=400"); void s.call(p, LISTENER, { t: 9e7, listener: true }).then(() => { if (on) lost++; }); } else { void s.call(p, "fill?shape=typed&step=15&mb=60&stay=600000", { t: 9e6 }).then(() => { if (on) lost++; }); } await sleep(120); } return true; };
for (let i = 0; i < 6 * big; i++) await add("small", "bare"); for (let i = 0; i < 6 * big; i++) await add("middle", "bare");
for (let i = 0; i < +(args.first ?? 3) * big; i++) await add("large", kind);
while (s.ceiling - count.held() > 25 && !s.stopped.length) if (!(await add("middle", "bare"))) break;
await sleep(400); const held = () => Object.fromEntries(WS.map((w) => [w, s.live().filter((p) => p.ws === w).length])), mb = () => Object.fromEntries(WS.map((w) => [w, s.live().filter((p) => p.ws === w).reduce((x, p) => x + p.own, 0)]));
const first = held(), firstMb = mb(), full = count.held(), early = s.stopped.length; s.top = 0; let refusals = 0; const ms: number[] = [];
for (let i = 0; i < 10; i++) { const t = now(); if (await add("large", kind)) ms.push(now() - t); else refusals++; await sleep(150); }
await sleep(500); const paid = Object.fromEntries(WS.map((w) => [w, s.stopped.slice(early).filter((p) => p.ws === w).length]));
on = false; raw({ what: "spaces", limit: LIMIT, round: +args.round, kind, firstN: +(args.first ?? 3), weigh: args.weigh === "1", ceiling: s.ceiling, full, first, firstMb, paid, refused: refusals, started: ms.length, left: held(), leftMb: mb(), kernel: kernelKills(), runningLost: lost, top: s.top, overCeiling: s.top - s.ceiling });
console.log("DONE"); process.exit(0);
