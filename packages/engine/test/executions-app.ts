/** A Workspace app with Durable functions on the fakes, for the tests of its executions: made live, called, and worked. */
import {
  type AppBuild,
  type BlobStoreResolver,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import { createFakeAppSandbox, type FakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppAccountDeps,
  type AppAccounts,
  type AppPageDeps,
  type AppSpeech,
  type AppVersionDeps,
  type AppVisits,
  appAccess,
  callFromPage,
  createAppAccounts,
  createAppDatabases,
  createAppExecutions,
  createAppFileRefs,
  createAppOutbound,
  createAppWatchers,
  createLocalKeyWrapper,
  decideReachRequest,
  drainOutbox,
  EXECUTION_JOB,
  openAppDatabases,
  type ReachApproval,
  type ReachPieceView,
  setAppsOn,
  standingSandbox,
  submitAppVersion,
} from "../src/index";
import { type Fixture, setup } from "./fixtures";

const { workspaceAppExecutions, workspaceAppExecutionSteps, workspaceAppExecutionWork } = schema;

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/**
 * One for a test file: a process of it lasts, and so does what was built. The fake, or the real service where
 * `scripts/app-sandbox-test.sh` runs the file: one that stops the service itself needs the fake. `npmRegistry`: a
 * stand-in's address, for an app with packages.
 */
export function executionsSandbox(npmRegistry?: string) {
  const url = process.env.APP_SANDBOX_TEST_URL;
  const sandbox = url
    ? (createAppSandbox({ url, npmRegistry }) as FakeAppSandbox)
    : createFakeAppSandbox({ npmRegistry });
  const built = new Map<string, ReturnType<typeof sandbox.build>>();
  const build = (asked: AppBuild) => {
    const key = asked.files.map(({ path, data }) => `${path}\n${Buffer.from(data)}`).join("\n");
    const known = built.get(key) ?? sandbox.build(asked);
    built.set(key, known);
    return known;
  };
  return { ...sandbox, build };
}

/** The apps' side of the test's database: the fake on the one in memory, or the server's own way in on `TEST_DATABASE_URL`. */
async function appDatabasesOf({ db, pglite, pubsub }: Fixture, blobs: () => BlobStoreResolver) {
  if (pglite)
    return createAppDatabases({ db, connections: createFakeAppConnections(pglite), login: null, blobs, pubsub });
  const [here] = rowsOf<{ name: string }>(await db.execute(sql`select current_database() as name`));
  const url = new URL(process.env.TEST_DATABASE_URL as string);
  url.pathname = `/${here?.name}`;
  const masterSecret = "a stand-in for the server's key, thirty-two or more";
  return openAppDatabases({ db, masterSecret, url: url.href, size: 10, blobs, pubsub });
}

/** What stands for the services outside, where one of these apps calls some. */
export type Outside = Pick<Parameters<typeof createAppOutbound>[0], "request" | "resolve" | "reach" | "ca">;
/** What an app's Visits are made with beside the database. */
export interface AppVisitParts {
  accounts: AppAccounts;
  blobs: BlobStoreResolver;
  appDatabases: ReturnType<typeof createAppDatabases>;
}
export type ExecutionsApp = Awaited<ReturnType<typeof executionsApp>>;

/** `files`: its first Version, live. Its tools `start` and `notes` are what `start` and `notes` here call. */
export async function executionsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  files: Record<string, string>,
  outside?: Outside,
  blobsOf: (f: Fixture) => BlobStoreResolver = () => singleStoreResolver(createMemoryBlobStore()),
  /** What a person says of what it asks for before it goes live. Null: nobody has decided yet. */
  approves: ((f: Fixture, pieces: ReachPieceView[]) => ReachApproval[] | Promise<ReachApproval[]>) | null = (
    f,
    pieces,
  ) => pieces.map(({ id, kind }) => ({ id, ...(kind === "agent" && { agent: { id: f.agent.id, level: "look" } }) })),
  speech?: AppSpeech,
  /** Of the workspace beside the app: how its agent answers, what tools it has. */
  workspace?: Parameters<typeof setup>[0],
  /** What opens browsers for it, on some computer of the workspace's. */
  visitsOf?: (f: Fixture, now: () => Date, more: AppVisitParts) => AppVisits,
) {
  setAppsOn(true);
  const f = await setup(workspace);
  // As a server hands it on.
  const appSandbox = standingSandbox(f.db, sandbox);
  let now = new Date();
  const blobs = blobsOf(f);
  const databases = await appDatabasesOf(f, () => blobs);
  await databases.start();
  const keyWrapper = createLocalKeyWrapper("the secret of a test's server, thirty-two or more");
  const accounts = createAppAccounts({ db: f.db, keyWrappers: [keyWrapper] });
  const webhooks = { db: f.db, publicUrl: "https://chat.example.com", secret: "a stand-in for the server's secret" };
  const rateLimiter = createMemoryRateLimiter();
  const outbound =
    outside && createAppOutbound({ db: f.db, rateLimiter, accounts, meter: appSandbox.meter, ...outside });
  const visits = visitsOf?.(f, () => now, { accounts, blobs, appDatabases: databases }) ?? null;
  const executions = createAppExecutions({
    db: f.db,
    blobs,
    webhooks,
    appSandbox,
    appDatabases: databases,
    outbound,
    accounts,
    places: { db: f.db, blobs, rateLimiter, search: f.search, gateway: f.gateway },
    speech,
    visits,
    now: () => now,
  });
  const watchers = createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" });
  const fileRefs = createAppFileRefs({ masterSecret: "a stand-in for the server's key", now: () => now });
  const deps: AppPageDeps & AppVersionDeps & AppAccountDeps & { appVisits: AppVisits | null } = {
    db: f.db,
    blobs,
    appSandbox,
    appDatabases: databases,
    executions: executions.deps,
    places: executions.deps.places,
    speech,
    appVisits: visits,
    accounts,
    webhooks,
    keyWrapper,
    keyWrappers: [keyWrapper],
    outbound,
    rateLimiter,
    watchers,
    fileRefs,
  };
  const [made] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "long-work", name: "Long work", ownerUserId: f.owner.id })
    .returning();
  const app = { id: made?.id as string, orgId: f.org.id };
  const asking = { orgId: f.org.id, userId: f.owner.id, app: "long-work" };
  const submit = async (files: Record<string, string>, base: number | null) =>
    submitAppVersion(deps, {
      orgId: f.org.id,
      appId: app.id,
      base,
      files: source(files),
      message: "Another",
      by: { userId: f.owner.id },
    });
  const kept = await submit(files, null);
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  // What it asks for before it goes live, a person gives.
  if (!kept.live && approves) {
    const { request } = await appAccess(f.db, asking);
    if (!request) throw new Error("it waits for nothing that can be asked");
    await decideReachRequest(deps, { ...asking, request: request.id }, await approves(f, request.pieces));
  }

  // biome-ignore lint/suspicious/noExplicitAny: what an app's own tool answers.
  const call = async (tool: string, input: unknown = {}, userId = f.owner.id): Promise<any> => {
    const answer = await callFromPage(deps, { ...asking, userId }, { tool, input, watch: false });
    if (!answer.ok) throw Object.assign(new Error(JSON.stringify(answer.error)), { failure: answer.error });
    return answer.value;
  };
  const work = () => drainOutbox(f.db, { [EXECUTION_JOB]: executions.run }, { now });
  const row = async (id: string) => {
    const [found] = await f.db.select().from(workspaceAppExecutions).where(eq(workspaceAppExecutions.id, id));
    if (!found) throw new Error("no such execution");
    return { ...found, result: found.result && JSON.parse(found.result) };
  };
  return {
    ...{ f, app, asking, deps, appSandbox, executions, databases, call, submit, work, row },
    now: () => now,
    later(ms: number) {
      now = new Date(now.getTime() + ms);
    },
    start: async (name: string, input: unknown = {}, options?: object): Promise<string> =>
      (await call("start", { name, input, options })).id,
    notes: (): Promise<string[]> => call("notes"),
    /** Everything there is to do now, as the workers would do it. */
    async settle() {
      for (let i = 0; i < 50; i++) {
        await executions.tick();
        if ((await work()) === 0) return;
      }
      throw new Error("it never came to rest");
    },
    states: (ids: string[]) => Promise.all(ids.map(async (id) => (await row(id)).state)),
    stepRows: (id: string) =>
      f.db
        .select()
        .from(workspaceAppExecutionSteps)
        .where(eq(workspaceAppExecutionSteps.executionId, id))
        .orderBy(workspaceAppExecutionSteps.createdAt, workspaceAppExecutionSteps.id),
    /** A Step of it runs now, in the app's process. */
    async running(id: string) {
      for (let i = 0; i < 500; i++) {
        const taken = and(
          eq(workspaceAppExecutionWork.executionId, id),
          sql`${workspaceAppExecutionWork.claim} is not null and ${workspaceAppExecutionWork.stepId} is not null`,
        );
        if ((await f.db.$count(workspaceAppExecutionWork, taken)) > 0) return void (await Bun.sleep(100));
        await Bun.sleep(10);
      }
      throw new Error("no Step of it came to run");
    },
    async close() {
      await outbound?.settled();
      setAppsOn(false);
      watchers.close();
      await databases.close();
      await f.close();
    },
  };
}

/** What every one of these apps is written with. Its functions go after it, and then `app(functions)`. */
export const PRELUDE = `import { AppError, defineApp, durable, mutation, query, z } from "@agenteschat/app";
type Any = any;
const any = z.any();
const of = (ctx: Any, name: string): Any => ctx.durable[name];
const note = (ctx: Any, what: string) => ctx.sql.exec("insert into notes (what) values ($1)", what);
const isNoted = async (ctx: Any, what: string) =>
  (await ctx.sql.exec("select 1 from notes where what = $1", what)).rows.length > 0;
const named = z.object({ name: z.string(), id: z.string() });
const tools = {
  start: mutation({ description: "Starts one", input: z.object({ name: z.string(), input: any, options: any.optional() }) },
    (ctx, { name, input, options }) => of(ctx, name).start(input, options ?? {})),
  send: mutation({ description: "Sends an event", input: named.extend({ event: z.string() }) },
    (ctx, { name, id, event }) => of(ctx, name).send({ id }, event)),
  retry: mutation({ description: "Tries one again", input: named }, (ctx, { name, id }) => of(ctx, name).retry(id)),
  cancel: mutation({ description: "Cancels one", input: named }, (ctx, { name, id }) => of(ctx, name).cancel(id)),
  peek: query({ description: "One of them", input: named }, (ctx, { name, id }) => of(ctx, name).get(id)),
  note: mutation({ description: "Writes a note", input: z.object({ what: z.string() }) }, (ctx, { what }) => note(ctx, what)),
  notes: query({ description: "What was written", input: z.object({}) },
    async (ctx) => (await ctx.sql.exec("select what from notes order by id")).rows.map(({ what }: Any) => what)),
};
const app = (functions: Any) =>
  defineApp({ name: "Long work", description: "Work that lasts", language: "en", tools, durable: functions });
`;
export const TABLES = {
  "migrations/0001_notes.sql":
    "create table notes (id bigint generated always as identity primary key, what text not null);",
};
