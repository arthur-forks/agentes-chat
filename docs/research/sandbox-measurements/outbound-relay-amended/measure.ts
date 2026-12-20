// The measurement itself: a process of its own beside the relay (so the relay's memory is the relay's alone) that
// makes the calls, turns the relay's and the supervisor's handles, and reads what each side saw.
// ONLY=ways,frames,cert,traffic,slow,report,closings,restart,mirror picks parts. WAYS=own,ws picks the ways.
// SLOW=none,limit,edge,progress picks the batches of the slow part; REPS the tries of a row (6).
import { existsSync, readFileSync, rmSync } from "node:fs";
const want = (p: string) => !process.env.ONLY || process.env.ONLY.split(",").includes(p);
const say = (k: string, v: unknown) => console.log(k.padEnd(78) + " " + (typeof v === "string" ? v : JSON.stringify(v)));
const head = (t: string) => console.log("\n## " + t);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MiB = 1024 * 1024, KiB = 1024; const mb = (n: number) => (n / MiB).toFixed(1) + " MiB"; const MB = (n: number) => (n / 1e6).toFixed(0) + " MB";
const BOX = "http://wf67-box:7800", RELAY = "http://127.0.0.1:7701", SVC = "https://chat.relay.example:5222";
const j = async (url: string, init?: RequestInit) => { const r = await fetch(url, { ...init, timeout: false } as RequestInit); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const call = (app: string, name: string, q: Record<string, string | number> = {}) => j(`${BOX}/call/${app}/${name}?` + new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])));
const relay = (path: string) => j(RELAY + path); const sup = (path: string) => j(BOX + path); const svc = () => j(SVC + "/stats");
const relayUp = async () => { for (let i = 0; i < 400; i++) { const s = await relay("/stats").catch(() => null); if (s?.pid) return s; await sleep(50); } throw new Error("the relay did not come back"); };
const reset = async () => { await relay("/reset"); await j(SVC + "/reset"); await sup("/self?reset=1"); for (const a of ["g", "w", "o", "p"]) await sup(`/mem/${a}?reset=1`); await sleep(150); };
const CHAT = "wss://chat.relay.example:5222", SLOW = "wss://chat.relay.example:5226", HOSTILE = "wss://hostile.relay.example:5230", CLOSER = "wss://closer.relay.example:5232", CERT = "wss://cert.relay.example:5228";
const APP: Record<string, string> = { global: "g", ws: "w", own: "o" };
const NAME: Record<string, string> = { global: "Bun's global WebSocket", ws: "Bun's \"ws\" module with maxPayload", own: "the relay's own socket" };
const WAYS = (process.env.WAYS ?? "own,ws,global").split(","); const TWO = WAYS.filter((w) => w !== "global");
const REPS = Number(process.env.REPS ?? 6);
const closeOf = (c: any) => (c ? `${c.code} "${c.reason}"${c.wasClean === undefined ? "" : c.wasClean ? ", clean" : ", not clean"}` : "nothing: still open");
let tick = 0; const ticket = (p = "call") => `${p}-${Date.now().toString(36)}-${++tick}`;
const find = async (id: string) => { const a = await relay("/stats?closed=200&show=200"); return a.closed.find((x: any) => x.ticket === id) ?? a.sockets.find((x: any) => x.ticket === id) ?? {}; };
// An app holds its thread with a busy loop (workerd's clock stands still inside one, so the loop counts turns). How
// fast a turn is depends on what the JIT made of the loop in that process (it varied six times over), so the loop is
// timed in the app just before each use.
const rates: Record<string, number> = {};
const turnsFor = async (way: string, seconds: number) => {
  const time = async (turns: number) => (await call(APP[way]!, "waiting", { to: CHAT + "/echo", spin: turns, seconds: 0.02, before: 5 })).tookMs as number;
  const base = await time(0); let n = 3e7; let ms = (await time(n)) - base;
  if (ms < 150) { n = 3e8; ms = (await time(n)) - base; }
  const rate = n / Math.max(1, ms) * 1000;
  if (!rates[way] || Math.abs(rate / rates[way]! - 1) > 0.3) console.log(`   (the busy loop in this app's process now makes ${(rate / 1e6).toFixed(0)} million turns a second)`);
  rates[way] = rate; return Math.round(seconds * rate);
};

head("Where this ran");
{ const s = await relay("/stats"); const b = await sup("/self");
  say("the relay", `Bun ${s.bun}; one message ${mb(s.lim.message)}; reading stops at ${mb(s.lim.holdAt)} waiting and starts again at ${mb(s.lim.releaseAt)}, each way; too slow after ${s.set.tooSlowMs / 1000} s stopped; a closing waits ${s.set.queueWaitMs / 1000} s for the app's queue; grace ${s.set.graceMs} ms`);
  say("the App sandbox", b.apps.map((a: any) => `app ${a.name} (relay port ${a.port}): workerd pid ${a.pid}, up in ${a.startMs} ms`).join("; "));
  say("memory before anything", `relay ${MB(s.rss)}, supervisor ${MB(b.rss)}, each workerd ${(await Promise.all(["g", "w", "o", "p"].map(async (a) => MB((await sup("/mem/" + a)).rss)))).join(", ")}`);
  say("load", readFileSync("/proc/loadavg", "utf8").trim()); }

// ---------------------------------------------------------------------------------------------------------------
if (want("ways")) {
  head("1. A bound on a service's message, through the whole path (app in workerd -> supervisor -> relay -> service)");
  const one = async (way: string, label: string, bytes: number, seconds = 20) => {
    await reset(); const id = ticket("big"); const b = await relay("/stats");
    const r = await call(APP[way]!, "big", { to: CHAT + "/echo", way: "in", bytes, ticket: id, seconds }); await sleep(1300);
    const a = await relay("/stats?closed=40"); const c = a.closed.find((x: any) => x.ticket === id) ?? {}; const sc = (await svc()).closes.at(-1);
    say(`${label}`, `the app ${r.got ? `got it whole (${r.got})` : `read close ${closeOf(r.closed)}`}${r.errors?.length ? `, then an error event` : ""}; the relay: ${c.stop ? c.stop.why : "no closing of its own"}${c.takenFromService != null ? `, having read ${mb(c.takenFromService)} from the service` : ""}; the service read ${sc ? closeOf(sc) : "nothing"}; relay memory ${MB(b.rss)} -> at most ${MB(a.peak)}`);
  };
  const hostile = async (way: string, label: string, attack: string, bytes: number, n: number, seconds: number, extra = "") => {
    await relayUp(); await reset(); const id = ticket("h"); const b = await relay("/stats"); const t = performance.now();
    const p = call(APP[way]!, "many", { to: `${HOSTILE}/?attack=${attack}&bytes=${bytes}&id=ID${extra}`, n, ticket: id, seconds }).catch((e: unknown) => ({ callFailed: String(e) }));
    let mid: any = null; if (attack.startsWith("partial")) { await sleep(seconds * 1000 - 1500); mid = await relay("/stats?show=0"); }
    const r: any = await p; const ms = performance.now() - t; await sleep(1500);
    const a = await relay("/stats?closed=200").catch(() => null);
    if (!a || a.pid !== b.pid) { const back = await relayUp(); const hs = Object.entries((await svc()).hostile).filter(([k]) => k.startsWith(id)).map(([, v]) => v as any); say(label, `${n} sockets: THE RELAY WAS KILLED ${((Math.max(0, ...hs.map((s) => s.endedAt)) - Math.min(...hs.map((s) => s.firstByteAt))) / 1000).toFixed(1)} s after the first byte, by its container's memory cap of ${process.env.SRV_MEM ?? "1 GB"} (its record: "${existsSync("/tmp/relay-ends") ? readFileSync("/tmp/relay-ends", "utf8").trim().split("\n").at(-1) : "none"}", 137 being a kill); it had taken about ${mb(hs.reduce((x, s) => x + Math.max(0, s.wroteAtClose), 0))} in all (what the services had written); the app read ${JSON.stringify(r.ends ?? r).replace(/\\"/g, "'")}${r.errors && Object.keys(r.errors).length ? ` and ${JSON.stringify(r.errors)}` : ""}; every other socket on that relay ended with it; a new relay, pid ${back.pid}, was up after it`); await sleep(1000); return; }
    const cs = a.closed.filter((x: any) => x.ticket === id); const hs = Object.entries((await svc()).hostile).filter(([k]) => k.startsWith(id)).map(([, v]) => v as any);
    const taken = cs.every((c: any) => c.takenFromService != null) && cs.length ? `; the relay read ${mb(cs.reduce((x: number, c: any) => x + c.takenFromService, 0) / cs.length)} from the service on each` : "";
    say(label, `${n > 1 ? `${n} sockets: ` : ""}the app read ${JSON.stringify(r.ends ?? r).replace(/\\"/g, "'")}${r.lastCloseAfterMs != null && !attack.startsWith("partial") ? ` within ${r.lastCloseAfterMs} ms` : ""}${r.errors && Object.keys(r.errors).length ? ` (refused at the opening: ${JSON.stringify(r.errors).slice(0, 200)})` : ""}; relay memory ${MB(b.rss)} -> at most ${MB(a.peak)}${n > 1 ? ` (${((a.peak - b.rss) / 1e6 / n).toFixed(1)} MB a socket)` : ""}${mid ? `, ${MB(mid.rss)} while all ${mid.open} were held` : ""}${taken}; the service had written ${mb(hs.reduce((x, s) => x + Math.max(0, s.wroteAtClose), 0) / Math.max(1, hs.length))} on each when it saw the end, and read ${[...new Set(hs.map((s) => (s.closeFrame ? `close frame ${s.closeFrame.code}` : `no close frame (${s.how || "open"})`)))].join(" / ")}; ${(ms / 1000).toFixed(1)} s`);
  };
  for (const way of WAYS) {
    console.log(`-- ${NAME[way]}`);
    await one(way, "a message of exactly 8 MiB from the service", 8 * MiB);
    await one(way, "8 MiB and one byte", 8 * MiB + 1);
    await one(way, "64 MiB", 64 * MiB);
    await hostile(way, "a hostile service: one frame that says 128 MiB, poured as fast as it is taken", "frame", 128 * MiB, 1, 20);
    await hostile(way, "fragments of 64 KiB that never end (128 MiB)", "fragments", 128 * MiB, 1, 20);
    await hostile(way, "a frame of 8 MiB less its last byte, then silence for 8 s (within the limit: nothing to refuse)", "partial", 8 * MiB, 1, 8);
    await hostile(way, "fifty at once: frames that say 8 MiB and one byte", "frame", 8 * MiB + 1, 50, 30);
    await hostile(way, "fifty at once: 8 MiB less a byte each, then silence for 10 s", "partial", 8 * MiB, 50, 10);
    await hostile(way, "fifty at once: fragments that never end", "fragments", 128 * MiB, 50, 40);
  }
  // Last, because the relay may not live through it.
  for (const way of WAYS) await hostile(way, `fifty at once, frames that say 128 MiB: ${NAME[way]}`, "frame", 128 * MiB, 50, 60);
}

// ---------------------------------------------------------------------------------------------------------------
if (want("frames")) {
  head("1b. What the frame code covers, through the whole path");
  for (const way of WAYS) {
    console.log(`-- ${NAME[way]}`);
    await reset(); let id = ticket("p");
    const r = await call(APP[way]!, "polite", { to: `${HOSTILE}/?attack=polite&id=${id}`, ticket: id }); await sleep(300); const h = (await svc()).hostile[id] ?? {};
    say("a text in three fragments with a ping in the middle, then echoes of a text, 70,000 bytes and an empty message", `the app got ${JSON.stringify(r.got)}; its close(1000, "done") read back ${closeOf(r.closed)}; the service got ${h.pongs} pong and close frame ${h.closeFrame ? `${h.closeFrame.code} "${h.closeFrame.reason}"` : "none"}`);
    for (const [attack, what] of [["rsv", "a frame with a reserved bit set"], ["masked", "a masked frame"], ["bigcontrol", "a ping of 126 bytes"], ["badclose", "a close frame of one byte"], ["badutf8", "a text that is not UTF-8"], ["orphan", "a continuation of nothing"]] as const) {
      await reset(); id = ticket("x"); const x: any = await call(APP[way]!, "many", { to: `${HOSTILE}/?attack=${attack}&id=ID`, n: 1, ticket: id, seconds: 6 }); await sleep(1300);
      const c = await find(id); const s = Object.entries((await svc()).hostile).find(([k]) => k.startsWith(id))?.[1] as any;
      say(`the service sends ${what}`, `the app read ${JSON.stringify(x.ends).replace(/\\"/g, "'")}; the relay: ${c.upClose?.refused ? `refused it (${c.upClose.detail})` : c.upClose ? `heard ${c.upClose.code} from the service's side` : "nothing"}; the service read ${s?.closeFrame ? `close frame ${s.closeFrame.code}` : `no close frame (${s?.how || "open"})`}`);
    }
    for (const [attack, what] of [["deflate", "answers the handshake with a compression extension nobody offered"], ["badaccept", "answers with the wrong Sec-WebSocket-Accept"]] as const) {
      const x = await call(APP[way]!, "refused", { to: `${HOSTILE}/?attack=${attack}&id=${ticket("d")}`, via: "fetch" });
      say(`the service ${what}`, x.opened ? "OPENED" : `status ${x.status}, body ${x.body}`);
    }
    const x = await call(APP[way]!, "refused", { to: CHAT + "/redirect", via: "fetch" }); say("the service answers the handshake with a redirect", x.opened ? "OPENED" : `status ${x.status}, body ${x.body}`);
    const y = await call(APP[way]!, "refused", { to: CHAT + "/refuse?status=401", via: "fetch" }); say("the service answers 401", y.opened ? "OPENED" : `status ${y.status}, body ${y.body}`);
    const z = await call(APP[way]!, "handshake", { to: CHAT + "/echo", via: "fetch", protocols: "v1.chat,v2.chat" }); say("two sub-protocols offered", z.failed ? z : `the service chose ${JSON.stringify(z.protocolHeader)}; a message ${z.echoed === "after the handshake" ? "echoed" : z.echoed}`);
    const w = await call(APP[way]!, "handshake", { to: CERT + "/echo", via: "fetch", protocols: "v1.chat" }); say("a sub-protocol offered and none answered", w.failed ? `status ${w.status}, body ${w.body}` : "OPENED");
  }
}

// ---------------------------------------------------------------------------------------------------------------
if (want("cert")) {
  head("1c. A client certificate, the checked address and the name in TLS");
  for (const way of WAYS) {
    console.log(`-- ${NAME[way]}`);
    for (const [label, q] of [["the account's certificate and its issuing authority's", ""], ["no certificate (the control)", "?_cert=none"], ["a certificate from an authority the service does not know", "?_cert=stranger"]] as const) {
      await reset(); const r = await call(APP[way]!, "handshake", { to: CERT + "/echo" + q, via: "fetch" }); await sleep(200); const s = (await svc()).cert.at(-1);
      say(label, `${r.failed ? `refused: status ${r.status}, body ${r.body}` : `opened; a message ${r.echoed === "after the handshake" ? "echoed" : r.echoed}`}; the service: ${s?.refused ? `refused the TLS handshake (${s.refused})` : `read the subject ${JSON.stringify(s?.subject)}, issued by ${s?.issuer}, the name in TLS "${s?.servername}"`}`);
    }
    await reset(); const id = ticket("n"); const o = await call(APP[way]!, "floodOut", { to: `${SLOW}/?id=${id}`, n: 1, size: 10, seconds: 0.3, ticket: id }); void o; await sleep(200);
    const nm = (await svc()).names.findLast((x: any) => x.port === 5226); const st = await relay("/stats?closed=5");
    say("what the service's end of TLS saw (a service written by hand)", `the name in TLS "${nm?.servername}", Host "${nm?.host}", extensions offered: ${nm?.extensions ?? "none"}; the relay dialled ${st.closed.at(-1)?.host} at the guard's address`);
    const bad = await call(APP[way]!, "refused", { to: "wss://othername.relay.example:5226/", via: "fetch" });
    say("an approved host whose name is not on the service's certificate", bad.opened ? "OPENED (the name was not checked)" : `status ${bad.status}, body ${bad.body}`);
    const t = await call(APP[way]!, "traffic", { to: CERT + "/echo", a1: 22, idle: 1, a2: 1, via: "fetch" }); say("22 s of the traffic over the certificate service (with the 8 MiB message)", `${t.got} of ${t.sent} came back whole (${t.mb} MB), ${t.bad} unexpected, ${t.missing} missing`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
if (want("traffic")) {
  const A1 = Number(process.env.ACTIVE1 ?? 40), IDLE = Number(process.env.IDLE ?? 150), A2 = Number(process.env.ACTIVE2 ?? 30);
  head(`1d. The earlier traffic, ${A1 + IDLE + A2 + 5} s: ${A1} s of messages (text each second, 64 kB every ten, one of 8 MiB), ${IDLE} s of silence, ${A2} s of messages`);
  await reset(); const before = await relay("/stats");
  const runs = [...WAYS.map((w) => [w, "fetch"] as const), ["own", ""] as const];
  const mid = (async () => { await sleep((A1 + IDLE / 2) * 1000); const s = await relay("/stats"); return `relay ${MB(s.rss)} with ${s.open} sockets open and silent`; })();
  const out = await Promise.all(runs.map(([w, via]) => call(APP[w]!, "traffic", { to: CHAT + "/echo", a1: A1, idle: IDLE, a2: A2, ticket: ticket("t-" + w), ...(via ? { via } : {}) })));
  runs.forEach(([w, via], i) => { const r = out[i]; say(`${NAME[w]}, opened with ${via || "new WebSocket"}`, r.callThrew ? r : `${r.got} of ${r.sent} messages came back whole (${r.mb} MB), ${r.bad} unexpected, ${r.missing} missing; after the first stretch ${r.afterFirst}; after the silence: ${r.afterSilence}; echo time median ${r.medianMs} ms, slowest ${r.slowestMs} ms`); });
  await sleep(500); const after = await relay("/stats?closed=8");
  say("the relay's memory", `${MB(before.rss)} before, ${await mid} in the middle, at most ${MB(after.peak)}, ${MB(after.rss)} after; CPU ${after.cpuMs - before.cpuMs} ms for the ${runs.length} sockets`);
  say("what the relay counted", after.closed.map((c: any) => `${c.way}: ${c.toService.messages} out, ${c.toApp.messages} in, stopped reading the service ${c.pauses} times and the app ${c.holds} times, most waiting for the app ${mb(c.maxWaitingForApp)}, for the service ${mb(c.maxWaitingForService)}, closed by ${c.closedBy}`).join("; "));
}

// ---------------------------------------------------------------------------------------------------------------
if (want("slow")) {
  head("2. The stopped read's time limit: how long reading the app stays stopped for services that are slow but honest");
  type Row = { label: string; way: string; n: number; size: number; rate?: number; pauseAt?: number; pauseMs?: number; lead?: number; expect: number };
  const rows = (way: string): Row[] => [
    { label: "3 messages of 8 MiB, the service reads 1 MiB a second", way, n: 3, size: 8 * MiB, rate: MiB, expect: 30 },
    { label: "3 messages of 8 MiB, 320 KiB a second", way, n: 3, size: 8 * MiB, rate: 320 * KiB, expect: 85 },
    { label: "3 messages of 8 MiB, 160 KiB a second", way, n: 3, size: 8 * MiB, rate: 160 * KiB, expect: 165 },
    { label: "3 messages of 8 MiB, 100 KiB a second", way, n: 3, size: 8 * MiB, rate: 100 * KiB, expect: 260 },
    { label: "24 messages of 1 MiB, 160 KiB a second", way, n: 24, size: MiB, rate: 160 * KiB, expect: 165 },
    { label: "12 messages of 1 MiB, 64 KiB a second", way, n: 12, size: MiB, rate: 64 * KiB, expect: 200 },
    { label: "200 messages of 64 KiB, 64 KiB a second", way, n: 200, size: 64 * KiB, rate: 64 * KiB, expect: 210 },
    { label: "40 messages of 1 MiB, the service reads 2 MiB a second and stops for 45 s after 4 MiB", way, n: 40, size: MiB, rate: 2 * MiB, pauseAt: 4 * MiB, pauseMs: 45_000, expect: 75 },
    { label: "the same, stopping for 75 s", way, n: 40, size: MiB, rate: 2 * MiB, pauseAt: 4 * MiB, pauseMs: 75_000, expect: 105 },
  ];
  const SLOW_PARTS = (process.env.SLOW ?? "none,limit,edge,progress").split(",");
  const batch = async (title: string, tooSlowMs: number, list: Row[], rule = "stopped") => {
    console.log(`-- ${title}`);
    await reset(); await relay(`/set?tooSlowMs=${tooSlowMs}&tooSlowRule=${rule}`); const t0 = Date.now();
    await Promise.all(list.map(async (o, i) => {
      await sleep(i * 300); const id = ticket("slow"); const started = Date.now();
      const to = `${SLOW}/?id=${id}&rate=${o.rate}${o.pauseAt ? `&pauseAt=${o.pauseAt}&pauseMs=${o.pauseMs}` : ""}`;
      const p = call(APP[o.way]!, "floodOut", { to, n: o.n, size: o.size, seconds: o.expect + 25, ticket: id, ...(o.lead ? { lead: o.lead } : {}) }); const all = o.n + (o.lead ?? 0);
      // the call is over when the service has every byte (or the socket closed); then the app's socket is closed by its code
      let c: any = {}; const until = Date.now() + (o.expect + 20) * 1000; let doneAt = 0; let gap = 0;
      while (Date.now() < until) { c = await find(id); const s = (await svc()).slow[id] ?? {}; if (c.toService) gap = Math.max(gap, c.toService.bytes - c.waitingForService - (s.bytes ?? 0)); if (c.appClose || (s.messages >= all)) { doneAt = Date.now(); break; } await sleep(500); }
      if (!c.appClose) await relay(`/close?ticket=${id}&code=1000&reason=measured&wait=0`);
      const r: any = await p; await sleep(1200); c = await find(id); const s = (await svc()).slow[id] ?? {};
      say(`${NAME[o.way]}: ${o.label}`, `${c.stop?.why === "too_slow" ? `CLOSED as too slow ${((c.stop.epoch - started) / 1000).toFixed(1)} s in: the app read ${closeOf(r.closed)}; the service had ${s.messages} of ${all} whole messages and read ${s.closeFrame ? `close frame ${s.closeFrame.code}` : `no close frame (its socket ${s.how || "open"})`}` : doneAt ? `not closed; all ${s.messages} of ${all} arrived in ${((doneAt - started) / 1000).toFixed(1)} s` : `not closed in the ${((Date.now() - started) / 1000).toFixed(0)} s it was watched, still going: the service had ${mb(s.bytes ?? 0)}`}; reading the app stopped ${c.holds} times, ${(c.heldMs / 1000).toFixed(1)} s in all, the longest ${(c.longestHoldMs / 1000).toFixed(1)} s; most waiting for the service ${mb(c.maxWaitingForService ?? 0)}; on its way and in no process, at most ${mb(gap)}`);
    }));
    say("  the batch", `${((Date.now() - t0) / 1000).toFixed(0)} s, all rows at once on sockets of their own; relay memory at most ${MB((await relay("/stats")).peak)}`);
    await relay("/set?tooSlowMs=60000&tooSlowRule=stopped");
  };
  if (SLOW_PARTS.includes("none")) await batch("no limit, to see how long each stop lasts", 3_600_000, rows("own"));
  if (SLOW_PARTS.includes("limit")) await batch("the limit as written, 60 s", 60_000, [...rows("own").filter((_, i) => [2, 3, 4, 5, 7, 8].includes(i)), ...(TWO.includes("ws") ? rows("ws").filter((_, i) => [2, 3, 8].includes(i)) : [])]);
  // The longest stop a service reading 160 KiB a second can cause: an 8 MiB message that arrives while almost 2 MiB already waits.
  const edge = (rate: number): Row[] => [24, 40, 56, 72].map((lead) => ({ label: `${lead} messages of 64 KiB and then one of 8 MiB, ${rate / KiB} KiB a second`, way: "own", n: 1, size: 8 * MiB, lead, rate, expect: Math.ceil((lead * 64 * KiB + 8 * MiB) / rate) + 12 }));
  if (SLOW_PARTS.includes("edge")) await batch("the limit as written, 60 s: an 8 MiB message behind smaller ones, where it lands in the queue varying", 60_000, [...edge(160 * KiB), ...edge(200 * KiB)]);
  // Another rule, tried because the one as written closes slow services that are still taking bytes: 60 s in which the
  // service took less than 512 KiB of what waits.
  if (SLOW_PARTS.includes("progress")) await batch("another rule: 60 s in which the service took less than 512 KiB of what waits", 60_000, [
    { label: "2 messages of 8 MiB, 100 KiB a second", way: "own", n: 2, size: 8 * MiB, rate: 100 * KiB, expect: 175 },
    { label: "1 message of 8 MiB, 64 KiB a second", way: "own", n: 1, size: 8 * MiB, rate: 64 * KiB, expect: 140 },
    { label: "1 message of 8 MiB, 16 KiB a second", way: "own", n: 1, size: 8 * MiB, rate: 16 * KiB, expect: 150 },
    { label: "1 message of 8 MiB, 4 KiB a second", way: "own", n: 1, size: 8 * MiB, rate: 4 * KiB, expect: 100 },
    { label: "40 messages of 1 MiB, the service reads 2 MiB a second and stops for 75 s after 4 MiB", way: "own", n: 40, size: MiB, rate: 2 * MiB, pauseAt: 4 * MiB, pauseMs: 75_000, expect: 105 },
    { label: "2 messages of 8 MiB, 100 KiB a second", way: "ws", n: 2, size: 8 * MiB, rate: 100 * KiB, expect: 175 },
  ], "progress");
}

// ---------------------------------------------------------------------------------------------------------------
if (want("report")) {
  head("3. The supervisor's report: an app's process ends while the relay is not reading its side");
  const held = async (label: string, way: string, rate: number, report: boolean, how: "kill" | "cap" = "kill") => {
    const app = APP[way]!; await reset(); await sup(`/report?on=${report ? 1 : 0}`); const id = ticket("held"); const other = ticket("other");
    // a quiet socket of another app's process on the same relay: it must stay open
    const quiet = way === "own" ? call("p", "closing", { to: CHAT + "/echo", act: "wait", ticket: other, seconds: how === "cap" ? 9 : 5 }) : null;
    const p = call(app, "floodOut", { to: `${SLOW}/?id=${id}&rate=${rate}`, n: 100, size: MiB, seconds: 50, ticket: id, ...(how === "cap" ? { more: 1 } : {}) }).catch((e: unknown) => ({ callFailed: String(e) }));
    await sleep(1000); const mid = await find(id);
    let at: number;
    if (how === "kill") at = (await sup(`/kill/${app}`)).killedAt; else { await sup(`/cap/${app}?mb=400`); for (;;) { const m = await sup(`/mem/${app}`); if (m.killed) { at = m.killed.at; break; } await sleep(20); } }
    let c: any = {}; const until = Date.now() + 60_000;
    while (Date.now() < until) { c = await find(id); if (c.appClose && c.upClose) break; await sleep(25); }
    await p; await sleep(400); const s = (await svc()).slow[id] ?? {}; const m = await sup(`/mem/${app}`); const rep = m.lastReport ?? {}; const got = (await relay("/stats")).reports.at(-1);
    const after = (x: any) => (x ? `${x.at - at} ms after` : "not in 60 s");
    say(label, `at the kill the relay was ${mid.held ? "not reading" : "reading"} the app's side, ${mb(mid.waitingForService ?? 0)} waiting for the service; the supervisor saw the process end ${rep.exitedAt - at} ms after${report ? `, the relay had the report ${got ? got.receivedAt - at : "?"} ms after and closed ${got?.closed} socket` : " and told nobody"}; the relay's side of the app closed ${after(c.appClose)} (${c.closedBy}; sent the app ${c.sentApp || "nothing"}), the service's side ${after(c.upClose)}; the service saw ${s.closeFrame ? `a close frame ${s.closeFrame.code} ${s.closeFrame.at - at} ms after` : "no close frame"}, its socket ${s.endedAt ? `${s.how} ${s.endedAt - at} ms after` : "still open"}, with ${s.messages} whole messages`);
    if (quiet) { await quiet; await sleep(200); const oc = await find(other); say("  another app's socket on the same relay", oc.closedBy === "the app's code" ? `stayed open ${(oc.openForMs / 1000).toFixed(1)} s, until its own code closed it` : `CLOSED by ${oc.closedBy || "?"}: ${JSON.stringify(oc.appClose)}`); }
    const again = await sup(`/restart/${app}`); if (how === "cap") await sup(`/cap/${app}?mb=0`); await sleep(300);
    const e = await call(app, "echo", { to: CHAT + "/echo", n: 5, via: "fetch" }); say("  a new process", `up in ${again.startMs} ms; 5 echoes on a new socket: ${e.n === 5 ? "all back" : JSON.stringify(e)}`);
    await sup("/report?on=1");
  };
  for (const way of TWO) {
    console.log(`-- ${NAME[way]}`);
    await held("no report, the service reading 2 MiB a second", way, 2 * MiB, false);
    await held("no report, the service reading 200 KiB a second", way, 200 * KiB, false);
    await held("with the report, 2 MiB a second", way, 2 * MiB, true);
    await held("with the report, 200 KiB a second", way, 200 * KiB, true);
    await held("with the report, a service that reads nothing", way, 1, true);
    if (way === "own") await held("with the report, the process killed by the memory watch at 400 MiB (an app that never stops sending)", way, 200 * KiB, true, "cap");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// One try of a closing with messages waiting for an app that holds its thread. `order` does the closing.
const waitingTry = async (way: string, o: { spin: number; order?: (id: string) => Promise<any>; after?: number; q?: Record<string, string | number>; n?: number; settle?: number }) => {
  await reset(); const id = ticket("w"); const fid = ticket("f");
  const p = call(APP[way]!, "waiting", { to: `${CHAT}/flood?n=${o.n ?? 40}&size=${MiB}&id=${fid}&delay=250`, spin: o.spin, seconds: 30, ticket: id, ...(o.q ?? {}) }).catch((e: unknown) => ({ callFailed: String(e) }));
  await sleep(o.after ?? 900); const mid = await find(id);
  const ordered = o.order ? await o.order(id) : null;
  const r: any = await p; await sleep(o.settle ?? 300); const c = await find(id).catch(() => ({})); // no relay to ask after a restart
  return { r, c, mid, ordered };
};
const tries = (got: { r: any; c: any; ordered?: any }[], code: number) => `read ${code} ${got.filter((g) => g.r.closed?.code === code).length} times${got.some((g) => g.r.closed?.code !== code) ? ` (and ${[...new Set(got.filter((g) => g.r.closed?.code !== code).map((g) => (g.r.closed ? g.r.closed.code : g.r.callFailed ? "the call failed" : "no close")))].join(", ")} the other times)` : ""}; every message the relay had taken reached the app ${got.filter((g) => g.r.got === g.c.toApp?.messages).length} times (got/taken: ${got.map((g) => `${g.r.got}/${g.c.toApp?.messages}`).join(" ")}); the queue took ${got.map((g) => (g.c.stop?.waitedMs != null ? (g.c.stop.waitedMs / 1000).toFixed(1) : "?")).join(" ")} s to empty, ${got.map((g) => mb(g.c.stop?.leftForApp ?? 0).replace(" MiB", "")).join(" ")} MiB left when the close was sent${got.every((g) => g.ordered?.at) ? `; the app read its close ${got.map((g) => (g.r.closed ? ((g.r.closed.at - g.ordered.at) / 1000).toFixed(1) : "?")).join(" ")} s after the order` : ""}`;

if (want("closings")) {
  head("4. Closings that wait: both directions stop, what waits for the app is delivered for up to 10 s, then the listed code");
  for (const way of TWO) {
    console.log(`-- ${NAME[way]}`);
    // (a) nothing more crosses after the stop
    { await reset(); const id = ticket("x"); const fid = ticket("f");
      const p = call(APP[way]!, "waiting", { to: `${CHAT}/flood?n=4000&size=${64 * KiB}&id=${fid}`, each: await turnsFor(way, 0.005), seconds: 20, ticket: id, stay: 1, n: 4000 });
      await sleep(1500); const ordered = await relay(`/close?ticket=${id}&code=4403&reason=host_removed`); const r: any = await p; await sleep(1500); const c = await find(id); const f = (await svc()).floods[fid] ?? {};
      say("a fast service toward a slow app (64 KiB messages), then 4403 host_removed", `at the stop the relay had taken ${c.stop?.takenFromService} messages and ${mb(c.stop?.waitingForApp ?? 0)} waited for the app; the app got ${r.got} in order (${r.outOfOrder} out of order) and then read ${closeOf(r.closed)} ${r.closed ? r.closed.at - ordered.at : "?"} ms after the order; after the stop ${c.afterStop?.fromService.messages} more messages (${mb(c.afterStop?.fromService.bytes ?? 0)}) reached the relay and were dropped; the service had handed over ${f.sent} and read ${closeOf(f.closed)} ${f.closed ? f.closed.at - ordered.at : "?"} ms after`); }
    { await reset(); const id = ticket("y");
      const p = call(APP[way]!, "floodOut", { to: `${SLOW}/?id=${id}&rate=${MiB}`, n: 6, size: MiB, seconds: 12, more: 1, ticket: id });
      await sleep(2000); const mid = await find(id); const ordered = await relay(`/close?ticket=${id}&code=4403&reason=host_removed`); const r: any = await p; await sleep(2500); const c = await find(id); const s = (await svc()).slow[id] ?? {};
      say("a fast app toward a slow service (1 MiB a second), then 4403 host_removed", `at the stop the relay had taken ${c.toService?.messages} messages from the app (${mid.toService?.messages} half a moment before), ${mb(c.stop?.waitingForService ?? 0)} waited for the service; the app read ${closeOf(r.closed)} ${r.closed ? r.closed.at - ordered.at : "?"} ms after; after the stop ${c.afterStop?.fromApp.messages} more messages from the app reached the relay and were dropped; the service ended with ${s.messages} whole messages (${mb(s.bytes ?? 0)}), ${s.closeFrame ? `close frame ${s.closeFrame.code} ${s.closeFrame.at - ordered.at} ms after` : s.endedAt ? `no close frame, its socket ${s.how} ${s.endedAt - ordered.at} ms after` : "no close frame, and its socket still open 2.5 s after (it had not read as far as the end)"}`); }
    // (b) what the app reads, with messages waiting for it. The service pours 40 messages of 1 MiB; the app's code
    // holds its thread from the start, so the relay takes about 6 of them and stops reading the service.
    for (const [held, secs] of [["about 2.5 s", 2.5], ["about 6 s", 6]] as const) {
      const closeBy = (path: string) => (id: string) => relay(`${path}&ticket=${id}`);
      for (const [label, code, order] of [
        ["a removed host (4403 host_removed)", 4403, closeBy("/close?code=4403&reason=host_removed")],
        ["a restart, ordered by hand (1012 restarting)", 1012, closeBy("/close?code=1012&reason=restarting")],
        ["too slow, ordered by hand (1013 too_slow)", 1013, closeBy("/close?code=1013&reason=too_slow")],
        ["a call that ended: does not wait (1001 call_ended)", 1001, (id: string) => relay(`/end?ticket=${id}`)],
      ] as const) {
        const spin = await turnsFor(way, secs); const got: any[] = []; for (let i = 0; i < REPS; i++) got.push(await waitingTry(way, { spin, order: order as never }));
        say(`${REPS} times, the app holding its thread ${held}: ${label}`, tries(got, code));
      }
    }
    // A message over the limit has no order to time: the app is slow instead (about 0.1 s a message), so that the
    // relay is reading and something waits when the message comes.
    { const slow = { each: await turnsFor(way, 0.1) };
      let got: any[] = []; for (let i = 0; i < REPS; i++) got.push(await waitingTry(way, { spin: 0, q: { ...slow, ask: 9 * MiB, askDelay: 1000 } }));
      say(`${REPS} times, a slow app: a message over the limit from the service, behind others (1009 message_too_big)`, tries(got, 1009) + `; waiting for the app when it was refused: ${got.map((g) => mb(g.c.stop?.waitingForApp ?? 0).replace(" MiB", "")).join(" ")} MiB`);
      got = []; for (let i = 0; i < REPS; i++) got.push(await waitingTry(way, { spin: 0, q: { ...slow, first: 8 * MiB + 1, before: 800 } }));
      say(`${REPS} times, a slow app: the app's own message over the limit, which Bun refuses by itself`, tries(got, 1009) + `; reasons read: ${[...new Set(got.map((g) => JSON.stringify(g.r.closed?.reason)))].join(", ")}; the relay's side of the app ended as ${[...new Set(got.map((g) => `${g.c.appClose?.code} "${g.c.appClose?.reason}"`))].join(", ")}`); }
    const long: any[] = []; for (let i = 0; i < 3; i++) long.push(await waitingTry(way, { spin: await turnsFor(way, 20), order: (id) => relay(`/close?code=4403&reason=host_removed&ticket=${id}`), settle: 1500 }));
    say("3 times, the app holding its thread about 20 s, longer than the wait: a removed host", tries(long, 4403));
  }
}

// ---------------------------------------------------------------------------------------------------------------
if (want("restart")) {
  head("4b. A restart for real: SIGTERM to the relay, which is gone when its shutdown time is over");
  for (const way of TWO) {
    console.log(`-- ${NAME[way]}`);
    for (const [label, shutdownMs, waits, secs] of [
      ["shutdown time 15 s (longer than the wait), the app holding its thread about 6 s", 15_000, "bounded", 6],
      ["shutdown time 5 s, the wait cut to end before it, the app holding about 2.5 s", 5000, "bounded", 2.5],
      ["shutdown time 5 s, the wait cut to end before it, the app holding about 6 s", 5000, "bounded", 6],
      ["shutdown time 5 s, the wait left at 10 s, the app holding about 6 s", 5000, "full", 6],
      ["shutdown time 2 s, the wait cut to end before it, the app holding about 2.5 s", 2000, "bounded", 2.5],
    ] as const) {
      const got: any[] = []; const n = way === "own" ? 3 : 2;
      for (let i = 0; i < n; i++) {
        await relay(`/set?shutdownMs=${shutdownMs}&restartWaits=${waits}`); rmSync("/tmp/last-run.json", { force: true }); const pid = (await relay("/stats")).pid;
        const t = await waitingTry(way, { spin: await turnsFor(way, secs), order: async () => { const at = Date.now(); process.kill(pid, "SIGTERM"); return { at }; }, settle: 200 });
        for (let k = 0; k < 400 && !existsSync("/tmp/last-run.json"); k++) await sleep(50);
        const last = existsSync("/tmp/last-run.json") ? JSON.parse(readFileSync("/tmp/last-run.json", "utf8")) : {}; const c = last.sockets?.[0] ?? {};
        const back = await relayUp(); got.push({ r: t.r, c, last, backPid: back.pid, readAfter: t.r.closed ? t.r.closed.at - t.ordered.at : null });
      }
      say(`${n} times: ${label}`, `${tries(got, 1012)}; the app read its close ${got.map((g) => (g.readAfter == null ? "?" : (g.readAfter / 1000).toFixed(1))).join(" ")} s after the signal; the relay was gone ${got.map((g) => (g.last.leftAfterMs / 1000).toFixed(1)).join(" ")} s after it with ${got.map((g) => g.last.stillOpen).join(" ")} sockets still open`);
    }
    const again = await call(APP[way]!, "echo", { to: CHAT + "/echo", n: 5, via: "fetch" }); say("after the restarts, a new socket through the new relay", again.n === 5 ? "5 echoes back" : JSON.stringify(again));
  }
  await relay("/set?shutdownMs=15000&restartWaits=bounded");
}

// ---------------------------------------------------------------------------------------------------------------
if (want("mirror")) {
  head("5. A service that closes while the relay is not reading it (a slow app: 2 MiB already waits for it)");
  const closer = async () => (await j(SVC + "/closer"))?.log ?? {};
  for (const way of TWO) {
    console.log(`-- ${NAME[way]}`);
    const one = async (label: string, then: string, o: { stopMs?: number; extra?: string } = {}) => {
      await reset(); const id = ticket("m"); const n = 40;
      const p = call(APP[way]!, "waiting", { to: `${CLOSER}/?n=${n}&size=${256 * KiB}&id=${id}&then=${then === "kill" ? "hang" : then}&at=1000${o.extra ?? ""}`, each: await turnsFor(way, 0.12), seconds: 40, ticket: id, n, stay: 1 }).catch((e: unknown) => ({ callFailed: String(e) }));
      if (o.stopMs) { await sleep(300); await sup(`/stop/${APP[way]}?ms=${o.stopMs}`); }
      await sleep(o.stopMs ? 650 : 950); const mid = await find(id); let killedAt = 0; let before: any = null;
      if (then === "kill") { await sleep(50); before = (await closer())[id]; killedAt = (await j(SVC + "/kill-closer")).killedAt; }
      let c: any = {}; const until = Date.now() + 40_000; while (Date.now() < until) { c = await find(id); if (c.appClose && c.upClose) break; await sleep(25); }
      const r: any = await p; await sleep(300); const s = then === "kill" ? before : (await closer())[id] ?? {}; const at = then === "kill" ? killedAt : s.actedAt;
      say(label, `when the service acted the relay was ${mid.paused ? "not reading" : "reading"} it, with ${mid.toApp?.messages} of its ${n} messages taken and ${mb(mid.waitingForApp ?? 0)} waiting for the app; the service's process had got ${mb(s.bytesWritten ?? 0)} of its ${mb(n * 256 * KiB)} out; the relay heard the service's side end ${c.upClose ? `${c.upClose.at - at} ms after (${c.upClose.code}${c.upClose.reason ? ` "${c.upClose.reason}"` : ""}, ${c.upClose.clean ? "clean" : "not clean"})` : "never"}; it took ${c.toApp?.messages} messages in all and sent the app ${c.sentApp}; the app got ${r.got} in order (${r.outOfOrder} out of order) and read ${closeOf(r.closed)} ${r.closed ? r.closed.at - at : "?"} ms after; the service ${then === "kill" ? "was killed" : s.gotCloseFrame ? `got the answering close frame ${s.gotCloseFrame.code} ${s.gotCloseFrame.at - at} ms after` : `got no close frame back (${s.how || "open"}${s.cutAt ? `, ${s.cutAt - at} ms after it acted` : ""})`}; relay memory at most ${MB((await relay("/stats")).peak)}`);
      if (then === "kill") await sleep(600);
    };
    await one("the service sends a close frame (1000 \"bye\") behind its messages and waits for the answer", "closeframe");
    await one("the same, and it cuts 2 s later because no answer came", "closecut");
    await one("the service ends the connection behind its messages, with no close frame", "end");
    await one("the service drops the connection at once (what it had not sent is lost)", "reset");
    await one("the service's process is killed", "kill");
    await one("a close frame behind its messages, while the app's process is stopped for 6 s", "closeframe", { stopMs: 6000 });
    await one("the same, and the service ends the connection 2 s after its close frame, having had no answer", "closecut", { stopMs: 6000 });
    await one("the same, and the service drops the connection 2 s after its close frame", "closecut", { stopMs: 6000, extra: "&cut=reset" });
    // the commonest shape: a service that sends its last messages and closes at once, to an app that is busy
    for (const waits of [1, 0]) {
      await relay(`/set?serviceCloseWaits=${waits}`); const got: any[] = [];
      for (let i = 0; i < REPS; i++) { await reset(); const id = ticket("l"); const r: any = await call(APP[way]!, "waiting", { to: `${CLOSER}/?n=6&size=${MiB}&id=${id}&then=closeframe&at=150`, spin: await turnsFor(way, 2.5), before: 100, seconds: 20, ticket: id }); await sleep(300); got.push({ r, c: await find(id) }); }
      say(`${REPS} times: 6 messages of 1 MiB and a close frame at once, to an app holding its thread about 2.5 s; the relay ${waits ? "lets the app's queue empty (up to 10 s) before it passes the close on" : "passes the close on at once"}`, tries(got, 1000));
    }
    await relay("/set?serviceCloseWaits=1");
  }
}
console.log("\ndone");
process.exit(0);
