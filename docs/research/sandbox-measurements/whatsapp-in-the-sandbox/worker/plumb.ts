// Plumbing test only: no library, no WhatsApp. Checks what the app's side can do through the stand-in.
import https from "node:https";
export default {
  async fetch(req: Request) {
    const u = new URL(req.url);
    if (u.pathname === "/hello") return new Response("hi");
    if (u.pathname !== "/listener") return new Response("?", { status: 404 });
    const out: string[] = []; const T = u.searchParams.get("t")!;
    const ctl = new WebSocket("ws://platform.internal/listener"); await new Promise((ok, no) => { ctl.addEventListener("open", ok); ctl.addEventListener("error", no); });
    out.push("control channel open");
    out.push("fetch approved: " + await fetch(`http://${T}/echo`, { method: "POST", body: "abc" }).then(async (r) => r.status + " " + await r.text(), (e) => "threw " + e));
    out.push("fetch not approved: " + await fetch("https://example.org/").then(async (r) => r.status + " " + (await r.text()).slice(0, 60), (e) => "threw " + e));
    out.push("fetch metadata address: " + await fetch("https://169.254.169.254/").then(async (r) => r.status + " " + (await r.text()).slice(0, 60), (e) => "threw " + e));
    out.push("node:https request: " + await new Promise<string>((ok) => { try { const r = https.request(`https://example.org/x`, { method: "GET" }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => ok(res.statusCode + " " + b.slice(0, 60))); }); r.on("error", (e) => ok("error " + e)); r.end(); } catch (e) { ok("threw " + e); } }));
    out.push("websocket approved: " + await new Promise<string>((ok) => { const w = new WebSocket(`ws://${T}/ws`); w.binaryType = "arraybuffer"; const got: string[] = []; w.addEventListener("open", () => { w.send("text frame"); w.send(new Uint8Array([1, 2, 3, 4]).buffer); }); w.addEventListener("message", (e) => { got.push(typeof e.data === "string" ? e.data : `binary ${(e.data as ArrayBuffer).byteLength}`); if (got.length === 2) { w.close(1000); ok(got.join(" | ")); } }); w.addEventListener("error", () => ok("error")); w.addEventListener("close", (e) => ok("closed " + e.code)); setTimeout(() => ok("timeout, got " + got.join("|")), 4000); }));
    out.push("websocket not approved: " + await new Promise<string>((ok) => { const w = new WebSocket("wss://example.org/ws"); w.addEventListener("open", () => ok("OPENED")); w.addEventListener("error", (e: any) => ok("error " + (e.message ?? ""))); w.addEventListener("close", (e) => ok("closed " + e.code)); setTimeout(() => ok("timeout"), 4000); }));
    out.push("store call: " + await fetch("http://store.internal/rpc", { method: "POST", body: JSON.stringify({ id: "t1", domain: "auth", method: "load", args: [] }) }).then((r) => r.text(), (e) => "threw " + e));
    ctl.send(JSON.stringify({ t: "event", name: "gap", data: { text: "plumbing test done" } }));
    return Response.json(out);
  },
};
