/**
 * What agents did for an app that is deleted (ADR 0414 §6): their runs are stopped, and the rooms they worked in are closed
 * with every file in them. The runs stay, for what they cost, as those of a deleted routine do.
 */
import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, inArray, isNull, like, schema, sql } from "@agenteschat/db";
import { ARTIFACT_TRASH_DAYS } from "../../artifacts";
import { stopRun } from "../../cancel";
import { assignmentRoomsOfApp } from "../../routine-brief";
import { ACTIVE_RUN_STATUSES } from "../../run-inbox";
import type { AppRef } from "../database/records";
import type { Step } from "../deletion/rows";
import { APP_WORK_OVER } from "./state";

const { agentRuns, artifacts, channels } = schema;

export async function leaveAgents(
  deps: { db: Database; pubsub?: PubSub },
  step: Step,
  { id, orgId }: AppRef,
): Promise<void> {
  const rooms = await deps.db
    .select({ id: channels.id, kind: channels.kind })
    .from(channels)
    .where(and(eq(channels.orgId, orgId), like(channels.dmKey, assignmentRoomsOfApp(id))));
  if (rooms.length === 0) return;
  const its = rooms.map((room) => room.id);
  const going = await deps.db
    .select()
    .from(agentRuns)
    .where(and(inArray(agentRuns.channelId, its), inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES])));
  for (const run of going) {
    const kind = rooms.find((room) => room.id === run.channelId)?.kind ?? null;
    await stopRun(deps, orgId, run, kind, { type: "system", reason: APP_WORK_OVER }).catch(async (error) => {
      // It ended by itself meanwhile. Otherwise the app stays until the next try stops it.
      const [now] = await deps.db.select().from(agentRuns).where(eq(agentRuns.id, run.id));
      if (now && (ACTIVE_RUN_STATUSES as readonly string[]).includes(now.status)) throw error;
    });
  }
  await step(async (tx) => {
    // Past the trash's days, so that nobody restores one and the day's purge takes their bytes.
    const past = sql`now() - make_interval(days => ${ARTIFACT_TRASH_DAYS + 1})`;
    await tx
      .update(artifacts)
      .set({ deletedAt: past })
      .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.channelId, its)));
    await tx
      .update(channels)
      .set({ archivedAt: sql`now()` })
      .where(and(inArray(channels.id, its), isNull(channels.archivedAt)));
  });
}
