/**
 * Durable executions of a Workspace app's own functions (ADR 0405): started, carried on through restarts, sleeps and
 * waits, and read by the app's code. Off where there is no App sandbox.
 */
import { APP_EXECUTION_MS } from "@agenteschat/adapters";
import { and, eq, inArray, isNull, lt, ne, sql } from "@agenteschat/db";
import type { OutboxJob } from "../../outbox";
import { openOrg } from "../../standing";
import { tellEnds, withExecution } from "./events";
import { appsInLine, feedLine, freePlaces } from "./line";
import { runWork } from "./run";
import {
  type AppExecutionDeps,
  beginTurns,
  endOps,
  executions,
  haltExecution,
  holdApp,
  lockStarts,
  organizations,
  steps,
  watchName,
} from "./state";

export { type AppEvent, sendEvent } from "./events";
export { type AppStart, type AppStarted, type AppStarts, startExecutions } from "./start";
export type { AppExecutionDeps } from "./state";

/** Executions whose time came that one look takes on. What is left comes with the next, a second later. */
const AT_A_LOOK = 200;

export interface AppExecutions {
  /** For what answers an app's code (`AppAskDeps.executions`), and whatever else starts one. */
  readonly deps: AppExecutionDeps;
  /** The outbox's handler of `EXECUTION_JOB`. */
  run(job: OutboxJob): Promise<void>;
  /** Every second: the sleeps, waits and starts whose time came, and the apps' lines that nothing else brings on. */
  tick(): Promise<void>;
  /** Every minute: what a server that ended left halfway, and the executions past their longest life. */
  sweep(): Promise<void>;
}

export function createAppExecutions(deps: AppExecutionDeps): AppExecutions {
  const { db } = deps;
  const clock = () => deps.now?.() ?? new Date();
  const at = (now: Date) => sql`${now.toISOString()}::timestamptz`;
  /** Of a workspace that works: what comes due in any other waits until it does again. */
  const inOpenOrg = and(eq(organizations.id, executions.orgId), openOrg);

  /** Sleeps that are over, and waits nothing came for in time. */
  const endTimes = async (now: Date) => {
    const due = and(eq(steps.state, "open"), sql`${steps.dueAt} <= ${at(now)}`);
    const found = await db
      .selectDistinct({ id: steps.executionId })
      .from(steps)
      .innerJoin(executions, eq(executions.id, steps.executionId))
      .innerJoin(organizations, inOpenOrg)
      .where(and(due, isNull(executions.endedAt), ne(executions.state, "halted")))
      .limit(AT_A_LOOK);
    for (const { id } of found)
      await withExecution(deps, id, async (tx, ex) => {
        // Halted since: nothing of it goes on by itself.
        if (ex.state === "halted") return;
        const over = await tx
          .select({ id: steps.id })
          .from(steps)
          .where(and(eq(steps.executionId, id), due))
          .orderBy(steps.dueAt, steps.createdAt, steps.id);
        await endOps(tx, ex, over, now);
      });
  };

  /** Gives the turns that are free of every function that has some of its executions waiting to begin. */
  const begin = async (now: Date, states: ("sleeping" | "waiting")[]) => {
    const { appId, orgId, name } = executions;
    const waiting = await db
      .selectDistinct({ id: appId, orgId, name })
      .from(executions)
      .innerJoin(organizations, inOpenOrg)
      .where(
        and(
          isNull(executions.beganAt),
          isNull(executions.endedAt),
          inArray(executions.state, states),
          sql`${executions.startsAt} <= ${at(now)}`,
        ),
      );
    for (const { name, ...app } of waiting) {
      const begun = await db.transaction(async (tx) => {
        const held = await holdApp(tx, app);
        if (!held || held.pause) return 0;
        await lockStarts(tx, app.id);
        return beginTurns(tx, app, name, now);
      });
      if (begun === 0) continue;
      deps.appDatabases?.changed(app, [watchName(name)]);
      await feedLine(deps, app);
    }
  };

  const haltOld = async (now: Date) => {
    const before = new Date(now.getTime() - APP_EXECUTION_MS);
    const old = await db
      .select({ id: executions.id })
      .from(executions)
      .innerJoin(organizations, inOpenOrg)
      .where(and(isNull(executions.endedAt), ne(executions.state, "halted"), lt(executions.startsAt, before)))
      .limit(AT_A_LOOK);
    for (const { id } of old)
      await withExecution(deps, id, async (tx, ex) => {
        if (ex.state !== "halted") await haltExecution(tx, ex, { why: "too_old" });
      });
  };

  return {
    deps,
    run: (job) => runWork(deps, job),
    async tick() {
      const now = clock();
      await endTimes(now);
      await begin(now, ["sleeping"]);
      for (const app of await appsInLine(deps, now)) await feedLine(deps, app);
    },
    async sweep() {
      const now = clock();
      await freePlaces(deps, now);
      await tellEnds(deps);
      await haltOld(now);
      await begin(now, ["sleeping", "waiting"]);
    },
  };
}
