// A stand-in for the authoring package, only as large as the measurement needs: builders that type an app's
// definition, the Declaration read from it, and the entry a built bundle answers through.
import { openSocket } from "@agenteschat/app/runtime";
export { AppError, PlatformError } from "@agenteschat/app/runtime";
type Std<O> = { "~standard": { types?: { output: O } } };
type Out<S> = S extends Std<infer O> ? O : unknown;
export type Ctx = {
  openSocket: typeof openSocket;
  db: { all<T = Record<string, unknown>>(sql: string, args?: unknown[]): Promise<T[]>; run(sql: string, args?: unknown[]): Promise<{ changes: number }> };
  accounts: Record<string, { fetch: typeof fetch }>;
  listeners: Record<string, { start(key: string): Promise<void>; stop(key: string): Promise<void>; send(key: string, message: unknown): Promise<unknown> }>;
};
export type Run = { key: string; reason: string; attempt: number; signal: AbortSignal; status(text: string): void; stop(reason: string): void };
type Tool<S> = { description?: string; input: S; run: (ctx: Ctx, input: Out<S>) => unknown };
export const query = <S extends Std<unknown>>(t: Tool<S>) => ({ kind: "read" as const, ...t });
export const mutation = <S extends Std<unknown>>(t: Tool<S>) => ({ kind: "change" as const, ...t });
export const listener = (run: (ctx: Ctx, run: Run) => Promise<void>, on?: { onMessage?: (message: unknown) => unknown }) => ({ run, ...on });
export const schedule = (s: { every: string; run: (ctx: Ctx) => unknown }) => s;
export const account = (a: { scope: "app" | "person"; many?: boolean; hosts: string[]; auth: { kind: "secrets"; fields: string[] } | { kind: "held" } }) => a;
export type Definition = {
  name: string; description?: string;
  accounts?: Record<string, ReturnType<typeof account>>;
  hosts?: string[];
  // biome-ignore lint/suspicious/noExplicitAny: each tool keeps its own input type; the record only erases it
  tools?: Record<string, { kind: "read" | "change"; description?: string; input: unknown; run: (ctx: Ctx, input: any) => unknown }>;
  listeners?: Record<string, ReturnType<typeof listener>>;
  schedules?: Record<string, ReturnType<typeof schedule>>;
};
export const defineApp = (def: Definition) => ({ app: true as const, def });

function schemaOf(input: any): unknown {
  const std = input?.["~standard"];
  try {
    if (std?.jsonSchema?.input) return std.jsonSchema.input({ target: "draft-2020-12" });
    if (typeof input?.toJSONSchema === "function") return input.toJSONSchema();
  } catch (e) { return { error: String(e) }; }
  return null;
}
export function declarationOf(app: ReturnType<typeof defineApp>) {
  const d = app.def;
  return {
    protocol: 1, name: d.name, description: d.description ?? "",
    tools: Object.entries(d.tools ?? {}).map(([name, t]) => ({ name, kind: t.kind, description: t.description ?? "", input: schemaOf(t.input) })),
    accounts: Object.entries(d.accounts ?? {}).map(([name, a]) => ({ name, scope: a.scope, many: !!a.many, auth: a.auth.kind, hosts: a.hosts })),
    hosts: d.hosts ?? [],
    listeners: Object.keys(d.listeners ?? {}),
    schedules: Object.entries(d.schedules ?? {}).map(([name, s]) => ({ name, every: s.every })),
  };
}
export function serve(app: ReturnType<typeof defineApp>) {
  // a probe of this measurement answers for itself
  // (it gets the `ctx` a handler would get, as far as this measurement needs one)
  if (typeof (app as any).fetch === "function") { const probe = app as unknown as { fetch(req: Request, ctx: Pick<Ctx, "openSocket">): Promise<Response> }; return { fetch: (req: Request) => probe.fetch(req, { openSocket }) }; }
  return { async fetch(req: Request) {
    const u = new URL(req.url);
    if (u.pathname === "/__declaration") return Response.json(declarationOf(app));
    return new Response("?", { status: 404 });
  } };
}
