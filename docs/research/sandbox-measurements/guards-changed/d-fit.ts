// How many apps run at once. One case a container.   mix=bare|wa|mixed
//   bare   idle bare apps until the first is stopped for the next      wa  WhatsApp apps with a client, a Listener and calls until
//   a start gets no room       mixed  WhatsApp apps up to 60% of the ceiling, then bare ones until the first is stopped
import { args, raw, count, kernelKills, sleep } from "./lib";
import { Sup, rules } from "./sup";
import { Tally, whole } from "./loads";
const o = rules(args), WS = ["one", "two", "three"], s = new Sup({ ...o, wait: 0 }), before = count.held(), t = new Tally(); let on = true, wa = 0, bare = 0;
if (args.mix !== "bare") for (; wa < 60; wa++) { if (args.mix === "mixed" && count.held() > 0.6 * s.ceiling) break; const a = s.of("wa" + wa, WS[wa % 3], "wa"); if ((await s.wake(a)) === "rate_limited") break; void s.listen(a, "client=1", () => on); void (async () => { while (on) { await t.use(s, a, "read?kb=77&ms=40"); await sleep(200); } })(); await sleep(700); }
if (args.mix !== "wa") for (; bare < 400; bare++) { if ((await s.wake(s.of("bare" + bare, WS[bare % 3]))) === "rate_limited" || s.stops) break; await sleep(60); }
const held = count.held(); await sleep(3000); on = false;
raw({ what: "fit", round: +(args.round ?? 1), ...o, mix: args.mix, before, ceiling: s.ceiling, wa, bare, held, heldLater: count.held(), kernel: kernelKills(), lost: t.lost, lasted: s.ends.filter((e) => e.by === "last").length, watch: s.ends.filter((e) => e.by === "watch").length, ...whole(s) }); console.log("DONE"); process.exit(0);
