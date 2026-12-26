/**
 * Runs one piece of an app's line: a pass of a body, or a try of a Step (ADR 0405 §1, §2). Nothing of it is held in this
 * process: what it came to is written in one transaction, by the claim it was taken with, and a server that ends before
 * leaves it to be done again.
 */
import {
  APP_AWAY_AGAIN_MS,
  APP_CALL_MS,
  APP_EXECUTION_MS,
  APP_EXECUTION_STEPS,
  APP_HAND_OFF_CHARS,
  APP_KILL_REASONS,
  APP_SANDBOX_AWAY_MS,
  APP_STEP_MAX_MS,
  APP_STEP_MAX_RETRIES,
  APP_STEP_NAME_CHARS,
  APP_STEP_RETRIES,
  APP_STEP_RETRY_MAX_MS,
  APP_STEP_RETRY_MS,
  APP_STEP_TRIES_KEPT,
  APP_VISIT_LINE_CHARS,
  APP_VISIT_LINES,
  type AppAnswer,
  type AppCall,
  type AppFailure,
  type AppLimitInFlight,
  AppRefusal,
} from "@agenteschat/adapters";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { and, eq, gt, inArray, isNotNull, or, type schema, sql, type Transaction } from "@agenteschat/db";
import { z } from "zod";
import { cutText, pgSafeText } from "../../format";
import { BusyJobError, type OutboxJob } from "../../outbox";
import type { AccountsAsking } from "../accounts/service";
import { answerApp } from "../ask";
import { declaredAgents } from "../assignments/approved";
import { answerIsDue, assignments, byId, endAssignments } from "../assignments/state";
import { type AppRef, addChanges, type TableChanges } from "../database";
import { refusal } from "../database/answers";
import { errorOf } from "../failure";
import { declaredPeople } from "../hand-offs/people";
import { comeUntil, handOffs } from "../hand-offs/state";
import { declaredHosts } from "../hosts";
import { declaredMakes } from "../made/approved";
import { isUpdating } from "../migrations";
import { declaredPlaces } from "../places/approved";
import { fitWords } from "../said";
import { actsSql } from "../standing";
import { appVersionProgram, processOf, refOf, testedAs, versionOf } from "../versions";
import { declaredView } from "../views/approved";
import { declaredBrowsers } from "../visits/approved";
import type { VisitLine } from "../visits/ask";
import { ComputerAway } from "../visits/computer";
import { keepLooking } from "../while-allowed";
import { executionAccounts } from "./accounts";
import { windDown } from "./cancel";
import { takeEvent, tellAnswers, tellEnds, tellHandOffs, withExecution } from "./events";
import { leaveToAgent } from "./failed";
import { tellOfHalted } from "./halted";
import { fillPlaces, jobDone } from "./line";
import type { ExecutionLogs } from "./logs";
import { historyPage } from "./read";
import {
  type AppExecutionDeps,
  type Execution,
  type ExecutionStep,
  type ExecutionWork,
  endExecution,
  endOps,
  executions,
  giveTurns,
  goesOn,
  haltExecution,
  holdApp,
  inBatches,
  lockExecution,
  opOf,
  passDue,
  receipts,
  standingStill,
  steps,
  watchName,
  work,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

/** What a piece of work is back in the line with: no place, and no try that holds it. */
const NO_PLACE = { queuedAt: null, claim: null, claimedAt: null };
/** The same of a Step whose try failed: whatever it waited for before is over. */
const TRIED = { ...NO_PLACE, waitedSince: null };

/** While an app's tables are being changed its Steps wait, a moment most often. */
export const UPDATING_MS = 1000;

type StepError = schema.WorkspaceAppStepError;
type Policy = schema.WorkspaceAppStepOptions["retries"];
const RETRIES: Policy = { limit: APP_STEP_RETRIES, delayMs: APP_STEP_RETRY_MS, backoff: "exponential" };

interface Taken {
  ex: Execution;
  step: ExecutionStep | null;
  work: ExecutionWork & { claim: string };
  jobId: string;
  version: ReturnType<typeof versionOf>;
  /** What it may use of accounts, and what it was given of them: kept out of all it says. */
  accounts: AccountsAsking;
}

/** Null: there is nothing to do of it now, and it is back in the line if it is still to be done. */
async function take(deps: AppExecutionDeps, workId: string, jobId: string): Promise<Taken | null> {
  const { db, appDatabases, now } = deps;
  const [found] = await db
    .select({
      acts: actsSql(),
      updating: isUpdating,
      executionId: work.executionId,
      state: executions.state,
      beganAt: executions.beganAt,
      stepId: work.stepId,
      kind: steps.kind,
    })
    .from(work)
    .innerJoin(executions, eq(executions.id, work.executionId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, work.appId))
    .leftJoin(steps, eq(steps.id, work.stepId))
    .where(and(eq(work.id, workId), isNotNull(work.queuedAt)));
  if (!found) return null;
  // The server that ran it as it was cancelled is gone, and with it what had to be stopped.
  if (found.state === "cancelled" && found.kind !== "cleanup") {
    await stopped(deps, found.executionId, workId, jobId);
    return null;
  }
  if (!found.acts || found.state === "halted" || (!found.beganAt && found.state !== "cancelled")) {
    await db.transaction(async (tx) => {
      await tx.update(work).set(NO_PLACE).where(eq(work.id, workId));
      await jobDone(tx, jobId);
    });
    return null;
  }
  // A body reaches no tables.
  if (found.stepId) {
    if (found.updating) throw new BusyJobError("the app is being updated", UPDATING_MS);
    // As the server starts it is still looking at them.
    if (appDatabases && appDatabases.status().state !== "on")
      throw new BusyJobError("the apps' databases take no statement now", APP_SANDBOX_AWAY_MS);
  }
  const [mine] = await db
    .update(work)
    .set({ claim: crypto.randomUUID(), claimedAt: now?.() ?? new Date(), begun: sql`${work.begun} + 1` })
    .where(and(eq(work.id, workId), isNotNull(work.queuedAt)))
    .returning();
  if (!mine?.claim) return null;
  // Its next pass is on the Version it is to move to, and so is all that comes after it (ADR 0405 §8).
  if (!mine.stepId)
    await db
      .update(executions)
      .set({ versionId: sql`${executions.movesToId}`, movedFromId: executions.versionId, movesToId: null })
      .where(and(eq(executions.id, mine.executionId), isNotNull(executions.movesToId), goesOn));
  const [row] = await db
    .select({ ex: executions, version: workspaceAppVersions, step: steps })
    .from(executions)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, executions.versionId))
    .leftJoin(steps, eq(steps.id, mine.stepId ?? sql`null`))
    .where(eq(executions.id, mine.executionId));
  if (!row) return null;
  const version = testedAs(versionOf(row.version), row.ex.appId, row.ex.id);
  const accounts = executionAccounts(version, row.ex);
  return { ex: row.ex, step: row.step, jobId, version, accounts, work: { ...mine, claim: mine.claim } };
}

/** Leaves a Step of a cancelled execution that nobody runs any more, for what comes after it. */
async function stopped(deps: AppExecutionDeps, executionId: string, workId: string, jobId: string): Promise<void> {
  await withExecution(deps, executionId, async (tx, ex) => {
    await tx.delete(work).where(eq(work.id, workId));
    await jobDone(tx, jobId);
    await windDown(tx, [ex], deps.now?.() ?? new Date());
  });
}

/** One job of the outbox. Throws only to be tried again as it is, with nothing counted. */
export async function runWork(deps: AppExecutionDeps, logs: ExecutionLogs, job: OutboxJob): Promise<void> {
  const { workId, appId } = job.payload as { workId: string; appId: string };
  const taken = await take(deps, workId, job.id);
  if (taken) {
    const { answer, begun, wasTold, isAway, changes, visits } = await call(deps, taken);
    const { ex, step, work: mine } = taken;
    const app = { id: ex.appId, orgId: ex.orgId };
    const at = mine.claimedAt ?? new Date();
    logs.note({
      app,
      versionId: taken.version.id,
      executionId: ex.id,
      stepId: step?.id ?? null,
      at,
      lines: answer.logs,
      changes,
      visits,
    });
    if (isAway && step) {
      await closeVisits(deps, taken);
      await waitForComputer(deps, { ...taken, step });
      return void (await fillPlaces(deps, app));
    }
    // One that was told to stop has ended, whatever it was that ended it.
    const fault = answer.ok || wasTold ? null : await faultOf(deps, answer.error, begun);
    // It may have been another one's fault that ended the process, unless it ran alone.
    const isAgain = fault === "ended" && !mine.solo;
    const failed = !answer.ok && !wasTold && fault !== "away" && !isAgain && begun.step;
    const handedTo =
      failed && step ? await handOver(deps, taken, step, errorOf(answer.error, answer.logs, taken.version)) : null;
    await closeVisits(deps, taken);
    if (fault === "away") {
      await deps.db.update(work).set({ claim: null, claimedAt: null }).where(isHeld(taken));
      throw new BusyJobError("the App sandbox takes no work now", APP_SANDBOX_AWAY_MS);
    }
    if (isAgain) await again(deps, taken);
    else if (taken.step) await stepEnded(deps, { ...taken, step: taken.step }, answer, begun.step, handedTo);
    else await passEnded(deps, taken, answer);
  }
  await fillPlaces(deps, { id: appId, orgId: job.orgId ?? "" });
}

/** The work, for as long as this try holds it. */
const isHeld = ({ work: { id, claim } }: Taken) => and(eq(work.id, id), eq(work.claim, claim));

/** What the platform refused in the call and whether its Step began, as the call went. */
export interface Begun {
  step: boolean;
  refused: AppFailure[];
}

/**
 * Fires once the execution was cancelled, whichever server that was asked of: a Step that runs is told then, and cut off
 * after its grace (ADR 0405 §7). `end`: the Step is over.
 */
function whenCancelled({ db }: AppExecutionDeps, { id }: Execution): { signal: AbortSignal; end: () => void } {
  const stop = new AbortController();
  const end = keepLooking(async () => {
    const [ex] = await db.select({ state: executions.state }).from(executions).where(eq(executions.id, id));
    if (ex?.state === "cancelled") stop.abort();
  });
  return { signal: stop.signal, end };
}

async function call(
  deps: AppExecutionDeps,
  taken: Taken,
): Promise<{
  answer: AppAnswer;
  begun: Begun;
  wasTold: boolean;
  /** Its computer is off, so it was given up as it asked for something there. */
  isAway: boolean;
  changes: TableChanges;
  visits: VisitLine[];
}> {
  const { ex, step, version, work, accounts } = taken;
  const app = refOf(version);
  const begun: Begun = { step: false, refused: [] };
  const { caller } = accounts;
  const changes: TableChanges = {};
  const visits: VisitLine[] = [];
  const over = new AbortController();
  const away = new AbortController();
  const timeoutMs = step?.options?.timeoutMs;
  const asked = step ? { execution: ex.id, step: step.id, claim: work.claim } : undefined;
  const asStep = answerApp({ ...deps, executions: deps }, app, {
    readOnly: false,
    ...accounts,
    called: { kind: step ? "step" : "body", name: ex.name },
    hosts: declaredHosts(version.declaration),
    places: declaredPlaces(version.declaration),
    asksViews: declaredView(version.declaration) !== null,
    agents: declaredAgents(version.declaration).map(({ need }) => need),
    makes: declaredMakes(version.declaration),
    step: asked,
    browsers: declaredBrowsers(version.declaration),
    toCome: declaredPeople(version.declaration).map(({ need }) => need),
    endsAt: Date.now() + (timeoutMs ?? APP_CALL_MS.step),
    did: (line) => {
      visits.push(line);
      if (visits.length > APP_VISIT_LINES) visits.shift();
    },
    wrote: (more) => addChanges(changes, more),
    over: over.signal,
  });
  const ask: AppCall["ask"] = async (request, whole) => {
    try {
      const { origin, pathname } = new URL(request.url);
      const what = origin === PLATFORM_URL && request.method === "POST" ? pathname : "";
      if (what === "/durable/history") {
        const asked = z.object({ after: z.number().int().min(0) }).safeParse(await request.json().catch(() => null));
        if (!asked.success) return new Response(null, { status: 400 });
        const its = step && { op: opOf(step), key: step.id, attempt: work.begun };
        return await whole(() =>
          historyPage(deps.db, ex, { after: asked.data.after, until: ex.seq, step: its ?? undefined }),
        );
      }
      if (what === "/durable/begin" && step) {
        begun.step = true;
        return Response.json(null);
      }
      // The body only decides (ADR 0405 §1): nothing it asks for is answered, and nothing before its Step has begun.
      if (!begun.step) throw refusal("failed", { reason: "outside_step" });
      return await asStep(request, whole);
    } catch (error) {
      // Nothing of the code goes on from here, not what it does of a refusal either: it is done again from its start.
      if (error instanceof ComputerAway) away.abort(error);
      if (error instanceof AppRefusal) begun.refused.push(error.failure);
      throw error;
    }
  };
  // The clean-up is what follows a cancel, and a pass does nothing: neither is stopped for one.
  const cancelled = step?.kind === "do" ? whenCancelled(deps, ex) : null;
  const answer = await deps.appSandbox
    .call({
      version: processOf(version),
      program: () => appVersionProgram(deps, version),
      kind: step ? "step" : "body",
      name: ex.name,
      caller,
      timeoutMs,
      signal: away.signal,
      stop: cancelled?.signal,
      ask,
    })
    .catch((error): AppAnswer => {
      if (error instanceof ComputerAway) return { ok: false, error: error.failure, logs: [] };
      // The Version's files couldn't be read: the storage's fault, and nothing ran.
      deps.log?.warn("an execution's code couldn't be run", { executionId: ex.id, error: String(error) });
      throw new BusyJobError(`its code couldn't be read: ${error}`, APP_SANDBOX_AWAY_MS);
    })
    .finally(() => {
      cancelled?.end();
      over.abort();
    });
  return {
    answer: (await deps.accounts?.clean(app, accounts, answer)) ?? answer,
    begun,
    wasTold: cancelled?.signal.aborted === true,
    isAway: away.signal.aborted,
    changes,
    visits: await fitTargets(deps, app, accounts, visits),
  };
}

const opensBrowsers = ({ version }: Taken) =>
  Object.values(version.declaration.needs).some(({ need }) => need === "browser");
const askingOf = ({ ex, work: { claim } }: Taken, step: ExecutionStep) => ({ execution: ex.id, step: step.id, claim });

/** Before the next Step begins, which may want the computer's place for a browser of its own. */
async function closeVisits(deps: AppExecutionDeps, taken: Taken): Promise<void> {
  const { step, version, ex } = taken;
  if (!step || !opensBrowsers(taken)) return;
  await deps.visits?.stepOver(refOf(version), askingOf(taken, step)).catch((error) => {
    deps.log?.warn("a Step's Visits weren't closed yet", { executionId: ex.id, error: String(error) });
  });
}

/** The page of a Step that isn't tried again, to the agent its code names for that. Null: there is none. */
async function handOver(deps: AppExecutionDeps, taken: Taken, step: ExecutionStep, error: StepError) {
  const { version, accounts } = taken;
  if (!step.options?.failure || !opensBrowsers(taken) || againAt(taken, step, error, new Date())) return null;
  const asking = { ...accounts, step: askingOf(taken, step), browsers: declaredBrowsers(version.declaration) };
  return leaveToAgent(deps, refOf(version), asking, step, error);
}

/** What the log tells of its commands: an element is what its code named it, whose secrets are taken out. */
async function fitTargets(deps: AppExecutionDeps, app: AppRef, accounts: AccountsAsking, lines: VisitLine[]) {
  if (lines.length === 0) return lines;
  const fit = await fitWords(
    deps,
    app,
    accounts,
    lines.map(({ target }) => target && cutText(target, APP_VISIT_LINE_CHARS)),
  );
  return lines.map((line, i) => ({ ...line, target: fit[i] === undefined ? undefined : pgSafeText(fit[i]) }));
}

const IN_FLIGHT: AppLimitInFlight[] = ["calls_in_flight", "bytes_in_flight"];

/**
 * Whether it was the platform that failed and not what ran. `ended`: the app's process ended under it. `away`: there is
 * no App sandbox, or no room in it. Null: the app's code failed, a refusal of the platform's it let through included.
 */
export async function faultOf(
  { appSandbox }: { appSandbox: Pick<AppExecutionDeps["appSandbox"], "status"> },
  { code, reason, what }: AppFailure,
  begun: Begun,
): Promise<"ended" | "away" | null> {
  // The app's other calls take all an app may have in flight, and it did nothing of its own yet that could be at fault.
  if (code === "limit_reached" && !begun.step && (IN_FLIGHT as readonly unknown[]).includes(what)) return "away";
  if (begun.refused.some((one) => one.code === code && one.reason === reason)) return null;
  if (code === "rate_limited" || code === "stopping") return "away";
  if (code !== "unreachable") return null;
  if (reason === "server_memory") return "away";
  if ((APP_KILL_REASONS as readonly unknown[]).includes(reason)) return "ended";
  return (await appSandbox.status()).state === "on" ? "ended" : "away";
}

/** Back in the line, to run with nothing beside it (ADR 0405 §2). No attempt is counted. */
async function again({ db, now }: AppExecutionDeps, taken: Taken) {
  await db.transaction(async (tx) => {
    const [back] = await tx
      .update(work)
      .set({ ...NO_PLACE, solo: true, dueAt: now?.() ?? new Date() })
      .where(isHeld(taken))
      .returning({ id: work.id });
    if (back) await jobDone(tx, taken.jobId);
  });
}

/** A Step's name, which its code wrote, as an execution that Halted on it says it to people. */
async function toldName({ accounts }: AppExecutionDeps, taken: Taken, name: string): Promise<string | undefined> {
  const app = refOf(taken.version);
  return accounts ? accounts.said(app, taken.accounts, name) : name;
}

/** It ran out of time or its process ended, which says nothing of what the code decided. */
const hadBadLuck = ({ code }: StepError) => code === "timed_out" || code === "unreachable";

/** When it is tried again after so many failures. Null: no more. */
function retryAt({ limit, delayMs, backoff }: Policy, failures: number, now: Date): Date | null {
  if (failures > limit) return null;
  const times = backoff === "constant" ? 1 : backoff === "linear" ? failures : 2 ** (failures - 1);
  return new Date(now.getTime() + Math.min(delayMs * times, APP_STEP_RETRY_MAX_MS));
}

/** When a Step that failed is tried again. Null: that was its last. */
const againAt = ({ work: { failures } }: Taken, { options }: ExecutionStep, { code }: StepError, now: Date) =>
  code === "app_error" ? null : retryAt(options?.retries ?? RETRIES, failures + 1, now);

/** Writes what a try came to, unless another try took its place or the execution is over. Null: it did. */
async function settle(
  deps: AppExecutionDeps,
  taken: Taken,
  write: (tx: Transaction, ex: Execution, now: Date) => Promise<void>,
): Promise<Execution | null> {
  const app = { id: taken.ex.appId, orgId: taken.ex.orgId };
  const now = deps.now?.() ?? new Date();
  const ex = await deps.db.transaction(async (tx) => {
    if (!(await holdApp(tx, app))) return null;
    const ex = await lockExecution(tx, taken.ex.id);
    if (!ex || ex.endedAt) return null;
    const [held] = await tx.select({ id: work.id }).from(work).where(isHeld(taken)).for("update");
    if (!held) return null;
    await jobDone(tx, taken.jobId);
    await write(tx, ex, now);
    return ex;
  });
  if (ex) deps.appDatabases?.changed(app, [watchName(ex.name)]);
  return ex;
}

const isAside = async (tx: Transaction, id: string) =>
  (await tx.select({ aside: steps.aside }).from(steps).where(eq(steps.id, id)))[0]?.aside === true;

/**
 * Sets a Step aside until its computer is back (ADR 0411 §12): none of its tries is counted, and it holds no place. It comes
 * back by `away.ts`.
 */
async function waitForComputer(deps: AppExecutionDeps, taken: Taken & { step: ExecutionStep }): Promise<void> {
  const { step } = taken;
  await settle(deps, taken, async (tx, ex, now) => {
    const isOver = ex.state === "cancelled" ? step.kind !== "cleanup" : await isAside(tx, step.id);
    if (!isOver) {
      const waits = {
        waitsForComputer: true,
        waitedSince: sql`coalesce(${work.waitedSince}, ${now.toISOString()}::timestamptz)`,
      };
      await tx
        .update(work)
        .set({
          ...NO_PLACE,
          ...waits,
          begun: sql`${work.begun} - 1`,
          dueAt: new Date(now.getTime() + APP_AWAY_AGAIN_MS),
        })
        .where(eq(work.id, step.id));
      return;
    }
    await tx.delete(work).where(eq(work.id, step.id));
    if (ex.state === "cancelled") await windDown(tx, [ex], now);
  });
}

async function stepEnded(
  deps: AppExecutionDeps,
  taken: Taken & { step: ExecutionStep },
  answer: AppAnswer,
  begun: boolean,
  handedTo: StepError["handedTo"] | null,
) {
  const { step } = taken;
  const result = answer.ok ? z.object({ result: z.unknown() }).safeParse(answer.value) : null;
  const isCleanup = step.kind === "cleanup";
  const error = answer.ok ? undefined : errorOf(answer.error, answer.logs, taken.version);
  // The body never came to its Step: it went another way, or threw on it.
  const wentOff = (!begun && !(error && hadBadLuck(error))) || result?.success === false;
  const op = wentOff ? await toldName(deps, taken, step.name) : undefined;
  const ex = await settle(deps, taken, async (tx, ex, now) => {
    const isCancelled = ex.state === "cancelled";
    if (!isCancelled && (await isAside(tx, step.id))) {
      // A retry set it aside as it ran: how it ended is kept, for a body that comes to it again.
      await tx.delete(work).where(eq(work.id, step.id));
      if (!begun || !result?.success) return;
      await tx.delete(receipts).where(eq(receipts.stepId, step.id));
      const ended = { state: "done" as const, result: JSON.stringify(result.data.result ?? null), endedAt: now };
      await tx.update(steps).set(ended).where(eq(steps.id, step.id));
      return;
    }
    if (!isCancelled && wentOff) {
      await tx.update(work).set(TRIED).where(eq(work.id, step.id));
      await haltExecution(tx, ex, { why: error ? "body_failed" : "another_path", op, error }, now);
      return;
    }
    const tried = (error?: StepError, counted?: boolean) =>
      [
        ...step.tries,
        { at: (taken.work.claimedAt ?? now).toISOString(), ended: now.toISOString(), error, counted },
      ].slice(-APP_STEP_TRIES_KEPT);
    if (!error) {
      await tx.update(steps).set({ tries: tried() }).where(eq(steps.id, step.id));
      await tx.delete(receipts).where(eq(receipts.stepId, step.id));
      await tx.delete(work).where(eq(work.id, step.id));
      await endOps(tx, ex, [{ id: step.id, value: JSON.stringify(result?.data?.result ?? null) }], now);
      if (isCancelled) await windDown(tx, [ex], now);
      return;
    }
    await tx
      .update(steps)
      .set({ tries: tried(error, true) })
      .where(eq(steps.id, step.id));
    const failures = taken.work.failures + 1;
    // Of a cancelled one, its clean-up alone is tried again.
    const at = isCancelled && !isCleanup ? null : againAt(taken, step, error, now);
    if (at) {
      await tx
        .update(work)
        .set({ ...TRIED, failures, dueAt: at })
        .where(eq(work.id, step.id));
      return;
    }
    // Its receipts stay: whoever has it tried again must not have its writes made twice.
    await tx.delete(work).where(eq(work.id, step.id));
    // One that was cut off didn't fail: it is left, as whatever else its execution was in the middle of.
    if (!isCancelled || isCleanup)
      await endOps(tx, ex, [{ id: step.id, error: handedTo ? { ...error, handedTo } : error }], now);
    if (isCancelled) await windDown(tx, [ex], now);
  });
  if (ex) await followed(deps, ex);
}

/** What follows for others once an execution came to rest: whoever waits for its end, its turn, and whoever is told. */
async function followed(deps: AppExecutionDeps, ex: Execution): Promise<void> {
  const app = { id: ex.appId, orgId: ex.orgId };
  if (ex.endedAt) await tellEnds(deps, { ended: ex.id });
  if (ex.state === "halted") await tellOfHalted(deps, app);
  if ((ex.endedAt || ex.state === "halted") && (ex.atOnce !== null || ex.per !== null))
    await giveTurns(deps, app, ex.name);
}

const opRef = z.tuple([
  z.enum(["do", "sleep", "wait"]),
  z
    .string()
    .min(1)
    .max(APP_STEP_NAME_CHARS)
    .refine((name) => pgSafeText(name) === name),
  z.number().int().min(0),
]);
const ms = z.number().min(0);
/** What a pass says it came to. The app's own code may have written it, so all of it is weighed. */
const passAnswer = z.union([
  z.object({ ended: z.unknown() }).strict(),
  z.object({ off: opRef }),
  z.object({ failed: opRef }),
  z.object({
    reached: z
      .array(
        z.object({
          op: opRef,
          retries: z
            .object({
              limit: ms.optional(),
              delayMs: ms.optional(),
              backoff: z.enum(["constant", "linear", "exponential"]).optional(),
            })
            .optional(),
          timeoutMs: ms.optional(),
          failure: z.object({ to: z.string(), doing: z.string().transform(pgSafeText) }).optional(),
          ms: ms.optional(),
          until: z.iso.datetime().optional(),
          execution: z.uuid().optional(),
          assignment: z.uuid().optional(),
          handOff: z.uuid().optional(),
        }),
      )
      .min(1),
  }),
]);
type Reached = Extract<z.infer<typeof passAnswer>, { reached: unknown }>["reached"][number];

const optionsOf = ({ retries, timeoutMs, failure }: Reached): schema.WorkspaceAppStepOptions => ({
  retries: {
    limit: Math.min(Math.trunc(retries?.limit ?? RETRIES.limit), APP_STEP_MAX_RETRIES),
    delayMs: Math.min(retries?.delayMs ?? RETRIES.delayMs, APP_STEP_RETRY_MAX_MS),
    backoff: retries?.backoff ?? RETRIES.backoff,
  },
  timeoutMs: Math.max(1, Math.min(timeoutMs ?? APP_CALL_MS.step ?? APP_STEP_MAX_MS, APP_STEP_MAX_MS)),
  ...(failure && { failure: { to: failure.to, doing: cutText(failure.doing, APP_HAND_OFF_CHARS) } }),
});
/** When a sleep or a wait is over. Past its longest life an execution is Halted, so no time is later than that. */
function overAt({ ms, timeoutMs, until }: Reached, now: Date): Date | null {
  const latest = now.getTime() + APP_EXECUTION_MS;
  if (until !== undefined) return new Date(Math.min(Date.parse(until), latest));
  const length = ms ?? timeoutMs;
  return length === undefined ? null : new Date(Math.min(now.getTime() + length, latest));
}

/**
 * What a retry left for the body to come to again, of what it came to now: a Step to be run, with the options that the code
 * it is on now gives it, or one that was set aside.
 */
async function comeBackTo(tx: Transaction, ex: Execution, reached: Reached[]) {
  const left = await tx
    .select()
    .from(steps)
    .where(
      and(
        eq(steps.executionId, ex.id),
        or(
          steps.aside,
          and(
            eq(steps.kind, "do"),
            eq(steps.state, "open"),
            sql`not exists (select 1 from ${work} runs where runs.id = ${steps.id})`,
          ),
        ),
      ),
    );
  if (left.length === 0) return [];
  const asked = new Map(reached.map((one) => [JSON.stringify(one.op), one]));
  return left.flatMap((step) => {
    const one = asked.get(JSON.stringify(opOf(step)));
    return one ? [{ step, options: step.kind === "do" ? optionsOf(one) : null }] : [];
  });
}

async function passEnded(deps: AppExecutionDeps, taken: Taken, answer: AppAnswer) {
  const came = answer.ok ? passAnswer.safeParse(answer.value) : null;
  const haltedOn = came?.success && ("off" in came.data ? came.data.off : "failed" in came.data && came.data.failed);
  const op = haltedOn ? await toldName(deps, taken, haltedOn[1]) : undefined;
  const waits = { ends: false, answers: false, handOffs: false };
  const ex = await settle(deps, taken, async (tx, ex, now) => {
    const failed = (error: StepError) => haltExecution(tx, ex, { why: "body_failed", error }, now);
    // It is to go on with another Version since: what the code of before would have next counts no more.
    if (ex.movesToId && !(came?.success && "ended" in came.data)) {
      await tx.update(work).set(NO_PLACE).where(eq(work.id, ex.id));
      return;
    }
    if (!answer.ok) {
      const error = errorOf(answer.error, answer.logs, taken.version);
      const failures = taken.work.failures + 1;
      // A body that throws throws again. One that ran out of time, or whose process ended, may have had bad luck.
      const at = hadBadLuck(error) ? retryAt(RETRIES, failures, now) : null;
      if (!at) return failed(error);
      await tx
        .update(work)
        .set({ ...NO_PLACE, failures, dueAt: at })
        .where(eq(work.id, ex.id));
      return;
    }
    if (!came?.success) return failed({ code: "failed", reason: "no_such_answer" });
    const pass = came.data;
    if ("ended" in pass) return endExecution(tx, ex, JSON.stringify(pass.ended ?? null), now);
    if ("off" in pass) return haltExecution(tx, ex, { why: "another_path", op }, now);
    if ("failed" in pass) {
      const [kind, name, nth] = pass.failed;
      const [step] = await tx
        .select({ id: steps.id, error: steps.error })
        .from(steps)
        .where(and(eq(steps.executionId, ex.id), eq(steps.kind, kind), eq(steps.name, name), eq(steps.nth, nth)));
      // The body let it through: nothing waits for the agent that was to go on from there.
      const { handedTo } = step?.error ?? {};
      if (handedTo) await endAssignments(tx, byId(handedTo.assignment), { state: "stopped", why: "ended" }, now);
      return haltExecution(tx, ex, { why: "step_failed", op, step: step?.id, error: step?.error ?? undefined }, now);
    }
    const agents = declaredAgents(taken.version.declaration);
    const nobody = pass.reached.find(({ failure }) => failure && !agents.some(({ need }) => need === failure.to));
    if (nobody) return failed({ code: "not_bound", what: pgSafeText(cutText(nobody.failure?.to ?? "", 100)) });
    // Among what it came to is what an earlier pass did: still open, or ended since this one was told.
    const known = await tx.$count(
      steps,
      and(
        eq(steps.executionId, ex.id),
        eq(steps.aside, false),
        or(eq(steps.state, "open"), gt(steps.seq, taken.ex.seq)),
      ),
    );
    const back = await comeBackTo(tx, ex, pass.reached);
    if (ex.steps + pass.reached.length - known - back.filter(({ step }) => step.aside).length > APP_EXECUTION_STEPS)
      return haltExecution(tx, ex, { why: "too_many_steps" }, now);
    // An app hears of its own executions alone, and nothing would ever end the wait for one that isn't there.
    const others = [...new Set(pass.reached.flatMap(({ execution }) => execution ?? []))];
    let its = 0;
    await inBatches(others, async (some) => {
      its += await tx.$count(executions, and(eq(executions.appId, ex.appId), inArray(executions.id, some)));
    });
    if (its < others.length) return failed({ code: "failed", reason: "no_such_execution" });
    // Nor of any work but what it gave itself.
    const given = [...new Set(pass.reached.flatMap(({ assignment }) => assignment ?? []))];
    let own = 0;
    await inBatches(given, async (some) => {
      own += await tx.$count(assignments, and(eq(assignments.executionId, ex.id), inArray(assignments.id, some)));
    });
    if (own < given.length) return failed({ code: "failed", reason: "no_such_assignment" });
    // And of no page but one it handed over itself.
    const handed = [...new Set(pass.reached.flatMap(({ handOff }) => handOff ?? []))];
    let mine = 0;
    await inBatches(handed, async (some) => {
      mine += await tx.$count(handOffs, and(eq(handOffs.executionId, ex.id), inArray(handOffs.id, some)));
    });
    if (mine < handed.length) return failed({ code: "failed", reason: "no_such_hand_off" });

    const rows = pass.reached.map((one) => {
      const [kind, name, nth] = one.op;
      return {
        orgId: ex.orgId,
        executionId: ex.id,
        kind,
        name,
        nth,
        cameAfter: taken.ex.seq,
        createdAt: now,
        options: kind === "do" ? optionsOf(one) : null,
        // A page that waits for a person has a time of its own, which this one may shorten (`comeUntil`).
        dueAt: kind === "do" || one.handOff ? null : overAt(one, now),
        waitsFor: kind === "wait" ? one.execution : undefined,
        waitsForAssignment: kind === "wait" ? one.assignment : undefined,
        waitsForHandOff: kind === "wait" ? one.handOff : undefined,
      };
    });
    const { id, kind, name, dueAt, waitsForAssignment, waitsForHandOff } = steps;
    const shown = { id, kind, name, dueAt, waitsForAssignment, waitsForHandOff, waitsFor: steps.waitsFor };
    const made: Pick<ExecutionStep, keyof typeof shown>[] = [];
    await inBatches(rows, async (some) => {
      made.push(...(await tx.insert(steps).values(some).onConflictDoNothing().returning(shown)));
    });
    const toRun = made.filter(({ kind }) => kind === "do");
    for (const { step, options } of back) {
      const isToRun = step.kind === "do" && step.state === "open";
      await tx
        .update(steps)
        .set({ aside: false, cameAfter: taken.ex.seq, ...(isToRun && { options }) })
        .where(eq(steps.id, step.id));
      if (isToRun) toRun.push(step);
    }
    await inBatches(toRun, (some) =>
      tx
        .insert(work)
        .values(
          some.map(({ id }) => ({ id, orgId: ex.orgId, appId: ex.appId, executionId: ex.id, stepId: id, dueAt: now })),
        )
        // One that was set aside as it ran may run still.
        .onConflictDoNothing(),
    );
    await tx.delete(work).where(eq(work.id, ex.id));
    ex.steps += made.length;
    ex.state = await standingStill(tx, ex);
    await tx.update(executions).set({ steps: ex.steps, state: ex.state }).where(eq(executions.id, ex.id));
    for (const { handOff, ...one } of pass.reached) if (handOff) await comeUntil(tx, handOff, overAt(one, now));
    for (const { id, kind, name, dueAt, waitsFor, waitsForAssignment, waitsForHandOff } of made) {
      if (kind !== "wait") continue;
      waits.ends ||= waitsFor !== null;
      waits.answers ||= waitsForAssignment !== null;
      waits.handOffs ||= waitsForHandOff !== null;
      if (waitsForAssignment) await answerIsDue(tx, { id, assignment: waitsForAssignment, dueAt }, now);
      const event = waitsFor || waitsForAssignment || waitsForHandOff ? null : await takeEvent(tx, ex.id, name);
      if (event !== null) await endOps(tx, ex, [{ id, value: event }], now);
    }
    // What had ended before a retry set it aside ends now, for the body.
    const over = back.filter(({ step }) => step.state === "done");
    await endOps(
      tx,
      ex,
      over.map(({ step }) => ({ id: step.id, value: step.result ?? "null" })),
      now,
    );
    // Something ended while the body ran, which this pass wasn't told of.
    if (ex.seq > taken.ex.seq) {
      ex.state = "running";
      await tx.update(executions).set({ state: "running" }).where(eq(executions.id, ex.id));
      await passDue(tx, ex, now);
    }
  });
  if (!ex) return;
  if (waits.ends) await tellEnds(deps, { waiting: ex.id });
  if (waits.answers) await tellAnswers(deps, { waiting: ex.id });
  if (waits.handOffs) await tellHandOffs(deps, { waiting: ex.id });
  await followed(deps, ex);
}
