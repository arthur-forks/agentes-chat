// The app's side: a WhatsApp Web client (zapo-js) held by one long call, the Listener, inside the confined process.
// It reaches the world only through the process's one outbound socket: WhatsApp's hosts, the state store
// (`store.internal`) and a control channel to the server's side (`platform.internal`), which carries what a person
// asks for (connect, send, unlink) and what the app reports back.
import "./shim";
import { createStore, WaClient } from "zapo-js";
import { enc, dec } from "./codec";
import { remoteBackend, storeStats } from "./store";
import { wire } from "./wa";

export default {
  async fetch(req: Request) {
    const u = new URL(req.url);
    if (u.pathname === "/hello") return new Response("hi");
    if (u.pathname !== "/listener") return new Response("no such call", { status: 404 });
    const ctl = new WebSocket("ws://platform.internal/listener");
    await new Promise((ok, no) => { ctl.addEventListener("open", ok); ctl.addEventListener("error", () => no(new Error("no control channel"))); });
    const report = (name: string, data: object = {}) => { try { ctl.send(JSON.stringify({ t: "event", name, data: enc(data) })); } catch { /* the channel is gone */ } };
    const ended = new Promise<string>((ok) => { ctl.addEventListener("close", (e) => ok("control channel closed, code " + e.code)); });
    try {
      const methods = (await (await fetch("http://store.internal/methods")).json()) as Record<string, string[]>;
      const domains = Object.keys(methods);
      const store = createStore({ backends: { remote: remoteBackend(methods) as never }, providers: { ...Object.fromEntries(domains.map((d) => [d, "remote"])), messages: "none", threads: "none", contacts: "none" } as never });
      const commands = await wire({ store, report, WaClient });
      ctl.addEventListener("message", async (e) => {
        const m = JSON.parse(String(e.data)) as { t: string; id: number; name: string; args: unknown };
        if (m.t !== "cmd") return;
        try {
          if (m.name === "stats") { ctl.send(JSON.stringify({ t: "res", id: m.id, ok: true, value: enc({ store: storeStats, ...(await commands.stats()) }) })); return; }
          const f = (commands as Record<string, (a: any) => Promise<unknown>>)[m.name];
          if (!f) throw new Error("no such command " + m.name);
          ctl.send(JSON.stringify({ t: "res", id: m.id, ok: true, value: enc(await f(dec(m.args))) }));
        } catch (err: any) { ctl.send(JSON.stringify({ t: "res", id: m.id, ok: false, error: String(err?.stack ?? err).slice(0, 600) })); }
      });
    } catch (err: any) { report("gap", { text: "the Listener failed to start: " + String(err?.stack ?? err).slice(0, 900) }); return new Response("failed to start: " + String(err?.stack ?? err).slice(0, 900), { status: 500 }); }
    return new Response(await ended);
  },
};
