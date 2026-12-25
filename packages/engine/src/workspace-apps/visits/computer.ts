/** Why an app's computer did nothing of what it was asked (ADR 0411 §12). */
import { MachineRequestError } from "../../machine-hub";
import { MachineDroppedError, MachineOfflineError, MachinePausedError } from "../../machines";
import type { NoAppsWhy } from "./bind";

/** A browser was free too late, or never: why, where it isn't that all are taken. */
export type NoBrowserWhy = NoAppsWhy | "offline" | "computer_paused" | "profile_in_use";

/** Why a computer took nothing of what it was asked. Null: it may have. */
export function whyNothing(error: unknown): NoBrowserWhy | null {
  if (error instanceof MachineOfflineError) return error instanceof MachineDroppedError ? null : "offline";
  if (error instanceof MachinePausedError) return "computer_paused";
  if (!(error instanceof MachineRequestError)) return null;
  if (error.code === "not_allowed") return "switched_off";
  if (error.code === "paused") return "computer_paused";
  return error.code === "unsupported" ? "old_runner" : null;
}
