/** Events sent to an execution (ADR 0405 §3): kept until its body comes to wait for one of their name. */
import { APP_EVENT_BYTES, APP_EXECUTION_EVENTS } from "@agenteschat/adapters";
import { and, eq, isNotNull, isNull, not, type Transaction } from "@agenteschat/db";
import { outcomeOf } from "../assignments/outcome";
import { assignments, isOpen } from "../assignments/state";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { handOffOutcome, handOffs } from "../hand-offs/state";
import { feedLine } from "./line";
import {
  type AppExecutionDeps,
  type Execution,
  endOf,
  endOps,
  events,
  executions,
  giveTurns,
  holdApp,
  keepReceipt,
  lockExecution,
  receiptOf,
  steps,
  watchName,
} from "./state";

export interface AppEvent {
  /** The Durable function, and which of its executions: by its id, or its start key. */
  name: string;
  to: { id: string } | { key: string };
  event: string;
  /** As JSON. */
  payload: string;
  /** A Step sends it. */
  once?: StepWrite;
}

/** Hands an event over, or keeps it until it is waited for. Throws the `AppRefusal` the app's code meets. */
export async function sendEvent(deps: AppExecutionDeps, app: AppRef, sent: AppEvent): Promise<void> {
  const { name, to, event, payload, once } = sent;
  if (Buffer.byteLength(payload) > APP_EVENT_BYTES) throw refusal("message_too_large");
  const now = deps.now?.() ?? new Date();
  const woke = await deps.db.transaction(async (tx) => {
    // A Paused app's events are kept, and what they wake waits for it to go on. An Archived one's are dropped (§9).
    const held = await holdApp(tx, app);
    if (!held) throw refusal("not_running");
    if (held.pause === "archived") return false;
    const [found] = await tx
      .select({ id: executions.id })
      .from(executions)
      .where(
        and(
          eq(executions.appId, app.id),
          eq(executions.name, name),
          "id" in to ? eq(executions.id, to.id) : eq(executions.key, to.key),
        ),
      );
    const ex = found ? await lockExecution(tx, found.id) : null;
    if (once && (await receiptOf(tx, once)) !== null) return false;
    if (!ex || ex.endedAt || ex.state === "cancelled") throw refusal("not_running");
    const [waiting] = await tx
      .select({ id: steps.id })
      .from(steps)
      .where(
        and(
          eq(steps.executionId, ex.id),
          eq(steps.state, "open"),
          eq(steps.kind, "wait"),
          eq(steps.name, event),
          isNull(steps.waitsFor),
          isNull(steps.waitsForAssignment),
          isNull(steps.waitsForHandOff),
        ),
      )
      .orderBy(steps.nth)
      .limit(1);
    if (waiting) await endOps(tx, ex, [{ id: waiting.id, value: payload }], now);
    else {
      if ((await tx.$count(events, eq(events.executionId, ex.id))) >= APP_EXECUTION_EVENTS)
        throw refusal("limit_reached", { what: "events" });
      await tx.insert(events).values({ orgId: app.orgId, executionId: ex.id, name: event, payload });
    }
    if (once) await keepReceipt(tx, app.orgId, once, "null");
    return waiting !== undefined;
  });
  if (!woke) return;
  deps.appDatabases?.changed(app, [watchName(name)]);
  await feedLine(deps, app);
}

/** The oldest event of a name kept for an execution, taken out. Its caller holds the execution. */
export async function takeEvent(tx: Transaction, executionId: string, name: string): Promise<string | null> {
  const [first] = await tx
    .select({ id: events.id, payload: events.payload })
    .from(events)
    .where(and(eq(events.executionId, executionId), eq(events.name, name)))
    .orderBy(events.id)
    .limit(1);
  if (!first) return null;
  await tx.delete(events).where(eq(events.id, first.id));
  return first.payload;
}

/**
 * Tells the bodies that wait for the end of another execution (`of`: that one, or left out any). Looked at after either
 * side has written its own: one of the two sees the other, and the minute's sweep what a server that ended left.
 */
export async function tellEnds(deps: AppExecutionDeps, of?: { ended?: string; waiting?: string }): Promise<void> {
  const waits = await deps.db
    .select({ id: steps.id, executionId: steps.executionId, state: executions.state, result: executions.result })
    .from(steps)
    .innerJoin(executions, and(eq(executions.id, steps.waitsFor), eq(executions.orgId, steps.orgId)))
    .where(
      and(
        eq(steps.state, "open"),
        isNotNull(steps.waitsFor),
        isNotNull(executions.endedAt),
        of?.ended ? eq(steps.waitsFor, of.ended) : undefined,
        of?.waiting ? eq(steps.executionId, of.waiting) : undefined,
      ),
    )
    .orderBy(steps.executionId, steps.nth)
    .limit(1000);
  const now = deps.now?.() ?? new Date();
  for (const { id, executionId, ...child } of waits)
    await withExecution(deps, executionId, async (tx, ex) => {
      const [open] = await tx
        .select({ id: steps.id })
        .from(steps)
        .where(and(eq(steps.id, id), eq(steps.state, "open")));
      if (open) await endOps(tx, ex, [{ id, value: endOf(child) }], now);
    });
}

/** The same for the work of an agent (ADR 0409 §12): tells the bodies that wait for one that ended. */
export async function tellAnswers(deps: AppExecutionDeps, of?: { app?: string; waiting?: string }): Promise<void> {
  const waits = await deps.db
    .select({ id: steps.id, executionId: steps.executionId, ended: assignments })
    .from(steps)
    .innerJoin(assignments, and(eq(assignments.id, steps.waitsForAssignment), eq(assignments.orgId, steps.orgId)))
    .where(
      and(
        eq(steps.state, "open"),
        isNotNull(steps.waitsForAssignment),
        not(isOpen),
        of?.app ? eq(assignments.appId, of.app) : undefined,
        of?.waiting ? eq(steps.executionId, of.waiting) : undefined,
      ),
    )
    .orderBy(steps.executionId, steps.nth)
    .limit(1000);
  const now = deps.now?.() ?? new Date();
  for (const { id, executionId, ended } of waits)
    await withExecution(deps, executionId, async (tx, ex) => {
      const [open] = await tx
        .select({ id: steps.id })
        .from(steps)
        .where(and(eq(steps.id, id), eq(steps.state, "open")));
      if (open) await endOps(tx, ex, [{ id, value: outcomeOf(ended) }], now);
    });
}

/** The same for a page that waited for a person (ADR 0411 §10): tells the bodies that wait for one how it ended. */
export async function tellHandOffs(deps: AppExecutionDeps, of?: { handOff?: string; waiting?: string }): Promise<void> {
  const waits = await deps.db
    .select({ id: steps.id, executionId: steps.executionId, state: handOffs.state })
    .from(steps)
    .innerJoin(handOffs, and(eq(handOffs.id, steps.waitsForHandOff), eq(handOffs.orgId, steps.orgId)))
    .where(
      and(
        eq(steps.state, "open"),
        isNotNull(steps.waitsForHandOff),
        isNotNull(handOffs.endedAt),
        of?.handOff ? eq(handOffs.id, of.handOff) : undefined,
        of?.waiting ? eq(steps.executionId, of.waiting) : undefined,
      ),
    )
    .orderBy(steps.executionId, steps.nth)
    .limit(1000);
  const now = deps.now?.() ?? new Date();
  for (const { id, executionId, state } of waits)
    await withExecution(deps, executionId, async (tx, ex) => {
      const [open] = await tx
        .select({ id: steps.id })
        .from(steps)
        .where(and(eq(steps.id, id), eq(steps.state, "open")));
      if (open) await endOps(tx, ex, [{ id, value: handOffOutcome({ state }) }], now);
    });
}

/**
 * Changes one execution that hasn't ended, tells what watches it, and brings on what became due of it. What `change` has
 * end is told to whoever waits for that, and gives its turn on.
 */
export async function withExecution(
  deps: AppExecutionDeps,
  id: string,
  change: (tx: Transaction, ex: Execution) => Promise<void>,
): Promise<void> {
  const [found] = await deps.db
    .select({ id: executions.appId, orgId: executions.orgId, name: executions.name })
    .from(executions)
    .where(eq(executions.id, id));
  if (!found) return;
  const ex = await deps.db.transaction(async (tx) => {
    if (!(await holdApp(tx, found))) return null;
    const ex = await lockExecution(tx, id);
    if (!ex || ex.endedAt) return null;
    await change(tx, ex);
    return ex;
  });
  if (!ex) return;
  deps.appDatabases?.changed(found, [watchName(found.name)]);
  if (ex.endedAt) {
    await tellEnds(deps, { ended: id });
    if (ex.atOnce !== null || ex.per !== null) await giveTurns(deps, found, found.name);
  }
  await feedLine(deps, found);
}
