// The builders as they run: plain data, read back by the Declaration. Every form of defineApp ends in the same record.
import { z } from "zod";
export { z };
// biome-ignore lint/suspicious/noExplicitAny: the types are index.d.ts's; this is what stands behind them
type Any = any;
export const query = (options: Any, handler: Any) => ({ tool: "read", ...options, handler });
export const mutation = (options: Any, handler: Any) => ({ tool: "change", ...options, handler });
export const router = (tools: Any) => tools;
export const account = (options: Any) => ({ many: false, ...options });
export const secrets = (fields: Any) => ({ auth: "secrets", fields });
export const secret = (o: Any = {}) => ({ field: "secret", readable: !!o.readable });
export const plain = () => ({ field: "plain" });
export const certificate = () => ({ field: "certificate" });
export const oauth2 = (options: Any) => ({ auth: "oauth2", options, fields: { token: { field: "secret", readable: false } } });
export const held = () => ({ auth: "held", fields: {} });
export const need: Any = Object.fromEntries(["agent", "channel", "person", "browser", "folder", "wiki", "directory"].map((k) => [k, (o: Any) => ({ need: k, ...o })]));
export const durable = (options: Any, body: Any) => ({ durable: true, ...options, body });
export const schedule = (options: Any, handler: Any) => ({ schedule: true, ...options, handler });
export const webhook = (options: Any) => ({ webhook: true, ...options });
export const listener = (options: Any, run: Any) => ({ listener: true, keyed: false, ...options, run });
export const hmac = (o: Any) => ({ signature: "hmac", ...o });
export const standardWebhooks = (o: Any) => ({ signature: "standard-webhooks", ...o });
export const none = () => ({ signature: "none" });
export const generated = () => ({ generated: true });
export const publicWeb = () => ({ publicWeb: true });
export class AppError extends Error { constructor(readonly code: string, message: string) { super(message); } }
export class PlatformError extends Error { code = "failed"; retryable = false; }
export const defineApp = (first: Any, second: Any = {}) => ({ app: true, ...first, ...second });

const schema = (s: Any, io: "input" | "output") => { if (!s) return null; try { return z.toJSONSchema(s, { io }); } catch (e) { return { unrepresentable: String((e as Error).message).split("\n")[0] }; } };
/** What the build records of an app (ADR 0403 §4), with what a declaration file needs beside it: fields, outputs. */
export function declarationOf(app: Any) {
  const tools: Any[] = [];
  const walk = (node: Any, path: string[]) => { for (const [name, t] of Object.entries<Any>(node ?? {})) t.tool ? tools.push({ path: [...path, name], kind: t.tool, description: t.description, input: schema(t.input, "input"), output: schema(t.output, "output") }) : walk(t, [...path, name]); };
  walk(app.tools, []);
  const names = (o: Any, f: (x: Any) => Any) => Object.fromEntries(Object.entries<Any>(o ?? {}).map(([k, v]) => [k, f(v)]));
  return {
    protocol: 1, name: app.name, description: app.description, language: app.language,
    needs: names(app.needs, (n) => n.need),
    accounts: names(app.accounts, (a) => ({ scope: a.scope, many: a.many, hosts: a.hosts, auth: a.auth.auth, fields: a.auth.fields })),
    listeners: names(app.listeners, (l) => ({ keyed: l.keyed })),
    durable: names(app.durable, (d) => ({ input: schema(d.input, "input") })),
    webhooks: names(app.webhooks, (w) => ({ methods: w.methods })), schedules: names(app.schedules, (s) => ({ cron: s.cron, every: s.every })),
    tools,
  };
}
export const serve = (app: Any) => ({ async fetch(req: Request) { return new URL(req.url).pathname === "/__declaration" ? Response.json(declarationOf(app)) : new Response("?", { status: 404 }); } });
