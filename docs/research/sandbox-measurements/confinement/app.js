// The app every measurement loads: one worker with a mode per question.
const junk = [];
const SECRET = "SECRET-OF-" + "THIS-APP";
export default {
  async fetch(req, env, ctx) {
    const q = new URL(req.url).searchParams, mode = q.get("mode") ?? "hello";
    try {
      if (mode === "hello") return new Response("hi " + q.get("id"));
      if (mode === "secret") return new Response(SECRET);
      if (mode === "spin") { const until = Date.now() + +q.get("ms"); let x = 0; while (Date.now() < until) x++; return new Response("spun " + x); }
      if (mode === "forever") { for (;;) {} }
      if (mode === "alloc") {
        let mb = 0;
        try { for (;;) { junk.push(new Uint8Array(16 * 1024 * 1024).fill(1)); mb += 16; if (mb >= +q.get("mb")) break; } }
        catch (e) { return new Response("threw at " + mb + " MB: " + e); }
        return new Response("held " + mb + " MB");
      }
      if (mode === "heap") {
        let n = 0;
        try { for (;;) { junk.push(new Array(1e6).fill({ a: n })); n++; if (n >= +q.get("n")) break; } }
        catch (e) { return new Response("threw at " + n + ": " + e); }
        return new Response("held " + n + "M slots");
      }
      if (mode === "ws") {
        const got = [], t0 = Date.now(), tag = q.get("tag") ?? "";
        const open = async () => { const ws = new WebSocket("wss://chat.example/socket?tag=" + tag);
          await new Promise((ok, no) => { ws.addEventListener("open", ok); ws.addEventListener("error", () => no(new Error("ws error"))); });
          ws.addEventListener("message", (m) => got.push((Date.now() - t0) + "ms:" + m.data)); ws.send("hello from app " + tag); return ws; };
        const ws = await open();
        if (q.get("wait") === "until") ctx.waitUntil(scheduler.wait(+q.get("hold")).then(() => ws.close(1000, "done")));
        else { await scheduler.wait(+q.get("hold")); ws.close(1000, "done"); }
        return Response.json({ opened: true, got });
      }
      if (mode === "wsbeat") { // an outbound WebSocket that says "beat n" every second, so the server sees how long the code lives
        const hold = +q.get("hold"), ws = new WebSocket("wss://chat.example/socket?tag=" + q.get("tag"));
        await new Promise((ok, no) => { ws.addEventListener("open", ok); ws.addEventListener("error", () => no(new Error("ws error"))); });
        const run = (async () => { for (let i = 1; i * 1000 <= hold; i++) { await scheduler.wait(1000); ws.send("beat " + i); } ws.close(1000, "done"); })();
        if (q.get("wait") === "until") { ctx.waitUntil(run); return new Response("returned"); }
        await run; return new Response("ended");
      }
      if (mode === "fetchbeat") { // no socket: one outbound request a second
        for (let i = 1; i * 1000 <= +q.get("hold"); i++) { await scheduler.wait(1000); await fetch("https://chat.example/beat?tag=" + q.get("tag") + "&i=" + i); }
        return new Response("ended");
      }
      return new Response("?", { status: 400 });
    } catch (e) { return new Response("APPCAUGHT " + e, { status: 500 }); }
  },
};
