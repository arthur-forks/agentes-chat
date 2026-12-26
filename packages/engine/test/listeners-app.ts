/**
 * A Workspace app with Listeners on the fakes, for their tests: its clock is the test's, and what the servers would do each
 * second is done when a test says so.
 */
import { createAppSandbox } from "@agenteschat/adapters";
import { and, asc, eq, schema } from "@agenteschat/db";
import {
  APP_HALTED_JOB,
  type AppListenerDeps,
  type AppListenerDoor,
  type AppListeners,
  appChanged,
  createAppListenerDoor,
  createAppListeners,
  drainOutbox,
  tellOfHaltedNow,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import {
  type ExecutionsApp,
  executionsApp,
  type executionsSandbox,
  type Outside,
  PRELUDE,
  TABLES,
} from "./executions-app";

const { workspaceAppListeners: listeners, workspaceAppListenerEndings: endings } = schema;

export const SECOND = 1000;
export type ListenersApp = Awaited<ReturnType<typeof listenersApp>>;

/** One server process: its copies, and the door every call of an app's that it runs goes by. */
export interface Server {
  its: AppListeners;
  door: AppListenerDoor;
  /** A second of its work. */
  tick(): Promise<void>;
}

export async function listenersApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  index: string,
  more: {
    files?: Record<string, string>;
    /** In place of `TABLES`. */
    tables?: Record<string, string>;
    approves?: Parameters<typeof executionsApp>[4];
    deps?: Partial<AppListenerDeps>;
    outside?: Outside;
    blobsOf?: Parameters<typeof executionsApp>[3];
    workspace?: Parameters<typeof executionsApp>[6];
    visitsOf?: Parameters<typeof executionsApp>[7];
  } = {},
) {
  const files = { "index.ts": index, ...(more.tables ?? TABLES), ...more.files };
  const a: ExecutionsApp = await executionsApp(
    sandbox,
    files,
    more.outside,
    more.blobsOf,
    more.approves,
    undefined,
    more.workspace,
    more.visitsOf,
  );
  const { db, pubsub } = a.f;
  // Its Version went live by the database's own clock, which goes on by itself.
  a.later(60 * SECOND);
  const servers: Server[] = [];
  // On the real service a second one is every other server's.
  const url = process.env.APP_SANDBOX_OTHER_URL;
  const other = url ? createAppSandbox({ url }) : undefined;
  /** Another server that shares the database, with an App sandbox of its own where one is given. */
  const server = (theirs: Partial<AppListenerDeps> = {}): Server => {
    const door = createAppListenerDoor({ db, pubsub, now: a.now });
    const deps = {
      ...a.deps,
      executions: { ...a.executions.deps, listeners: door },
      appDatabases: a.databases,
      listeners: door,
      now: a.now,
      ...(other && servers.length > 0 ? { appSandbox: other } : {}),
      ...more.deps,
      ...theirs,
    } as AppListenerDeps;
    const its = createAppListeners(deps);
    const one = {
      its,
      door,
      async tick() {
        await its.renew();
        await its.tick();
      },
    };
    servers.push(one);
    return one;
  };
  const first = server();
  a.executions.deps.listeners = first.door;
  const inbox = { db, pubsub, now: a.now };
  const of = (payload: Record<string, unknown>, orgId: string | null) => ({
    id: String(payload.appId),
    orgId: String(orgId),
  });
  type Job = { payload: Record<string, unknown>; orgId: string | null };
  const jobs = {
    [APP_HALTED_JOB]: ({ payload, orgId }: Job) => tellOfHaltedNow(inbox, of(payload, orgId), payload),
    [APP_CHANGED_JOB]: ({ payload, orgId }: Job) =>
      appChanged(inbox, of(payload, orgId), { state: payload.state === true }),
  };
  const until = async (what: () => Promise<boolean> | boolean, wanted = "it") => {
    for (let i = 0; i < 600; i++) {
      if (await what()) return;
      await Bun.sleep(20);
    }
    throw new Error(`${wanted} never came`);
  };
  /** Whether its Listeners are `line`, which says when it is up. Other code may never say a thing. */
  const isLine = /listener\([^)]*, line\)/.test(index);
  const row = async (key = "", name?: string) => {
    const [found] = await db
      .select()
      .from(listeners)
      .where(and(eq(listeners.key, key), name ? eq(listeners.name, name) : undefined));
    if (!found) throw new Error(`no key ${name} ${key}`);
    return found;
  };
  const numbers = async () => {
    const versions = await db.select({ number: schema.workspaceAppVersions.number }).from(schema.workspaceAppVersions);
    return { newest: Math.max(...versions.map(({ number }) => number)) };
  };
  const l = {
    ...a,
    ...{ server, first, until, row, listeners: first.its },
    tick: first.tick,
    work: () => drainOutbox(db, jobs, { now: new Date(Math.max(Date.now(), a.now().getTime()) + 5 * SECOND) }),
    /** The clock goes on by `ms`, and the first server looks. */
    async after(ms: number) {
      a.later(ms);
      await first.tick();
    },
    rows: () => db.select().from(listeners).orderBy(asc(listeners.name), asc(listeners.key)),
    /** Its code runs, and `line` has said so: from then on it takes messages, which on a busy computer is a moment later. */
    up: (key = "", name?: string) =>
      until(async () => {
        const { upAt, status } = await row(key, name);
        return upAt !== null && (!isLine || status !== null);
      }, `a copy of ${key}`),
    /** Nobody runs a copy of it. */
    down: (key = "", name?: string) => until(async () => (await row(key, name)).holder === null, `the end of ${key}`),
    endings: async (key = "", name?: string) =>
      db
        .select()
        .from(endings)
        .where(eq(endings.listenerId, (await row(key, name)).id))
        .orderBy(asc(endings.id)),
    ends: async (key = "", name?: string) => (await l.endings(key, name)).map(({ reason }) => reason),
    /** What each copy wrote as it started: `[key, reason, attempt]`. */
    starts: async (): Promise<[string, string, number][]> =>
      (await a.notes()).filter((what) => what.startsWith("[")).map((what) => JSON.parse(what)),
    /** Its next Version, live unless it waits for somebody. */
    async version(index: string, files: Record<string, string> = {}) {
      const { newest } = await numbers();
      const kept = await a.submit({ "index.ts": index, ...TABLES, ...more.files, ...files }, newest);
      if (!kept.ok) throw new Error(JSON.stringify(kept));
      return kept;
    },
    async close() {
      for (const { its } of servers) its.vanish();
      await other?.close();
      await a.close();
    },
  };
  return l;
}

/** An app whose Listeners are `listeners`, an object as its source writes it, beside whatever else it declares. */
export const listens = (listeners: string, more = "") =>
  `${PRELUDE.replace("{ AppError,", "{ AppError, listener,")
    .replace(
      "const app =",
      `const keyed = z.object({ name: z.string().default("line"), key: z.string().optional() });
const listening = (ctx: Any, name: string): Any => ctx.listeners[name];
Object.assign(tools, {
  up: mutation({ description: "Starts a key", input: keyed }, (ctx, { name, key }) => listening(ctx, name).start(key)),
  down: mutation({ description: "Stops a key", input: keyed }, (ctx, { name, key }) => listening(ctx, name).stop(key)),
  mend: mutation({ description: "Takes a note back", input: z.object({ what: z.string() }) },
    (ctx, { what }) => ctx.sql.exec("delete from notes where what = $1", what)),
  tell: mutation({ description: "Sends a message", input: keyed.extend({ message: any }) },
    async (ctx, { name, key, message }) => {
      const send = listening(ctx, name).send;
      return key === undefined ? send(message) : send(key, message);
    }),
});
const app =`,
    )
    .replace("durable: functions }", `durable: functions, listeners: ${listeners} } as Any`)}
/** Resolves once the copy is told to end. */
const told = (run: Any) =>
  new Promise<void>((done) => (run.signal.aborted ? done() : run.signal.addEventListener("abort", () => done())));
/** Says how it started, and lasts until it is told, or does as a note says that the test left for its key. */
async function line(ctx: Any, run: Any) {
  await note(ctx, JSON.stringify([run.key, run.reason, run.attempt]));
  const over = Promise.withResolvers<void>();
  run.onMessage(async (message: Any) => {
    if (message === "stop") return void run.stop("It was told to");
    if (message?.stop) return void run.stop(message.stop);
    if (message === "end") return over.resolve();
    if (message === "fail") throw new AppError("no", "Not now");
    if (message === "note") return note(ctx, "a message of " + run.key);
    if (message === "slow") await new Promise((done) => setTimeout(done, 500));
    return { key: run.key, message };
  });
  run.status("up " + run.key);
  if (await isNoted(ctx, "throw " + run.key)) throw new AppError("closed", "The line is closed");
  if (await isNoted(ctx, "return " + run.key)) return;
  await Promise.race([told(run), over.promise]);
  if (await isNoted(ctx, "linger " + run.key)) await new Promise((done) => setTimeout(done, 1000));
  if (run.signal.aborted) await note(ctx, "told " + run.key + " " + run.signal.reason);
}
const functions: Any = {};
${more}
export default app(functions);
`;
