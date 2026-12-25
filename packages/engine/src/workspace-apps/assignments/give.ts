/**
 * Giving an agent work (ADR 0409 §12): one Assignment for one time a Step asks, with the files it lends copied for the agent
 * alone. Where no agent takes it now, it is given all the same and has ended already, so that the app's code hears that where
 * it hears every other answer.
 *
 * What a test gives (ADR 0412 §6) is the app's Assignment as any other, in the one line it has with that agent and out of the
 * one share. Its execution is the test's, and that alone tells it apart.
 */
import { APP_ASSIGNMENTS_IN_LINE, type BlobStoreResolver } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, isNull, schema, type Transaction } from "@agenteschat/db";
import { insertAppFile } from "../../artifacts";
import { recordAudit } from "../../audit";
import { assignmentRoomKey } from "../../routine-brief";
import { openHiddenRoom } from "../../routine-room";
import { type AppFileDeps, filesAt, fileValue } from "../app-files/records";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { appItself } from "../database/records";
import { holdApp, keepReceipt, receiptOf } from "../executions/state";
import { type Copy, keepCopies, withCopies } from "../posts/copies";
import { addUse, dayOf } from "../usage/store";
import type { LentPage } from "../visits/service";
import { assignments, assignmentsMoved, given, isOpen, lockAgentLine, shares } from "./state";

const { agents, workspaceApps } = schema;

export interface GiveDeps {
  db: Database;
  blobs: BlobStoreResolver;
  /** Tells the workers that something new is in the outbox. */
  wake?: () => void;
  now?: () => Date;
}

/** What an app's code asks of an agent, checked and cleaned. */
export interface WorkAsked {
  need: string;
  brief: string;
  /** Paths of the app's own files. */
  files: string[];
  /** The JSON Schema of the answer, as JSON. Null: the answer is text. */
  answerSchema: string | null;
  capNanoUsd: number | null;
  /** The page it is done on, for `giveWork` to leave to the agent as it takes the work. */
  page?: LentPage;
}
export interface Giving {
  /** The Step that gives it. */
  once: StepWrite;
  executionId: string;
  personId: string | null;
  over?: AbortSignal;
}

type Agent = typeof agents.$inferSelect;
/** An agent that isn't held, put away or gone. What the workspace's own standing says is another matter. */
const isAround = (agent: Pick<Agent, "archivedAt" | "deletedAt" | "operatorHoldAt">): boolean =>
  !agent.archivedAt && !agent.deletedAt && !agent.operatorHoldAt;

/**
 * The agent a Need stands for, where it takes the app's work now: approved, switched on by its manager, and there. Held until
 * the transaction ends, so that whoever takes it back, or switches it off, ends what is being given too.
 */
async function takerOf(tx: Executor, app: AppRef, need: string): Promise<Agent | null> {
  const [stands] = await tx
    .select({ agentId: given.agentId })
    .from(given)
    .where(and(eq(given.appId, app.id), eq(given.need, need)))
    .for("share");
  if (!stands) return null;
  const [said] = await tx
    .select({ isOn: shares.isOn })
    .from(shares)
    .where(and(eq(shares.appId, app.id), eq(shares.agentId, stands.agentId)))
    .for("share");
  const [agent] = await tx
    .select()
    .from(agents)
    .where(and(eq(agents.id, stands.agentId), eq(agents.orgId, app.orgId), isNull(agents.deletedAt)));
  return said?.isOn && agent && isAround(agent) ? agent : null;
}

/** A test says of a Need that nobody approved that it isn't: in the app itself no code runs that has one. */
async function requireGiven(tx: Executor, app: AppRef, need: string): Promise<void> {
  const its = and(eq(given.appId, app.id), eq(given.need, need));
  if ((await tx.$count(given, its)) === 0) throw refusal("not_bound", { what: need });
}

/** Answers with the Assignment's id. Throws the `AppRefusal` the app's code meets. */
export async function giveWork(deps: GiveDeps, asks: AppRef, work: WorkAsked, giving: Giving): Promise<string> {
  const app = appItself(asks);
  const { db } = deps;
  const { once, over } = giving;
  const now = () => deps.now?.() ?? new Date();
  const files: AppFileDeps = { db, blobs: deps.blobs, now: deps.now };
  // Before any byte is copied: what was given before, and whether anybody would read them.
  const asked = await db.transaction(async (tx) => {
    const before = await receiptOf(tx, once);
    if (before !== null) return { before };
    if (asks.test) await requireGiven(tx, app, work.need);
    const lent = await filesAt(tx, asks, work.files);
    const agent = await takerOf(tx, app, work.need);
    if (agent) await assertRoomInLine(tx, app, agent.id);
    const key = agent && assignmentRoomKey(agent.id, app.id);
    const room =
      key && (await openHiddenRoom(tx, { orgId: app.orgId, agentId: agent.id, dmKey: key, name: "assignment" }));
    return { lent, roomId: room ? room.id : null };
  });
  if (asked.before !== undefined) return asked.before;
  const { lent, roomId } = asked;
  // `before`: nobody reads the copies, since the work was given before, or nobody takes it.
  const written = await withCopies(files, asks, roomId ? lent : [], { channelId: roomId, over }, (copies) =>
    db.transaction(async (tx): Promise<{ before: string } | { id: string }> => {
      const held = await holdApp(tx, asks);
      if (!held || held.pause) throw refusal("paused", held?.pause ? { reason: held.pause } : {});
      const before = await receiptOf(tx, once);
      if (before !== null) return { before };
      over?.throwIfAborted();
      const agent = await takerOf(tx, app, work.need);
      // Given to another one meanwhile, whose room the files aren't in.
      const takes = agent !== null && roomId !== null && (await isIn(tx, agent.id, app, roomId));
      if (takes) {
        await lockAgentLine(tx, app.id, agent.id);
        await assertRoomInLine(tx, app, agent.id);
      }
      const at = now();
      const id = Bun.randomUUIDv7("hex", at);
      await tx.insert(assignments).values({
        ...{ id, orgId: app.orgId, appId: app.id, executionId: giving.executionId, stepId: once.step },
        ...{ need: work.need, agentId: agent?.id ?? null, personUserId: giving.personId, brief: work.brief },
        ...{ answerSchema: work.answerSchema, capNanoUsd: work.capNanoUsd, createdAt: at },
        visitId: takes ? work.page?.visit : undefined,
        files: lent.map((file, i) => ({ ...fileValue(file), id: takes ? copies[i]?.id : undefined })),
        ...(takes ? { state: "waiting" as const } : { state: "unavailable" as const, endedAt: at, isCleared: true }),
      });
      if (takes) await lend(tx, app, copies, roomId);
      if (takes) await work.page?.leave(tx, at);
      await addUse(tx, [{ orgId: app.orgId, appId: app.id, day: dayOf(at), measure: "assignments", amount: 1 }]);
      if (takes) await assignmentsMoved(tx, [app]);
      await auditGiven(tx, app, agent, {
        id,
        need: work.need,
        files: lent.length,
        by: giving.personId,
        takes,
        test: asks.test,
      });
      await keepReceipt(tx, app.orgId, once, id);
      return takes ? { id } : { before: id };
    }),
  );
  if ("before" in written) return written.before;
  deps.wake?.();
  return written.id;
}

const isIn = async (tx: Executor, agentId: string, app: AppRef, roomId: string) =>
  (
    await tx
      .select({ id: schema.channels.id })
      .from(schema.channels)
      .where(and(eq(schema.channels.id, roomId), eq(schema.channels.dmKey, assignmentRoomKey(agentId, app.id))))
  ).length > 0;

/** An app that gives work faster than its agent does it hears so, and gives it again later. */
async function assertRoomInLine(tx: Executor, app: AppRef, agentId: string) {
  const line = and(eq(assignments.appId, app.id), eq(assignments.agentId, agentId), isOpen);
  if ((await tx.$count(assignments, line)) < APP_ASSIGNMENTS_IN_LINE) return;
  throw refusal("limit_reached", { what: "assignments", retryable: true, seconds: 60 });
}

/** The copies are files of the room from now on, which only the agent's work on this Assignment reads. */
async function lend(tx: Transaction, app: AppRef, copies: readonly Copy[], channelId: string) {
  const { orgId } = app;
  for (const { id, name, blob } of copies)
    await insertAppFile(
      tx,
      { ...{ id, orgId, name, channelId, threadId: null }, app: { type: "app", id: app.id }, inDrive: false },
      blob,
    );
  await keepCopies(tx, copies);
}

async function auditGiven(
  tx: Transaction,
  app: AppRef,
  agent: Agent | null,
  {
    id,
    need,
    files,
    by,
    takes,
    test,
  }: { id: string; need: string; files: number; by: string | null; takes: boolean; test?: object },
) {
  // Nothing was given to anybody.
  if (!agent || !takes) return;
  const [its] = await tx
    .select({ name: workspaceApps.name, handle: workspaceApps.handle })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  await recordAudit(tx, {
    orgId: app.orgId,
    actor: { type: "app", id: app.id },
    onBehalfOfUserId: by ?? undefined,
    action: "workspace_app.work_given",
    target: { type: "agent", id: agent.id },
    details: {
      app: its?.name,
      handle: its?.handle,
      agent: agent.name,
      need,
      assignment: id,
      ...(files ? { files } : {}),
      ...(test ? { test: true } : {}),
    },
  });
}
