/**
 * Durable executions of a Workspace app's own functions (ADR 0405): started, carried on through restarts, sleeps and
 * waits, and read by the app's code. Off where there is no App sandbox.
 */
import { APP_EXECUTION_MS } from "@agenteschat/adapters";
import { and, eq, inArray, isNull, lt, ne, sql } from "@agenteschat/db";
import type { OutboxJob } from "../../outbox";
import type { AppRef } from "../database";
import { actsSql } from "../standing";
import { tellEnds, withExecution } from "./events";
import { appsInLine, feedLine, freePlaces } from "./line";
import { runWork } from "./run";
import { type AppExecutionDeps, endOps, executions, giveTurns, haltExecution, steps, workspaceApps } from "./state";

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
  /** The app may act again after a pause: what waited in its line and for its turns goes on at once. */
  goOn(app: AppRef): Promise<void>;
  /** The code of a Version is lost for good (`checkAppFiles`): what is under way on it stops until a person decides. */
  haltOn(versionId: string): Promise<void>;
  /** Every second: the sleeps, waits and starts whose time came, and the apps' lines that nothing else brings on. */
  tick(): Promise<void>;
  /** Every minute: what a server that ended left halfway, and the executions past their longest life. */
  sweep(): Promise<void>;
}

export function createAppExecutions(deps: AppExecutionDeps): AppExecutions {
  const { db } = deps;
  const clock = () => deps.now?.() ?? new Date();
  const at = (now: Date) => sql`${now.toISOString()}::timestamptz`;
  /** Of an app that acts: what comes due of any other waits until it does again. */
  const ofActing = and(eq(workspaceApps.id, executions.appId), actsSql());

  /** Sleeps that are over, and waits nothing came for in time. */
  const endTimes = async (now: Date) => {
    const due = and(eq(steps.state, "open"), sql`${steps.dueAt} <= ${at(now)}`);
    const found = await db
      .selectDistinct({ id: steps.executionId })
      .from(steps)
      .innerJoin(executions, eq(executions.id, steps.executionId))
      .innerJoin(workspaceApps, ofActing)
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
  const begin = async (now: Date, states: ("sleeping" | "waiting")[], of?: AppRef) => {
    const { appId, orgId, name } = executions;
    const waiting = await db
      .selectDistinct({ id: appId, orgId, name })
      .from(executions)
      .innerJoin(workspaceApps, ofActing)
      .where(
        and(
          isNull(executions.beganAt),
          isNull(executions.endedAt),
          inArray(executions.state, states),
          of && eq(appId, of.id),
          sql`${executions.startsAt} <= ${at(now)}`,
        ),
      );
    for (const { name, ...app } of waiting) {
      if ((await giveTurns(deps, app, name)) > 0) await feedLine(deps, app);
    }
  };

  const halt = async (some: { id: string }[], why: "too_old" | "files_lost") => {
    for (const { id } of some)
      await withExecution(deps, id, async (tx, ex) => {
        if (ex.state !== "halted") await haltExecution(tx, ex, { why });
      });
  };

  const haltOld = async (now: Date) => {
    const before = new Date(now.getTime() - APP_EXECUTION_MS);
    const old = await db
      .select({ id: executions.id })
      .from(executions)
      .innerJoin(workspaceApps, ofActing)
      .where(and(isNull(executions.endedAt), ne(executions.state, "halted"), lt(executions.startsAt, before)))
      .limit(AT_A_LOOK);
    await halt(old, "too_old");
  };

  return {
    deps,
    run: (job) => runWork(deps, job),
    async goOn(app) {
      await begin(clock(), ["sleeping", "waiting"], app);
      await feedLine(deps, app);
    },
    async haltOn(versionId) {
      const onIt = await db
        .select({ id: executions.id })
        .from(executions)
        .where(and(eq(executions.versionId, versionId), isNull(executions.endedAt), ne(executions.state, "halted")));
      await halt(onIt, "files_lost");
    },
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
