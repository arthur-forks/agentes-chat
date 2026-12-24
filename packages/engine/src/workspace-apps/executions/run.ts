/**
 * Runs one piece of an app's line: a pass of a body, or a try of a Step (ADR 0405 §1, §2). Nothing of it is held in this
 * process: what it came to is written in one transaction, by the claim it was taken with, and a server that ends before
 * leaves it to be done again.
 */
import {
  APP_CALL_MS,
  APP_EXECUTION_MS,
  APP_EXECUTION_STEPS,
  APP_KILL_REASONS,
  APP_SANDBOX_AWAY_MS,
  APP_STEP_ERROR_CHARS,
  APP_STEP_MAX_MS,
  APP_STEP_MAX_RETRIES,
  APP_STEP_NAME_CHARS,
  APP_STEP_RETRIES,
  APP_STEP_RETRY_MAX_MS,
  APP_STEP_RETRY_MS,
  APP_STEP_TRIES_KEPT,
  type AppAnswer,
  type AppCall,
  type AppCaller,
  type AppFailure,
  type AppLimitInFlight,
  AppRefusal,
} from "@agenteschat/adapters";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { and, eq, gt, inArray, isNotNull, or, type schema, sql, type Transaction } from "@agenteschat/db";
import { z } from "zod";
import { cutText, pgSafeText } from "../../format";
import { BusyJobError, type OutboxJob } from "../../outbox";
import { accountsAsked } from "../accounts/service";
import { answerApp } from "../ask";
import { refusal } from "../database/answers";
import { declaredHosts } from "../hosts";
import { isUpdating } from "../migrations";
import { actsSql } from "../standing";
import { appVersionProgram, versionOf } from "../versions";
import { takeEvent, tellEnds } from "./events";
import { fillPlaces, jobDone } from "./line";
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

/** While an app's tables are being changed its Steps wait, a moment most often. */
const UPDATING_MS = 1000;

type StepError = schema.WorkspaceAppStepError;
type Policy = schema.WorkspaceAppStepOptions["retries"];
const RETRIES: Policy = { limit: APP_STEP_RETRIES, delayMs: APP_STEP_RETRY_MS, backoff: "exponential" };

interface Taken {
  ex: Execution;
  step: ExecutionStep | null;
  work: ExecutionWork & { claim: string };
  jobId: string;
  version: ReturnType<typeof versionOf>;
}

/** Null: there is nothing to do of it now, and it is back in the line if it is still to be done. */
async function take({ db, appDatabases, now }: AppExecutionDeps, workId: string, jobId: string): Promise<Taken | null> {
  const [found] = await db
    .select({ acts: actsSql(), updating: isUpdating, state: executions.state, stepId: work.stepId })
    .from(work)
    .innerJoin(executions, eq(executions.id, work.executionId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, work.appId))
    .where(and(eq(work.id, workId), isNotNull(work.queuedAt)));
  if (!found) return null;
  if (!found.acts || found.state === "halted") {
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
  const [row] = await db
    .select({ ex: executions, version: workspaceAppVersions, step: steps })
    .from(executions)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, executions.versionId))
    .leftJoin(steps, eq(steps.id, mine.stepId ?? sql`null`))
    .where(eq(executions.id, mine.executionId));
  if (!row) return null;
  return { ex: row.ex, step: row.step, jobId, version: versionOf(row.version), work: { ...mine, claim: mine.claim } };
}

/** One job of the outbox. Throws only to be tried again as it is, with nothing counted. */
export async function runWork(deps: AppExecutionDeps, job: OutboxJob): Promise<void> {
  const { workId, appId } = job.payload as { workId: string; appId: string };
  const taken = await take(deps, workId, job.id);
  if (taken) {
    const { answer, begun } = await call(deps, taken);
    const fault = answer.ok ? null : await faultOf(deps, answer.error, begun);
    if (fault === "away") {
      await deps.db.update(work).set({ claim: null, claimedAt: null }).where(isHeld(taken));
      throw new BusyJobError("the App sandbox takes no work now", APP_SANDBOX_AWAY_MS);
    }
    // It may have been another one's fault that ended the process, unless it ran alone.
    if (fault === "ended" && !taken.work.solo) await again(deps, taken);
    else if (taken.step) await stepEnded(deps, { ...taken, step: taken.step }, answer, begun.step);
    else await passEnded(deps, taken, answer);
  }
  await fillPlaces(deps, { id: appId, orgId: job.orgId ?? "" });
}

/** The work, for as long as this try holds it. */
const isHeld = ({ work: { id, claim } }: Taken) => and(eq(work.id, id), eq(work.claim, claim));

/** What the platform refused in the call and whether its Step began, as the call went. */
interface Begun {
  step: boolean;
  refused: AppFailure[];
}

async function call(deps: AppExecutionDeps, taken: Taken): Promise<{ answer: AppAnswer; begun: Begun }> {
  const { ex, step, version, work } = taken;
  const app = { id: ex.appId, orgId: ex.orgId };
  const begun: Begun = { step: false, refused: [] };
  const caller: AppCaller = { via: "execution", person: ex.startedBy.person, agent: ex.startedBy.agent };
  const accounts = accountsAsked(version.declaration);
  const asStep = answerApp({ ...deps, executions: deps }, app, {
    readOnly: false,
    caller,
    ...accounts,
    hosts: declaredHosts(version.declaration),
    step: step ? { execution: ex.id, step: step.id, claim: work.claim } : undefined,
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
      if (error instanceof AppRefusal) begun.refused.push(error.failure);
      throw error;
    }
  };
  const answer = await deps.appSandbox
    .call({
      version: { id: version.id, appId: ex.appId, orgId: ex.orgId },
      program: () => appVersionProgram(deps, version),
      kind: step ? "step" : "body",
      name: ex.name,
      caller,
      timeoutMs: step?.options?.timeoutMs,
      ask,
    })
    .catch((error) => {
      // The Version's files couldn't be read: the storage's fault, and nothing ran.
      deps.log?.warn("an execution's code couldn't be run", { executionId: ex.id, error: String(error) });
      throw new BusyJobError(`its code couldn't be read: ${error}`, APP_SANDBOX_AWAY_MS);
    });
  return { answer: (await deps.accounts?.clean(app, accounts, answer)) ?? answer, begun };
}

const IN_FLIGHT: AppLimitInFlight[] = ["calls_in_flight", "bytes_in_flight"];

/**
 * Whether it was the platform that failed and not what ran. `ended`: the app's process ended under it. `away`: there is
 * no App sandbox, or no room in it. Null: the app's code failed, a refusal of the platform's it let through included.
 */
async function faultOf(
  { appSandbox }: AppExecutionDeps,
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

/** As words of the app's own, all of it is made fit to be kept: what can't be would have the Step run for ever. */
function errorOf({ code, what, reason, appCode, message }: AppFailure, logs: AppAnswer["logs"]): StepError {
  const said = (text: string | undefined) => (text ? pgSafeText(cutText(text, APP_STEP_ERROR_CHARS)) : undefined);
  // What else it threw goes to its log alone: the last line there says it.
  const thrown = code === "failed" ? logs.filter(({ level }) => level === "error").at(-1)?.text : undefined;
  return {
    code,
    what: said(what),
    reason: said(reason),
    appCode: said(appCode),
    message: said(message ?? thrown),
  };
}

/** It ran out of time or its process ended, which says nothing of what the code decided. */
const hadBadLuck = ({ code }: StepError) => code === "timed_out" || code === "unreachable";

/** When it is tried again after so many failures. Null: no more. */
function retryAt({ limit, delayMs, backoff }: Policy, failures: number, now: Date): Date | null {
  if (failures > limit) return null;
  const times = backoff === "constant" ? 1 : backoff === "linear" ? failures : 2 ** (failures - 1);
  return new Date(now.getTime() + Math.min(delayMs * times, APP_STEP_RETRY_MAX_MS));
}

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

async function stepEnded(
  deps: AppExecutionDeps,
  taken: Taken & { step: ExecutionStep },
  answer: AppAnswer,
  begun: boolean,
) {
  const { step } = taken;
  const result = answer.ok ? z.object({ result: z.unknown() }).safeParse(answer.value) : null;
  await settle(deps, taken, async (tx, ex, now) => {
    const error = answer.ok ? undefined : errorOf(answer.error, answer.logs);
    if ((!begun && !(error && hadBadLuck(error))) || (result && !result.success)) {
      // The body never came to its Step: it went another way, or threw on it.
      await tx.update(work).set(NO_PLACE).where(eq(work.id, step.id));
      await haltExecution(tx, ex, { why: error ? "body_failed" : "another_path", op: step.name, error });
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
      return;
    }
    await tx
      .update(steps)
      .set({ tries: tried(error, true) })
      .where(eq(steps.id, step.id));
    const failures = taken.work.failures + 1;
    const at = error.code === "app_error" ? null : retryAt(step.options?.retries ?? RETRIES, failures, now);
    if (at) {
      await tx
        .update(work)
        .set({ ...NO_PLACE, failures, dueAt: at })
        .where(eq(work.id, step.id));
      return;
    }
    // Its receipts stay: whoever has it tried again must not have its writes made twice.
    await tx.delete(work).where(eq(work.id, step.id));
    await endOps(tx, ex, [{ id: step.id, error }], now);
  });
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
          ms: ms.optional(),
          until: z.iso.datetime().optional(),
          execution: z.uuid().optional(),
        }),
      )
      .min(1),
  }),
]);
type Reached = Extract<z.infer<typeof passAnswer>, { reached: unknown }>["reached"][number];

const optionsOf = ({ retries, timeoutMs }: Reached): schema.WorkspaceAppStepOptions => ({
  retries: {
    limit: Math.min(Math.trunc(retries?.limit ?? RETRIES.limit), APP_STEP_MAX_RETRIES),
    delayMs: Math.min(retries?.delayMs ?? RETRIES.delayMs, APP_STEP_RETRY_MAX_MS),
    backoff: retries?.backoff ?? RETRIES.backoff,
  },
  timeoutMs: Math.max(1, Math.min(timeoutMs ?? APP_CALL_MS.step ?? APP_STEP_MAX_MS, APP_STEP_MAX_MS)),
});
/** When a sleep or a wait is over. Past its longest life an execution is Halted, so no time is later than that. */
function overAt({ ms, timeoutMs, until }: Reached, now: Date): Date | null {
  const latest = now.getTime() + APP_EXECUTION_MS;
  if (until !== undefined) return new Date(Math.min(Date.parse(until), latest));
  const length = ms ?? timeoutMs;
  return length === undefined ? null : new Date(Math.min(now.getTime() + length, latest));
}

async function passEnded(deps: AppExecutionDeps, taken: Taken, answer: AppAnswer) {
  const app = { id: taken.ex.appId, orgId: taken.ex.orgId };
  const came = answer.ok ? passAnswer.safeParse(answer.value) : null;
  let waitsForEnds = false;
  const ex = await settle(deps, taken, async (tx, ex, now) => {
    const failed = (error: StepError) => haltExecution(tx, ex, { why: "body_failed", error });
    if (!answer.ok) {
      const error = errorOf(answer.error, answer.logs);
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
    if ("off" in pass) return haltExecution(tx, ex, { why: "another_path", op: pass.off[1] });
    if ("failed" in pass) {
      const [kind, name, nth] = pass.failed;
      const [step] = await tx
        .select({ error: steps.error })
        .from(steps)
        .where(and(eq(steps.executionId, ex.id), eq(steps.kind, kind), eq(steps.name, name), eq(steps.nth, nth)));
      return haltExecution(tx, ex, { why: "step_failed", op: name, error: step?.error ?? undefined });
    }
    // Among what it came to is what an earlier pass did: still open, or ended since this one was told.
    const known = await tx.$count(
      steps,
      and(eq(steps.executionId, ex.id), or(eq(steps.state, "open"), gt(steps.seq, taken.ex.seq))),
    );
    if (ex.steps + pass.reached.length - known > APP_EXECUTION_STEPS)
      return haltExecution(tx, ex, { why: "too_many_steps" });
    // An app hears of its own executions alone, and nothing would ever end the wait for one that isn't there.
    const others = [...new Set(pass.reached.flatMap(({ execution }) => execution ?? []))];
    let its = 0;
    await inBatches(others, async (some) => {
      its += await tx.$count(executions, and(eq(executions.appId, ex.appId), inArray(executions.id, some)));
    });
    if (its < others.length) return failed({ code: "failed", reason: "no_such_execution" });

    const rows = pass.reached.map((one) => {
      const [kind, name, nth] = one.op;
      return {
        orgId: ex.orgId,
        executionId: ex.id,
        kind,
        name,
        nth,
        createdAt: now,
        options: kind === "do" ? optionsOf(one) : null,
        dueAt: kind === "do" ? null : overAt(one, now),
        waitsFor: kind === "wait" ? one.execution : undefined,
      };
    });
    const made: Pick<ExecutionStep, "id" | "kind" | "name" | "waitsFor">[] = [];
    await inBatches(rows, async (some) => {
      const shown = { id: steps.id, kind: steps.kind, name: steps.name, waitsFor: steps.waitsFor };
      made.push(...(await tx.insert(steps).values(some).onConflictDoNothing().returning(shown)));
    });
    const toRun = made.filter(({ kind }) => kind === "do");
    await inBatches(toRun, (some) =>
      tx
        .insert(work)
        .values(
          some.map(({ id }) => ({ id, orgId: ex.orgId, appId: ex.appId, executionId: ex.id, stepId: id, dueAt: now })),
        ),
    );
    await tx.delete(work).where(eq(work.id, ex.id));
    ex.steps += made.length;
    ex.state = await standingStill(tx, ex);
    await tx.update(executions).set({ steps: ex.steps, state: ex.state }).where(eq(executions.id, ex.id));
    for (const { id, kind, name, waitsFor } of made) {
      if (kind !== "wait") continue;
      waitsForEnds ||= waitsFor !== null;
      const event = waitsFor ? null : await takeEvent(tx, ex.id, name);
      if (event !== null) await endOps(tx, ex, [{ id, value: event }], now);
    }
    // Something ended while the body ran, which this pass wasn't told of.
    if (ex.seq > taken.ex.seq) {
      ex.state = "running";
      await tx.update(executions).set({ state: "running" }).where(eq(executions.id, ex.id));
      await passDue(tx, ex, now);
    }
  });
  if (!ex) return;
  if (waitsForEnds) await tellEnds(deps, { waiting: ex.id });
  // Its turn is free, whether it ended or was Halted.
  if (ex.state !== "done" && ex.state !== "halted") return;
  if (ex.state === "done") await tellEnds(deps, { ended: ex.id });
  if (ex.atOnce !== null || ex.per !== null) await giveTurns(deps, app, ex.name);
}
