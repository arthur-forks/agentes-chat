/**
 * Messages (ADR 0406 §6): an app's code is told of what is said in the channels it reads and answered under its own posts,
 * what was edited or deleted of it too. The triggers note each as it is written (the migrations `workspace_apps` and
 * `workspace_app_hears`), so nothing here is asked to. It is told of the places it loses as well (`taken-back.ts`). Off
 * where there is no App sandbox.
 */
import type { OutboxJob } from "../../outbox";
import type { AppRef } from "../database";
import { type AskingMessages, resumeMessages } from "./decide";
import { forgetMessages } from "./forget";
import { appsWithMessages, feedMessages, freeMessagePlaces } from "./line";
import { runMessage } from "./run";
import type { AppMessageDeps } from "./state";
import { appsThatLostPlaces, feedTakenBack, forgetTakenBack, freeTakenBack, runTakenBack } from "./taken-back";

export type { AskingMessages } from "./decide";
export type { AppMessageDeps } from "./state";

export interface AppMessages {
  readonly deps: AppMessageDeps;
  /** The outbox's handler of `MESSAGE_JOB`. */
  run(job: OutboxJob): Promise<void>;
  /** The app may act again: it is told of what was said meanwhile. */
  goOn(app: AppRef): Promise<void>;
  /** A person has them go on, that the platform paused. */
  resume(asking: AskingMessages): Promise<void>;
  /** Every second: what was said since, and what is to be tried again. */
  tick(): Promise<void>;
  /** Every minute: places left behind, and what waited too long to be told at all. */
  sweep(): Promise<void>;
}

export function createAppMessages(deps: AppMessageDeps): AppMessages {
  const clock = () => deps.now?.() ?? new Date();
  const isOn = async () => (await deps.appSandbox.status()).state === "on";
  const goOn = async (app: AppRef) => {
    if (!(await isOn())) return;
    await feedTakenBack(deps, app);
    await feedMessages(deps, app);
  };
  return {
    deps,
    run: (job) => ("need" in job.payload ? runTakenBack : runMessage)(deps, job),
    goOn,
    resume: async (asking) => goOn(await resumeMessages(deps, asking)),
    async tick() {
      const now = clock();
      const [lost, apps] = [await appsThatLostPlaces(deps, now), await appsWithMessages(deps, now)];
      if (lost.length + apps.length === 0 || !(await isOn())) return;
      for (const app of lost) await feedTakenBack(deps, app);
      for (const app of apps) await feedMessages(deps, app);
    },
    async sweep() {
      await freeMessagePlaces(deps, clock());
      await freeTakenBack(deps, clock());
      await forgetMessages(deps, clock());
      await forgetTakenBack(deps, clock());
    },
  };
}
