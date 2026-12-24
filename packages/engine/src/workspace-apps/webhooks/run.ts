/**
 * Handles one kept call (ADR 0406 §1, §5). Nothing of it is held in this process: what it came to is written in one
 * transaction, by the claim it was taken with, and a server that ends before leaves it to be done again.
 */
import { APP_HANDLER_WAITS_MS, APP_SANDBOX_AWAY_MS, type AppAnswer, AppRefusal } from "@agenteschat/adapters";
import { and, eq, isNotNull, schema, type Transaction } from "@agenteschat/db";
import { sha256 } from "../../crypto";
import { BusyJobError, type OutboxJob } from "../../outbox";
import { callAppWebhook } from "../call";
import type { AppRef } from "../database";
import { tellOfHalted } from "../executions/halted";
import { jobDone } from "../executions/line";
import { type Begun, errorOf, faultOf, UPDATING_MS } from "../executions/run";
import { holdApp } from "../executions/state";
import { isUpdating } from "../migrations";
import { pauseReason, stateColumns, stateOf } from "../standing";
import { versionOf } from "../versions";
import { whileAllowed } from "../while-allowed";
import { webhookOf } from "./approved";
import { judge } from "./judge";
import { fillCalls } from "./line";
import { cleaned, handing, type ToldCall } from "./receive";
import {
  type AppCallHaltedWhy,
  type AppWebhook,
  type AppWebhookDeps,
  bodies,
  calls,
  dropBodies,
  haltCalls,
  lockWebhook,
  NO_PLACE,
  type WebhookCall,
  webhooks,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

const { workspaceAppExecutions: executions } = schema;

/** Its approval was taken back, or it was decided on, as it ran. */
class Gone extends Error {}

type Taken = NonNullable<Awaited<ReturnType<typeof take>>>;

/** Null: there is nothing to do of it now, and it is back in the line if it is still to be done. */
async function take(deps: AppWebhookDeps, app: AppRef, callId: string, jobId: string) {
  const { db, appDatabases } = deps;
  const [found] = await db
    .select({ call: calls, webhook: webhooks, updating: isUpdating, version: workspaceAppVersions, ...stateColumns() })
    .from(calls)
    .innerJoin(webhooks, eq(webhooks.id, calls.webhookId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, calls.appId))
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(eq(calls.id, callId));
  const leave = (write?: (tx: Transaction) => Promise<unknown>) =>
    db.transaction(async (tx) => {
      await write?.(tx);
      await jobDone(tx, jobId);
      return null;
    });
  if (found?.call.state !== "kept" || !found.call.queuedAt) return leave();
  const { webhook } = found;
  const standing = stateOf(found);
  const its = eq(calls.id, callId);
  if (pauseReason(standing) || webhook.pausedAt)
    return leave((tx) =>
      tx
        .update(calls)
        .set({ ...NO_PLACE, live: false })
        .where(its),
    );
  const version = found.version && versionOf(found.version);
  const why: AppCallHaltedWhy | null = !webhook.approvedAt
    ? "taken_back"
    : !version || !webhookOf(version.declaration, webhook.name)
      ? "not_declared"
      : null;
  if (why || !version) {
    await leave((tx) => haltCalls(tx, its, why ?? "not_declared", deps.now?.() ?? new Date()));
    await tellOfHalted(deps, app);
    return null;
  }
  if (found.updating) throw new BusyJobError("the app is being updated", UPDATING_MS);
  if (appDatabases && appDatabases.status().state !== "on")
    throw new BusyJobError("the apps' databases take no statement now", APP_SANDBOX_AWAY_MS);
  const [mine] = await db
    .update(calls)
    .set({ claim: crypto.randomUUID() })
    .where(and(its, eq(calls.state, "kept"), isNotNull(calls.queuedAt)))
    .returning();
  if (!mine?.claim) return null;
  return { call: { ...mine, claim: mine.claim }, webhook, version, standing, jobId };
}

const isHeld = ({ call: { id, claim } }: { call: WebhookCall & { claim: string } }) =>
  and(eq(calls.id, id), eq(calls.claim, claim), eq(calls.state, "kept"));

/** One job of the outbox. Throws only to be tried again as it is, with nothing counted. */
export async function runCall(deps: AppWebhookDeps, line: { wentAway: () => void }, job: OutboxJob): Promise<void> {
  const { callId, appId } = job.payload as { callId: string; appId: string };
  const app = { id: appId, orgId: job.orgId ?? "" };
  const taken = await take(deps, app, callId, job.id);
  if (taken) await handle(deps, line, app, taken);
  await fillCalls(deps, app);
}

async function handle(deps: AppWebhookDeps, line: { wentAway: () => void }, app: AppRef, taken: Taken): Promise<void> {
  const { db } = deps;
  const { call, webhook, version, standing } = taken;
  const [brought] = await db.select({ told: bodies.told }).from(bodies).where(eq(bodies.callId, call.id));
  // Decided on since.
  if (!brought) return;
  const read = async () => {
    const [found] = await db.select({ body: bodies.body }).from(bodies).where(eq(bodies.callId, call.id));
    if (!found) throw new AppRefusal({ code: "stopping", reason: "cancelled", retryable: false });
    return found.body;
  };
  const begun: Begun = { step: false, refused: [] };
  const asked = { any: false };
  const refused = (error: unknown) => {
    if (error instanceof AppRefusal) begun.refused.push(error.failure);
  };
  const stands = async () => {
    const [one] = await db.select({ id: calls.id }).from(calls).where(isHeld(taken));
    return one ? null : new Gone();
  };
  const began = performance.now();
  let answer: AppAnswer;
  try {
    answer = await whileAllowed(stands, undefined, (signal) =>
      callAppWebhook(deps, version, standing, {
        kind: "handler",
        webhook: webhook.name,
        id: call.id,
        input: { ...(JSON.parse(brought.told) as ToldCall), bytes: call.bodyBytes },
        signal,
        ask: handing(read, asked, refused),
      }),
    );
  } catch (error) {
    if (error instanceof Gone) return;
    // The Version's files couldn't be read: the storage's fault, and nothing ran.
    deps.log?.warn("a webhook's code couldn't be run", { callId: call.id, error: String(error) });
    await db.update(calls).set({ claim: null }).where(isHeld(taken));
    throw new BusyJobError(`its code couldn't be read: ${error}`, APP_SANDBOX_AWAY_MS);
  }
  const ms = Math.round(performance.now() - began);
  begun.step = asked.any;
  // Paused between the look and the call: none of its code ran.
  const isPaused = !answer.ok && answer.error.code === "paused" && !begun.step;
  const fault = answer.ok || isPaused ? null : await faultOf(deps, answer.error, begun);
  if (fault === "away") {
    line.wentAway();
    await db.update(calls).set({ claim: null }).where(isHeld(taken));
    throw new BusyJobError("the App sandbox takes no work now", APP_SANDBOX_AWAY_MS);
  }
  const halted = await db.transaction(async (tx) => {
    if (!(await holdApp(tx, app))) return false;
    const now = deps.now?.() ?? new Date();
    const locked = await lockWebhook(tx, eq(webhooks.id, webhook.id));
    const [held] = await tx.select({ id: calls.id }).from(calls).where(isHeld(taken)).for("update");
    await jobDone(tx, taken.jobId);
    if (!locked || !held) return false;
    const its = eq(calls.id, call.id);
    if (isPaused) {
      await tx
        .update(calls)
        .set({ ...NO_PLACE, live: false })
        .where(its);
      return false;
    }
    if (answer.ok) {
      await tx
        .update(calls)
        .set({ ...NO_PLACE, state: "handled", ms, error: null, dueAt: null, endedAt: now })
        .where(its);
      await dropBodies(tx, app, [call.id]);
      const [started] = await tx
        .select({ id: executions.id })
        .from(executions)
        .where(eq(executions.webhookCallId, call.id))
        .limit(1);
      if (!started) await judge(tx, locked, call.id, false, now);
      return false;
    }
    return failed(tx, locked, taken, answer, ms, now);
  });
  if (halted) await tellOfHalted(deps, app);
}

/** Tried again after its wait, or Halted. True: it is. */
async function failed(
  tx: Transaction,
  webhook: AppWebhook,
  { call }: Taken,
  answer: Extract<AppAnswer, { ok: false }>,
  ms: number,
  now: Date,
): Promise<boolean> {
  const error = cleaned(errorOf(answer.error, answer.logs));
  const attempts = call.attempts + 1;
  const wait = APP_HANDLER_WAITS_MS[attempts - 1];
  const its = eq(calls.id, call.id);
  if (wait !== undefined) {
    await tx
      .update(calls)
      .set({ ...NO_PLACE, attempts, ms, error, dueAt: new Date(now.getTime() + wait) })
      .where(its);
    return false;
  }
  await tx.update(calls).set({ attempts, ms, error }).where(its);
  await haltCalls(tx, its, "failed", now);
  await tx
    .update(calls)
    .set({ what: alike(error) })
    .where(its);
  await judge(tx, webhook, call.id, true, now);
  return true;
}

/** The same for calls that failed the same way, whatever numbers and ids are in what was said. */
function alike({ code, reason, appCode, what, message }: ReturnType<typeof errorOf>): string {
  const words = (text = "") => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "#").replace(/\d+/g, "#");
  return sha256(JSON.stringify([code, reason, appCode, words(what), words(message)])).slice(0, 16);
}
