/** Pages of an app's browser that wait for a person (ADR 0411 §10). Off where there is no App sandbox. */
import type { BrowserInputEvent, PubSub } from "@agenteschat/adapters";
import type { MachineCaller } from "../../machine-hub";
import type { OutboxJob } from "../../outbox";
import type { AppExecutionDeps } from "../executions/state";
import {
  endControl,
  type HandOffAsking,
  type HandOffPage,
  leaveControl,
  lookAt,
  readHandOff,
  type Seen,
  takeControl,
  useControl,
} from "./control";
import { settleHandOff } from "./settle";
import { type Watching, watchVisit } from "./watch";

export type { HandOffShown } from "./card";
export type { HandOffAsking, HandOffPage, Seen } from "./control";
export { HAND_OFF_JOB, type HandOffState } from "./state";
export type { Watching } from "./watch";

export interface HandOffDeps extends AppExecutionDeps {
  pubsub?: PubSub;
  machines: Pick<MachineCaller, "call">;
}

export interface AppHandOffs {
  deps: HandOffDeps;
  /** Job `HAND_OFF_JOB`. */
  run(job: OutboxJob): Promise<void>;
  read(asking: HandOffAsking): Promise<HandOffPage>;
  take(asking: HandOffAsking): Promise<HandOffPage>;
  /** They are done, or give up: the app's code hears it and has the browser again. */
  end(asking: HandOffAsking, how: "done" | "given_up"): Promise<HandOffPage>;
  /** They go away, and it waits for somebody again. */
  leave(asking: HandOffAsking): Promise<HandOffPage>;
  look(asking: HandOffAsking, not?: string): Promise<Seen>;
  use(asking: HandOffAsking, what: { events: BrowserInputEvent[]; back?: true }): Promise<{ kept: boolean }>;
  /** What an open Visit shows, for whoever looks after the app: nothing of theirs reaches the page. */
  watch(asking: Watching, not?: string): Promise<Seen>;
}

export function createAppHandOffs(deps: HandOffDeps): AppHandOffs {
  return {
    deps,
    run: (job) => settleHandOff(deps, job),
    read: (asking) => readHandOff(deps.db, asking),
    take: (asking) => takeControl(deps, asking),
    end: (asking, how) => endControl(deps, asking, how),
    leave: (asking) => leaveControl(deps, asking),
    look: (asking, not) => lookAt(deps, asking, not),
    use: (asking, what) => useControl(deps, asking, what),
    watch: (asking, not) => watchVisit(deps, asking, not),
  };
}
