// The app every measurement loads: one worker with a mode per question. `work` is a fixed amount of arithmetic, so a
// process that is stopped or waits for a CPU takes longer over it; `spin` goes by the clock.
const work = (n) => { let x = 1; for (let i = 0; i < n; i++) x = (Math.imul(x, 31) + i) | 0; return x; };
export default {
  async fetch(req, env, ctx) {
    const q = new URL(req.url).searchParams, mode = q.get("mode") ?? "hello";
    try {
      if (mode === "hello") return new Response("hi " + q.get("id"));
      if (mode === "spin") { const until = Date.now() + +q.get("ms"); let x = 0; while (Date.now() < until) x++; return new Response("spun " + x); }
      if (mode === "work") return new Response("worked " + work(+q.get("n")) + " id=" + q.get("id"));
      if (mode === "forever") { for (;;) {} }
      // answer, then hold the thread with no call in flight
      if (mode === "late") { setTimeout(() => { for (;;) {} }, +q.get("ms") || 50); ctx.waitUntil(scheduler.wait(600_000)); return new Response("answered"); }
      if (mode === "wait") { await scheduler.wait(+q.get("ms")); return new Response("waited"); }
      // an answer sent in parts, one every 100 ms
      if (mode === "parts") { const { readable, writable } = new TransformStream(); const w = writable.getWriter(), e = new TextEncoder();
        ctx.waitUntil((async () => { for (let i = 0; i < 600; i++) { await w.write(e.encode("part " + i + "\n")); await scheduler.wait(100); } await w.close(); })()); return new Response(readable); }
      // a call that computes `n` rounds, gives the thread back for an instant, and goes on, for `ms` in all
      if (mode === "grind") { const end = Date.now() + +q.get("ms"); let k = 0; while (Date.now() < end) { work(+q.get("n")); k++; await scheduler.wait(0); } return new Response("ground " + k); }
      // a Listener: an outbound WebSocket that the platform's side fills with messages. Each message is `n` rounds of
      // work, a database call that takes `db` ms over there, and the same work again at a tenth. how=seq handles them
      // one after another, how=all at once, how=6 six at a time. The call stays open until the socket says "end".
      if (mode === "listen") {
        const n = +q.get("n"), db = q.get("db"), lanes = +q.get("how") || 0, seq = q.get("how") !== "all"; let line = Promise.resolve(), done = 0, k = 0; const open = [], lane = Array(lanes).fill(line);
        const r = await fetch("http://out.example/ws?" + q, { headers: { Upgrade: "websocket" } }); const ws = r.webSocket; if (!ws) return new Response("no socket " + r.status, { status: 500 }); ws.accept();
        const one = async () => { work(n); await (await fetch("http://out.example/db?ms=" + db)).text(); work(n / 10); done++; };
        await new Promise((ok) => { ws.addEventListener("message", (m) => { if (m.data === "end") return ok(); if (lanes) { lane[k % lanes] = lane[k % lanes].then(one); k++; } else if (seq) line = line.then(one); else open.push(one()); }); ws.addEventListener("close", ok); ws.send("ready"); });
        await line; await Promise.all([...lane, ...open]); return new Response("handled " + done);
      }
      return new Response("?", { status: 400 });
    } catch (e) { return new Response("APPCAUGHT " + e, { status: 500 }); }
  },
};
