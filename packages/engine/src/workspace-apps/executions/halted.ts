/** Who is told of what is Halted (ADR 0405 §6). */
import { enqueue } from "../../outbox";
import type { AppRef } from "../database";
import type { AppExecutionDeps } from "./state";

export const APP_HALTED_JOB = "workspace_app.halted";

/** What Halted or was decided within so long is told together. */
const TOGETHER_MS = 2000;

/** Has the inboxes say what is Halted of the app now, in a moment: with what else changes meanwhile. */
export async function tellOfHalted({ db, now }: AppExecutionDeps, { id, orgId }: AppRef): Promise<void> {
  const at = Math.floor((now?.() ?? new Date()).getTime() / TOGETHER_MS) + 1;
  await enqueue(db, {
    orgId,
    kind: APP_HALTED_JOB,
    payload: { appId: id },
    dedupeKey: `${APP_HALTED_JOB}:${id}:${at}`,
    runAt: new Date(at * TOGETHER_MS),
  });
}
