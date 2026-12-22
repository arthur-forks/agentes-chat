// Throwaway measuring code: the product's real server, from its own source, with stand-ins for what does not exist yet:
// apps' Durable executions and apps' webhook calls. The stand-ins live in the server's process, use its own connections
// and its own outbox, and are reached over HTTP as the App sandbox would reach the server.
//
// What is a stand-in, and nothing more:
//   - the tables app_executions, app_execution_steps, app_webhook_calls: the simplest that hold what ADR 0405 §10 and
//     ADR 0406 §4 say is kept;
//   - a Step and a webhook's handler: one write to the App database through the apps' pool (with its receipt, for a
//     Step), then a wait of the Step's length. No App sandbox and no app code runs;
//   - how the work is laid on the outbox, which the decisions leave open. SHAPE says which of two:
//       outbox   every execution is a job of the outbox from its start, and so is every kept call from the resume. The
//                claim is told to run at most 10 of an app at once and to let a workspace's apps take turns.
//       line     executions and kept calls wait in their own table, and an app has at most AT_ONCE of them in the outbox.
//                Each that ends puts the next one in.
import { createHmac, timingSafeEqual } from "node:crypto";
import { appCall, appsUrl, open } from "../remedies-2/lib";
import { fn, roleOf } from "../remedies/design";
import { Pool } from "./pool";

const PRODUCT = process.env.PRODUCT_DIR!;
const SHAPE = (process.env.SHAPE ?? "outbox") as "outbox" | "line";
const AT_ONCE = Number(process.env.AT_ONCE ?? 10);
if (Number(process.env.APP_CAP)) (globalThis as any).researchAppCap = Number(process.env.APP_CAP);
const { startServer } = await import(`${PRODUCT}/apps/server/src/start.ts`);
const { sql } = await import(`${PRODUCT}/packages/db/src/index.ts`);
const { enqueue, enqueueBatch } = await import(`${PRODUCT}/packages/engine/src/outbox.ts`);
const rows = (r: any) => (Array.isArray(r) ? r : r.rows) as any[];
const sleep = (t: number) => new Promise((r) => setTimeout(r, t));

const TABLES = `
create table if not exists app_executions (
  id uuid primary key, org_id uuid not null references organizations(id) on delete cascade, app_id text not null,
  version int not null default 1, function text not null, start_key text, title text, input jsonb not null,
  state text not null, steps int not null, step_ms int not null, due_at timestamptz not null default now(),
  created_at timestamptz not null default now(), started_at timestamptz, ended_at timestamptz, result jsonb,
  unique (app_id, function, start_key));
create index if not exists app_executions_line on app_executions (app_id, due_at, id) where state = 'queued';
create index if not exists app_executions_working on app_executions (app_id) where state = 'working';
create index if not exists app_executions_open on app_executions (app_id) where ended_at is null;
create table if not exists app_execution_steps (
  execution_id uuid not null references app_executions(id) on delete cascade, org_id uuid not null, name text not null,
  attempt int not null, started_at timestamptz not null, ended_at timestamptz not null, result jsonb, error text,
  primary key (execution_id, name, attempt));
create table if not exists app_webhook_calls (
  id uuid primary key, org_id uuid not null references organizations(id) on delete cascade, app_id text not null,
  webhook text not null, method text not null, path text not null, query text not null, headers jsonb not null,
  body bytea, bytes int not null, state text not null, received_at timestamptz not null default now(),
  handled_at timestamptz, attempts int not null default 0);
create index if not exists app_webhook_calls_open on app_webhook_calls (app_id, received_at, id) include (bytes) where state in ('kept', 'queued', 'live');
create index if not exists app_webhook_calls_working on app_webhook_calls (app_id) where state = 'queued';
create schema if not exists apprt;
create or replace function apprt.receipt(a text, o text, e text, s text, p int, r jsonb) returns boolean language sql security definer
  set search_path = pg_catalog, pg_temp as $$
  with w as (insert into public.app_step_writes values (a, o, e, s, p, r) on conflict do nothing returning 1) select exists (select 1 from w) $$;
revoke all on function apprt.receipt(text, text, text, text, int, jsonb) from public;
grant execute on function apprt.receipt(text, text, text, text, int, jsonb) to agentes_apps`;

const paused = new Set<string>();
const HOOK_SECRET = "a-made-up-webhook-secret";
const LIMITS = { inFlight: 20_000, keptCalls: 10_000, keptBytes: 256 * 1024 * 1024 };
let pool: Pool;
const poolReady = () => (pool ? Promise.resolve(pool) : new Pool({ size: 10, perApp: 4, retire: 500, order: "gate" }, appsUrl()).start().then((p) => (pool = p)));

/** A write to the App database, with a Step's receipt when there is a Step. */
async function appWrite(app: string, org: string, at: { execution: string; step: string } | null, text: string) {
  const p = await poolReady();
  await p.use(app, async (c) => {
    if (!at) return appCall(c, app, text, "run");
    await c.tx(async (t) => {
      await t.exec("set local statement_timeout = 5000; set local lock_timeout = 2000");
      const n = (await t.q(`select ${fn(app, "run")}($1) as n`, [text]))[0].n;
      await t.q("select apprt.receipt($1, $2, $3, $4, 1, $5::text::jsonb)", [app, org, at.execution, at.step, JSON.stringify({ count: n })]);
    });
  });
}

(globalThis as any).researchHandlers = (engine: any) => {
  const db = () => (globalThis as any).researchDb;
  /** An app's next executions from its line into the outbox, as many as it has room for. One at a time per app. */
  async function feed(tx: any, app: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`app-line:${app}`}, 0))`);
    const next = rows(await tx.execute(sql`with room as (
        select greatest(0, ${AT_ONCE} - (select count(*) from app_executions where app_id = ${app} and state = 'working'))::int as n
      ), next as (
        select id from app_executions where app_id = ${app} and state = 'queued' and due_at <= now()
        order by due_at, id limit (select n from room) for update skip locked
      ) update app_executions e set state = 'working' from next where e.id = next.id returning e.id, e.org_id`));
    if (next.length > 0) await enqueueBatch(tx, next.map((e) => ({ orgId: e.org_id, kind: "app.execution", payload: { appId: app, executionId: e.id }, dedupeKey: `app.execution:${e.id}:0` })));
  }
  async function feedCalls(tx: any, app: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`app-calls:${app}`}, 0))`);
    const next = rows(await tx.execute(sql`with next as (
        select id from app_webhook_calls where app_id = ${app} and state = 'kept' order by received_at, id
        limit greatest(0, ${AT_ONCE} - (select count(*) from app_webhook_calls where app_id = ${app} and state = 'queued')) for update skip locked
      ) update app_webhook_calls c set state = 'queued' from next where c.id = next.id returning c.id, c.org_id`));
    if (next.length > 0) await enqueueBatch(tx, next.map((e) => ({ orgId: e.org_id, kind: "app.webhook", payload: { appId: app, callId: e.id, kept: true }, dedupeKey: `app.webhook:${e.id}` })));
  }
  Object.assign(globalThis as any, { researchFeed: feed, researchFeedCalls: feedCalls });

  engine.handlers["app.execution"] = async (job: any) => {
    const { appId, executionId } = job.payload;
    const [e] = rows(await db().execute(sql`select e.*, (select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'result', s.result)), '[]') from app_execution_steps s where s.execution_id = e.id and s.error is null) as recorded from app_executions e where e.id = ${executionId}`));
    if (!e || e.ended_at) return;
    // The body's pass: it answers every recorded Step from what is kept and stops at the first that is not.
    const recorded = (typeof e.recorded === "string" ? JSON.parse(e.recorded) : e.recorded) as unknown[];
    const step = `step-${recorded.length + 1}`;
    await db().execute(sql`update app_executions set started_at = coalesce(started_at, now()) where id = ${executionId}`);
    const from = new Date();
    await appWrite(appId, e.org_id, { execution: executionId, step }, `insert into msgs (id, chat, body) values ('${executionId}-${step}', 'chat', '${"a message kept by the app, as long as most are. ".repeat(6)}')`);
    await sleep(e.step_ms);
    const last = recorded.length + 1 >= e.steps;
    await db().transaction(async (tx: any) => {
      await tx.execute(sql`insert into app_execution_steps (execution_id, org_id, name, attempt, started_at, ended_at, result) values (${executionId}, ${e.org_id}, ${step}, 1, ${from.toISOString()}::timestamptz, now(), '{"written": 1}')`);
      if (last) {
        await tx.execute(sql`update app_executions set state = 'done', ended_at = now(), result = '{"ok": true}' where id = ${executionId}`);
        if (SHAPE === "line") await feed(tx, appId);
      } else await enqueue(tx, { orgId: e.org_id, kind: "app.execution", payload: { appId, executionId }, dedupeKey: `app.execution:${executionId}:${recorded.length + 1}` });
    });
  };
  engine.handlers["app.webhook"] = async (job: any) => {
    const { appId, callId, kept, } = job.payload;
    const [c] = rows(await db().execute(sql`select * from app_webhook_calls where id = ${callId}`));
    if (!c || c.state === "handled") return;
    if ((c.body as Uint8Array).length !== c.bytes) throw new Error("the body came back another size");
    await appWrite(appId, c.org_id, null, `insert into msgs (id, chat, body) values ('${callId}', 'webhook', 'from a call of ${c.bytes} bytes') on conflict (id) do nothing`);
    await sleep(Number(c.query) || 50);
    await db().transaction(async (tx: any) => {
      await tx.execute(sql`update app_webhook_calls set state = 'handled', handled_at = now(), body = null, attempts = attempts + 1 where id = ${callId}`);
      if (kept && SHAPE === "line") await feedCalls(tx, appId);
    });
  };
};

const research = {
  name: "research-app-load",
  registerRoutes(api: any, ctx: any) {
    (globalThis as any).researchDb = ctx.db;
    const db = ctx.db;
    api.post("/research/setup", async (c: any) => {
      for (const s of [TABLES]) await db.execute(sql.raw(s));
      await poolReady();
      return c.json({ ok: true, grants: roleOf("x") });
    });
    /** `startMany` of ADR 0405: up to 1,000 in one list, one transaction. */
    api.post("/research/start", async (c: any) => {
      const { app, org, list, steps, stepMs } = await c.req.json();
      const t = performance.now();
      const [{ n }] = rows(await db.execute(sql`select count(*)::int as n from app_executions where app_id = ${app} and ended_at is null`));
      const countMs = performance.now() - t;
      if (n + list.length > LIMITS.inFlight) return c.json({ error: "limit_reached" }, 409);
      const made = list.map((x: any) => ({ id: Bun.randomUUIDv7(), key: x.key, input: x.input }));
      await db.transaction(async (tx: any) => {
        const added = rows(await tx.execute(sql`insert into app_executions (id, org_id, app_id, function, start_key, input, state, steps, step_ms)
          select x.id, ${org}::uuid, ${app}, 'keep', x.key, x.input, ${SHAPE === "line" ? "queued" : "working"}, ${steps}::int, ${stepMs}::int
          from jsonb_to_recordset(${JSON.stringify(made)}::text::jsonb) as x(id uuid, key text, input jsonb) on conflict do nothing returning id`));
        if (SHAPE === "outbox") await enqueueBatch(tx, added.map((e: any) => ({ orgId: org, kind: "app.execution", payload: { appId: app, executionId: e.id }, dedupeKey: `app.execution:${e.id}:0` })));
      });
      // Outside the start's own transaction: the line's lock is held for the feeding alone.
      if (SHAPE === "line") await db.transaction((tx: any) => (globalThis as any).researchFeed(tx, app));
      return c.json({ ms: performance.now() - t, countMs, inFlight: n });
    });
    api.post("/research/pause/:app", (c: any) => (paused.add(c.req.param("app")), c.json({})));
    api.post("/research/resume/:app", async (c: any) => {
      const app = c.req.param("app");
      const t = performance.now();
      paused.delete(app);
      if (SHAPE === "line") await db.transaction((tx: any) => (globalThis as any).researchFeedCalls(tx, app));
      else
        await db.transaction(async (tx: any) => {
          const kept = rows(await tx.execute(sql`update app_webhook_calls set state = 'queued' where app_id = ${app} and state = 'kept' returning id, org_id, received_at`));
          kept.sort((a, b) => (a.id < b.id ? -1 : 1));
          const now = Date.now();
          await enqueueBatch(tx, kept.map((e, i) => ({ orgId: e.org_id, kind: "app.webhook", payload: { appId: app, callId: e.id, kept: true }, dedupeKey: `app.webhook:${e.id}`, runAt: new Date(now - kept.length + i) })));
        });
      return c.json({ ms: performance.now() - t });
    });
    /** A call to an App webhook: the signature checked, the limit read, the call kept, then 200. */
    api.post("/webhooks/research/:app/:org", async (c: any) => {
      const app = c.req.param("app");
      const org = c.req.param("org");
      const body = Buffer.from(await c.req.arrayBuffer());
      if (body.length > 8 * 1024 * 1024) return c.json({ error: "too large" }, 413);
      const want = Buffer.from(`sha256=${createHmac("sha256", HOOK_SECRET).update(body).digest("hex")}`);
      const got = Buffer.from(c.req.header("x-hub-signature-256") ?? "");
      if (want.length !== got.length || !timingSafeEqual(want, got)) return c.json({ error: "signature" }, 401);
      const [k] = rows(await db.execute(sql`select count(*)::int as n, coalesce(sum(bytes), 0)::float8 as bytes from app_webhook_calls where app_id = ${app} and state in ('kept', 'queued', 'live')`));
      if (k.n >= LIMITS.keptCalls || k.bytes + body.length > LIMITS.keptBytes) return c.json({ error: "full" }, 503, { "Retry-After": "60" });
      const id = Bun.randomUUIDv7();
      const live = !paused.has(app);
      const headers = JSON.stringify({ "content-type": c.req.header("content-type") ?? "", "user-agent": c.req.header("user-agent") ?? "" });
      const keep = (tx: any) => tx.execute(sql`insert into app_webhook_calls (id, org_id, app_id, webhook, method, path, query, headers, body, bytes, state) values (${id}, ${org}, ${app}, 'meta', 'POST', '/', ${c.req.query("ms") ?? ""}, ${headers}::text::jsonb, ${body}, ${body.length}, ${live ? "live" : "kept"})`);
      if (!live) await keep(db);
      else
        await db.transaction(async (tx: any) => {
          await keep(tx);
          await enqueue(tx, { orgId: org, kind: "app.webhook", payload: { appId: app, callId: id }, dedupeKey: `app.webhook:${id}` });
        });
      return c.json({ ok: true });
    });
  },
};
await startServer({ edition: "selfhost", modules: [research] });
