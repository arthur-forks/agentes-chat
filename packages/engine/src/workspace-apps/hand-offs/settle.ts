/**
 * What follows a page that waits for a person, each time it is another than it was (ADR 0411 §10): its card says so, whoever
 * is asked hears of it or needn't any more, and the execution that waits is told how it ended. Read off its row each time, so
 * all of it may be done again.
 */
import { and, eq, isNotNull, schema } from "@agenteschat/db";
import type { NotificationKind } from "../../notifications";
import { notify, resolveNotifications } from "../../notifications";
import type { OutboxJob } from "../../outbox";
import { accountInUse } from "../../standing";
import { tellHandOffs } from "../executions/events";
import { tell } from "../posts/post";
import { untold } from "../telling";
import { cardOf, type HandOffShown, handOffsShown } from "./card";
import type { HandOffDeps } from "./index";
import { byHandOff, type HandOff, type HandOffMoved, handOffs } from "./state";

const { channelMembers, messages, users } = schema;

const KIND: NotificationKind = "workspace_app_hand_off";
const groupOf = (id: string) => `app-hand-off:${id}`;

export async function settleHandOff(deps: HandOffDeps, { payload, orgId }: OutboxJob): Promise<void> {
  const { handOff, message } = payload as unknown as HandOffMoved;
  if (!orgId) return;
  await showOnCard(deps, orgId, handOff, message);
  const [row] = await deps.db.select().from(handOffs).where(byHandOff(handOff));
  if (row?.state === "waiting") await tellWhomItAsks(deps, row);
  else await resolveNotifications(deps, orgId, { groupKey: groupOf(handOff) });
  if (row?.endedAt) await tellHandOffs(deps, { handOff });
}

/** Has the card say how it stands. Its app gone, with all that hung on it, it says that it was stopped. */
async function showOnCard(deps: HandOffDeps, orgId: string, id: string, messageId: string | null): Promise<void> {
  if (!messageId) return;
  const changed = await deps.db.transaction(async (tx) => {
    // One at a time: each writes what the row says by then.
    const [message] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.orgId, orgId)))
      .for("update");
    if (!message || message.deletedAt) return null;
    const [row] = await tx.select().from(handOffs).where(byHandOff(id));
    const said = message.meta.handOff as HandOffShown | undefined;
    if (!said) return null;
    const [now] = row ? await handOffsShown(tx, [row]) : [];
    const shown =
      now ?? (said.endedAt ? said : { ...said, state: "stopped" as const, endedAt: nowOf(deps).toISOString() });
    if (Bun.deepEquals(shown, said)) return null;
    const [after] = await tx
      .update(messages)
      .set({ meta: { ...message.meta, ...cardOf(shown) } })
      .where(and(eq(messages.id, messageId), eq(messages.createdAt, message.createdAt)))
      .returning();
    return after ? { message: after, app: { id: shown.app.id, orgId } } : null;
  });
  if (changed) await tell(deps, changed.app, changed.message, { made: [], dropped: [] }, { isNew: false });
}
const nowOf = ({ now }: Pick<HandOffDeps, "now">) => now?.() ?? new Date();

/** The members of the channel, or the one person, in whose inbox it waits until somebody has it. */
async function tellWhomItAsks(deps: HandOffDeps, row: HandOff): Promise<void> {
  const { db } = deps;
  const { id, orgId, channelId, personUserId, messageId, doing } = row;
  const members = channelId
    ? await db
        .select({ id: users.id })
        .from(channelMembers)
        .innerJoin(users, eq(users.id, channelMembers.userId))
        .where(and(eq(channelMembers.channelId, channelId), isNotNull(channelMembers.userId), accountInUse))
    : [];
  const people = channelId ? members.map((one) => one.id) : personUserId ? [personUserId] : [];
  const [shown] = await handOffsShown(db, [row]);
  if (!shown) return;
  await notify(deps, {
    orgId,
    userIds: await untold(db, orgId, groupOf(id), people),
    kind: KIND,
    groupKey: groupOf(id),
    waiting: true,
    source: {
      ...{ workspaceAppId: shown.app.id, label: shown.app.name, handoffId: id },
      ...(channelId ? { channelId } : {}),
      ...(messageId ? { messageId } : {}),
    },
    latest: { text: doing },
  });
}
