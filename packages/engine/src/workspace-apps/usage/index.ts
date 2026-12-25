import type { PubSub } from "@agenteschat/adapters";
import type { Database } from "@agenteschat/db";
import type { StandingSandbox } from "../standing-sandbox";
import { createUsedReader } from "./batches";
import { settleComputing } from "./computing";
import { forgetAppUsage, readAppBytes } from "./store";

export { pauseForComputing, settleComputing, sweepComputing } from "./computing";
export { type AppMeter, createAppMeter, meteredSandbox } from "./meter";
export {
  APP_USAGE_SHOWN_DAYS,
  type AppCount,
  type AppsUsage,
  type AppUsage,
  appUsage,
  countsOf,
  type UsageSpan,
  workspaceAppsUsage,
} from "./read";
export { APP_LIMIT_JOB, type AppMeasure, type AppUse, addUse, forgetAppUsage, readAppBytes } from "./store";
export { computedMs, countedApps } from "./sums";
export { tellOfLimit } from "./told";
export { APP_REFUSAL_CODES, APP_REFUSAL_LIMITS, APP_WAYS } from "./words";

export interface AppUsageKeeper {
  /** Every few seconds: what the App sandbox counted, and the limits of the workspaces it is of. */
  tick(): Promise<void>;
  /** Every hour: what apps keep, and the days that are too old. */
  sweep(): Promise<void>;
}

export function createAppUsage(deps: {
  db: Database;
  pubsub?: PubSub;
  appSandbox: Pick<StandingSandbox, "used">;
  now?: () => Date;
}): AppUsageKeeper {
  const read = createUsedReader(deps);
  return {
    async tick() {
      for (const orgId of await read()) await settleComputing(deps, orgId);
    },
    async sweep() {
      await readAppBytes(deps.db, deps.now?.());
      await forgetAppUsage(deps.db, deps.now?.());
    },
  };
}
