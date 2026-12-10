export default {
  async fetch(req) {
    const q = new URL(req.url).searchParams;
    if (q.get("mode") === "hello") return new Response("hi");
    const got = [], t0 = Date.now();
    try {
      const ws = new WebSocket("wss://chat.example/socket?device=1");
      await new Promise((ok, no) => { ws.addEventListener("open", ok); ws.addEventListener("error", (e) => no(new Error("ws error " + (e.message || "")))); ws.addEventListener("close", (e) => no(new Error("closed " + e.code))); });
      ws.addEventListener("message", (m) => got.push((Date.now() - t0) + "ms:" + m.data));
      ws.send("hello from app");
      await scheduler.wait(+q.get("hold"));
      ws.close(1000, "done");
      return Response.json({ opened: true, got });
    } catch (e) { return Response.json({ opened: false, error: String(e), got }); }
  },
};
