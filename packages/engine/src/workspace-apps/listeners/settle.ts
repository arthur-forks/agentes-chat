/** How a copy ended, and what becomes of its key (ADR 0407 §6). */
import {
  APP_COPY_STOPS,
  APP_KILL_REASONS,
  APP_LASTING_MS,
  APP_LISTENER_ENDINGS_IN_A_ROW,
  APP_LISTENER_STATUS_CHARS,
  APP_LISTENER_WAIT_MAX_MS,
  APP_LISTENER_WAIT_MS,
  APP_SANDBOX_AWAY_MS,
  type AppAnswer,
  type AppFailure,
} from "@agenteschat/adapters";
import { eq, type schema, type Transaction } from "@agenteschat/db";
import { errorOf } from "../failure";
import type { AppVersion } from "../versions";
import { type AppListenerEnd, endings, type ListenerRow, listeners, oneLine } from "./state";

export interface CopyEnd {
  reason: AppListenerEnd;
  /** Why its own code stopped it (`run.stop`). */
  said?: string;
  error?: schema.WorkspaceAppStepError;
  /** The App sandbox had no room for it. */
  noRoom?: true;
}

const isOneOf = <T extends string>(words: readonly T[], word: unknown): word is T =>
  (words as readonly unknown[]).includes(word);

/** `refused`: what the server refused the copy as it ran. `isOn`: the App sandbox runs apps now. */
export function endOf(
  answer: AppAnswer,
  refused: readonly AppFailure[],
  isOn: boolean,
  version: Pick<AppVersion, "id">,
): CopyEnd {
  if (answer.ok) {
    const { stopped } = (answer.value ?? {}) as { stopped?: unknown };
    return typeof stopped === "string" ? { reason: "app", said: stopped } : { reason: "returned" };
  }
  const { code, reason } = answer.error;
  const threw = (): CopyEnd => ({ reason: "threw", error: errorOf(answer.error, answer.logs, version) });
  // A refusal of something it asked, which it let end it.
  if (refused.some((one) => one.code === code && one.reason === reason)) return threw();
  if (code === "stopping" && reason === "suspended") return { reason: "workspace_hold" };
  if (code === "stopping") return { reason: isOneOf(APP_COPY_STOPS, reason) ? reason : "new_process" };
  if (code === "rate_limited") return { reason: "platform", noRoom: true };
  if (code === "paused") return { reason: "paused" };
  if (code !== "unreachable") return threw();
  if (isOneOf(APP_KILL_REASONS, reason)) return { reason };
  return { reason: isOn && reason !== "server_memory" ? "crashed" : "platform" };
}

const waitAfter = (endings: number) =>
  Math.min(APP_LISTENER_WAIT_MS * 2 ** Math.max(0, endings - 1), APP_LISTENER_WAIT_MAX_MS);

/** The longest that any copy waits to start: past it, a clock was set back. */
export const LONGEST_WAIT_MS = Math.max(APP_SANDBOX_AWAY_MS, waitAfter(APP_LISTENER_ENDINGS_IN_A_ROW - 1));

type Next = Partial<Pick<ListenerRow, "startsFor" | "endedInARow" | "stoppedBy" | "stopReason" | "haltedFor">> & {
  /** How long until its next copy starts. Null: none is to. */
  waitMs: number | null;
};

function nextOf(row: ListenerRow, { reason, said, noRoom }: CopyEnd, lasted: boolean): Next {
  if (row.haltedAt || row.stoppedAt || !row.declared) return { waitMs: null };
  // Stopped from outside and started again since: only `run.stop` has something to say.
  if (reason === "app" && said !== undefined)
    return { waitMs: null, stoppedBy: "app", stopReason: oneLine(said, APP_LISTENER_STATUS_CHARS) };
  const inARow = lasted ? 0 : row.endedInARow + 1;
  switch (reason) {
    case "returned":
    case "threw":
      if (inARow >= APP_LISTENER_ENDINGS_IN_A_ROW) return { waitMs: null, endedInARow: inARow, haltedFor: "endings" };
      return { waitMs: waitAfter(inARow), endedInARow: inARow, startsFor: "ended" };
    case "crashed": {
      // It waits longer each time, but nothing says that its code is at fault.
      const some = Math.min(inARow, APP_LISTENER_ENDINGS_IN_A_ROW - 1);
      return { waitMs: waitAfter(some), endedInARow: some, startsFor: "killed" };
    }
    case "memory":
    case "computing":
      // Counted against the app, by the App sandbox.
      return { waitMs: APP_LISTENER_WAIT_MS, startsFor: "killed" };
    case "new_version":
      return { waitMs: 0, startsFor: "new_version" };
    case "platform":
      return { waitMs: noRoom ? APP_SANDBOX_AWAY_MS : 0, startsFor: "new_process" };
    case "new_process":
      return { waitMs: 0, startsFor: "new_process" };
    case "paused":
    case "workspace_hold":
      return { waitMs: 0, startsFor: "resumed" };
    case "person":
    case "app":
      return { waitMs: 0, startsFor: row.restarts || reason === "app" ? "started" : "resumed" };
  }
}

/**
 * Writes down how a copy ended and gives its key up: from here on what the copy asks is refused. The caller holds the app and
 * the row, `for update`. True: its key was Halted by it.
 */
export async function settleCopy(tx: Transaction, row: ListenerRow, end: CopyEnd, now: Date): Promise<boolean> {
  const startedAt = row.upAt ?? row.claimedAt ?? now;
  const lasted = now.getTime() - startedAt.getTime() >= APP_LASTING_MS;
  const { waitMs, ...next } = nextOf(row, end, lasted);
  await tx.insert(endings).values({
    ...{ orgId: row.orgId, appId: row.appId, listenerId: row.id },
    ...{ startedAt, endedAt: now, reason: end.reason, error: end.error },
    said: oneLine(end.said, APP_LISTENER_STATUS_CHARS),
  });
  await tx
    .update(listeners)
    .set({
      ...{
        holder: null,
        leaseUntil: null,
        versionId: null,
        claimedAt: null,
        upAt: null,
        status: null,
        restarts: false,
      },
      dueAt: waitMs === null ? null : new Date(now.getTime() + waitMs),
      ...(lasted ? { endedInARow: 0 } : {}),
      ...next,
      ...(next.stoppedBy ? { stoppedAt: now } : {}),
      ...(next.haltedFor ? { haltedAt: now, remindedAt: null } : {}),
    })
    .where(eq(listeners.id, row.id));
  return next.haltedFor !== undefined;
}
