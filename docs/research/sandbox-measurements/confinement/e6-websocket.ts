// An outbound WebSocket whose call is given up: does it close, and when? The app sends "beat n" every second.
import { start, stop, call, out, sleep } from "./sbx";
const P = process.env.PROFILE ?? "best", HOLD = +(process.env.HOLD ?? 40000);
type Log = { beats: number; lastBeat: number; closed?: string; opened?: number };
const logs = new Map<string, Log>(); const t0 = performance.now(); const now = () => Math.round(performance.now() - t0);
const mk = (name: string) => start(name, { profile: P, outbound: (req, srv) => { const tag = new URL(req.url).searchParams.get("tag")!; return srv.upgrade(req, { data: { tag } }) ? undefined : new Response("no"); },
  websocket: { open(w: any) { logs.set(w.data.tag, { beats: 0, lastBeat: 0, opened: now() }); }, message(w: any, m: any) { const l = logs.get(w.data.tag)!; if (String(m).startsWith("beat")) { l.beats++; l.lastBeat = now(); } }, close(w: any, code: number) { logs.get(w.data.tag)!.closed = `code ${code} at ${now()} ms`; } } });
const [a, b, c, d] = await Promise.all([mk("a"), mk("b"), mk("c"), mk("d")]);
const T = now();
const ra = call(a, `/?mode=wsbeat&tag=A&hold=${HOLD}`, 1200);           // awaited by the call, caller gives up at 1.2 s
const rb = call(b, `/?mode=wsbeat&tag=B&hold=${HOLD}&wait=until`, 5000); // handed to waitUntil, the call returns at once
const rc = call(c, `/?mode=wsbeat&tag=C&hold=5000`, 20000);              // control: caller stays
const rd = call(d, `/?mode=wsbeat&tag=D&hold=${HOLD}`, 1200);            // as A, and the process keeps getting other calls
out("A: awaited, caller gave up at 1.2 s", (await ra).slice(0, 40)); out("B: waitUntil, call returned", (await rb).slice(0, 40)); out("D: as A", (await rd).slice(0, 40));
const poke = setInterval(() => void call(d, "/?mode=hello&id=poke", 1000), 500);
out("C: control, caller stayed 5 s", (await rc).slice(0, 40));
await sleep(HOLD + 5000 - (now() - T)); clearInterval(poke);
for (const [tag, what] of [["A", "awaited, caller gave up at 1.2 s"], ["B", "handed to waitUntil"], ["C", "control"], ["D", "caller gave up, process kept busy with other calls"]]) { const l = logs.get(tag); out(`${tag} (${what})`, l ? `opened at ${l.opened! - T} ms; ${l.beats} beats, the last at ${l.lastBeat - T} ms; ${l.closed ? "closed " + l.closed.replace(/at (\d+)/, (_, x) => "at " + (+x - T)) : "NOT closed after " + (now() - T) + " ms"}` : "never opened"); }
// does killing the process close it at the server?
{ const k = now(); a.p.kill("SIGKILL"); await sleep(300); const l = logs.get("A")!; out("A after SIGKILL of its process", l.closed ? "closed " + l.closed + " (kill was at " + k + " ms)" : "still not closed"); }
for (const x of [a, b, c, d]) await stop(x); process.exit(0);
