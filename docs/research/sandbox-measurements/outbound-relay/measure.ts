// The measurement itself: a process of its own beside the relay (so the relay's memory is the relay's alone) that
// makes the calls, turns the relay's and the supervisor's handles, and reads what each side saw.
// ONLY=path,toapp,toservice,big,call,codes,refused,handshake,cert,many,burst,held picks parts.
const want = (p: string) => !process.env.ONLY || process.env.ONLY.split(",").includes(p);
const say = (k: string, v: unknown) => console.log(k.padEnd(74) + " " + (typeof v === "string" ? v : JSON.stringify(v)));
const head = (t: string) => console.log("\n## " + t);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MiB = 1024 * 1024; const mb = (n: number) => (n / MiB).toFixed(1) + " MiB"; const MB = (n: number) => (n / 1e6).toFixed(0) + " MB";
const BOX = "http://wf57-box:7800", RELAY = "http://127.0.0.1:7701", SVC = "https://chat.relay.example:5222";
const j = async (url: string, init?: RequestInit) => { const r = await fetch(url, { ...init, timeout: false } as RequestInit); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const call = (app: string, name: string, q: Record<string, string | number> = {}) => j(`${BOX}/call/${app}/${name}?` + new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])));
const relay = (path: string) => j(RELAY + path); const sup = (path: string) => j(BOX + path); const svc = () => j(SVC + "/stats");
const reset = async () => { await relay("/reset"); await j(SVC + "/reset"); await sup("/self?reset=1"); for (const a of ["t", "m", "u"]) await sup(`/mem/${a}?reset=1`); await sleep(150); };
const CHAT = "wss://chat.relay.example:5222", SLOW = "wss://chat.relay.example:5226";
const FORMS: Record<string, string> = { t: "supervisor passing bytes", m: "supervisor passing messages", u: "supervisor passing bytes, relay variant" };
const closeOf = (c: any) => (c ? `${c.code} "${c.reason}"${c.wasClean === undefined ? "" : c.wasClean ? ", clean" : ", not clean"}` : "nothing: still open");
let tick = 0; const ticket = (p = "call") => `${p}-${Date.now().toString(36)}-${++tick}`;

head("Where this ran");
{ const s = await relay("/stats"); const b = await sup("/self");
  say("the relay", `Bun ${s.bun}; caps: one message ${mb(s.lim.message)}, stop reading the service at ${mb(s.lim.holdAt)} waiting for the app, start again at ${mb(s.lim.releaseAt)}, too slow at ${mb(s.lim.tooSlow)} waiting for the service`);
  say("the App sandbox", b.apps.map((a: any) => `app ${a.name} (${FORMS[a.name]}): workerd pid ${a.pid}, up in ${a.startMs} ms`).join("; "));
  say("memory before anything", `relay ${MB(s.rss)}, supervisor ${MB(b.rss)}, each workerd ${(await Promise.all(["t", "m", "u"].map(async (a) => MB((await sup("/mem/" + a)).rss)))).join(", ")}`); }

// ---------------------------------------------------------------------------------------------------------------
if (want("path")) {
  head("The path: app code in a confined workerd -> supervisor -> relay -> Bun's WebSocket at the checked address");
  for (const [app, via] of [["t", ""], ["t", "fetch"], ["m", ""], ["u", ""]] as const) {
    const t = performance.now(); const r = await call(app, "echo", { to: CHAT + "/echo", n: 2000, ...(via ? { via } : {}) }); const ms = performance.now() - t;
    say(`2,000 echoes one after another, ${FORMS[app]}, ${via || "new WebSocket"}`, `${(ms / 2000).toFixed(2)} ms each (the whole call ${ms.toFixed(0)} ms)`);
  }
  const A1 = Number(process.env.ACTIVE1 ?? 40), IDLE = Number(process.env.IDLE ?? 150), A2 = Number(process.env.ACTIVE2 ?? 30);
  head(`The earlier traffic, ${A1 + IDLE + A2 + 5} s: ${A1} s of messages (text each second, 64 kB every ten, one of 8 MiB), ${IDLE} s of silence, ${A2} s of messages`);
  await reset(); const before = await relay("/stats"); const supBefore = await sup("/self");
  const runs = [["t", ""], ["t", "fetch"], ["m", ""]] as const;
  const mid = (async () => { await sleep((A1 + IDLE / 2) * 1000); const s = await relay("/stats"); return `relay ${MB(s.rss)} with ${s.open} sockets open and silent`; })();
  const out = await Promise.all(runs.map(([app, via]) => call(app, "traffic", { to: CHAT + "/echo", a1: A1, idle: IDLE, a2: A2, ...(via ? { via } : {}) })));
  runs.forEach(([app, via], i) => { const r = out[i]; say(`${FORMS[app]}, ${via || "new WebSocket"}`, r.callThrew ? r : `${r.got} of ${r.sent} messages came back whole (${r.mb} MB), ${r.bad} unexpected, ${r.missing} missing; after the first stretch ${r.afterFirst}; after the silence: ${r.afterSilence}; echo time median ${r.medianMs} ms, slowest ${r.slowestMs} ms (workerd's clock moves in whole ms)`); });
  await sleep(500); const after = await relay("/stats?closed=3"); const supAfter = await sup("/self");
  say("the relay's memory", `${MB(before.rss)} before, ${await mid} in the middle, at most ${MB(after.peak)}, ${MB(after.rss)} after; CPU ${after.cpuMs - before.cpuMs} ms for the three sockets`);
  say("the supervisor's memory", `${MB(supBefore.rss)} before, at most ${MB(supAfter.peak)}, ${MB(supAfter.rss)} after`);
  say("what the relay counted", after.closed.map((c: any) => `${c.toService.messages} out ${(c.toService.bytes / 1e6).toFixed(1)} MB, ${c.toApp.messages} in ${(c.toApp.bytes / 1e6).toFixed(1)} MB, pauses ${c.pauses}, most waiting for the app ${mb(c.maxWaitingForApp)}, for the service ${mb(c.maxWaitingForService)}`).join("; "));
  say("how they closed (code's own close(1000, \"done\"))", after.closed.map((c: any) => `the relay read ${closeOf(c.appClose)} and sent the service ${c.sentUp}`).join("; "));
}

// ---------------------------------------------------------------------------------------------------------------
if (want("toapp")) {
  head("The cap toward the app: a fast service and a slow app");
  const flood = async (label: string, app: string, o: { n: number; size: number; spin?: number; stopMs?: number; seconds?: number }) => {
    await reset(); const id = ticket("flood"); const b = await relay("/stats"); const sb = await sup("/self");
    const t = performance.now();
    const p = call(app, "floodIn", { to: `${CHAT}/flood?n=${o.n}&size=${o.size}&id=${id}`, n: o.n, spin: o.spin ?? 0, seconds: o.seconds ?? 90, ticket: id });
    if (o.stopMs) { await sleep(150); await sup(`/stop/${app}?ms=${o.stopMs}`); }
    let midWaiting = 0, midSvc = 0; const watch = setInterval(async () => { const s = await relay("/stats"); const r = s.sockets.find((x: any) => x.ticket === id); if (r) midWaiting = Math.max(midWaiting, r.waitingForApp); }, 100);
    const r = await p; clearInterval(watch); const ms = performance.now() - t; await sleep(400);
    const a = await relay("/stats?closed=40"); const c = a.closed.find((x: any) => x.ticket === id) ?? {}; const f = (await svc()).floods[id] ?? {}; const sa = await sup("/self"); const am = await sup("/mem/" + app);
    say(label, `the app got ${r.got} of ${r.of} in order (${r.outOfOrder} out of order) in ${(ms / 1000).toFixed(1)} s${r.closed ? `, CLOSED ${closeOf(r.closed)}` : ""}`);
    say("  the relay", `stopped reading the service ${c.pauses} times, ${c.pausedMs} ms in all; most waiting for the app ${mb(c.maxWaitingForApp ?? 0)}; after a pause at most ${mb(c.worstAfterPause ?? 0)} more arrived (${c.afterPause?.messages} messages in all pauses); dropped ${c.dropped}; memory ${MB(b.rss)} -> at most ${MB(a.peak)}`);
    say("  the supervisor and the app", `supervisor memory ${MB(sb.rss)} -> at most ${MB(sa.peak)}; the app's process at most ${MB(am.peak)}`);
    say("  the service saw", `no close; its own socket held at most ${mb(f.maxWaiting ?? 0)} unsent, it waited ${f.waitedMs} ms in all with its socket full (longest ${Math.round(f.longestStallMs ?? 0)} ms); all handed over after ${f.allHandedAt ? ((f.allHandedAt - f.startedAt) / 1000).toFixed(1) + " s" : "never"}; dropped ${f.dropped}`);
    void midSvc; void midWaiting;
  };
  const spinFor = Number(process.env.SPIN ?? 1e7);
  await flood("control: 100 messages of 1 MiB, the app reads at once, bytes form", "t", { n: 100, size: MiB });
  await flood(`100 messages of 1 MiB, the app burns CPU on each (${spinFor.toExponential()} turns), bytes form`, "t", { n: 100, size: MiB, spin: spinFor });
  await flood("the same, supervisor passing messages", "m", { n: 100, size: MiB, spin: spinFor });
  await flood("1,600 messages of 64 KiB, the app burns CPU on each", "t", { n: 1600, size: 64 * 1024, spin: spinFor / 16 });
  await flood("12 messages of 8 MiB, the app burns CPU on each (relay as written: Bun's 16 MiB limit on a socket's queue)", "t", { n: 12, size: 8 * MiB, spin: spinFor * 4 });
  await flood("the same, relay variant (no limit on a socket's queue)", "u", { n: 12, size: 8 * MiB, spin: spinFor * 4 });
  await flood("100 messages of 1 MiB, the app's process paused (SIGSTOP) for 5 s from 0.15 s on", "t", { n: 100, size: MiB, stopMs: 5000 });
}

// ---------------------------------------------------------------------------------------------------------------
if (want("toservice")) {
  head("The cap toward the service: a fast app and a slow service");
  const push = async (label: string, app: string, mode: "close" | "hold", o: { n?: number; seconds?: number; polite?: number; more?: number; capMb?: number; ms?: number; hold?: [number, number]; delay?: number }) => {
    await reset(); await relay("/set?mode=" + mode); const id = ticket("push"); const b = await relay("/stats"); const sb = await sup("/self"); const ab = await sup("/mem/" + app);
    if (o.capMb) await sup(`/cap/${app}?mb=${o.capMb}`);
    const t = performance.now();
    const p = call(app, "floodOut", { to: `${SLOW}/?id=${id}&ms=${o.ms ?? 100}`, n: o.n ?? 100, size: MiB, seconds: o.seconds ?? 10, ticket: id, ...(o.polite ? { polite: o.polite } : {}), ...(o.more ? { more: 1 } : {}), ...(o.delay ? { delay: o.delay } : {}) });
    if (o.hold) { await sleep(o.hold[0]); await sup(`/hold/${app}?on=1`); setTimeout(() => sup(`/hold/${app}?on=0`), o.hold[1]); }
    const r = await p; const ms = performance.now() - t; await sleep(2500);
    const a = await relay("/stats?closed=40"); const c = a.closed.find((x: any) => x.ticket === id) ?? a.sockets.find((x: any) => x.ticket === id) ?? {}; const s = (await svc()).slow[id] ?? {}; const sa = await sup("/self"); const am = await sup("/mem/" + app);
    say(label, r.callFailed ? `the call failed: ${r.callFailed}` : `the app sent ${r.sentMb} MiB in ${(r.tookMs / 1000).toFixed(1)} s; it read: ${r.closed ? `close ${closeOf(r.closed)} after ${r.closed.afterMs} ms` : "no close"}${r.errors?.length ? `, error "${r.errors[0]}"` : ""}${r.sendAfterClose ? `; a send after the close: ${r.sendAfterClose}` : ""}`);
    if (!r.callFailed) say("  what code can read while it waits (bufferedAmount, MiB)", `${r.hasBufferedAmount}; at most ${r.maxBufferedMb}; ${r.samples.split(" ").slice(0, 14).join(" ")}`);
    say("  the relay", `most waiting for the service ${mb(c.maxWaitingForService ?? 0)}; stopped reading the app ${c.holds ?? 0} times, ${c.heldMs ?? 0} ms in all; took ${mb(c.toService?.bytes ?? 0)} from the app; memory ${MB(b.rss)} -> at most ${MB(a.peak)}; it read from the app's side ${closeOf(c.appClose)}; sent the service ${c.sentUp || "nothing"}, read back ${closeOf(c.upClose)}${c.upClose?.afterMs != null ? ` ${c.upClose.afterMs} ms after its own close` : ""}`);
    say("  the supervisor and the app", `supervisor memory ${MB(sb.rss)} -> at most ${MB(sa.peak)}; the app's process ${MB(ab.rss)} -> at most ${MB(am.peak)}${am.killed ? `; KILLED by the memory watch at ${am.killed.rssMb} MiB, ${((am.killed.at - (Date.now() - (performance.now() - t))) / 1000).toFixed(1)} s in` : ""}`);
    say("  the service saw", `${mb(s.bytes ?? 0)} and ${s.messages} whole messages in ${(ms / 1000).toFixed(1)} s; a close frame: ${s.closeFrame ? `${s.closeFrame.code} "${s.closeFrame.reason}"` : "none"}; its socket ${s.how || "still open"}`);
    if (o.capMb) { await sup(`/cap/${app}?mb=0`); await sup(`/restart/${app}`); }
    await relay("/set?mode=close");
  };
  await push("as written (close at 16 MiB): 100 MiB at once, bytes form", "t", "close", { seconds: 6 });
  await push("the same, supervisor passing messages", "m", "close", { seconds: 6 });
  await push("held instead (the relay stops reading; the supervisor passes it on): 100 MiB at once, bytes form", "t", "hold", { seconds: 45 });
  await push("the same, supervisor passing messages", "m", "hold", { seconds: 45 });
  await push("held, and the app sends only while bufferedAmount is under 1 MiB", "t", "hold", { seconds: 45, polite: MiB });
  await push("held, an app that never stops (10 MiB more every 100 ms), the supervisor's memory watch at 400 MiB", "t", "hold", { seconds: 30, more: 1, capMb: 400 });
  await push("the supervisor alone stops reading the app from 0.25 s to 3.25 s (relay as written); 12 MiB sent at once at 0.5 s", "t", "close", { n: 12, seconds: 8, ms: 1, hold: [250, 3000], delay: 500 });
}

// ---------------------------------------------------------------------------------------------------------------
if (want("big")) {
  head("One message over 8 MiB, each way");
  const one = async (label: string, app: string, way: "out" | "in", bytes: number, extra: Record<string, string | number> = {}) => {
    await reset(); const id = ticket("big"); const b = await relay("/stats");
    const r = await call(app, "big", { to: CHAT + "/echo", way, bytes, ticket: id, ...extra }); await sleep(1300);
    const a = await relay("/stats?closed=40"); const c = a.closed.find((x: any) => x.ticket === id) ?? {}; const sc = (await svc()).closes.at(-1);
    say(label, `the app ${r.threw ? `threw ${r.threw}` : r.got ? `got it back (${r.got})` : `read close ${closeOf(r.closed)}`}${r.errors?.length ? `, error "${r.errors[0]}"` : ""}; the relay: ${c.closing ? `closed for ${c.closing.why}` : c.sentApp ? `heard ${closeOf(c.upClose)} from Bun's client and passed it on as ${c.sentApp}` : `read ${closeOf(c.appClose)} from the app's side`}, sent the service ${c.sentUp || "nothing"}; the service read ${sc ? closeOf(sc) : "nothing"}; relay memory ${MB(b.rss)} -> at most ${MB(a.peak)}`);
  };
  for (const app of ["t", "u", "m"]) {
    console.log(`-- ${FORMS[app]}`);
    await one("out: exactly 8 MiB of bytes", app, "out", 8 * MiB);
    await one("out: 8 MiB and one byte", app, "out", 8 * MiB + 1);
    await one("out: 8 MiB and one byte of text", app, "out", 8 * MiB + 1, { text: 1 });
    await one("in: exactly 8 MiB", app, "in", 8 * MiB);
    await one("in: 8 MiB and one byte", app, "in", 8 * MiB + 1);
  }
  console.log("-- how much the relay takes in before it can refuse");
  await one("out: 40 MiB, relay as written", "t", "out", 40 * MiB);
  await one("out: 40 MiB, relay variant (its own check, Bun taking up to 64 MiB)", "u", "out", 40 * MiB);
  await one("in: 64 MiB from the service", "t", "in", 64 * MiB);
  await one("in: 100 MiB from the service", "t", "in", 100 * MiB, { seconds: 30 });
  await one("in: 128 MiB from the service", "t", "in", 128 * MiB, { seconds: 30 });
  await one("in: 128 MiB and one byte from the service", "t", "in", 128 * MiB + 1, { seconds: 30 });
  await one("in: 256 MiB from the service", "t", "in", 256 * MiB, { seconds: 30 });
}

// ---------------------------------------------------------------------------------------------------------------
if (want("call")) {
  head("Closing by the call: the call ends, or the Listener copy's generation is retired");
  const end = async (label: string, app: string, mode: string, o: { by: "ticket" | "generation"; via?: string; after: number; grace?: number; drainFirst?: boolean; q?: Record<string, string | number>; to?: string }) => {
    await reset(); await relay(`/set?grace=${o.grace ?? 1000}&drainFirst=${o.drainFirst ? 1 : 0}`); const id = ticket(o.by === "ticket" ? "call" : "copy"); const slowId = ticket("s");
    const to = o.to === "slow" ? `${SLOW}/?id=${slowId}&ms=100` : o.to === "flood" ? `${CHAT}/flood?n=40&size=${MiB}&id=${slowId}&delay=250` : CHAT + "/echo";
    const p = call(app, "held", { to, mode, seconds: 12, again: 1, ...(o.via ? { via: o.via } : {}), ...(o.by === "ticket" ? { ticket: id } : { generation: id }), ...(o.q ?? {}) });
    await sleep(o.after);
    const mid = (await relay("/stats")).sockets.find((x: any) => x.ticket === id || x.generation === id);
    const ordered = await relay(o.by === "ticket" ? `/end?ticket=${id}` : `/retire?generation=${id}`);
    const r = await p; await sleep(o.to === "slow" ? 4000 : 1500);
    const a = await relay("/stats?closed=40"); const c = a.closed.find((x: any) => x.ticket === id || x.generation === id) ?? {}; const s = await svc(); const sc = o.to === "slow" ? s.slow[slowId] : s.closes.at(-1);
    const svcAfter = o.to === "slow" ? (sc?.endedAt ? `${sc.endedAt - ordered.at} ms (${sc.closeFrame ? `close frame ${sc.closeFrame.code} "${sc.closeFrame.reason}"` : "no close frame"}, socket ${sc.how}; it had read ${mb(sc.bytes)})` : "never") : sc ? `${sc.at - ordered.at} ms (${closeOf(sc)})` : "never";
    if (!label) { await relay("/set?grace=1000&drainFirst=0"); return { code: r.closed?.code, got: r.bigMessagesGot?.length ?? 0, taken: c.toApp?.messages ?? 0, waiting: mid?.waitingForApp ?? 0 }; }
    say(label, `at the order ${mid ? `${mb(mid.waitingForApp)} waited for the app and ${mb(mid.waitingForService)} for the service` : "?"}; the app read ${closeOf(r.closed)} ${r.closed ? r.closed.at - ordered.at : "?"} ms after it${r.bigMessagesGot?.length ? ` (after ${r.bigMessagesGot.length} whole message${r.bigMessagesGot.length > 1 ? "s" : ""} of ${mb(r.bigMessagesGot[0])}${o.to === "flood" ? `, of the ${c.toApp?.messages} the relay had taken from the service` : ""})` : ""}; the relay saw the app's side closed after ${c.appClose?.afterMs} ms and the service's after ${c.upClose?.afterMs} ms (${closeOf(c.upClose)}); the service saw it after ${svcAfter}`);
    say("  the same call's next dial", r.again);
    await relay("/set?grace=1000&drainFirst=0");
  };
  await end("a call ends during traffic (an echo every 20 ms), ticket in a header (fetch)", "t", "traffic", { by: "ticket", via: "fetch", after: 1500 });
  await end("the same, ticket in the address (new WebSocket)", "t", "traffic", { by: "ticket", after: 1500 });
  await end("a generation is retired during traffic", "t", "traffic", { by: "generation", via: "fetch", after: 1500 });
  await end("the same, supervisor passing messages", "m", "traffic", { by: "generation", via: "fetch", after: 1500 });
  await end("a call ends while its 8 MiB message is on its way to a slow service (1 s of grace)", "t", "big-out", { by: "ticket", via: "fetch", after: 400, to: "slow" });
  await end("the same with no grace: the service's side is cut at once", "t", "big-out", { by: "ticket", via: "fetch", after: 400, to: "slow", grace: 0 });
  await end("the same, supervisor passing messages (1 s of grace)", "m", "big-out", { by: "ticket", via: "fetch", after: 400, to: "slow" });
  await end("a call ends while an 8 MiB message waits for an app that holds the thread", "t", "big-in", { by: "ticket", via: "fetch", after: 900, q: { spin: Number(process.env.HOLD_SPIN ?? 4e8) } });
  await end("a call ends while messages of 1 MiB wait in the relay for an app that holds the thread", "t", "flood-in", { by: "ticket", via: "fetch", after: 900, to: "flood", q: { spin: Number(process.env.HOLD_SPIN ?? 4e8) } });
  await end("the same with no grace", "t", "flood-in", { by: "ticket", via: "fetch", after: 900, to: "flood", grace: 0, q: { spin: Number(process.env.HOLD_SPIN ?? 4e8) } });
  await end("the same, supervisor passing messages", "m", "flood-in", { by: "ticket", via: "fetch", after: 900, to: "flood", q: { spin: Number(process.env.HOLD_SPIN ?? 4e8) } });
  const REPS = Number(process.env.REPS ?? 6);
  for (const [held, turns] of [["about 2.5 s", Number(process.env.HOLD_SPIN ?? 4e8)], ["about 6 s", Number(process.env.HOLD_SPIN ?? 4e8) * 2.5]] as const)
  for (const [label, o] of [["Bun's close() at once", { grace: 1000 }], ["the relay first waits, up to 10 s, until nothing is queued for the app", { grace: 10000, drainFirst: true }], ["the same wait, 1 s at most (the app holds the thread for longer)", { grace: 1000, drainFirst: true }]] as const) {
    const got: any[] = []; for (let i = 0; i < REPS; i++) got.push(await end("", "t", "flood-in", { by: "ticket", via: "fetch", after: 900, to: "flood", ...o, q: { spin: turns } }));
    say(`${REPS} times, the app holding its thread ${held}; ${label}`, `the app read the listed code ${got.filter((g) => g.code === 1001).length} times and 1006 ${got.filter((g) => g.code === 1006).length} times; every message the relay had taken reached it ${got.filter((g) => g.got === g.taken).length} times (got/taken: ${got.map((g) => `${g.got}/${g.taken}`).join(" ")}); waiting at the order: ${got.map((g) => mb(g.waiting).replace(" MiB", "")).join(" ")} MiB`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
if (want("codes")) {
  head("What code reads at the server's own closings");
  const ordered = async (label: string, app: string, via: string, path: string) => {
    await reset(); const id = ticket("c");
    const p = call(app, "closing", { to: CHAT + "/echo", act: "wait", ticket: id, ...(via ? { via } : {}) }); await sleep(500); await relay(`${path}${path.includes("?") ? "&" : "?"}ticket=${id}`); const r = await p; await sleep(300);
    const sc = (await svc()).closes.at(-1);
    say(`${label}, ${FORMS[app]}, ${via || "new WebSocket"}`, `code read ${closeOf(r.closed)}${r.errors?.length ? `, error event "${r.errors[0]}"` : ""} (events: ${r.order}); the service read ${closeOf(sc)}`);
  };
  for (const [app, via] of [["t", ""], ["t", "fetch"], ["m", ""]] as const) {
    await ordered("4403 host_removed", app, via, "/close?code=4403&reason=host_removed");
    await ordered("4403 account_removed", app, via, "/close?code=4403&reason=account_removed");
    await ordered("1012 restarting", app, via, "/close?code=1012&reason=restarting");
    await ordered("1009 message_too_big (ordered by hand here)", app, via, "/close?code=1009&reason=message_too_big");
    await ordered("1013 too_slow (ordered by hand here)", app, via, "/close?code=1013&reason=too_slow");
    await ordered("both sides cut with no close frame, as a server that died leaves them", app, via, "/cut");
  }

  head("The service's own code and reason, passed through");
  const asked = async (app: string, via: string, act: string) => { await reset(); const id = ticket("c"); const r = await call(app, "closing", { to: CHAT + "/echo", act, ticket: id, ...(via ? { via } : {}) }); await sleep(250); const c = (await relay("/stats?closed=40")).closed.find((x: any) => x.ticket === id) ?? {}; return { r, c }; };
  const long = "r".repeat(123);
  for (const app of ["t", "m"]) {
    const rows: string[] = [];
    for (const code of [1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014, 3000, 4100, 4999]) { const { r, c } = await asked(app, "", `ask:${code}:svc-${code}`); rows.push(`${code}${r.closed?.code === code && r.closed?.reason === `svc-${code}` ? " same" : ` -> ${closeOf(r.closed)} (the relay read ${closeOf(c.upClose)}, sent the app ${c.sentApp})`}`); }
    say(`the service closes with each code and a reason, ${FORMS[app]}: code read`, rows.join("; "));
    let x = await asked(app, "", "ask:1000:bye"); say("  the events code gets at a close the service started", `${x.r.order}${x.r.errors?.length ? ` (error event "${x.r.errors[0]}")` : ""}`);
    x = await asked(app, "", "ask:1005:"); say("  the service closes with no code", `code read ${closeOf(x.r.closed)}; the relay read ${closeOf(x.c.upClose)} and sent the app ${x.c.sentApp}`);
    x = await asked(app, "", `ask:4100:${long}`); say("  a reason of 123 bytes", `code read ${x.r.closed?.code} with ${x.r.closed?.reason?.length} characters, ${x.r.closed?.reason === long ? "the same" : "NOT the same"}`);
    x = await asked(app, "", "ask:4100:não é possível ✓"); say("  a reason with accents", `code read ${closeOf(x.r.closed)}`);
    x = await asked(app, "", "cut"); say("  the service cuts with no close frame", `code read ${closeOf(x.r.closed)}${x.r.errors?.length ? `, error event "${x.r.errors[0]}"` : ""}; the relay read ${closeOf(x.c.upClose)} and passed it as ${x.c.sentApp}`);
    x = await asked(app, "fetch", "cut"); say("  the same, opened with fetch", `code read ${closeOf(x.r.closed)}${x.r.errors?.length ? `, error event "${x.r.errors[0]}"` : ""}`);
  }

  head("Code's own close(), reaching the service");
  for (const app of ["t", "m"]) {
    const rows: string[] = [];
    for (const code of [1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014, 3000, 4222, 4999]) {
      await reset(); const id = ticket("c"); const r = await call(app, "closing", { to: CHAT + "/echo", act: `own:${code}:app-${code}`, ticket: id }); await sleep(250);
      const c = (await relay("/stats?closed=40")).closed.find((x: any) => x.ticket === id) ?? {}; const sc = (await svc()).closes.at(-1);
      rows.push(r.threw ? `${code}: workerd threw ${r.threw.slice(0, 60)}` : `${code}${sc?.code === code && sc?.reason === `app-${code}` ? " same" : ` -> the service read ${closeOf(sc)} (the relay read ${closeOf(c.appClose)}, ${c.sentUp})`}`);
    }
    say(`code closes with each code and a reason, ${FORMS[app]}: the service read`, rows.join("; "));
    for (const [what, act] of [["close() with no argument", "ownbare"], ["close(1000) with no reason", "own:1000:"], ["close(1005), a code no close frame may carry", "own:1005:x"], ["close(999)", "own:999:x"], ["close(5000)", "own:5000:x"], [`close(4222) with a reason of 123 bytes`, `own:4222:${long}`], ["close(4222) with a reason of 124 bytes", `own:4222:${long}r`]] as const) {
      await reset(); const id = ticket("c"); const r = await call(app, "closing", { to: CHAT + "/echo", act, ticket: id }); await sleep(250); const c = (await relay("/stats?closed=40")).closed.find((x: any) => x.ticket === id) ?? {}; const sc = (await svc()).closes.at(-1);
      say(`  ${what}`, r.threw ? `workerd threw ${r.threw}` : `code read back ${closeOf(r.closed).replace(/r{40,}/, "(the same 123 characters)")} (events: ${r.order}); the relay read ${closeOf(c.appClose).replace(/r{40,}/, "(123 characters)")}, ${c.sentUp}; the service read ${sc ? `${sc.code} "${sc.reason.length > 30 ? sc.reason.length + " characters" : sc.reason}"` : "nothing"}`);
    }
  }
  head("The app's process killed with a socket open");
  for (const app of ["t", "m"]) {
    await reset(); const id = ticket("c"); const p = call(app, "closing", { to: CHAT + "/echo", act: "wait", ticket: id, seconds: 6 }); await sleep(500); const k = await sup(`/kill/${app}`); await p; await sleep(1400);
    const c = (await relay("/stats?closed=40")).closed.find((x: any) => x.ticket === id) ?? {}; const sc = (await svc()).closes.at(-1);
    say(FORMS[app]!, `the relay read ${closeOf(c.appClose)} ${c.appClose ? c.appClose.at - k.killedAt : "?"} ms after the kill and ${c.sentUp}; the service read ${closeOf(sc)} ${sc ? sc.at - k.killedAt : "?"} ms after the kill`);
    const again = await sup(`/restart/${app}`); say("  a new process", `up in ${again.startMs} ms`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
if (want("refused")) {
  head("A refused opening, as code sees it");
  const tryOpen = async (label: string, to: string, pre = "", post = "") => {
    if (pre) await relay(pre);
    for (const [app, via] of [["t", ""], ["t", "fetch"], ["m", "fetch"]] as const) {
      const r = await call(app, "refused", { to, ...(via ? { via } : {}) });
      const seen = r.opened ? "OPENED" : via ? `status ${r.status}, body ${r.body} (${r.contentType})` : (r.events ?? []).map((e: any) => (e.event === "error" ? `error event "${e.message}"` : `close event ${e.code} "${e.reason}"`)).join("; ") || r.thrown;
      say(`${label}: ${FORMS[app]}, ${via || "new WebSocket"}`, seen);
    }
    if (post) await relay(post);
  };
  await tryOpen("a host that is not approved", "wss://unapproved.relay.example:5222/echo");
  await tryOpen("an approved host the guard refuses (a local name)", "wss://printer.local/echo");
  await tryOpen("the account needs reconnecting", "wss://reconnect.relay.example:5222/echo");
  await tryOpen("too many sockets open", CHAT + "/echo", "/set?maxSockets=0", "/set?maxSockets=100000");
  await tryOpen("the app is paused", CHAT + "/echo", "/set?paused=1", "/set?paused=0");
  const before = (await svc()).elsewhere;
  await tryOpen("the service answers the handshake with a redirect", CHAT + "/redirect");
  say("  the service the redirect pointed to was reached", (await svc()).elsewhere > before ? "YES" : "no");
  await tryOpen("the service answers the handshake with 401", CHAT + "/refuse?status=401");
  await tryOpen("ws:// instead of wss://", "ws://chat.relay.example:5222/echo");
  const r = await call("t", "refused", { to: CHAT + "/echo", via: "fetch" }); say("control: an approved host", r.opened ? `opened, status ${r.status}` : r);
}

// ---------------------------------------------------------------------------------------------------------------
if (want("handshake")) {
  head("The handshake: the app's headers and sub-protocols out, the chosen sub-protocol back");
  const H = JSON.stringify({ Authorization: "Bearer STAND-IN", "X-App-Header": "one", Cookie: "a=b", Origin: "https://app.example", "User-Agent": "an-app/1.0" });
  const shake = async (label: string, app: string, q: Record<string, string>, to = CHAT + "/echo") => {
    await reset(); const id = ticket("h"); const r = await call(app, "handshake", { to, ticket: id, ...q }); await sleep(200);
    const h = (await svc()).handshakes.at(-1)?.headers ?? {}; const c = (await relay("/stats?closed=40")).closed.find((x: any) => x.ticket === id) ?? {};
    say(label, r.failed ? `FAILED: ${JSON.stringify(r).slice(0, 300)}` : `code read protocol "${r.protocol}"${r.protocolHeader !== undefined ? ` (header ${JSON.stringify(r.protocolHeader)})` : ""}, extensions "${r.extensions}"; then ${r.echoed === "after the handshake" ? "a message echoed" : r.echoed}`);
    if (!r.failed) say("  the service read", Object.entries(h).filter(([k]) => !["sec-websocket-key", "sec-websocket-version", "connection", "upgrade"].includes(k)).map(([k, v]) => `${k}: ${v}`).join(" | "));
    if (!r.failed) say("  between them", `the app offered the relay extensions "${c.fromApp?.extensions ?? ""}" and protocols "${c.fromApp?.protocols ?? ""}"; with the service the relay settled extensions "${c.withService?.extensions ?? ""}" and protocol "${c.withService?.protocol ?? ""}"`);
  };
  for (const app of ["t", "m"]) {
    console.log(`-- ${FORMS[app]}`);
    await shake("fetch with headers and two sub-protocols (v1.chat, v2.chat)", app, { via: "fetch", headers: H, protocols: "v1.chat,v2.chat" });
    await shake("new WebSocket(address, [v1.chat, v2.chat])", app, { protocols: "v1.chat,v2.chat" });
    await shake("new WebSocket with no sub-protocol", app, {});
    await shake("two offered, a service on Bun.serve that names none in its answer", app, { via: "fetch", protocols: "v1.chat,v2.chat" }, CHAT + "/echo?pick=none");
    await shake("two offered, a service written by hand that answers with no sub-protocol (fetch)", app, { via: "fetch", protocols: "v1.chat,v2.chat" }, "wss://cert.relay.example:5228/echo");
    await shake("the same with new WebSocket", app, { protocols: "v1.chat,v2.chat" }, "wss://cert.relay.example:5228/echo");
    await shake("the service picks one that was not offered", app, { via: "fetch", protocols: "v1.chat" }, CHAT + "/echo?pick=other.chat");
  }
  head("Compression: what Bun's client offers the service, and leaving it off");
  await shake("Bun's default, a service without compression", "t", { via: "fetch" }, CHAT + "/echo?_c=1");
  await shake("perMessageDeflate: false, the same service", "t", { via: "fetch" }, CHAT + "/echo?_c=0");
  await shake("Bun's default, a service that compresses", "t", { via: "fetch" }, "wss://chat.relay.example:5227/echo?_c=1");
  await shake("perMessageDeflate: false, a service that compresses", "t", { via: "fetch" }, "wss://chat.relay.example:5227/echo?_c=0");
  for (const c of ["1", "0"]) { const r = await call("t", "traffic", { to: `wss://chat.relay.example:5227/echo?_c=${c}`, a1: 22, idle: 1, a2: 1, via: "fetch" }); say(`22 s of the traffic through the compressing service, ${c === "1" ? "compression on" : "compression off"}`, `${r.got} of ${r.sent} came back whole (${r.mb} MB), ${r.bad} unexpected, ${r.missing} missing`); }
}

// ---------------------------------------------------------------------------------------------------------------
if (want("cert")) {
  head("A client certificate on the handshake of a WebSocket service that requires one (key and certificate as PEM)");
  const CERT = "wss://cert.relay.example:5228/echo";
  const ref = Bun.spawnSync(["sh", "-c", "echo | openssl s_client -connect 44.57.57.10:5228 -servername cert.relay.example -CAfile /certs/ca.pem 2>&1 | grep -E 'Acceptable client certificate CA names|/O=Measurement|alert|Verify return code|error' | head -6"]);
  say("the referee: openssl s_client with no certificate", ref.stdout.toString().trim().replace(/\n/g, " | ") || "(nothing)");
  for (const [label, q] of [["the account's certificate and its issuing authority's", ""], ["no certificate (the control)", "?_cert=none"], ["a certificate from an authority the service does not know", "?_cert=stranger"]] as const) {
    await reset(); const r = await call("t", "handshake", { to: CERT + q, via: "fetch" }); await sleep(200); const s = (await svc()).cert.at(-1);
    say(label, `${r.failed ? `refused: status ${r.status}, body ${r.body}` : `opened; a message ${r.echoed === "after the handshake" ? "echoed" : r.echoed}`}; the service: ${s?.refused ? `refused the TLS handshake (${s.refused})` : `read the subject ${JSON.stringify(s?.subject)}, issued by ${s?.issuer}`}`);
  }
  const r = await call("t", "handshake", { to: CERT }); say("the same with new WebSocket", r.failed ? r : `opened; a message ${r.echoed === "after the handshake" ? "echoed" : r.echoed}`);
  const t = await call("t", "traffic", { to: CERT, a1: 22, idle: 1, a2: 1, via: "fetch" }); say("22 s of the traffic over it (with the 8 MiB message)", `${t.got} of ${t.sent} came back whole (${t.mb} MB), ${t.bad} unexpected, ${t.missing} missing`);
  await reset(); const u = await call("t", "handshake", { to: CHAT + "/echo", via: "fetch" }); say("a host of no certificate account: the handshake carries none", u.failed ? u : "opened (the service on 5222 asks for none)");
}

// ---------------------------------------------------------------------------------------------------------------
if (want("many")) {
  head("Many silent sockets, all opened by one call and held");
  say("open files a Bun process may hold in the image (each relayed socket is two)", Bun.spawnSync(["sh", "-c", "echo soft $(ulimit -Sn), hard $(ulimit -Hn)"]).stdout.toString().trim() + "; a plain shell in the same container starts at soft 1024");
  const many = async (app: string, n: number) => {
    await sup(`/restart/${app}`); await reset(); await sleep(500);
    const b = { relay: await relay("/stats"), sup: await sup("/self"), app: await sup("/mem/" + app), svc: await svc() };
    const hold = 30; const p = call(app, "silent", { to: CHAT + "/echo", n, hold, check: 1 });
    await sleep(15_000); const m = { relay: await relay("/stats"), sup: await sup("/self"), app: await sup("/mem/" + app), svc: await svc() };
    await sleep(10_000); const m2 = await relay("/stats"); const r = await p; await sleep(800); const a = await relay("/stats");
    const per = (x: number, y: number) => `${((y - x) / 1024 / Math.max(1, m.relay.open)).toFixed(0)} KiB each`;
    say(`${n} sockets, ${FORMS[app]}`, r.callFailed ? r : `${r.opened} opened in ${r.openedMs} ms, ${r.alive} alive after ${hold} s, ${r.closedEarly} closed early, ${r.echoed} still carried a message${Object.keys(r.errors).length ? `; refused: ${JSON.stringify(r.errors).slice(0, 400)}` : ""}`);
    say("  the relay", `${m.relay.open} open; memory ${MB(b.relay.rss)} -> ${MB(m.relay.rss)} while silent (${per(b.relay.rss, m.relay.rss)}), ${MB(a.rss)} after they closed; CPU over 10 s of silence ${m2.cpuMs - m.relay.cpuMs} ms`);
    say("  the others", `supervisor ${MB(b.sup.rss)} -> ${MB(m.sup.rss)} (${per(b.sup.rss, m.sup.rss)}); the app's process ${MB(b.app.rss)} -> ${MB(m.app.rss)} (${per(b.app.rss, m.app.rss)}); the service's process ${MB(b.svc.rss)} -> ${MB(m.svc.rss)}`);
  };
  { const a = await relay("/stats"); await sleep(10_000); const b = await relay("/stats"); say("the relay with no socket at all", `memory ${MB(b.rss)}; CPU over 10 s ${b.cpuMs - a.cpuMs} ms (its own memory reading every 10 ms is in that)`); }
  await many("t", 100); await many("t", 500); await many("m", 100); await many("m", 500);
}
// ---------------------------------------------------------------------------------------------------------------
// The 16 MiB rule against a service that is not slow at all: an app that sends several large messages in a row.
if (want("burst")) {
  head("A burst toward a fast service: what the 16 MiB rule does to an app that sends several large messages in a row");
  const burst = async (label: string, app: string, mode: "close" | "hold", n: number, size: number) => {
    await reset(); await relay("/set?mode=" + mode); const id = ticket("burst"); const b = await relay("/stats");
    const r: any = await call(app, "floodOut", { to: `${CHAT}/sink?id=${id}`, n, size, seconds: 3, ticket: id }); await sleep(500);
    const a = await relay("/stats?closed=40"); const c = a.closed.find((x: any) => x.ticket === id) ?? a.sockets.find((x: any) => x.ticket === id) ?? {};
    say(label, r.callFailed ? `the call failed: ${r.callFailed}` : `the app sent ${r.sentMb} MiB; it read: ${r.closed && r.closed.code !== 1000 ? `close ${closeOf(r.closed)} after ${r.closed.afterMs} ms` : "no close"}; the relay took ${mb(c.toService?.bytes ?? 0)} of it, most waiting for the service ${mb(c.maxWaitingForService ?? 0)}, stopped reading the app ${c.holds ?? 0} times (${c.heldMs ?? 0} ms); memory ${MB(b.rss)} -> at most ${MB(a.peak)}`);
    await relay("/set?mode=close");
  };
  for (const app of ["t", "m"]) for (const mode of ["close", "hold"] as const) {
    const how = `${mode === "close" ? "as written" : "held instead"}, ${FORMS[app]}`;
    await burst(`2 messages of 8 MiB at once, ${how}`, app, mode, 2, 8 * MiB);
    await burst(`3 messages of 8 MiB at once, ${how}`, app, mode, 3, 8 * MiB);
    await burst(`12 messages of 8 MiB at once, ${how}`, app, mode, 12, 8 * MiB);
    await burst(`100 messages of 1 MiB at once, ${how}`, app, mode, 100, MiB);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Holding the app back means the relay is not reading the app's side. What it then notices, and when.
if (want("held")) {
  head("While the relay holds the app back: the app's process dies, or the call ends");
  const find = async (id: string) => { const a = await relay("/stats?closed=40&show=40"); return a.closed.find((x: any) => x.ticket === id) ?? a.sockets.find((x: any) => x.ticket === id) ?? {}; };
  const held = async (label: string, app: string, mode: "hold" | "close", ms: number, what: "kill" | "end", n = 100) => {
    await reset(); await relay("/set?mode=" + mode); const id = ticket("held");
    const p = call(app, "floodOut", { to: `${SLOW}/?id=${id}&ms=${ms}`, n, size: MiB, seconds: 30, ticket: id }).catch((e: unknown) => ({ callFailed: String(e) }));
    await sleep(1000); const mid = await find(id);
    const at: number = what === "kill" ? (await sup(`/kill/${app}`)).killedAt : (await relay(`/end?ticket=${id}`)).at;
    let c: any = {}; const until = Date.now() + 40_000;
    while (Date.now() < until) { c = await find(id); if (c.appClose && c.upClose) break; await sleep(25); }
    const r: any = await p; await sleep(400); const s = (await svc()).slow[id] ?? {};
    const after = (x: any) => (x ? `${x.at - at} ms after (${closeOf(x)})` : "not in 40 s");
    say(label, `at the order the relay was ${mid.held ? "not reading" : "reading"} the app's side and ${mb(mid.waitingForService ?? 0)} waited for the service; the relay heard the app's side close ${after(c.appClose)} and the service's ${after(c.upClose)}; the service saw ${s.closeFrame ? `a close frame ${s.closeFrame.code} "${s.closeFrame.reason}" ${s.closeFrame.at - at} ms after` : "no close frame"}, its socket ${s.endedAt ? `${s.how} ${s.endedAt - at} ms after` : "still open"}, having read ${mb(s.bytes ?? 0)}${what === "end" ? `; the app read ${r.callFailed ? "nothing, the call failed: " + r.callFailed : r.closed ? `${closeOf(r.closed)} ${r.closed.at - at} ms after${r.errors?.length ? `, error "${r.errors[0]}"` : ""}` : "no close"}` : ""}`);
    if (what === "kill") { await sup(`/restart/${app}`); await sleep(300); }
    await relay("/set?mode=close");
  };
  await held("control, not held (12 MiB, close mode): the app's process is killed", "t", "close", 100, "kill", 12);
  await held("held, the service reading about 2 MiB a second: the app's process is killed", "t", "hold", 100, "kill");
  await held("held, the service reading ten times slower: the app's process is killed", "t", "hold", 1000, "kill");
  await held("the same, supervisor passing messages", "m", "hold", 1000, "kill");
  await held("held, the service reading about 2 MiB a second: the call ends", "t", "hold", 100, "end");
  await held("held, the service reading ten times slower: the call ends", "t", "hold", 1000, "end");
  await held("the same, supervisor passing messages", "m", "hold", 1000, "end");
}
console.log("\ndone");
process.exit(0);
