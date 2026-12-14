// Can one call use a WebSocket that another call opened? The Listener's call opens it and keeps it in a global.
let held: WebSocket | null = null; let got: string[] = []; let wake: ((s: string) => void) | null = null;
export default {
  async fetch(req: Request) {
    const u = new URL(req.url);
    if (u.pathname === "/hello") return new Response("hi");
    if (u.pathname === "/listener") {
      const ctl = new WebSocket("ws://platform.internal/listener"); await new Promise((ok) => ctl.addEventListener("open", ok));
      held = new WebSocket(`ws://${u.searchParams.get("t")}/ws`); await new Promise((ok) => held!.addEventListener("open", ok));
      held.addEventListener("message", (e) => got.push(String(e.data)));
      // messages from other calls reach this call through a promise it made itself
      for (;;) { const m = await new Promise<string>((ok) => (wake = ok)); if (m === "stop") break; held.send("via the Listener: " + m); }
      return new Response("ended");
    }
    if (u.pathname === "/use") { try { held!.send("straight from another call"); await new Promise((ok) => setTimeout(ok, 300)); return new Response("send did not throw; the far side echoed: " + JSON.stringify(got)); } catch (e) { return new Response("threw: " + String(e).slice(0, 300)); } }
    if (u.pathname === "/hand") { try { wake?.("hello"); await new Promise((ok) => setTimeout(ok, 300)); return new Response("handed over; the far side echoed: " + JSON.stringify(got)); } catch (e) { return new Response("threw: " + String(e).slice(0, 300)); } }
    return new Response("?", { status: 404 });
  },
};
