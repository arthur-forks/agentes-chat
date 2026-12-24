/**
 * What an app's messages came to, one after another (ADR 0406 §6): one whose tries ran out is skipped and counted, and five
 * of those in a row pause its messages, and them alone.
 */
import { APP_FAILED_IN_A_ROW } from "@agenteschat/adapters";
import { eq, type schema, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import { pausedOne } from "../managing";
import { type AppHearing, hearing, lockHearing } from "./state";

/** The caller holds `hears`, where there is one. True: what the app's owner is told of it changed. */
export async function judge(
  tx: Transaction,
  app: AppRef,
  hears: AppHearing | null,
  { error, now }: { error: schema.WorkspaceAppStepError | null; now: Date },
): Promise<boolean> {
  if (!error) {
    if (!hears?.failedInARow) return false;
    await tx.update(hearing).set({ failedInARow: 0, failedAt: null, error: null }).where(eq(hearing.appId, app.id));
    return true;
  }
  let was = hears;
  if (!was) {
    await tx.insert(hearing).values({ appId: app.id, orgId: app.orgId }).onConflictDoNothing();
    was = await lockHearing(tx, app);
  }
  if (!was) return false;
  const failedInARow = was.failedInARow + 1;
  const pauses = failedInARow >= APP_FAILED_IN_A_ROW && was.pausedAt === null;
  await tx
    .update(hearing)
    .set({ skipped: was.skipped + 1, failedInARow, failedAt: now, error, ...(pauses ? { pausedAt: now } : {}) })
    .where(eq(hearing.appId, app.id));
  if (pauses) await pausedOne(tx, app, "messages");
  return true;
}
