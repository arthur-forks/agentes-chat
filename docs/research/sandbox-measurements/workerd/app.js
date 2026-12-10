const junk = [];
export default {
  async fetch(req) {
    const q = new URL(req.url).searchParams, mode = q.get("mode") ?? "hello";
    try {
      if (mode === "hello") return new Response("hi " + q.get("id"));
      if (mode === "spin") { const n = +q.get("n"); let x = 0; for (let i = 0; i < n; i++) x = (x + i) % 7; return new Response("spun " + x); }
      if (mode === "forever") { for (;;) {} }
      if (mode === "fetch") {
        const res = [];
        for (let i = 0; i < +q.get("n"); i++) {
          try { const r = await fetch(q.get("to") + "?i=" + i, { method: "POST", headers: { authorization: "Bearer app-secret", "x-app": "1" }, body: "b" + i }); res.push(r.status + " " + (await r.text()).slice(0, 300)); }
          catch (e) { res.push("ERR " + e); }
        }
        return Response.json(res);
      }
      if (mode === "connect") {
        try { const { connect } = await import("cloudflare:sockets"); const s = connect(q.get("to")); await s.opened; return new Response("connected"); }
        catch (e) { return new Response("ERR " + e); }
      }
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
      if (mode === "globals") return Response.json(Object.getOwnPropertyNames(globalThis).filter((k) => /process|require|Deno|Bun|fs|eval|Function|WebSocket|caches|navigator/i.test(k)));
      return new Response("?", { status: 400 });
    } catch (e) { return new Response("APPCAUGHT " + e, { status: 500 }); }
  },
};
