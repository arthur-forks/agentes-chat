/**
 * What agents did for an app that is deleted (ADR 0414 §6): their runs are stopped, and the rooms they worked in are closed
 * with every file in them. The runs stay, for what they cost, as those of a deleted routine do.
 */
import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, inArray, isNull, like, type SQL, schema, sql } from "@agenteschat/db";
import { ARTIFACT_TRASH_DAYS } from "../../artifacts";
import { stopRun } from "../../cancel";
import { assignmentRoomsOfApp } from "../../routine-brief";
import { ACTIVE_RUN_STATUSES } from "../../run-inbox";
import type { AppRef } from "../database/records";
import type { Step } from "../deletion/rows";
import { APP_WORK_OVER, assignments } from "./state";

const { agentRuns, artifacts, artifactVersions, channels, workspaceAppExecutions: executions } = schema;

/** Past the trash's days, so that nobody restores one and the day's purge takes their bytes. */
const PAST = sql`now() - make_interval(days => ${ARTIFACT_TRASH_DAYS + 1})`;

async function stopAll(deps: { db: Database; pubsub?: PubSub }, orgId: string, which: SQL): Promise<void> {
  const going = await deps.db
    .select({ run: agentRuns, kind: channels.kind })
    .from(agentRuns)
    .innerJoin(channels, eq(channels.id, agentRuns.channelId))
    .where(and(eq(agentRuns.orgId, orgId), which, inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES])));
  for (const { run, kind } of going)
    await stopRun(deps, orgId, run, kind, { type: "system", reason: APP_WORK_OVER }).catch(async (error) => {
      // It ended by itself meanwhile. Otherwise the app stays until the next try stops it.
      const [now] = await deps.db.select().from(agentRuns).where(eq(agentRuns.id, run.id));
      if (now && (ACTIVE_RUN_STATUSES as readonly string[]).includes(now.status)) throw error;
    });
}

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
  await stopAll(deps, orgId, inArray(agentRuns.channelId, its));
  await step(async (tx) => {
    await tx
      .update(artifacts)
      .set({ deletedAt: PAST })
      .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.channelId, its)));
    await tx
      .update(channels)
      .set({ archivedAt: sql`now()` })
      .where(and(inArray(channels.id, its), isNull(channels.archivedAt)));
  });
}

/** The same of what a test gave agents to do (ADR 0412 §6), in rooms that stay the app's: its files alone go. */
export async function leaveTestWork(
  deps: { db: Database; pubsub?: PubSub },
  step: Step,
  { id, orgId }: AppRef,
): Promise<void> {
  const work = await deps.db
    .select({ files: assignments.files, runId: assignments.runId })
    .from(assignments)
    .innerJoin(executions, eq(executions.id, assignments.executionId))
    .where(eq(executions.appId, id));
  const runs = work.flatMap(({ runId }) => runId ?? []);
  const lent = work.flatMap(({ files }) => files.flatMap((file) => file.id ?? []));
  if (runs.length > 0) await stopAll(deps, orgId, inArray(agentRuns.id, runs));
  if (lent.length > 0)
    await step((tx) =>
      tx
        .update(artifacts)
        .set({ deletedAt: PAST })
        .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.id, lent))),
    );
  if (runs.length === 0) return;
  // What its agents made beside their answers, which nobody sees outside that room, and nothing they only changed.
  await step((tx) =>
    tx
      .update(artifacts)
      .set({ deletedAt: PAST })
      .where(
        and(
          eq(artifacts.orgId, orgId),
          eq(artifacts.inDrive, false),
          inArray(
            artifacts.id,
            tx
              .select({ id: artifactVersions.artifactId })
              .from(artifactVersions)
              .where(and(inArray(artifactVersions.runId, runs), eq(artifactVersions.version, 1))),
          ),
        ),
      ),
  );
}
