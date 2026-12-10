import APP from "app-src";
import BUNDLE from "bundle-src";
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === "/ping") return new Response("pong");
    const q = u.searchParams, id = q.get("id"), out = q.get("out");
    const limits = q.get("cpu") || q.get("sub") ? { ...(q.get("cpu") ? { cpuMs: +q.get("cpu") } : {}), ...(q.get("sub") ? { subRequests: +q.get("sub") } : {}) } : undefined;
    try {
      const w = env.LOADER.get(id, async () => ({
        compatibilityDate: "2026-11-01",
        mainModule: "app.js",
        modules: { "app.js": q.get("src") === "bundle" ? BUNDLE : APP },
        ...(out === "null" ? { globalOutbound: null } : out === "egress" ? { globalOutbound: env.EGRESS } : {}),
        ...(limits ? { limits } : {}),
      }));
      return await w.getEntrypoint().fetch(req);
    } catch (e) { return new Response("HOSTCAUGHT " + (e && e.stack || e), { status: 500 }); }
  },
};
