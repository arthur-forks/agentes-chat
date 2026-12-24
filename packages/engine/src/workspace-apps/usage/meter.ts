/**
 * What a server counts of apps as it calls them (ADR 0413 §3): in memory, and written down together every few seconds, so
 * no call waits for a count. A server that ends without its shutdown loses those seconds of counts, and nothing else.
 */
import { APP_USAGE_WRITTEN_MS, type AppFailure, AppRefusal, type AppSandbox } from "@agenteschat/adapters";
import type { Database } from "@agenteschat/db";
import type { AppRef } from "../database/records";
import { type AppMeasure, type AppUse, addUse, dayOf } from "./store";
import { refusalWord, wayOf } from "./words";

export interface AppMeter {
  count(app: AppRef, measure: AppMeasure, amount?: number, word?: string): void;
  /** What the platform refused of an app, where it is of those that are counted. */
  refused(app: AppRef, failure: Pick<AppFailure, "code" | "what">): void;
  /** Writes down what is counted so far. */
  flush(): Promise<void>;
}

export interface AppMeterDeps {
  db: Database;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  now?: () => Date;
}

export function createAppMeter({ db, log, now = () => new Date() }: AppMeterDeps): AppMeter {
  let counted = new Map<string, AppUse>();
  let timer: Timer | undefined;
  let writing: Promise<void> = Promise.resolve();

  const add = (use: AppUse) => {
    const name = [use.orgId, use.appId, use.day, use.measure, use.word].join(" ");
    const there = counted.get(name);
    if (there) there.amount += use.amount;
    else counted.set(name, use);
    timer ??= setTimeout(() => void flush(), APP_USAGE_WRITTEN_MS);
    timer.unref?.();
  };

  async function write() {
    clearTimeout(timer);
    timer = undefined;
    if (counted.size === 0) return;
    const uses = [...counted.values()];
    counted = new Map();
    try {
      await db.transaction((tx) => addUse(tx, uses));
    } catch (error) {
      log?.warn("what apps used wasn't written down yet", { error: String(error) });
      uses.forEach(add);
    }
  }
  const flush = () => {
    writing = writing.then(write);
    return writing;
  };

  const count: AppMeter["count"] = ({ id: appId, orgId }, measure, amount = 1, word = "") =>
    add({ orgId, appId, day: dayOf(now()), measure, word, amount });
  return {
    count,
    refused(app, failure) {
      const word = refusalWord(failure);
      if (word) count(app, "refusals", 1, word);
    },
    flush,
  };
}

/** The App sandbox, with what goes through it counted: its calls, its builds, and what the platform refused in a call. */
export function meteredSandbox(sandbox: AppSandbox, meter: AppMeter): AppSandbox {
  return {
    ...sandbox,
    async call(call) {
      const app = { id: call.version.appId, orgId: call.version.orgId };
      // As it begins: a Listener's copy may run for days.
      meter.count(app, "calls", 1, wayOf(call));
      const met = new Set<string>();
      const refused = (failure: AppFailure) => {
        met.add(failure.code);
        meter.refused(app, failure);
      };
      const answer = await sandbox.call({
        ...call,
        async ask(request, whole) {
          try {
            return await call.ask(request, whole);
          } catch (error) {
            if (error instanceof AppRefusal) refused(error.failure);
            throw error;
          }
        },
      });
      // What its code met and let through is that refusal again.
      if (!answer.ok && !met.has(answer.error.code)) refused(answer.error);
      return answer;
    },
    build(build) {
      if (!build.byPlatform) meter.count({ id: build.appId, orgId: build.orgId }, "builds");
      return sandbox.build(build);
    },
  };
}
