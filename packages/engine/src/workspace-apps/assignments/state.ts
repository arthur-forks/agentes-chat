/**
 * What changes an Assignment (ADR 0409 §12). Its row says how it stands, and is what everything else follows: an ending is
 * written in the transaction of whatever ended it, with a job that brings on the rest, each part of which may be done again
 * (`line.ts`): the run that worked on it is stopped, its execution told, and the next in line begins.
 */
import { and, type Executor, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";
import { enqueueBatch } from "../../outbox";
import type { AppRef } from "../database";

export const {
  workspaceAppAssignments: assignments,
  workspaceAppAgentShares: shares,
  workspaceAppAgents: given,
} = schema;

export type Assignment = typeof assignments.$inferSelect;
export type AssignmentState = schema.WorkspaceAppAssignmentState;
export type AssignmentWhy = schema.WorkspaceAppAssignmentWhy;

/** Job: an Assignment of the app ended, or one came into its line. */
export const ASSIGNMENT_JOB = "workspace_app.assignment";
export const assignmentsMoved = (tx: Executor, apps: readonly AppRef[]) =>
  enqueueBatch(
    tx,
    [...new Map(apps.map((app) => [app.id, app])).values()].map(({ id, orgId }) => ({
      orgId,
      kind: ASSIGNMENT_JOB,
      payload: { appId: id },
    })),
  );

/** In line, or worked on. */
export const isOpen = inArray(assignments.state, ["waiting", "running"]);

export interface AssignmentEnd {
  state: Exclude<AssignmentState, "waiting" | "running">;
  why?: AssignmentWhy;
  /** As JSON. */
  answer?: string;
  answerFiles?: Assignment["answerFiles"];
  /** The person who stopped it. */
  by?: string;
}

/** Ends the ones of these that go on still, and answers with them. The first ending is the one that counts. */
export async function endAssignments(
  tx: Executor,
  which: SQL | undefined,
  { state, why, answer, answerFiles, by }: AssignmentEnd,
  now: Date,
): Promise<Assignment[]> {
  const ended = await tx
    .update(assignments)
    .set({
      state,
      why: why ?? null,
      answer: answer ?? null,
      answerFiles,
      stoppedByUserId: by,
      endedAt: now,
      cutAt: null,
    })
    .where(and(which, isOpen))
    .returning();
  await assignmentsMoved(
    tx,
    ended.map(({ appId, orgId }) => ({ id: appId, orgId })),
  );
  return ended;
}

/** These executions wait for nothing any more: what they gave agents to do is stopped. */
export const leaveAssignments = (
  tx: Executor,
  executionIds: readonly string[],
  why: "cancelled" | "ended",
  now: Date,
) =>
  executionIds.length === 0
    ? Promise.resolve([])
    : endAssignments(tx, inArray(assignments.executionId, [...executionIds]), { state: "stopped", why }, now);

/** One at a time per app and agent: which of its line begins next. */
export const lockAgentLine = (tx: Executor, appId: string, agentId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace_app.agent_line:${appId}:${agentId}`}, 0))`);

export const byId = (id: string) => eq(assignments.id, id);
