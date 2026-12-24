/**
 * App webhooks (ADR 0406 §3 to §5, §7): the calls outside services make to an app's own public addresses, checked, kept and
 * handled by its code. Off where there is no App sandbox.
 */
import { APP_WEBHOOK_CALL_DAYS, APP_WEBHOOK_CALLS, APP_WEBHOOK_REPEAT_MS } from "@agenteschat/adapters";
import { and, count, desc, eq, gt, isNotNull, isNull, lt, lte, or } from "@agenteschat/db";
import { enqueue, type OutboxJob } from "../../outbox";
import type { AppRef } from "../database";
import { APP_HALTED_JOB, type HaltedOver } from "../executions/halted";
import { actsSql } from "../standing";
import type { CallAnswer } from "./answer";
import { dropForgottenCalls } from "./halted";
import { judgeStarted } from "./judge";
import { appsWithCalls, feedCalls, freeCallPlaces } from "./line";
import { createReceiver, type IncomingCall } from "./receive";
import { runCall } from "./run";
import { type AppWebhookDeps, calls, stepAside, workspaceApps } from "./state";

export { APP_HOOKS_PATH, addressOf, type WebhookAddresses } from "./address";
export { type CallAnswer, nobodyListens } from "./answer";
export type { WebhookReach } from "./approved";
export type { AppWebhookCheck } from "./check";
export * from "./decide";
export {
  type AppHaltedCalls,
  type AppWebhookCallLine,
  type AppWebhookPage,
  appWebhookCalls,
  appWebhookPage,
} from "./read";
export type { IncomingCall } from "./receive";
export {
  APP_CALL_HALTED_WHY,
  APP_CALL_REFUSED_WHY,
  type AppCallHaltedWhy,
  type AppCallRefusedWhy,
  type AppWebhookDeps,
} from "./state";

export interface AppWebhooks {
  readonly deps: AppWebhookDeps;
  /** Answers a call to an address, whoever makes it. */
  receive(call: IncomingCall): Promise<CallAnswer>;
  /** The outbox's handler of `WEBHOOK_CALL_JOB`. */
  run(job: OutboxJob): Promise<void>;
  /**
   * What the app stands at may have changed. Stopped, what waits for its turn waits among what is kept from now on, behind
   * whatever comes once it goes on. Else what was kept is handled.
   */
  goOn(app: AppRef): Promise<void>;
  /** Every second: the calls whose next try is due, and what a server that ended left kept. */
  tick(): Promise<void>;
  /** Every minute: places left behind, calls whose executions came to rest, and those Halted for 30 days. */
  sweep(): Promise<void>;
  /** Every hour: the record of the calls that are over, down to what is kept of it. */
  prune(): Promise<void>;
  /** Once what `receive` leaves for after its answer is done. */
  settled(): Promise<void>;
}

export function createAppWebhooks(deps: AppWebhookDeps): AppWebhooks {
  const { db } = deps;
  const clock = () => deps.now?.() ?? new Date();
  /** The App sandbox took no work the last time it was asked: what comes meanwhile is kept as while an app is stopped. */
  let isAway = false;
  const receiver = createReceiver(deps, { isAway: () => isAway });
  const line = {
    wentAway: () => {
      isAway = true;
    },
  };
  return {
    deps,
    receive: receiver.receive,
    settled: receiver.settled,
    run: (job) => runCall(deps, line, job),
    async goOn(app) {
      const [acts] = await db
        .select({ id: workspaceApps.id })
        .from(workspaceApps)
        .where(and(eq(workspaceApps.id, app.id), actsSql()));
      if (acts) await feedCalls(deps, app);
      else await stepAside(db, eq(calls.appId, app.id));
    },
    async tick() {
      const apps = await appsWithCalls(deps, clock());
      if (apps.length === 0 && !isAway) return;
      const isOn = (await deps.appSandbox.status()).state === "on";
      if (isOn && isAway) await stepAside(db, undefined);
      isAway = !isOn;
      if (isOn) for (const app of apps) await feedCalls(deps, app);
    },
    async sweep() {
      const now = clock();
      await freeCallPlaces(deps, now);
      await judgeStarted(deps, now);
      await dropForgottenCalls(deps, now, (tx, { app, count, webhook }) => {
        const over: HaltedOver = { cancelled: count, calls: true, webhook, at: now.toISOString() };
        return enqueue(tx, { orgId: app.orgId, kind: APP_HALTED_JOB, payload: { appId: app.id, ...over } });
      });
    },
    async prune() {
      const now = clock().getTime();
      const { appId, delivery, endedAt, id, receivedAt } = calls;
      // One whose delivery is still known stays for as long, however many there are.
      const forgotten = or(isNull(delivery), lt(receivedAt, new Date(now - APP_WEBHOOK_REPEAT_MS)));
      await db.delete(calls).where(lt(endedAt, new Date(now - APP_WEBHOOK_CALL_DAYS * 24 * 60 * 60_000)));
      const tooMany = await db
        .select({ appId })
        .from(calls)
        .where(isNotNull(endedAt))
        .groupBy(appId)
        .having(gt(count(), APP_WEBHOOK_CALLS));
      for (const one of tooMany) {
        const its = and(eq(appId, one.appId), isNotNull(endedAt));
        const newest = db.select({ id }).from(calls).where(its).orderBy(desc(id)).offset(APP_WEBHOOK_CALLS).limit(1);
        await db.delete(calls).where(and(its, forgotten, lte(id, newest)));
      }
    },
  };
}
