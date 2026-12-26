/**
 * `handTo` (ADR 0411 §10): a Visit's page is left to a person, for one time a Step asks. The browser is nobody's until they
 * come. Its card goes to the channel as the app's, or the person hears of it in their inbox, and the row that both follow is
 * written with it.
 */
import { APP_HAND_OFF_CERTIFICATE_MS, APP_HAND_OFF_CHARS, APP_HAND_OFF_MS, type PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, schema, type Transaction } from "@agenteschat/db";
import type { Message } from "../../messages";
import { NotTaken } from "../app-files/path";
import { isKept } from "../asked";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { holdActing, keepReceipt, receiptOf } from "../executions/state";
import type { PlaceNeed } from "../places/approved";
import { placeToPost, postCard, tell } from "../posts/post";
import { recordHandOff } from "../tests/records";
import { endVisits } from "../visits/state";
import { cardOf, handOffsShown } from "./card";
import { type HandOff, handOffs, moved, workspaceAppVisits as visits } from "./state";

const { workspaceAppBoundPeople: people } = schema;

/** What the app's code says the browser waits for, checked. */
export function weighDoing(doing: string): string {
  const text = doing.trim();
  if (!text || text.length > APP_HAND_OFF_CHARS || !isKept(text))
    throw new NotTaken(`doing says what the person is to do, in at most ${APP_HAND_OFF_CHARS} characters`);
  return text;
}

export interface GiveOver {
  visit: string;
  /** Whom it asks: a channel of the app's that it posts in, or the Need of a person. */
  to: { place: PlaceNeed } | { person: string };
  doing: string;
  once: StepWrite;
  execution: string;
  /** The person behind the execution. */
  by?: string;
}

/** What was handed over the same time in this Step already, on another try of it. As JSON. */
export const givenBefore = (db: Database, once: StepWrite) => db.transaction((tx) => receiptOf(tx, once));

async function whomFor(
  tx: Transaction,
  app: AppRef,
  to: GiveOver["to"],
): Promise<{ need: string; channelId: string | null; personUserId: string | null }> {
  if ("place" in to) {
    const { channelId } = await placeToPost(tx, app, to.place);
    return { need: to.place.need, channelId, personUserId: null };
  }
  const [found] = await tx
    .select({ userId: people.userId })
    .from(people)
    .where(and(eq(people.appId, app.id), eq(people.need, to.person)))
    .for("share");
  if (!found) throw refusal("not_bound", { what: to.person });
  return { need: to.person, channelId: null, personUserId: found.userId };
}

/** The Visit is this try's still, and the code's. */
const isTheirs = (app: AppRef, visit: string, { claim }: StepWrite) =>
  and(
    ...[eq(visits.id, visit), eq(visits.appId, app.id), eq(visits.claim, claim)],
    ...[isNull(visits.endedAt), isNull(visits.held)],
  );

/**
 * What a test's code hands over (ADR 0412 §6): checked as `giveOver` checks it, written down with what it says, and asked of
 * nobody. Nobody comes, so its time runs out at once: the browser closes and the body that waits hears it, as it would of the
 * app's own (ADR 0411 §6).
 */
export const giveInTest = (
  deps: { db: Database },
  app: AppRef,
  { visit, to, doing, once, execution }: GiveOver,
  now: Date,
): Promise<string> =>
  recordHandOff({ ...deps, now: () => now }, app, { doing, visit, once }, async (tx, itself) => {
    const { need, channelId, personUserId } = await whomFor(tx, itself, to);
    const [its] = await tx
      .select({ id: visits.id })
      .from(visits)
      .where(isTheirs(app, visit, once))
      .for("update");
    if (!its) throw refusal("visit_expired");
    const row = { orgId: app.orgId, appId: app.id, executionId: execution, visitId: visit, need, doing };
    const [handed] = await tx
      .insert(handOffs)
      .values({ ...row, createdAt: now, dueAt: now })
      .returning({ id: handOffs.id });
    if (!handed) throw refusal("unreachable", { reason: "server", retryable: true });
    await endVisits(tx, eq(visits.id, visit), "time", now);
    return {
      handOff: handed.id,
      said: personUserId ? { to: { person: personUserId } } : { in: channelId ? need : undefined },
    };
  });

/** Writes it, once its computer has the browser wait. Answers with what the app's code gets, as JSON. */
export async function giveOver(
  { db, pubsub }: { db: Database; pubsub?: PubSub },
  app: AppRef,
  { visit, to, doing, once, execution, by }: GiveOver,
  now: Date,
): Promise<string> {
  const written = await db.transaction(async (tx): Promise<{ answer: string; card?: Message }> => {
    const its = await holdActing(tx, app);
    const before = await receiptOf(tx, once);
    if (before !== null) return { answer: before };
    const { need, channelId, personUserId } = await whomFor(tx, app, to);
    const [held] = await tx
      .update(visits)
      .set({ held: "waiting", heldAt: now, kept: true })
      .where(isTheirs(app, visit, once))
      .returning({ shows: visits.certificateAccountId });
    if (!held) throw refusal("visit_expired");
    const waits = held.shows === null ? APP_HAND_OFF_MS : APP_HAND_OFF_CERTIFICATE_MS;
    const { orgId } = app;
    const [row] = await tx
      .insert(handOffs)
      .values({
        ...{ orgId, appId: app.id, executionId: execution, visitId: visit, need, doing, channelId, personUserId },
        ...{ createdAt: now, dueAt: new Date(now.getTime() + waits) },
      })
      .returning();
    const [shown] = await handOffsShown(tx, [row as HandOff]);
    if (!row || !shown) throw refusal("unreachable", { reason: "server", retryable: true });
    const card = channelId
      ? await postCard(tx, its, { text: doing, channelId, by, card: cardOf(shown), now })
      : undefined;
    if (card) await tx.update(handOffs).set({ messageId: card.id }).where(eq(handOffs.id, row.id));
    await moved(tx, [{ ...row, messageId: card?.id ?? null }]);
    const answer = JSON.stringify({ handOff: row.id, visit });
    await keepReceipt(tx, orgId, once, answer);
    return { answer, card };
  });
  if (written.card) await tell({ db, pubsub }, app, written.card, { made: [], dropped: [] }, { isNew: true });
  return written.answer;
}
