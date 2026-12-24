/** A Workspace app with schedules on the fakes, for their tests: its clock is the test's, and it is worked as the server would. */
import { eq, schema } from "@agenteschat/db";
import {
  APP_HALTED_JOB,
  type AppScheduleDeps,
  appChanged,
  createAppSchedules,
  drainOutbox,
  EXECUTION_JOB,
  FIRING_JOB,
  tellOfHaltedNow,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { type ExecutionsApp, executionsApp, type executionsSandbox, MINUTE, PRELUDE, TABLES } from "./executions-app";

const { workspaceAppSchedules: schedules, workspaceAppScheduleFirings: firings } = schema;

export type SchedulesApp = Awaited<ReturnType<typeof schedulesApp>>;
export const SECOND = 1000;

/** `at`: the moment its Version goes live at. */
export async function schedulesApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  index: string,
  more: { at?: string; deps?: Partial<AppScheduleDeps>; files?: Record<string, string> } = {},
) {
  const a: ExecutionsApp = await executionsApp(sandbox, { "index.ts": index, ...TABLES, ...more.files });
  const deps = {
    ...a.deps,
    appSandbox: sandbox,
    appDatabases: a.databases,
    now: a.now,
    ...more.deps,
  } as AppScheduleDeps;
  const its = createAppSchedules(deps);
  const inbox = { db: a.f.db, pubsub: a.f.pubsub, now: a.now, appSchedules: its };
  const of = (payload: Record<string, unknown>, orgId: string | null) => ({
    id: String(payload.appId),
    orgId: String(orgId),
  });
  const jobs = {
    [EXECUTION_JOB]: a.executions.run,
    [FIRING_JOB]: its.run,
    [APP_HALTED_JOB]: ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
      tellOfHaltedNow(inbox, of(payload, orgId), payload),
    [APP_CHANGED_JOB]: ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
      appChanged(inbox, of(payload, orgId), { state: payload.state === true }),
  };
  /** Whatever is in the outbox is due, also what was put there by the server's own clock. */
  const work = () => drainOutbox(a.f.db, jobs, { now: new Date(Math.max(Date.now(), a.now().getTime())) });
  /** What there is to do now, as the workers would do it. */
  const settle = async () => {
    for (let i = 0; i < 60; i++) {
      await a.executions.tick();
      await its.tick();
      if ((await work()) === 0) return;
    }
    throw new Error("it never came to rest");
  };
  const until = async (at: string | Date) => a.later(new Date(at).getTime() - a.now().getTime());
  const s = {
    ...a,
    ...{ deps, its, settle, until, work },
    /** The server's clock goes on, looked at every `every`: a tick is a second at work, and as good as any here. */
    async run(ms: number, every = 10 * SECOND) {
      for (let gone = 0; gone < ms; gone += every) {
        a.later(Math.min(every, ms - gone));
        await settle();
      }
    },
    async row(name = "every") {
      const [found] = await a.f.db.select().from(schedules).where(eq(schedules.name, name));
      if (!found) throw new Error("no such schedule");
      return found;
    },
    firings: (name?: string) =>
      a.f.db
        .select({ firing: firings })
        .from(firings)
        .innerJoin(schedules, eq(schedules.id, firings.scheduleId))
        .where(name === undefined ? undefined : eq(schedules.name, name))
        .orderBy(firings.id)
        .then((rows) => rows.map(({ firing }) => firing)),
    /** As if its Version had gone live at `at`, every slot fired for right as it comes. */
    async from(at: string, offsetMs = 0) {
      await a.f.db.update(schedules).set({ timing: null, nextAt: null, dueAt: null, offsetMs });
      until(at);
      await s.settled();
    },
    async settled() {
      const [version] = await a.f.db.select().from(schema.workspaceAppVersions).limit(1);
      if (!version) throw new Error("it has no Version");
      const { settleSchedules } = await import("../src/workspace-apps/schedules/state");
      await a.f.db.transaction((tx) => settleSchedules(tx, version as never, a.now()));
    },
  };
  await s.from(more.at ?? "2026-06-01T12:00:30Z");
  return s;
}

/** The slots a schedule's handler was given, as it wrote them down. */
export const given = async (s: SchedulesApp) =>
  (await s.notes()).filter((what) => what.startsWith("{")).map((what) => JSON.parse(what));

/** An app whose schedules are `schedules`, an object as its source writes it, beside whatever else it declares. */
export const declares = (schedules: string, functions = "{}") =>
  `${PRELUDE.replace("{ AppError,", "{ AppError, schedule,").replace(
    "durable: functions }",
    `durable: functions, schedules: ${schedules} } as Any`,
  )}
/** Writes its slot down, or does as a note says that the test left. */
async function work(ctx: Any, firing: Any) {
  if (await isNoted(ctx, "fail")) throw new AppError("closed", "It is closed");
  if (await isNoted(ctx, "sleep")) return void (await of(ctx, "sleeps").start({}, { key: firing.slot }));
  if (await isNoted(ctx, "start")) return void (await of(ctx, "asks").start({}, { key: firing.slot }));
  await note(ctx, JSON.stringify({ via: ctx.caller.via, ...firing }));
}
const functions = ${functions};
export default app(functions);
`;
export { MINUTE };
