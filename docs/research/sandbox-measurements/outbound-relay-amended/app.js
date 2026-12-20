// The app's side: code that runs in the confined workerd. Each address is one call the measurement makes, and what it
// answers is what app code could see. The calls are the earlier measurement's, with three added (many, polite, waiting). It opens sockets two ways: `new WebSocket(address)`, and `fetch` with an
// `Upgrade` header (how an opener of the authoring package would do it, since only that way carries headers).
const MiB = 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (d) => hex(await crypto.subtle.digest("SHA-256", typeof d === "string" ? new TextEncoder().encode(d) : d)).slice(0, 16);
const random = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; };
// Time inside workerd stands still while code runs, so a busy loop is counted in turns, not in milliseconds.
const spin = (turns) => { let x = 0; for (let i = 0; i < turns; i++) x = (x * 31 + i) | 0; return x; };
const whyOf = (e) => `${e?.name ?? "Error"}: ${String(e?.message ?? e).slice(0, 200)}`;

/** Opens a socket. `via: "fetch"` carries the ticket and other headers; `new WebSocket` has only the address for it. */
async function open(to, o = {}) {
  if (o.via === "fetch") {
    const u = new URL(to); u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    const h = new Headers(o.headers ?? {}); h.set("Upgrade", "websocket");
    if (o.ticket) h.set("x-app-ticket", o.ticket); if (o.generation) h.set("x-app-generation", o.generation);
    if (o.protocols?.length) h.set("Sec-WebSocket-Protocol", o.protocols.join(", "));
    const r = await fetch(u, { headers: h });
    if (!r.webSocket) { const e = new Error("the opening was refused"); e.status = r.status; e.body = await r.text(); e.contentType = r.headers.get("content-type"); throw e; }
    const ws = r.webSocket; ws.binaryType = "arraybuffer"; ws.accept();
    return { ws, status: r.status, protocolHeader: r.headers.get("sec-websocket-protocol"), extensionsHeader: r.headers.get("sec-websocket-extensions") };
  }
  const u = new URL(to); if (o.ticket) u.searchParams.set("_t", o.ticket); if (o.generation) u.searchParams.set("_g", o.generation);
  const ws = o.protocols?.length ? new WebSocket(u, o.protocols) : new WebSocket(u); ws.binaryType = "arraybuffer";
  const seen = [];
  await new Promise((ok, no) => {
    ws.addEventListener("open", () => ok(), { once: true });
    ws.addEventListener("error", (e) => seen.push({ event: "error", message: e.message ?? null, error: e.error ? whyOf(e.error) : null }));
    ws.addEventListener("close", (e) => { seen.push({ event: "close", code: e.code, reason: e.reason, wasClean: e.wasClean }); const x = new Error("the opening failed"); x.seen = seen; no(x); }, { once: true });
  });
  return { ws };
}
const watchClose = (ws, t0 = Date.now()) => {
  const c = { closed: null, errors: [], order: [] };
  ws.addEventListener("close", (e) => { c.order.push("close"); c.closed = { code: e.code, reason: e.reason, wasClean: e.wasClean, at: Date.now(), afterMs: Date.now() - t0 }; });
  ws.addEventListener("error", (e) => { c.order.push("error"); c.errors.push(e.message ?? (e.error ? whyOf(e.error) : "error")); });
  return c;
};
const until = async (f, ms) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await sleep(20); return f(); };

const calls = {
  hello: async () => "hi",

  // The earlier measurement's traffic: text every second, 64 kB of bytes every ten, one message of 8 MiB, a silence.
  async traffic(q) {
    const a1 = +(q.a1 ?? 40), idle = +(q.idle ?? 150), a2 = +(q.a2 ?? 30);
    const { ws } = await open(q.to, { via: q.via, ticket: q.ticket }); const c = watchClose(ws);
    const pending = new Map(); const lat = []; let sent = 0, got = 0, bad = 0, bytes = 0; let work = Promise.resolve();
    ws.addEventListener("message", (e) => { const at = Date.now(); work = work.then(async () => { const k = await sha(e.data); const t = pending.get(k); if (t === undefined) bad++; else { pending.delete(k); got++; lat.push(at - t); } }); });
    const send = async (p) => { const k = await sha(p); pending.set(k, Date.now()); sent++; bytes += p.length; ws.send(p); };
    const burst = async (seconds, withBig) => { for (let i = 0; i < seconds; i++) { await send(`${Date.now()}:${hex(random(100))}`); if (i % 10 === 5) await send(random(64 * 1024)); if (withBig && i === 20) await send(random(8 * MiB)); await sleep(1000); } };
    await burst(a1, true); const afterFirst = `${got}/${sent}`;
    await sleep(idle * 1000); const afterSilence = c.closed ? `CLOSED ${c.closed.code}` : "still open";
    await burst(a2, false); await sleep(1500); await work;
    lat.sort((x, y) => x - y);
    const out = { sent, got, bad, missing: pending.size, mb: +(bytes / 1e6).toFixed(1), afterFirst, afterSilence, medianMs: lat[lat.length >> 1], slowestMs: lat.at(-1), extensions: ws.extensions, closedEarly: c.closed };
    ws.close(1000, "done"); return out;
  },
  // Echo times alone: `n` texts, one after the other.
  async echo(q) {
    const { ws } = await open(q.to, { via: q.via, ticket: q.ticket }); const lat = [];
    for (let i = 0; i < +(q.n ?? 200); i++) { const t = performance.now(); const back = new Promise((ok) => ws.addEventListener("message", ok, { once: true })); ws.send("m" + i); await back; lat.push(performance.now() - t); }
    ws.close(1000); lat.sort((x, y) => x - y); return { n: lat.length, medianMs: lat[lat.length >> 1], p99Ms: lat[Math.floor(lat.length * 0.99)] };
  },

  // A slow app: the service sends as fast as it can, and this code burns CPU on every message (or is paused from outside).
  async floodIn(q) {
    const { ws } = await open(q.to, { via: q.via, ticket: q.ticket }); const c = watchClose(ws);
    let got = 0, bytes = 0, next = 0, outOfOrder = 0; const n = +q.n, turns = +(q.spin ?? 0); const t0 = Date.now(); let first = 0, last = 0;
    ws.addEventListener("message", (e) => { const seq = new DataView(e.data).getUint32(0); if (seq !== next) outOfOrder++; next = seq + 1; got++; bytes += e.data.byteLength; if (!first) first = Date.now() - t0; last = Date.now() - t0; if (turns) spin(turns); });
    await until(() => got >= n || c.closed, +(q.seconds ?? 60) * 1000);
    const out = { got, of: n, bytes, outOfOrder, firstAtMs: first, lastAtMs: last, closed: c.closed, errors: c.errors };
    try { ws.close(1000); } catch {} return out;
  },

  // A fast app: `n` messages at once toward a slow service, then (more=1) ten more every 100 ms. It reports what code
  // can read while they wait: `bufferedAmount`, and the close when one comes.
  async floodOut(q) {
    const { ws } = await open(q.to, { via: q.via, ticket: q.ticket }); const t0 = Date.now(); const c = watchClose(ws, t0);
    const n = +(q.n ?? 100), size = +(q.size ?? MiB), polite = +(q.polite ?? 0); const chunk = new Uint8Array(size).fill(7);
    let sent = 0, threw = null; const samples = []; let maxBuffered = 0;
    const push = (k) => { for (let i = 0; i < k && !threw; i++) { if (polite && ws.bufferedAmount > polite) return; try { ws.send(chunk); sent++; } catch (e) { threw = whyOf(e); } } };
    if (q.delay) await sleep(+q.delay);
    if (q.lead) { const small = new Uint8Array(64 * 1024).fill(5); for (let i = 0; i < +q.lead; i++) ws.send(small); } // smaller messages ahead of the others
    if (!polite) push(n);
    for (let s = 0; s < +(q.seconds ?? 10) * 10 && !c.closed; s++) {
      if (polite && sent < n) push(n - sent);
      const b = ws.bufferedAmount; maxBuffered = Math.max(maxBuffered, b ?? 0); if (s % 5 === 0) samples.push([Date.now() - t0, b]);
      if (q.more && !polite) push(10);
      if (polite && sent >= n && b === 0) break;
      await sleep(100);
    }
    let after = null; if (c.closed) { try { ws.send("after the close"); after = "send() returned"; } catch (e) { after = "send() threw " + whyOf(e); } }
    const out = { sent, sentMb: +(sent * size / MiB).toFixed(1), threw, hasBufferedAmount: typeof ws.bufferedAmount, maxBufferedMb: +(maxBuffered / MiB).toFixed(1), tookMs: Date.now() - t0, samples: samples.map(([t, b]) => `${t}ms:${(b / MiB).toFixed(1)}`).join(" "), closed: c.closed, errors: c.errors, sendAfterClose: after, readyState: ws.readyState };
    try { ws.close(1000); } catch {} return out;
  },

  // One message of `bytes` out, or asked of the service ("in"), and what this side sees next.
  async big(q) {
    const { ws } = await open(q.to, { via: q.via, ticket: q.ticket }); const c = watchClose(ws); const bytes = +q.bytes; let got = null, threw = null;
    ws.addEventListener("message", (e) => { got = typeof e.data === "string" ? "text " + e.data.length : "binary " + e.data.byteLength; });
    try { if (q.way === "out") ws.send(q.text ? "x".repeat(bytes) : new Uint8Array(bytes).fill(5)); else ws.send("big:" + bytes); } catch (e) { threw = whyOf(e); }
    await until(() => got || c.closed, +(q.seconds ?? 15) * 1000);
    const out = { way: q.way, bytes, got, threw, closed: c.closed, errors: c.errors }; try { ws.close(1000); } catch {} return out;
  },

  // Holds a socket open in some state and reports the close it gets, for the closings ordered from the server's side.
  //   traffic  an echo every 20 ms            big-out  one 8 MiB message toward a slow service
  //   big-in   asks the service for 8 MiB and then holds the thread, so the message waits on the way in
//   flood-in the service sends many messages while this code holds the thread, so they wait in the relay
  async held(q) {
    const { ws } = await open(q.to, { via: q.via, ticket: q.ticket, generation: q.generation }); const c = watchClose(ws);
    let echoes = 0, sent = 0, got = [], sendThrew = null;
    ws.addEventListener("message", (e) => { if (typeof e.data === "string") echoes++; else got.push(e.data.byteLength); });
    if (q.mode === "big-out") ws.send(new Uint8Array(+(q.bytes ?? 8 * MiB)).fill(3));
    if (q.mode === "big-in") { ws.send("big:" + (q.bytes ?? 8 * MiB) + ":250"); await sleep(100); spin(+(q.spin ?? 4e8)); }
    if (q.mode === "flood-in") { await sleep(100); spin(+(q.spin ?? 4e8)); }
    const end = Date.now() + +(q.seconds ?? 15) * 1000;
    while (!c.closed && Date.now() < end) { if (q.mode === "traffic") { try { ws.send("t" + sent++); } catch (e) { sendThrew = whyOf(e); break; } } await sleep(20); }
    // what a second dial from the same call gets, once its first socket was closed
    let again = null; if (q.again) again = await open(q.to, { via: "fetch", ticket: q.ticket, generation: q.generation }).then((o) => { o.ws.close(1000); return "opened"; }, (e) => ({ status: e.status, body: e.body }));
    try { ws.close(1000); } catch {} return { mode: q.mode, sent, echoes, bigMessagesGot: got, closed: c.closed, errors: c.errors, sendThrew, again, now: Date.now() };
  },

  // What code reads at a closing. act: wait | ask:<code>:<reason> (the service closes with it) | cut (the service cuts)
  // | own:<code>:<reason> (this code calls close) | ownbare (close with no argument)
  async closing(q) {
    const { ws } = await open(q.to, { via: q.via, ticket: q.ticket }); const c = watchClose(ws); const act = q.act ?? "wait"; let threw = null;
    await sleep(50);
    try {
      if (act.startsWith("ask:")) ws.send("close-me:" + act.slice(4)); else if (act === "cut") ws.send("cut-me");
      else if (act === "ownbare") ws.close();
      else if (act.startsWith("own:")) { const [, code, ...r] = act.split(":"); r.length && r.join(":") ? ws.close(+code, r.join(":")) : ws.close(+code); }
    } catch (e) { threw = whyOf(e); }
    await until(() => c.closed, +(q.seconds ?? 8) * 1000);
    try { ws.close(1000); } catch {} await sleep(300);
    return { act, via: q.via ?? "new WebSocket", threw, closed: c.closed && { code: c.closed.code, reason: c.closed.reason, wasClean: c.closed.wasClean, at: c.closed.at }, errors: c.errors, order: c.order.join(" then ") };
  },

  // A refused opening, as each way of opening shows it.
  async refused(q) {
    try { const o = await open(q.to, { via: q.via, ticket: q.ticket }); o.ws.close(1000); return { via: q.via ?? "new WebSocket", opened: true, status: o.status }; }
    catch (e) { return { via: q.via ?? "new WebSocket", opened: false, status: e.status ?? null, body: e.body ?? null, contentType: e.contentType ?? null, events: e.seen ?? null, thrown: e.status || e.seen ? null : whyOf(e) }; }
  },

  // The handshake: headers and sub-protocols out, the chosen sub-protocol back.
  async handshake(q) {
    const protocols = q.protocols ? q.protocols.split(",") : undefined; const headers = q.headers ? JSON.parse(q.headers) : undefined;
    try {
      const o = await open(q.to, { via: q.via, ticket: q.ticket, protocols, headers }); const back = new Promise((ok) => o.ws.addEventListener("message", (e) => ok(e.data), { once: true }));
      o.ws.send("after the handshake"); const echoed = await Promise.race([back, sleep(3000).then(() => "no echo")]);
      const out = { via: q.via ?? "new WebSocket", protocol: o.ws.protocol, extensions: o.ws.extensions, protocolHeader: o.protocolHeader, extensionsHeader: o.extensionsHeader, status: o.status, echoed }; o.ws.close(1000); return out;
    } catch (e) { return { via: q.via ?? "new WebSocket", failed: true, status: e.status ?? null, body: e.body ?? null, events: e.seen ?? null, thrown: whyOf(e) }; }
  },

  // n sockets at once toward one address (each gets its own `id`), and what each read: for the hostile service.
  async many(q) {
    const n = +q.n; const t0 = Date.now(); const ends = []; const errors = {}; let messages = 0, bytes = 0;
    await Promise.all(Array.from({ length: n }, async (_, i) => {
      try {
        const { ws } = await open(q.to.replace("ID", `${q.ticket}-${i}`), { via: "fetch", ticket: q.ticket }); const c = watchClose(ws, t0);
        ws.addEventListener("message", (e) => { messages++; bytes += typeof e.data === "string" ? e.data.length : e.data.byteLength; });
        await until(() => c.closed, +(q.seconds ?? 20) * 1000);
        ends.push(c.closed ? `${c.closed.code} "${c.closed.reason}"${c.closed.wasClean ? ", clean" : ", not clean"}` : "still open"); if (c.closed) ends.at = Math.max(ends.at ?? 0, c.closed.afterMs);
        try { ws.close(1000); } catch {}
      } catch (e) { const k = e.status ? `${e.status} ${e.body}` : whyOf(e); errors[k] = (errors[k] ?? 0) + 1; }
    }));
    const tally = {}; for (const e of ends) tally[e] = (tally[e] ?? 0) + 1;
    return { asked: n, ends: tally, lastCloseAfterMs: ends.at ?? null, messages, bytes, errors };
  },

  // The well-behaved service in awkward shapes (a text in three fragments with a ping in the middle), then echoes.
  async polite(q) {
    const { ws } = await open(q.to, { via: "fetch", ticket: q.ticket }); const c = watchClose(ws); const got = [];
    ws.addEventListener("message", (e) => got.push(typeof e.data === "string" ? "text:" + e.data : "binary:" + e.data.byteLength));
    await sleep(300); ws.send("olá ✓"); ws.send(new Uint8Array(70000).fill(1)); ws.send(new Uint8Array(0));
    await until(() => got.length >= 4 || c.closed, 5000); ws.close(1000, "done"); await until(() => c.closed, 3000);
    return { got, closed: c.closed, errors: c.errors };
  },

  // Messages come in while this code holds its thread, so they wait in the relay; it reports what it read at the end.
  //   first=<bytes>   before holding, sends one message of that size (to try its own message over the limit)
  //   ask=<bytes>     before holding, asks the service for one message of that size after `askDelay` ms
  async waiting(q) {
    const { ws } = await open(q.to, { via: "fetch", ticket: q.ticket }); const c = watchClose(ws); const t0 = Date.now();
    const got = []; let next = 0, outOfOrder = 0, texts = 0, threw = null;
    ws.addEventListener("message", (e) => { if (typeof e.data === "string") { texts++; return; } const seq = new DataView(e.data).getUint32(0); if (seq !== next) outOfOrder++; next = seq + 1; got.push(e.data.byteLength); if (q.each) spin(+q.each); });
    if (q.ask) ws.send(`big:${q.ask}:${q.askDelay ?? 0}`);
    await sleep(+(q.before ?? 100));
    try { if (q.first) ws.send(new Uint8Array(+q.first).fill(5)); } catch (e) { threw = whyOf(e); }
    if (q.spin) spin(+q.spin);
    await until(() => c.closed || (q.n && got.length >= +q.n && !q.stay), +(q.seconds ?? 20) * 1000);
    const out = { got: got.length, gotBytes: got.reduce((a, b) => a + b, 0), biggest: Math.max(0, ...got), outOfOrder, texts, threw, closed: c.closed, errors: c.errors, order: c.order.join(" then "), tookMs: Date.now() - t0, now: Date.now() };
    try { ws.close(1000); } catch {} return out;
  },
};

export default {
  async fetch(req) {
    const u = new URL(req.url); const name = u.pathname.slice(1); const q = Object.fromEntries(u.searchParams);
    if (name === "hello") return new Response("hi");
    if (!calls[name]) return new Response("no such call", { status: 404 });
    try { return Response.json(await calls[name](q)); }
    catch (e) { return Response.json({ callThrew: whyOf(e), status: e?.status, body: e?.body, seen: e?.seen }, { status: 500 }); }
  },
};
