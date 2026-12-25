/**
 * An app's code hears what becomes of its accounts (ADR 0408 §7): `onChange`, once for each change, in the order of each key.
 * Every change is noted with what changed the account (`noteChange`), so nothing here is asked to. Off where there is no App
 * sandbox.
 */
import { enqueue, type OutboxJob } from "../../outbox";
import type { AppRef } from "../database/records";
import { APP_HALTED_JOB, type HaltedOver } from "../executions/halted";
import type { Asking } from "../requests";
import { type AccountChangeAct, decideAccountChanges } from "./decide";
import { dropForgottenChanges } from "./halted";
import { appsWithChanges, feedChanges, freeChangePlaces } from "./line";
import { runChange } from "./run";
import type { AppAccountChangeDeps } from "./state";

export { ACCOUNT_CHANGE_ACTS, type AccountChangeAct } from "./decide";
export type { AppAccountChangeDeps } from "./state";

export interface AppAccountChanges {
  /** The outbox's handler of `ACCOUNT_CHANGE_JOB`. */
  run(job: OutboxJob): Promise<void>;
  /** The app may act again, or something became of an account of it. */
  goOn(app: AppRef): Promise<void>;
  /** A person has the ones its code never took told again, or lets go of them. */
  decide(asking: Asking, what: { account: string; act: AccountChangeAct }): Promise<{ count: number }>;
  /** Every second: what is to be tried again. */
  tick(): Promise<void>;
  /** Every minute: places left behind, and those Halted for 30 days. */
  sweep(): Promise<void>;
}

export function createAppAccountChanges(deps: AppAccountChangeDeps): AppAccountChanges {
  const clock = () => deps.now?.() ?? new Date();
  const isOn = async () => (await deps.appSandbox.status()).state === "on";
  return {
    run: (job) => runChange(deps, job),
    async goOn(app) {
      if (await isOn()) await feedChanges(deps, app);
    },
    decide: (asking, what) => decideAccountChanges(deps, asking, what),
    async tick() {
      const apps = await appsWithChanges(deps, clock());
      if (apps.length === 0 || !(await isOn())) return;
      for (const app of apps) await feedChanges(deps, app);
    },
    async sweep() {
      const now = clock();
      await freeChangePlaces(deps, now);
      await dropForgottenChanges(deps, now, (tx, { app, count, account }) => {
        const over: HaltedOver = { cancelled: count, changes: true, account, at: now.toISOString() };
        return enqueue(tx, { orgId: app.orgId, kind: APP_HALTED_JOB, payload: { appId: app.id, ...over } });
      });
    },
  };
}
