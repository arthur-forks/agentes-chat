/**
 * The page a test's Visit is on, as it stands (ADR 0412 §6): of a test alone, asked for by whoever builds the app, and kept
 * nowhere. The computer draws the platform's own dots over whatever it typed for the app.
 */
import { APP_LOOK_PROTOCOL, type PageLook, readPageLook } from "@agenteschat/adapters";
import { and, type Database, desc, eq, isNotNull, isNull, schema } from "@agenteschat/db";
import { type MachineCaller, MachineRequestError } from "../../machine-hub";
import { vaultUpdateText } from "../../machine-provider";
import { MachineOfflineError, MachinePausedError } from "../../machines";
import type { AppRef } from "../database/records";

const { workspaceAppVisits: visits } = schema;

export async function lookAtVisit(
  { db, hub, signal }: { db: Database; hub: MachineCaller | undefined; signal?: AbortSignal },
  test: AppRef,
  need: string,
): Promise<{ look: PageLook } | { why: string }> {
  if (!test.test) throw new Error("Only a test's Visit is looked at");
  const [visit] = await db
    .select({ id: visits.id, machineId: visits.machineId })
    .from(visits)
    .where(
      and(
        ...[eq(visits.appId, test.id), eq(visits.orgId, test.orgId), eq(visits.need, need)],
        ...[isNotNull(visits.openedAt), isNull(visits.endedAt)],
      ),
    )
    .orderBy(desc(visits.openedAt), desc(visits.id))
    .limit(1);
  const status = visit && (await hub?.status(visit.machineId));
  if (!visit || !hub || !status) return { why: NONE_OPEN };
  if (status.protocol < APP_LOOK_PROTOCOL) return { why: vaultUpdateText(status, "show you the page of a Visit") };
  try {
    const answer = await hub.call(
      visit.machineId,
      { op: "visit.do", visit: visit.id, command: { verb: "look" } },
      { signal },
    );
    if ("refused" in answer) return { why: answer.refused.code === "visit_expired" ? NONE_OPEN : NO_PICTURE };
    const look = readPageLook(answer.value);
    return look ? { look } : { why: NO_PICTURE };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof MachineOfflineError || error instanceof MachinePausedError) return { why: error.message };
    if (error instanceof MachineRequestError) return { why: NO_PICTURE };
    throw error;
  }
}
const NONE_OPEN =
  "No Visit of that Need is open in this test. One is open while its Step runs, and after it where the Step called keep().";
const NO_PICTURE = "The Visit's page couldn't be shown just now.";
