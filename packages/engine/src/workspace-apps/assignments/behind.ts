/**
 * The Assignment a run works on (ADR 0409 §12), as its room's one message says (`meta.appAssignment`, the server's own), and
 * how far the run may go in it. It imports nothing of the engine: who is behind a run is read through it (`authority.ts`).
 */
import { and, type Executor, eq, type SQL, schema, sql } from "@agenteschat/db";
import { stricter } from "./approved";

const {
  workspaceAppAssignments: assignments,
  workspaceAppAgentShares: shares,
  workspaceAppAgents: given,
  workspaceApps: apps,
} = schema;

/**
 * The app that gave a run its work, to be read beside it: `id`, `name`, `handle` and `owner_id`. `run`: the run's id. Of
 * work given again, the run that has it now.
 */
export const appOfRunSql = (run: SQL) => sql`(select ap.id, ap.name, ap.handle, ap.owner_user_id as owner_id
  from ${assignments} wa join ${apps} ap on ap.id = wa.app_id where wa.run_id = ${run} limit 1)`;

/** What marks the message an Assignment's run starts from. */
export interface AssignmentMark {
  id: string;
  appId: string;
  /** Whoever was behind the execution that gave the work. Cards go to them, and the run never acts as them. */
  personId: string | null;
}

export function assignmentMarkOf(meta: Record<string, unknown> | null | undefined): AssignmentMark | null {
  const { id, appId, personId } = (meta?.appAssignment ?? {}) as Partial<Record<keyof AssignmentMark, unknown>>;
  if (typeof id !== "string" || typeof appId !== "string") return null;
  return { id, appId, personId: typeof personId === "string" ? personId : null };
}

export interface AssignedWork extends AssignmentMark {
  /**
   * How far the agent may go now: what was approved, or less where its manager says so. Null once the work is over, or was
   * taken back: it may do nothing more.
   */
  level: schema.WorkspaceAppAgentLevel | null;
  /** The app's owner, who answers for what it asks where nobody is behind it. */
  ownerId: string | null;
  /** The page of the app's that came with it, which its browser tools work on in this run (ADR 0411 §10). */
  visitId: string | null;
}

/** Read at each thing the run does: what is taken back in the middle holds at once. */
export async function assignedWork(db: Executor, orgId: string, mark: AssignmentMark): Promise<AssignedWork> {
  const [row] = await db
    .select({
      state: assignments.state,
      approved: given.level,
      isOn: shares.isOn,
      level: shares.level,
      ownerId: apps.ownerUserId,
      visitId: assignments.visitId,
    })
    .from(assignments)
    .innerJoin(apps, eq(apps.id, assignments.appId))
    .leftJoin(
      given,
      and(eq(given.appId, assignments.appId), eq(given.need, assignments.need), eq(given.agentId, assignments.agentId)),
    )
    .leftJoin(shares, and(eq(shares.appId, given.appId), eq(shares.agentId, given.agentId)))
    .where(and(eq(assignments.id, mark.id), eq(assignments.orgId, orgId)));
  const takes = row?.state === "running" && row.approved !== null && row.isOn;
  const level = !takes ? null : stricter(row.approved ?? "look", row.level ?? "look");
  return { ...mark, level, ownerId: row?.ownerId ?? null, visitId: row?.visitId ?? null };
}
