import "./shim";
import { createStore, WaClient } from "zapo-js";
const show = (e: unknown) => { try { return JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? String(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v))?.slice(0, 260); } catch { return String(e); } };
export default {
  async fetch(req: Request) {
    if (new URL(req.url).searchParams.get("mode") === "hello") return new Response("hi");
    const log: string[] = [];
    try {
      const store = createStore({ providers: { auth: "memory" } });
      log.push("store created");
      const client = new WaClient({ store, sessionId: "default", connectTimeoutMs: 4000 } as never);
      log.push("client created");
      for (const ev of ["auth_qr", "auth_pairing_code", "auth_paired", "connection", "error"]) (client as any).on(ev, (e: unknown) => log.push(`event ${ev}: ${show(e)}`));
      const r = await Promise.race([(client as any).connect().then(() => "connect() resolved", (e: any) => "connect() rejected: " + String(e?.stack || e).slice(0, 500)), new Promise((ok) => setTimeout(() => ok("connect() still pending after 6 s"), 6000))]);
      log.push(r as string);
    } catch (e: any) { log.push("threw: " + String(e?.stack || e).slice(0, 700)); }
    return Response.json(log);
  },
};
