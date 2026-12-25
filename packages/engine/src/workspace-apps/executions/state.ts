/**
 * What changes an execution (ADR 0405), each within a transaction of its caller's.
 *
 * Whatever takes several rows takes them in one order, so that nothing waits in a circle: the workspace and the app, as
 * whatever deletes one does (`holdApp`); the app's starts (`lockStarts`); the execution (`lockExecution`); its work; what
 * it gave agents to do.
 */
import type { AppSandbox, BlobStoreResolver } from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  inArray,
  isNull,
  notInArray,
  rowsOf,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import type { AskedAccounts } from "../accounts/ask";
import type { AppAccounts } from "../accounts/service";
import type { AppSpeech } from "../app-files/words";
import { leaveAssignments } from "../assignments/state";
import type { AppDatabases, AppRef, StepWrite } from "../database";
import { refusal, superseded } from "../database/answers";
import type { AppListenerDoor } from "../listeners/door";
import { holdCopy } from "../listeners/holds";
import type { AppOutbound } from "../outbound";
import type { AppPlacesDeps } from "../places/ask";
import { pauseReason, stateColumns, stateOf } from "../standing";
import type { AppVisits } from "../visits/service";
import type { WebhookAddresses } from "../webhooks/address";

export const {
  organizations,
  workspaceAppExecutionEvents: events,
  workspaceAppExecutions: executions,
  workspaceAppExecutionSteps: steps,
  workspaceAppExecutionWork: work,
  workspaceAppStepReceipts: receipts,
  workspaceApps,
  workspaceAppVersions,
} = schema;

export interface AppExecutionDeps {
  db: Database;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "call" | "status">;
  /** Null, or left out: this server's database keeps no apps' data. */
  appDatabases?: Pick<AppDatabases, "run" | "changed" | "status"> | null;
  /** Null, or left out: nothing of an app's goes outside. */
  outbound?: Pick<AppOutbound, "answer"> | null;
  /** Null, or left out: this server keeps no App accounts. */
  accounts?: (AskedAccounts & Pick<AppAccounts, "clean" | "said">) | null;
  /** Null, or left out: nothing on this server turns speech into text. */
  speech?: AppSpeech | null;
  /** Null, or left out: an app reads nothing of the workspace here. */
  places?: AppPlacesDeps | null;
  /** Null, or left out: no App webhook has an address here. */
  webhooks?: WebhookAddresses | null;
  /** Null, or left out: this server keeps no Listeners. */
  listeners?: AppListenerDoor | null;
  /** Null, or left out: this server opens no browser for an app. */
  visits?: AppVisits | null;
  /** Tells the workers that something new is in the outbox. */
  wake?: () => void;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  now?: () => Date;
}

export type Execution = typeof executions.$inferSelect;
export type ExecutionStep = typeof steps.$inferSelect;
export type ExecutionWork = typeof work.$inferSelect;
export type OpRef = [kind: schema.WorkspaceAppStepKind, name: string, nth: number];
export const opOf = ({ kind, name, nth }: Pick<ExecutionStep, "kind" | "name" | "nth">): OpRef => [kind, name, nth];

/** What a page's Watch over the executions of a Durable function reads: no table has a name like it (ADR 0410). */
export const watchName = (name: string) => `durable ${name}`;

/**
 * The app as it is now, held against its deletion until the transaction ends. Null: it is gone. `pause`: why it does
 * nothing now, `archived` too, and null while it acts. Throws where an older copy of a Listener asks.
 */
export async function holdApp(tx: Transaction, { id, orgId, copy }: AppRef) {
  const [found] = await tx
    .select(stateColumns())
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .where(and(eq(workspaceApps.id, id), eq(workspaceApps.orgId, orgId)))
    .for("key share");
  await holdCopy(tx, { copy });
  return found ? { pause: pauseReason(stateOf(found)) } : null;
}

/** The same for what its code writes in the workspace, with what it is called. Refused while it doesn't act. */
export async function holdActing(tx: Transaction, app: AppRef) {
  const held = await holdApp(tx, app);
  if (!held) throw refusal("paused");
  if (held.pause) throw refusal("paused", { reason: held.pause });
  const [row] = await tx
    .select({ name: workspaceApps.name, handle: workspaceApps.handle })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  if (!row) throw refusal("paused");
  return { ...app, ...row };
}

/**
 * The app's live Version. Read once its starts are held (`lockStarts`), it is the live one until the transaction ends: one
 * that goes live meanwhile waits for them.
 */
export async function liveVersion(tx: Executor, { id }: Pick<AppRef, "id">) {
  const [row] = await tx
    .select({ version: workspaceAppVersions })
    .from(workspaceApps)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(eq(workspaceApps.id, id));
  return row?.version ?? null;
}

type Locked = "starts" | "line" | "calls" | "firings" | "messages" | "accounts" | "account_changes";
const lock = (tx: Transaction, what: Locked, appId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace_app.${what}:${appId}`}, 0))`);
/** One at a time per app: its starts, which are counted, and the turns its executions take (`atOnce`). */
export const lockStarts = (tx: Transaction, appId: string) => lock(tx, "starts", appId);
/** One at a time per app: what goes from its line into the outbox. */
export const lockLine = (tx: Transaction, appId: string) => lock(tx, "line", appId);
/** The same for the firings of its schedules. */
export const lockFirings = (tx: Transaction, appId: string) => lock(tx, "firings", appId);
/** The same for the calls to its App webhooks. */
export const lockCalls = (tx: Transaction, appId: string) => lock(tx, "calls", appId);

/** The same for the messages it is told of. */
export const lockMessages = (tx: Transaction, appId: string) => lock(tx, "messages", appId);
/** The same for the changes of its accounts it is told of. */
export const lockAccountChanges = (tx: Transaction, appId: string) => lock(tx, "account_changes", appId);
/** One at a time per app: the accounts its own code says are connected, which are counted. */
export const lockAccounts = (tx: Transaction, appId: string) => lock(tx, "accounts", appId);

/** Not against rows that point at it: a start made in one of its Steps may be under way as that Step is ended. */
export async function lockExecution(tx: Transaction, id: string): Promise<Execution | null> {
  const [found] = await tx.select().from(executions).where(eq(executions.id, id)).for("no key update");
  return found ?? null;
}

/**
 * What a Step already did of the server's own, by `once`: its answer, or null where this try is to do it. Throws where
 * the try isn't the Step's any more. Held until the transaction ends, so no other try takes over meanwhile.
 */
export async function receiptOf(tx: Transaction, once: StepWrite): Promise<string | null> {
  const [mine] = await tx
    .select({ id: work.id })
    .from(work)
    .where(and(eq(work.id, once.step), eq(work.claim, once.claim)))
    .for("share");
  if (!mine) throw superseded();
  const [kept] = await tx
    .select({ answer: receipts.answer })
    .from(receipts)
    .where(and(eq(receipts.stepId, once.step), eq(receipts.what, once.what)));
  return kept?.answer ?? null;
}
export const keepReceipt = (tx: Transaction, orgId: string, once: StepWrite, answer: string) =>
  tx.insert(receipts).values({ orgId, stepId: once.step, what: once.what, answer });

/** Something an execution's body came to, and how it ended. `value` is JSON. */
export interface EndedOp {
  id: string;
  value?: string;
  error?: schema.WorkspaceAppStepError;
}

/**
 * Records what ended, after everything that ended before it, and has the body run again. Halted, or back in line for its
 * turn, the execution keeps what ended and stays where it is.
 */
export async function endOps(tx: Transaction, ex: Execution, ended: EndedOp[], now: Date): Promise<void> {
  if (ended.length === 0) return;
  for (const { id, value, error } of ended) {
    ex.seq++;
    const how = error ? { state: "failed" as const, error } : { state: "done" as const, result: value ?? "null" };
    await tx
      .update(steps)
      .set({ ...how, seq: ex.seq, endedAt: now })
      .where(eq(steps.id, id));
  }
  const isGoing = !isStopped(ex) && ex.beganAt !== null;
  if (isGoing) ex.state = "running";
  await tx.update(executions).set({ seq: ex.seq, state: ex.state }).where(eq(executions.id, ex.id));
  if (isGoing) await passDue(tx, ex, now);
}

/** Nothing of it goes on by itself: it waits for a person, or it is cancelled. */
export const isStopped = ({ state }: Pick<Execution, "state">) => state === "halted" || state === "cancelled";
/** The same, of the ones a query is over. */
export const goesOn = and(isNull(executions.endedAt), notInArray(executions.state, ["halted", "cancelled"]));

/** Rows for one statement: PostgreSQL takes 65,535 parameters. */
const ROWS_AT_ONCE = 1000;
export async function inBatches<R>(rows: R[], write: (some: R[]) => PromiseLike<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS_AT_ONCE) await write(rows.slice(i, i + ROWS_AT_ONCE));
}

/** Another pass of its body, unless one is due: the one under way sees by itself that more has ended (`run.ts`). */
export const passDue = (tx: Transaction, ex: Pick<Execution, "id" | "orgId" | "appId">, now: Date) =>
  tx
    .insert(work)
    .values({ id: ex.id, orgId: ex.orgId, appId: ex.appId, executionId: ex.id, dueAt: now })
    .onConflictDoNothing();

/** It goes on no more by itself. A Step of it that runs now is let end, and its result kept. */
export async function haltExecution(
  tx: Transaction,
  ex: Execution,
  halt: schema.WorkspaceAppExecutionHalt,
  now: Date,
): Promise<void> {
  ex.state = "halted";
  await tx.delete(work).where(eq(work.id, ex.id));
  await tx
    .update(executions)
    .set({ state: "halted", halt, haltedAt: now, remindedAt: null })
    .where(eq(executions.id, ex.id));
}

/**
 * Halts everything the app has in flight, as it is restored (ADR 0405 §9). What was Halted before waits for a person from
 * now on, for nobody could decide on it meanwhile. The caller holds the app against all else.
 */
export async function haltAll(tx: Transaction, { id }: AppRef, now: Date): Promise<void> {
  await tx
    .update(executions)
    .set({ haltedAt: now, remindedAt: null })
    .where(and(eq(executions.appId, id), isNull(executions.endedAt), eq(executions.state, "halted")));
  const inFlight = and(eq(executions.appId, id), goesOn);
  await tx
    .delete(work)
    .where(
      and(
        eq(work.appId, id),
        isNull(work.stepId),
        inArray(work.executionId, tx.select({ id: executions.id }).from(executions).where(inFlight)),
      ),
    );
  await tx
    .update(executions)
    .set({ state: "halted", halt: { why: "restored" }, haltedAt: now })
    .where(inFlight);
}

/** It is over: what it still waited for is left, and nothing of it is done any more. */
export async function endExecution(tx: Transaction, ex: Execution, result: string, now: Date): Promise<void> {
  Object.assign(ex, { state: "done", endedAt: now });
  await leaveAll(tx, [ex.id], now);
  await tx.update(executions).set({ state: "done", result, endedAt: now }).where(eq(executions.id, ex.id));
}

/** Drops what these executions kept for going on. An agent that still works for one of them is stopped. */
export async function leaveAll(tx: Transaction, ids: string[], now: Date): Promise<void> {
  await leaveAssignments(tx, ids, "ended", now);
  await tx.delete(work).where(inArray(work.executionId, ids));
  await tx.delete(events).where(inArray(events.executionId, ids));
  const all = tx.select({ id: steps.id }).from(steps).where(inArray(steps.executionId, ids));
  await tx.delete(receipts).where(inArray(receipts.stepId, all));
  await tx
    .update(steps)
    .set({ state: "left", endedAt: now })
    .where(and(inArray(steps.executionId, ids), eq(steps.state, "open")));
}

/** By what its open Steps, sleeps and waits say: a Step runs or is to be tried again, or else something is to come. */
export async function standingStill(tx: Transaction, ex: Execution): Promise<Execution["state"]> {
  const kinds = await tx
    .selectDistinct({ kind: steps.kind })
    .from(steps)
    .where(and(eq(steps.executionId, ex.id), eq(steps.state, "open"), eq(steps.aside, false)));
  const has = (kind: schema.WorkspaceAppStepKind) => kinds.some((one) => one.kind === kind);
  return has("do") ? "running" : has("wait") ? "waiting" : has("sleep") ? "sleeping" : "running";
}

/**
 * Gives the turns of one Durable function that are free to the first in line (ADR 0405 §4): so many of its executions
 * in all, one for each key of the app's own. The caller holds the app's starts. Answers how many began.
 */
export async function beginTurns(tx: Transaction, app: AppRef, name: string, now: Date): Promise<number> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const its = sql`e.app_id = ${app.id} and e.name = ${name} and e.ended_at is null and e.state <> 'halted'`;
  const begun = await tx.execute(sql`
    with held as materialized (
      select e.per, count(*)::int as n from workspace_app_executions e where ${its} and e.began_at is not null group by 1
    ), line as (
      select e.id, e.per, e.at_once, e.starts_at, row_number() over (partition by e.per order by e.starts_at, e.id) as nth
      from workspace_app_executions e
      where ${its} and e.state <> 'cancelled' and e.began_at is null and e.starts_at <= ${at}
    ), free as (
      select l.id, l.at_once, row_number() over (order by l.starts_at, l.id) as place from line l
      where l.per is null or (l.nth = 1 and not exists (select 1 from held h where h.per = l.per))
    ), begun as (
      update workspace_app_executions e set began_at = ${at}, state = 'running' from free f
      where e.id = f.id and (f.at_once is null or f.place + coalesce((select sum(n) from held), 0) <= f.at_once)
      returning e.id
    )
    insert into workspace_app_execution_work (id, org_id, app_id, execution_id, due_at)
      select id, ${app.orgId}::uuid, ${app.id}::uuid, id, ${at} from begun
      on conflict do nothing returning id`);
  // What has its time but no turn stands in line.
  await tx
    .update(executions)
    .set({ state: "waiting" })
    .where(
      and(
        eq(executions.appId, app.id),
        eq(executions.name, name),
        isNull(executions.beganAt),
        isNull(executions.endedAt),
        eq(executions.state, "sleeping"),
        sql`${executions.startsAt} <= ${at}`,
      ),
    );
  return rowsOf(begun).length;
}

/** What a wait for an execution is told of its end, as JSON. */
export const endOf = ({ state, result }: Pick<Execution, "state" | "result">) =>
  state === "done" ? `{"state":"done","result":${result ?? "null"}}` : `{"state":"cancelled"}`;

/** Gives a function's free turns, unless the app is paused, and tells what watches it. Answers how many began. */
export async function giveTurns(deps: AppExecutionDeps, app: AppRef, name: string): Promise<number> {
  const begun = await deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return 0;
    await lockStarts(tx, app.id);
    return beginTurns(tx, app, name, deps.now?.() ?? new Date());
  });
  if (begun > 0) deps.appDatabases?.changed(app, [watchName(name)]);
  return begun;
}
