/**
 * What is decided on an app's executions (ADR 0405 §6 to §8): a Halted one is tried again or cancelled, one that runs is
 * cancelled. A person decides who looks after the app, for one or for all that Halted on the same thing, and so does the
 * app's own code, for one of its own.
 */
import { and, type Executor, eq, inArray, isNull, or, sql, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { ConflictError, NotFoundError } from "../../errors";
import { requireActiveMembership } from "../../organizations";
import { isBuilt } from "../builds";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { type Asking, appArchived, managedApp } from "../requests";
import { assertAppCanWork } from "../standing";
import { versionOf } from "../versions";
import { cancelThese } from "./cancel";
import { tellEnds } from "./events";
import { type AppHaltedOn, haltedOn, tellOfHalted } from "./halted";
import { feedLine } from "./line";
import {
  type AppExecutionDeps,
  type Execution,
  executions,
  giveTurns,
  holdApp,
  inBatches,
  keepReceipt,
  liveVersion,
  lockStarts,
  receiptOf,
  steps,
  watchName,
  work,
  workspaceAppVersions,
} from "./state";

export const APP_EXECUTION_ACTS = ["retry", "cancel"] as const;
export type AppExecutionAct = (typeof APP_EXECUTION_ACTS)[number];

export interface AppDecision {
  act: AppExecutionAct;
  which: { id: string } | AppHaltedOn;
  /**
   * With `retry`, the Version it goes on with: the live one (`current`) or the one it was on before it moved (`before`).
   * Left out: the one it is on.
   */
  on?: "current" | "before";
}

/** It would be Halted again at once, so nothing but a cancel is offered. */
export const onlyCancels = ({ halt }: Pick<Execution, "halt">) =>
  halt?.why === "too_old" || halt?.why === "too_many_steps";

const tooFarGone = () =>
  new ConflictError(
    "This execution would be halted again at once, so it can only be cancelled",
    "workspace_app.only_cancel",
  );
const versionUnfit = () =>
  new ConflictError(
    "The execution can't go on with that Version: it isn't there any more, or has no such function",
    "workspace_app.version_unfit",
  );

/**
 * A person's word on executions of an app they look after, and an audit entry of it. Answers how many it was for: those
 * that somebody else decided on meanwhile, or that ended, are not counted.
 */
export async function decideExecutions(
  deps: AppExecutionDeps,
  asking: Asking,
  { act, which, on }: AppDecision,
): Promise<{ count: number }> {
  const { orgId, userId } = asking;
  const now = deps.now?.() ?? new Date();
  const { app, decided } = await deps.db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, userId, orgId);
    const app = await managedApp(tx, asking, membership);
    // Under a hold people take away and do not add (ADR 0414 §2).
    if (act === "retry") await assertAppCanWork(tx, app);
    const held = await holdApp(tx, app);
    if (!held || held.pause === "archived") throw appArchived();
    await lockStarts(tx, app.id);
    const named = "id" in which ? and(eq(executions.appId, app.id), eq(executions.id, which.id)) : haltedOn(app, which);
    const found = await tx.select({ id: executions.id }).from(executions).where(named);
    if ("id" in which && found.length === 0)
      throw new NotFoundError("The app has no such execution", "workspace_app.no_execution");
    const ids = found.map(({ id }) => id);
    const decided = await (act === "cancel" ? cancelThese(tx, app, ids, now) : retryThese(tx, app, ids, now, on));
    // With one only: of many, each that can go on does.
    if (decided.length === 0 && "id" in which && act === "retry") await sayWhyNot(tx, which.id);
    if (decided.length > 0)
      await recordAudit(tx, {
        orgId,
        actor: { type: "person", id: userId },
        action: act === "retry" ? "workspace_app.executions_retried" : "workspace_app.executions_cancelled",
        target: { type: "workspace_app", id: app.id },
        details: {
          app: app.name,
          handle: app.handle,
          function: decided[0]?.name,
          count: decided.length,
          ...("id" in which && { execution: which.id }),
          ...(on && { on }),
        },
      });
    return { app, decided };
  });
  await afterwards(deps, app, decided);
  return { count: decided.length };
}

/** The app's own code decides on one of its executions. Throws the `AppRefusal` it meets. */
export async function decideOwn(
  deps: AppExecutionDeps,
  app: AppRef,
  { act, name, id, once }: { act: AppExecutionAct; name: string; id: string; once?: StepWrite },
): Promise<void> {
  const now = deps.now?.() ?? new Date();
  const decided = await deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held) throw refusal("not_running");
    await lockStarts(tx, app.id);
    // The one whose Step asks is held too, before that Step's work: whatever ends the Step takes them in that order.
    const asking = once && tx.select({ id: steps.executionId }).from(steps).where(eq(steps.id, once.step));
    const both = await tx
      .select()
      .from(executions)
      .where(and(eq(executions.appId, app.id), or(eq(executions.id, id), asking && inArray(executions.id, asking))))
      .orderBy(executions.id)
      .for("no key update");
    if (once && (await receiptOf(tx, once)) !== null) return [];
    const ex = both.find((one) => one.id === id && one.name === name);
    if (!ex || (ex.endedAt && ex.state !== "cancelled")) throw refusal("not_running");
    if (act === "retry" && ex.state === "cancelled") throw refusal("not_running");
    const decided = await (act === "cancel" ? cancelThese(tx, app, [id], now) : retryThese(tx, app, [id], now));
    if (act === "retry" && ex.state === "halted" && decided.length === 0)
      throw refusal("not_running", { reason: ex.halt?.why });
    if (once) await keepReceipt(tx, app.orgId, once, "null");
    return decided;
  });
  await afterwards(deps, app, decided);
}

/** What follows a decision once it is kept. */
export async function afterwards(deps: AppExecutionDeps, app: AppRef, decided: Execution[]): Promise<void> {
  if (decided.length === 0) return;
  const names = [...new Set(decided.map(({ name }) => name))];
  deps.appDatabases?.changed(app, names.map(watchName));
  if (decided.some(({ endedAt }) => endedAt)) await tellEnds(deps);
  // A turn is free, or is asked for again.
  for (const name of names) await giveTurns(deps, app, name);
  await tellOfHalted(deps, app);
  await feedLine(deps, app);
}

/** Throws why trying one again came to nothing, unless somebody else did it meanwhile or it ended. */
async function sayWhyNot(tx: Transaction, id: string): Promise<void> {
  const [ex] = await tx.select().from(executions).where(eq(executions.id, id));
  if (ex?.state === "halted") throw onlyCancels(ex) ? tooFarGone() : versionUnfit();
}

type OnVersion = Pick<Execution, "name" | "versionId" | "movedFromId">;
/** Which Version each of them is to go on with, by its id. A Version that can't run it is none. */
export async function versionsToGoOnWith(
  tx: Executor,
  app: AppRef,
  on: AppDecision["on"],
): Promise<(ex: OnVersion) => Promise<string | null>> {
  const live = on === "current" ? ((await liveVersion(tx, app))?.id ?? null) : null;
  const asked = (ex: OnVersion) => (on === "current" ? live : on === "before" ? ex.movedFromId : ex.versionId);
  const known = new Map<string, Promise<{ built: boolean; names: Set<string> }>>();
  const look = async (id: string) => {
    const [row] = await tx.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, id));
    if (!row) return { built: false, names: new Set<string>() };
    const names = new Set(Object.keys(versionOf(row).declaration.durable));
    return { built: await isBuilt(tx, row), names };
  };
  return async (ex) => {
    const id = asked(ex);
    if (!id) return null;
    const version = known.get(id) ?? look(id);
    known.set(id, version);
    const { built, names } = await version;
    return built && names.has(ex.name) ? id : null;
  };
}

/** Has those of these that are Halted go on. The caller holds the app and its starts. Answers those that go on. */
async function retryThese(
  tx: Transaction,
  app: AppRef,
  ids: string[],
  now: Date,
  on?: AppDecision["on"],
): Promise<Execution[]> {
  const versionFor = await versionsToGoOnWith(tx, app, on);
  const decided: Execution[] = [];
  await inBatches(ids, async (some) => {
    const halted = await tx
      .select()
      .from(executions)
      .where(and(inArray(executions.id, some), eq(executions.state, "halted"), isNull(executions.endedAt)))
      .orderBy(executions.id)
      .for("no key update");
    const to = new Map<string, Execution[]>();
    for (const ex of halted) {
      if (onlyCancels(ex)) continue;
      const version = await versionFor(ex);
      if (version) to.set(version, [...(to.get(version) ?? []), ex]);
    }
    for (const [versionId, its] of to) {
      await runAgain(tx, app, its, versionId, now);
      decided.push(...its);
    }
  });
  return decided;
}

async function runAgain(tx: Transaction, app: AppRef, some: Execution[], versionId: string, now: Date): Promise<void> {
  const ids = some.map(({ id }) => id);
  const at = sql`${now.toISOString()}::timestamptz`;
  await undoFailure(tx, ids);
  // What waits to be tried again on another Version is, at once, as the code there says it is to be tried.
  await tx.delete(work).where(
    and(
      inArray(
        work.executionId,
        some.filter((ex) => ex.versionId !== versionId).map(({ id }) => id),
      ),
      isNull(work.claim),
    ),
  );
  // One that shares its function's turns, or never had its own, stands in line for one, by when it was started.
  const inLine = sql`(${executions.beganAt} is null or ${executions.atOnce} is not null or ${executions.per} is not null)`;
  const going = await tx
    .update(executions)
    .set({
      state: sql`case when not ${inLine} then 'running' when ${executions.startsAt} > ${at} then 'sleeping' else 'waiting' end`,
      beganAt: sql`case when ${inLine} then null else ${executions.beganAt} end`,
      versionId,
      movedFromId: sql`case when ${executions.versionId} = ${versionId}::uuid then ${executions.movedFromId}
        when ${executions.movedFromId} = ${versionId}::uuid then null else ${executions.versionId} end`,
      movesToId: null,
      halt: null,
      haltedAt: null,
      remindedAt: null,
    })
    .where(inArray(executions.id, ids))
    .returning({ id: executions.id, beganAt: executions.beganAt });
  const goOn = going.filter(({ beganAt }) => beganAt);
  if (goOn.length > 0)
    await tx
      .insert(work)
      .values(goOn.map(({ id }) => ({ id, orgId: app.orgId, appId: app.id, executionId: id, dueAt: now })))
      .onConflictDoNothing();
}

/**
 * Takes back the failure each of these Halted on, for the body to go on as if it had never been told of it. The Step is open
 * again, and so are those that failed after it, which the body never came to see. Whatever it came to since it was told is
 * set aside with how it ended: none of it is done twice, should the body come to it again. Its next pass says which Steps
 * are to run (`run.ts`), with what the code it is on by then asks for them.
 */
async function undoFailure(tx: Transaction, ids: string[]): Promise<void> {
  const since = sql`workspace_app_executions e, workspace_app_execution_steps first
    where ${inArray(sql`e.id`, ids)} and first.id = (e.halt->>'step')::uuid and s.execution_id = e.id`;
  // Time that passes, and what is waited for, begin anew.
  await tx.execute(sql`delete from workspace_app_execution_steps s using ${since}
    and s.came_after >= first.seq and s.state = 'open' and s.kind <> 'do'`);
  await tx.execute(sql`delete from workspace_app_execution_work w using workspace_app_execution_steps s, ${since}
    and w.step_id = s.id and w.claim is null and s.came_after >= first.seq`);
  await tx.execute(sql`
    update workspace_app_execution_steps s set
      aside = s.aside or s.came_after >= first.seq,
      seq = null,
      state = case s.state when 'failed' then 'open' else s.state end,
      error = null,
      ended_at = case s.state when 'done' then s.ended_at end
    from ${since} and (s.came_after >= first.seq or (s.state = 'failed' and s.seq >= first.seq))`);
}
