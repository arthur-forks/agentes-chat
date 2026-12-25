/** A Workspace app with App webhooks on the fakes, for their tests: called as a service would, and worked. */
import { createHmac } from "node:crypto";
import { eq, schema } from "@agenteschat/db";
import {
  APP_HALTED_JOB,
  APP_HOOKS_PATH,
  APP_NOTICE_JOB,
  type AppWebhookDeps,
  appChanged,
  createAppWebhooks,
  deliverAppNotice,
  drainOutbox,
  EXECUTION_JOB,
  makeWebhookSecret,
  tellOfHaltedNow,
  WEBHOOK_CALL_JOB,
  webhookAddress,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import type { agentAtWork } from "./assignments-app";
import {
  type ExecutionsApp,
  executionsApp,
  type executionsSandbox,
  type Outside,
  PRELUDE,
  TABLES,
} from "./executions-app";

/** A service's call. `query` goes as it is written after the `?`. */
export interface Sent {
  method?: string;
  path?: string;
  query?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array | ReadableStream<Uint8Array>;
  ip?: string;
}
export const sha256Of = (secret: string, body: string | Uint8Array) =>
  createHmac("sha256", secret).update(body).digest("hex");

export type WebhooksApp = Awaited<ReturnType<typeof webhooksApp>>;

/** `source`: the `index.ts` of an app from `declares`, or every file of an app that brings its own tables. */
export async function webhooksApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  source: string | Record<string, string>,
  more: {
    deps?: Partial<AppWebhookDeps>;
    files?: Record<string, string>;
    outside?: Outside;
    /** The agent that works for it, where it gives one work. */
    atWork?: ReturnType<typeof agentAtWork>;
  } = {},
) {
  const files = typeof source === "string" ? { "index.ts": source, ...TABLES, ...more.files } : source;
  const { atWork } = more;
  const a: ExecutionsApp = await executionsApp(
    sandbox,
    files,
    more.outside,
    atWork && ((f) => f.artifactDeps.blobs),
    undefined,
    undefined,
    atWork?.workspace,
  );
  const agent = atWork?.of(a);
  const deps: AppWebhookDeps = { ...a.deps, ...hooksOf(a), now: a.now, ...more.deps };
  const hooks = createAppWebhooks(deps);
  const inbox = { db: a.f.db, pubsub: a.f.pubsub, now: a.now, appWebhooks: hooks, appExecutions: a.executions };
  const of = (payload: Record<string, unknown>, orgId: string | null) => ({
    id: String(payload.appId),
    orgId: String(orgId),
  });
  const jobs = {
    ...agent?.jobs,
    [EXECUTION_JOB]: a.executions.run,
    [WEBHOOK_CALL_JOB]: hooks.run,
    [APP_HALTED_JOB]: ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
      tellOfHaltedNow(inbox, of(payload, orgId), payload),
    [APP_NOTICE_JOB]: ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
      deliverAppNotice(inbox, of(payload, orgId), String(payload.key)),
    [APP_CHANGED_JOB]: ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
      appChanged(inbox, of(payload, orgId), { state: payload.state === true }),
  };
  const addressed = async (webhook: string) =>
    new URL((await webhookAddress(deps, { ...a.asking, webhook })).address).pathname;
  const at = async (address: string, { method = "POST", path = "", query = "", headers = {}, body, ip }: Sent = {}) => {
    const token = address.slice(APP_HOOKS_PATH.length);
    const stream =
      body instanceof ReadableStream ? body : body === undefined ? null : new Blob([body as string]).stream();
    return hooks.receive({
      ...{ token, path, method, headers: new Headers(headers), body: stream },
      ...{ query: new URLSearchParams(query), ip: ip ?? "192.0.2.10" },
    });
  };
  return {
    ...a,
    ...{ deps, hooks, addressed, at, agent },
    /** What its pages are opened and called with. */
    pages: a.deps,
    /** A call to a webhook's address as it is now, that nobody signed but whoever wrote the headers. */
    send: async (webhook: string, sent: Sent = {}) => at(await addressed(webhook), sent),
    secret: async (webhook: string) => (await makeWebhookSecret(deps, { ...a.asking, webhook })).secret,
    rows: (webhook?: string) =>
      a.f.db
        .select()
        .from(schema.workspaceAppWebhookCalls)
        .innerJoin(
          schema.workspaceAppWebhooks,
          eq(schema.workspaceAppWebhooks.id, schema.workspaceAppWebhookCalls.webhookId),
        )
        .where(webhook === undefined ? undefined : eq(schema.workspaceAppWebhooks.name, webhook))
        .orderBy(schema.workspaceAppWebhookCalls.id)
        .then((rows) => rows.map((row) => row.workspace_app_webhook_calls)),
    room: async () => {
      const [room] = await a.f.db.select().from(schema.workspaceAppWebhookRoom);
      const bodies = await a.f.db.$count(schema.workspaceAppWebhookBodies);
      return { calls: room?.calls ?? 0, bytes: room?.bytes ?? 0, bodies };
    },
    /** The outbox alone, with nobody looking for what else is due: how many jobs that was. */
    jobs: () => drainOutbox(a.f.db, jobs, { now: a.now() }),
    /** What there is to do now, as the workers would do it. */
    async settle() {
      for (let i = 0; i < 60; i++) {
        await hooks.settled();
        await a.executions.tick();
        await hooks.tick();
        // The app's clock stands still, and what its agent does is dated by the database's.
        const now = agent ? new Date(Math.max(a.now().getTime(), Date.now() + 1000)) : a.now();
        if ((await drainOutbox(a.f.db, jobs, { now })) === 0) return;
      }
      throw new Error("it never came to rest");
    },
    async close() {
      await hooks.settled();
      await a.close();
    },
  };
}
const hooksOf = (a: ExecutionsApp) => {
  if (!a.deps.webhooks || !a.deps.keyWrappers) throw new Error("the app has no addresses");
  return {
    appSandbox: a.appSandbox,
    appDatabases: a.databases,
    webhooks: a.deps.webhooks,
    keyWrappers: a.deps.keyWrappers,
    accounts: a.deps.accounts as AppWebhookDeps["accounts"],
  };
};

/** An app whose webhooks are `webhooks`, an object as its source writes it, beside whatever else it declares. */
export const declares = (webhooks: string, more = "", functions = "{}") =>
  `${PRELUDE.replace(
    "{ AppError,",
    "{ account, AppError, generated, hmac, none, secret, secrets, standardWebhooks, webhook,",
  ).replace("durable: functions }", `durable: functions, webhooks: ${webhooks}, ${more} } as Any`)}
/** Does as the call's path says. */
async function work(ctx: Any, { path, body }: Any) {
  if (path === "fail" && !(await isNoted(ctx, "open"))) throw new AppError("closed", "It is closed");
  if (path === "sleep") return void (await of(ctx, "sleeps").start({}));
  if (path === "start") return void (await of(ctx, "asks").start({}));
  await note(ctx, path || new TextDecoder().decode(body));
}
const functions = ${functions};
export default app(functions);
`;
