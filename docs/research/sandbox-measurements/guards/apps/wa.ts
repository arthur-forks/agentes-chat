import "./wa-fixes";
import { createStore, WaClient } from "zapo-js";
import { serve } from "./work.js";
const kept: any[] = []; let why = "";
const quiet: any = { level: "error", trace() {}, debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };
export default serve({
  // makes n clients and has each dial; the stand-in takes the socket, reads the first bytes and never answers
  async clients(q: Record<string, string>) {
    const n = +(q.n ?? 1);
    for (let i = 0; i < n; i++) {
      const client: any = new WaClient({ store: createStore({ providers: { auth: "memory" } } as never), sessionId: "s" + kept.length, connectTimeoutMs: 600_000 } as never, quiet);
      client.on("error", () => {}); kept.push(client); client.connect().catch((e: any) => { why = String(e?.stack ?? e).slice(0, 400); });
    }
    await new Promise((r) => setTimeout(r, +(q.ms ?? 1500))); return "clients " + kept.length + (why ? " FAILED " + why : "");
  },
  async leave() { const n = kept.length; await Promise.all(kept.splice(0).map((c) => Promise.race([c.disconnect().catch(() => {}), new Promise((r) => setTimeout(r, 1000))]))); return "left " + n; },
});
