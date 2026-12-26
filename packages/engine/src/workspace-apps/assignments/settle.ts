/**
 * What an agent's run ending does to the Assignment it worked on (ADR 0409 §12, §13). `closeRoutineRun` calls it on every
 * ending of a background run, just before the run itself is over; one that a server missed is read off the run (`line.ts`).
 */
import { APP_ASSIGNMENT_ANSWER_BYTES } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, schema } from "@agenteschat/db";
import { threadIsConfidential } from "../../confidential";
import { misfitsOf } from "./fit";
import { assignmentIdOf } from "./share";
import { type Assignment, type AssignmentEnd, assignments, assignmentsMoved, byId, endAssignments } from "./state";

const { agentRuns, workspaceAppExecutionSteps: steps } = schema;

/** How the run ended: its last words, or why it did not get there. `code`: `runErrorDetail`'s, without `run.`. */
export type RunOver =
  | { status: "done"; text: string }
  | { status: "failed"; code: string }
  | { status: "canceled" | "superseded" | "missed"; code: string; byUserId?: string | null };

/**
 * Codes of a run that ended because its workspace may not work now, or because an administrator's pause of its agents
 * (ADR 0340) held it for too long: that is no ending of the Assignment.
 */
const WORKSPACE_STOPPED = new Set(["org_paused", "org_suspended", "org_deleting", "org_agents_paused"]);

export async function assignmentRunOver(db: Database, run: { id: string; orgId: string }, end: RunOver): Promise<void> {
  const id = await assignmentIdOf(db, run.id);
  if (!id) return;
  const [row] = await db.select().from(assignments).where(byId(id));
  // Ended already: it handed in its answer, or was stopped. Or another run works on it by now.
  if (row?.state !== "running" || row.runId !== run.id) return;
  if (end.status !== "done" && WORKSPACE_STOPPED.has(end.code)) return giveAgain(db, row, run.id);
  const over = await endingOf(db, row, run, end);
  await db.transaction((tx) => endAssignments(tx, and(byId(id), eq(assignments.runId, run.id)), over, new Date()));
}

async function endingOf(
  db: Database,
  { answerSchema }: Assignment,
  run: { id: string; orgId: string },
  end: RunOver,
): Promise<AssignmentEnd> {
  if (end.status === "failed")
    // Held by whoever runs the server, or put away.
    return end.code === "agent_paused" || end.code === "agent_archived"
      ? { state: "unavailable" }
      : end.code === "budget_exceeded"
        ? { state: "out_of_budget" }
        : { state: "failed", why: "run_failed" };
  if (end.status !== "done")
    return end.byUserId ? { state: "stopped", why: "person", by: end.byUserId } : { state: "unavailable" };
  const [place] = await db.select({ thread: agentRuns.threadRootId }).from(agentRuns).where(eq(agentRuns.id, run.id));
  if (place && (await threadIsConfidential(db, run.orgId, place.thread)))
    return { state: "failed", why: "confidential" };
  const text = end.text.trim();
  if (!text) return { state: "failed", why: "no_answer" };
  // As JSON it is longer still, and it is matched only where it could be taken.
  if (Buffer.byteLength(text) > APP_ASSIGNMENT_ANSWER_BYTES) return { state: "failed", why: "answer_does_not_fit" };
  // It said its answer instead of handing it in, which is one all the same where it fits.
  const answer = answerSchema === null ? JSON.stringify(text) : await fitting(answerSchema, text);
  if (answer === null) return { state: "failed", why: "no_answer" };
  if (Buffer.byteLength(answer) > APP_ASSIGNMENT_ANSWER_BYTES) return { state: "failed", why: "answer_does_not_fit" };
  return { state: "answered", answer };
}

async function fitting(schema: string, text: string): Promise<string | null> {
  try {
    const answer = JSON.parse(text.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1"));
    return (await misfitsOf(JSON.parse(schema), answer)).length === 0 ? JSON.stringify(answer) : null;
  } catch {
    return null;
  }
}

/**
 * Its workspace was stopped, and the run with it: it goes back in line, to start over from its brief once the workspace
 * works again. Its execution waits as long as that takes.
 */
async function giveAgain(db: Database, row: Assignment, runId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [cut] = await tx
      .update(assignments)
      .set({ state: "waiting", cutAt: new Date(), misfits: 0 })
      .where(and(byId(row.id), eq(assignments.state, "running"), eq(assignments.runId, runId)))
      .returning({ id: assignments.id });
    if (!cut) return;
    await setWait(tx, row.id, null);
    await assignmentsMoved(tx, [{ id: row.appId, orgId: row.orgId }]);
  });
}

/** Until when its execution waits for it. Null: as long as it takes. */
export const setWait = (tx: Executor, assignmentId: string, dueAt: Date | null) =>
  tx
    .update(steps)
    .set({ dueAt })
    .where(and(eq(steps.waitsForAssignment, assignmentId), eq(steps.state, "open")));
