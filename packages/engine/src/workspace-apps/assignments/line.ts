/**
 * What an app gave its agents to do, brought on (ADR 0409 §12, §13): the next in line begins, a run whose work is over is
 * stopped, the executions that wait are told, and the files that were lent go. Every part reads how things stand and may be
 * done again, so a server that ends in between leaves nothing that the next look doesn't finish.
 */
import { APP_ASSIGNMENTS_AT_ONCE, type PubSub } from "@agenteschat/adapters";
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  not,
  or,
  rowsOf,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { discardRoomFiles } from "../../artifacts";
import { stopRun } from "../../cancel";
import { createAgentRuns } from "../../dispatch";
import type { Message } from "../../messages";
import { assignmentRoomKey } from "../../routine-brief";
import { routineFailureEnd } from "../../routine-ledger";
import { openHiddenRoom } from "../../routine-room";
import { ACTIVE_RUN_STATUSES } from "../../run-inbox";
import { canceledBy } from "../../runs";
import { pauseRefusal } from "../../standing";
import type { AppRef } from "../database";
import { tellAnswers } from "../executions/events";
import { type AppExecutionDeps, executions, holdApp, watchName } from "../executions/state";
import type { AssignmentMark } from "./behind";
import { assignmentRunOver, type RunOver, setWait } from "./settle";
import { APP_WORK_OVER, assignments, byId, endAssignments, given, isOpen, lockAgentLine, shares } from "./state";

const { agentRuns, agents, channels, messages, workspaceApps, workspaceAppVisits: visits } = schema;

export interface AssignmentDeps extends AppExecutionDeps {
  pubsub?: PubSub;
}

/** Brings on all of an app's Assignments. */
export async function moveAssignments(deps: AssignmentDeps, app: AppRef): Promise<void> {
  const its = eq(assignments.appId, app.id);
  await endUntaken(deps, its);
  await endMissed(deps, its);
  await stopRuns(deps, app, its);
  await tellAnswers(deps, { app: app.id });
  await beginNext(deps, app);
  await clearFiles(deps, app);
}

/** The apps with something to bring on, for what no job did: an agent that was deleted or held, a server that ended. */
export async function appsWithAssignments({ db }: Pick<AssignmentDeps, "db">): Promise<AppRef[]> {
  return db
    .selectDistinct({ id: assignments.appId, orgId: assignments.orgId })
    .from(assignments)
    .where(or(isOpen, eq(assignments.isCleared, false)));
}

/** Nobody takes them any more: taken back, switched off, or the agent is gone, put away or held (ADR 0409 §13). Or what it was to work on closed. */
async function endUntaken({ db, now }: AssignmentDeps, its: SQL): Promise<void> {
  const at = now?.() ?? new Date();
  const taken = sql`exists (select 1 from ${given}
    join ${shares} on ${shares.appId} = ${given.appId} and ${shares.agentId} = ${given.agentId} and ${shares.isOn}
    join ${agents} on ${agents.id} = ${given.agentId}
    where ${given.appId} = ${assignments.appId} and ${given.need} = ${assignments.need}
      and ${given.agentId} = ${assignments.agentId} and ${agents.archivedAt} is null and ${agents.deletedAt} is null
      and ${agents.operatorHoldAt} is null)`;
  const gone = sql`exists (select 1 from ${workspaceApps} where ${workspaceApps.id} = ${assignments.appId}
    and (${workspaceApps.archivedAt} is not null or ${workspaceApps.deletedAt} is not null))`;
  await db.transaction((tx) => endAssignments(tx, and(its, gone), { state: "stopped", why: "archived" }, at));
  await db.transaction((tx) => endAssignments(tx, and(its, not(taken)), { state: "unavailable" }, at));
  const closed = sql`exists (select 1 from ${visits} where ${visits.id} = ${assignments.visitId}
    and ${visits.endedAt} is not null)`;
  const waits = and(its, eq(assignments.state, "waiting"), closed);
  await db.transaction((tx) => endAssignments(tx, waits, { state: "failed", why: "visit_expired" }, at));
}

/** A run ended and nothing was told: the server that ran it ended just then. */
async function endMissed({ db }: AssignmentDeps, its: SQL): Promise<void> {
  const rows = await db
    .select({ id: assignments.id, runId: assignments.runId, run: agentRuns })
    .from(assignments)
    .leftJoin(agentRuns, eq(agentRuns.id, assignments.runId))
    .where(
      and(
        its,
        eq(assignments.state, "running"),
        or(isNull(agentRuns.id), not(inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES]))),
      ),
    );
  for (const { id, run } of rows) {
    if (run) await assignmentRunOver(db, run, overOf(run));
    // The run is gone with its conversation.
    else await db.transaction((tx) => endAssignments(tx, byId(id), { state: "failed", why: "run_failed" }, new Date()));
  }
}
function overOf({ status, error }: Pick<typeof agentRuns.$inferSelect, "status" | "error">): RunOver {
  // Its last words went with the server.
  if (status === "done") return { status, text: "" };
  const { code } = routineFailureEnd(error ?? "");
  return status === "canceled" ? { status, code, byUserId: canceledBy(error) } : { status: "failed", code };
}

/** The runs of what was stopped or taken back. One that handed in its answer, or couldn't, ends by itself. */
async function stopRuns(deps: AssignmentDeps, { orgId }: AppRef, its: SQL): Promise<void> {
  const going = await deps.db
    .select({ run: agentRuns, channelKind: channels.kind })
    .from(assignments)
    .innerJoin(agentRuns, eq(agentRuns.id, assignments.runId))
    .innerJoin(channels, eq(channels.id, agentRuns.channelId))
    .where(
      and(
        its,
        inArray(assignments.state, ["stopped", "unavailable"]),
        eq(assignments.isCleared, false),
        inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES]),
      ),
    );
  for (const { run, channelKind } of going)
    await stopRun(deps, orgId, run, channelKind, { type: "system", reason: APP_WORK_OVER }).catch((error) =>
      // It ended by itself meanwhile. Any other failure is seen to again on the next look.
      deps.log?.warn("an agent's run for a Workspace app was not stopped", { runId: run.id, error: String(error) }),
    );
}

/** Begins the oldest in line of each agent, as many as may go at once. */
async function beginNext(deps: AssignmentDeps, app: AppRef): Promise<void> {
  const line = await deps.db
    .selectDistinct({ agentId: assignments.agentId })
    .from(assignments)
    .where(and(eq(assignments.appId, app.id), eq(assignments.state, "waiting")));
  const began: string[] = [];
  for (const { agentId } of line)
    if (agentId)
      began.push(...(await deps.db.transaction((tx) => beginOf(tx, app, agentId, deps.now?.() ?? new Date()))));
  if (began.length === 0) return;
  deps.wake?.();
  // What a page says of who waits is another now.
  const theirs = await deps.db
    .selectDistinct({ name: executions.name, id: executions.appId, orgId: executions.orgId })
    .from(executions)
    .where(inArray(executions.id, began));
  for (const { name, ...whose } of theirs) deps.appDatabases?.changed(whose, [watchName(name)]);
}

/** Answers with the executions whose work began. */
async function beginOf(tx: Transaction, app: AppRef, agentId: string, now: Date): Promise<string[]> {
  const held = await holdApp(tx, app);
  // What agents work on goes on while an app is Paused, and nothing more begins: its workspace may be what is stopped.
  if (!held || held.pause) return [];
  // Nor while an administrator has every agent paused (ADR 0340).
  if (await pauseRefusal(tx, app.orgId)) return [];
  await lockAgentLine(tx, app.id, agentId);
  const its = and(eq(assignments.appId, app.id), eq(assignments.agentId, agentId));
  const free = APP_ASSIGNMENTS_AT_ONCE - (await tx.$count(assignments, and(its, eq(assignments.state, "running"))));
  if (free <= 0) return [];
  const next = await tx
    .select()
    .from(assignments)
    .where(and(its, eq(assignments.state, "waiting")))
    .orderBy(asc(assignments.id))
    .limit(free)
    .for("update");
  if (next.length === 0) return [];
  const { orgId } = app;
  const [named] = await tx.select({ name: workspaceApps.name }).from(workspaceApps).where(eq(workspaceApps.id, app.id));
  const room = await openHiddenRoom(tx, {
    ...{ orgId, agentId, dmKey: assignmentRoomKey(agentId, app.id), name: "assignment" },
  });
  for (const { id, personUserId, waitMs, cutAt, visitId } of next) {
    const mark: AssignmentMark = { id, appId: app.id, personId: personUserId };
    // The brief isn't in it: nothing that reads messages learns from what an app says.
    const [message] = await tx
      .insert(messages)
      .values({
        ...{ orgId, channelId: room.id, threadId: null, authorType: "app", body: "", origin: "workspace_app" },
        meta: {
          app: { id: app.id, name: named?.name, workspace: true },
          ...{ appAssignment: mark, readOutside: true, background: true },
        },
      })
      .returning();
    const [run] = await createAgentRuns(tx, message as Message, [agentId], "mention", { background: true });
    if (!run) throw new Error("the run for an app's work did not start");
    await tx
      .update(assignments)
      .set({ state: "running", runId: run.id, startedAt: now, cutAt: null, begun: sql`${assignments.begun} + 1` })
      .where(byId(id));
    if (visitId) await theirs(tx, visitId, now);
    if (cutAt) await setWait(tx, id, waitMs === null ? null : new Date(now.getTime() + waitMs));
  }
  return next.map(({ executionId }) => executionId);
}

/** The page it is done on is the agent's from here. One that closed meanwhile it finds closed, and says so in its answer. */
const theirs = (tx: Transaction, visitId: string, now: Date) =>
  tx
    .update(visits)
    .set({ held: "agent", usedAt: now })
    .where(and(eq(visits.id, visitId), isNull(visits.endedAt), isNotNull(visits.held)));

/** What was lent goes once nobody works with it, and what the agent made beside its answer (ADR 0415 §8). */
async function clearFiles(deps: AssignmentDeps, app: AppRef): Promise<void> {
  const over = await deps.db
    .select({ id: assignments.id, files: assignments.files, begun: assignments.begun, at: assignments.createdAt })
    .from(assignments)
    .leftJoin(agentRuns, eq(agentRuns.id, assignments.runId))
    .where(
      and(
        eq(assignments.appId, app.id),
        not(isOpen),
        eq(assignments.isCleared, false),
        or(isNull(agentRuns.id), not(inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES]))),
      ),
    )
    .limit(100);
  for (const { id, files, begun, at } of over) {
    const made =
      begun === 0
        ? []
        : rowsOf<{ id: string }>(
            await deps.db.execute(sql`select distinct v.artifact_id as id from ${messages} m
              join ${agentRuns} r on r.org_id = m.org_id and r.trigger_message_id = m.id
              join ${schema.artifactVersions} v on v.run_id = r.id
              join ${schema.artifacts} a on a.id = v.artifact_id and a.channel_id = m.channel_id and not a.in_drive
              where m.org_id = ${app.orgId}::uuid and m.created_at >= ${at.toISOString()}::timestamptz - interval '1 day'
                and m.meta->'appAssignment'->>'id' = ${id}`),
          );
    await discardRoomFiles(
      { db: deps.db, blobs: deps.blobs },
      app.orgId,
      [...files, ...made].flatMap((file) => file.id ?? []),
    );
    await deps.db.update(assignments).set({ isCleared: true }).where(byId(id));
  }
}
