/**
 * What starts an app's code with nobody behind it is tried and judged alike (ADR 0406 §1): a call kept for an App webhook,
 * a schedule's firing, a message, a place that was taken back, and what became of an account. Each is a row with a place in
 * the outbox and a claim its try holds it by, so that nothing of it lives in this process: a server that ends leaves it to be
 * done again.
 */
import { APP_SANDBOX_AWAY_MS, type AppAnswer, type AppCall, AppRefusal, type AppSandbox } from "@agenteschat/adapters";
import { type SQL, sql } from "@agenteschat/db";
import { BusyJobError } from "../outbox";
import type { AppDatabases } from "./database";
import { type Begun, faultOf, UPDATING_MS } from "./executions/run";
import { whileAllowed } from "./while-allowed";

/** What starts an execution where it is a handler, whose end says how the call or the firing did. */
export type HandlerRef = { webhookCallId: string } | { firingId: string };

/** What one is back in its line with: no place, and no try that holds it. */
export const NO_PLACE = { queuedAt: null, claim: null };

/** Throws while no code of the app may run, though it isn't Paused: its turn comes again with nothing counted. */
export function requireReady(isUpdating: boolean, appDatabases: Pick<AppDatabases, "status"> | null | undefined): void {
  if (isUpdating) throw new BusyJobError("the app is being updated", UPDATING_MS);
  if (appDatabases && appDatabases.status().state !== "on")
    throw new BusyJobError("the apps' databases take no statement now", APP_SANDBOX_AWAY_MS);
}

/** It was decided on, or may not run any more, as it ran. */
class Gone extends Error {}

export interface HandlerTry {
  /** What it is, for the log. */
  names: HandlerRef | ({ appId: string } & ({ messageId: string } | { need: string } | { account: string }));
  /** Whether this try still holds it, and it may still run. */
  isHeld: () => Promise<boolean>;
  /** Lets it go in its place: its job tries it again. */
  letGo: () => PromiseLike<unknown>;
  /** Hears that the App sandbox takes no work: nobody's, not only this app's. */
  wentAway?: () => void;
  call: (signal: AbortSignal, ask: (own: AppCall["ask"]) => AppCall["ask"]) => Promise<AppAnswer>;
}

/**
 * Runs a handler once. Null: it isn't this try's any more. Throws a `BusyJobError` where the platform couldn't run it, with
 * nothing counted. `isPaused`: the app was paused between the look and the call, and none of its code ran.
 */
export async function tryHandler(
  deps: {
    appSandbox: Pick<AppSandbox, "status">;
    log?: { warn(message: string, fields?: Record<string, unknown>): void };
  },
  { names, isHeld, letGo, wentAway, call }: HandlerTry,
): Promise<{ answer: AppAnswer; ms: number; isPaused: boolean } | null> {
  const begun: Begun = { step: false, refused: [] };
  const noted =
    (own: AppCall["ask"]): AppCall["ask"] =>
    async (request, whole) => {
      begun.step = true;
      try {
        return await own(request, whole);
      } catch (error) {
        if (error instanceof AppRefusal) begun.refused.push(error.failure);
        throw error;
      }
    };
  const began = performance.now();
  let answer: AppAnswer;
  try {
    const stands = async () => ((await isHeld()) ? null : new Gone());
    answer = await whileAllowed(stands, undefined, (signal) => call(signal, noted));
  } catch (error) {
    if (error instanceof Gone) return null;
    // The Version's files couldn't be read: the storage's fault, and nothing ran.
    deps.log?.warn("an app's handler couldn't be run", { ...names, error: String(error) });
    await letGo();
    throw new BusyJobError(`its code couldn't be read: ${error}`, APP_SANDBOX_AWAY_MS);
  }
  const ms = Math.round(performance.now() - began);
  const isPaused = !answer.ok && answer.error.code === "paused" && !begun.step;
  if (!answer.ok && !isPaused && (await faultOf(deps, answer.error, begun)) === "away") {
    if (answer.error.code !== "stopping") wentAway?.();
    await letGo();
    throw new BusyJobError("the App sandbox takes no work now", APP_SANDBOX_AWAY_MS);
  }
  return { answer, ms, isPaused };
}

/**
 * How the executions came out that a handler started, for a query over what it handled. By whole names: in a query of one
 * table a column is written without its table, and would be the execution's.
 */
export function executionsOf(handled: "webhook_call" | "firing") {
  const its = sql.raw(
    handled === "firing"
      ? "e.firing_id = workspace_app_schedule_firings.id"
      : "e.webhook_call_id = workspace_app_webhook_calls.id",
  );
  const some = (more = sql`true`) =>
    sql<boolean>`exists (select 1 from workspace_app_executions e where ${its} and ${more})`;
  return {
    any: some(),
    /** Every one of them came to rest. */
    rest: sql`not ${some(sql`e.ended_at is null and e.state <> 'halted'`)}`,
    halted: sql<boolean>`(${some(sql`e.state = 'halted'`)} and not ${some(sql`e.state <> 'halted'`)})`,
    /** Some Halted because the app was archived and restored, which says nothing of its code (ADR 0406 §7). */
    cut: some(sql`e.state = 'halted' and e.halt->>'why' = 'restored'`),
  };
}

/** Whether no job of the outbox has it any more: given up after its last try among them. `keys` name it in the payload. */
export const hasNoJob = (kind: string, keys: Record<string, SQL>) =>
  sql`not exists (select 1 from outbox o where o.kind = ${kind} and o.status in ('pending', 'processing')
    and ${sql.join(
      Object.entries(keys).map(([key, id]) => sql`o.payload->>${key} = ${id}::text`),
      sql` and `,
    )})`;
