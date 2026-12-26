/**
 * Durable executions of a Workspace app's own functions (ADR 0405): started, carried on through restarts, sleeps and
 * waits, and read by the app's code. Off where there is no App sandbox.
 */
import { APP_EXECUTION_MS } from "@agenteschat/adapters";
import { and, eq, inArray, isNull, lt, ne, sql, type Transaction } from "@agenteschat/db";
import type { OutboxJob } from "../../outbox";
import { outcomeOf } from "../assignments/outcome";
import { assignments, byId, endAssignments } from "../assignments/state";
import type { AppRef } from "../database";
import { actsSql } from "../standing";
import { callBack, wakeComputers } from "./away";
import { endCancelled } from "./cancel";
import { afterwards } from "./decide";
import { tellAnswers, tellEnds, tellHandOffs, withExecution } from "./events";
import { forgetExecutions } from "./forget";
import { cancelForgotten, sweepHalted, tellOfHalted } from "./halted";
import { appsInLine, feedLine, freePlaces } from "./line";
import { createExecutionLogs } from "./logs";
import { runWork } from "./run";
import {
  type AppExecutionDeps,
  type EndedOp,
  endOps,
  executions,
  giveTurns,
  goesOn,
  haltExecution,
  isStopped,
  steps,
  workspaceApps,
} from "./state";

export {
  APP_EXECUTION_ACTS,
  type AppDecision,
  type AppExecutionAct,
  decideExecutions,
} from "./decide";
export { type AppEvent, sendEvent, tellAnswers } from "./events";
export { APP_HALTED_JOB, APP_HALTED_WHY, type AppHaltedOn, type AppHaltedWhy, tellOfHaltedNow } from "./halted";
export type { AppInFlight, AppMoving } from "./moving";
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
  /** Every minute: what a server that ended left halfway, the executions past their longest life, and the Halted. */
  sweep(): Promise<void>;
  /** Every hour: what is too old of the executions that ended. */
  forget(): Promise<void>;
  /** Once all that they logged so far is written down. */
  settled(): Promise<void>;
}

export function createAppExecutions(deps: AppExecutionDeps): AppExecutions {
  const { db } = deps;
  const logs = createExecutionLogs(deps);
  const clock = () => deps.now?.() ?? new Date();
  const at = (now: Date) => sql`${now.toISOString()}::timestamptz`;
  /** Of an app that acts: what comes due of any other waits until it does again. */
  const ofActing = and(eq(workspaceApps.id, executions.appId), actsSql());

  /** Nobody waits for the agent's answer any more. One that came just then is given still. */
  const endWait = async (tx: Transaction, id: string, now: Date) => {
    if ((await endAssignments(tx, byId(id), { state: "stopped", why: "timed_out" }, now)).length > 0) return undefined;
    const [ended] = await tx.select().from(assignments).where(byId(id));
    return ended && outcomeOf(ended);
  };

  /** Sleeps that are over, and waits nothing came for in time. */
  const endTimes = async (now: Date) => {
    const due = and(eq(steps.state, "open"), sql`${steps.dueAt} <= ${at(now)}`);
    const found = await db
      .selectDistinct({ id: steps.executionId })
      .from(steps)
      .innerJoin(executions, eq(executions.id, steps.executionId))
      .innerJoin(workspaceApps, ofActing)
      .where(and(due, goesOn))
      .limit(AT_A_LOOK);
    for (const { id } of found)
      await withExecution(deps, id, async (tx, ex) => {
        // Halted or cancelled since: nothing of it goes on by itself.
        if (isStopped(ex)) return;
        const over = await tx
          .select({ id: steps.id, assignment: steps.waitsForAssignment })
          .from(steps)
          .where(and(eq(steps.executionId, id), due))
          .orderBy(steps.dueAt, steps.createdAt, steps.id);
        const ended: EndedOp[] = [];
        for (const { id, assignment } of over)
          ended.push({ id, value: assignment ? await endWait(tx, assignment, now) : undefined });
        await endOps(tx, ex, ended, now);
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

  const halt = async (some: { id: string; appId: string; orgId: string }[], why: "too_old" | "files_lost") => {
    for (const { id } of some)
      await withExecution(deps, id, async (tx, ex) => {
        // Of a cancelled one only the clean-up is left, and that is lost with the code.
        if (ex.state === "cancelled") await endCancelled(tx, [ex], clock());
        else if (ex.state !== "halted") await haltExecution(tx, ex, { why }, clock());
      });
    for (const [id, orgId] of new Map(some.map((one) => [one.appId, one.orgId])))
      await tellOfHalted(deps, { id, orgId });
  };

  const haltOld = async (now: Date) => {
    const before = new Date(now.getTime() - APP_EXECUTION_MS);
    const old = await db
      .select({ id: executions.id, appId: executions.appId, orgId: executions.orgId })
      .from(executions)
      .innerJoin(workspaceApps, ofActing)
      .where(and(goesOn, lt(executions.startsAt, before)))
      .limit(AT_A_LOOK);
    await halt(old, "too_old");
  };

  return {
    deps,
    run: (job) => runWork(deps, logs, job),
    async goOn(app) {
      await begin(clock(), ["sleeping", "waiting"], app);
      await feedLine(deps, app);
    },
    async haltOn(versionId) {
      const onIt = await db
        .select({ id: executions.id, appId: executions.appId, orgId: executions.orgId })
        .from(executions)
        .where(and(eq(executions.versionId, versionId), isNull(executions.endedAt), ne(executions.state, "halted")));
      await halt(onIt, "files_lost");
    },
    async tick() {
      const now = clock();
      await endTimes(now);
      await begin(now, ["sleeping"]);
      await callBack(deps, now);
      for (const app of await appsInLine(deps, now)) await feedLine(deps, app);
    },
    async sweep() {
      const now = clock();
      await freePlaces(deps, now);
      await tellEnds(deps);
      await tellAnswers(deps);
      await tellHandOffs(deps);
      await haltOld(now);
      for (const { app, cancelled } of await cancelForgotten(deps, now)) await afterwards(deps, app, cancelled);
      await wakeComputers(db);
      await sweepHalted(deps, now);
      await begin(now, ["sleeping", "waiting"]);
    },
    forget: () => forgetExecutions(db, clock()),
    settled: () => logs.settled(),
  };
}
