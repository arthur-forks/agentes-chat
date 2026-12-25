/** When a Workspace app's notifications reach a person's devices (ADR 0409 §11): one push a minute, for all that waits. */
import { APP_NOTICE_PUSH_EVERY_MS } from "@agenteschat/adapters";
import { and, type Database, desc, type Executor, eq, gt, isNull, lte, or, schema, sql } from "@agenteschat/db";
import { enqueue } from "../../outbox";
import { appConversationReaderSql } from "../../task-access";
import type { AppRef } from "../database";
import { heldSql } from "../standing";

const { notifications, workspaceAppNoticePeople: people } = schema;
type Row = typeof notifications.$inferSelect;

export const APP_NOTICE_KIND = "workspace_app_notice";
/** Over a row of `notifications`: the Workspace app it is from, or about. */
export const noticeAppSql = sql<string | null>`${notifications.source}->>'workspaceAppId'`;
/**
 * Over a row of `notifications`: none of what an app notified that the operator holds (ADR 0414 §10), nor of an app's
 * conversation to somebody who reads it no more (ADR 0412 §12).
 */
export const noticeShownSql =
  () => sql<boolean>`(${noticeAppSql} is null or coalesce(${notifications.source}->>'messageId', ${notifications.source}->>'questionId') is null
  or not exists (select 1 from channels where channels.id = (${notifications.source}->>'channelId')::uuid
    and channels.kind = 'app')
  or ${appConversationReaderSql(sql`(${notifications.source}->>'channelId')::uuid`, sql`${notifications.userId}`)})
  and (${notifications.kind} <> ${sql.raw(`'${APP_NOTICE_KIND}'`)}
  or not exists (select 1 from workspace_apps where ${heldSql} and workspace_apps.org_id = ${notifications.orgId}
    and workspace_apps.id::text = ${noticeAppSql}))`;

/** Whether a row still says what it said to whom it is for (`noticeShownSql`): asked again as its push goes out. */
export async function isNoticeShown(db: Executor, { id, source }: Row): Promise<boolean> {
  if (!source.workspaceAppId || !(source.messageId ?? source.questionId)) return true;
  const [found] = await db.select({ isShown: noticeShownSql() }).from(notifications).where(eq(notifications.id, id));
  return Boolean(found?.isShown);
}

/** Job: every inbox says what an app asked last of one of its keys. */
export const APP_NOTICE_JOB = "workspace_app.notice";
export const noticeJob = ({ id, orgId }: AppRef, key: string) => ({
  orgId,
  kind: APP_NOTICE_JOB,
  payload: { appId: id, key },
});

export interface AppPush {
  /** The newest of what came since the last push. */
  row: Row;
  /** How many of the app's wait on the person, this one with them. */
  waits: number;
  /** Nothing of it was sent: the next one is this one's again. */
  release(): Promise<void>;
}

const appOf = (row: Row) => String(row.source.workspaceAppId ?? "");
const theirs = (row: Row) => and(eq(people.appId, appOf(row)), eq(people.userId, row.userId));

/**
 * The push that is due as `row` asks for one, taken so that no other is within the minute. Null: they muted the app,
 * the last push told of all there is, or it is too soon and one was put off to then.
 */
export async function nextAppPush(db: Database, row: Row, now: Date): Promise<AppPush | null> {
  return db.transaction(async (tx) => {
    // Whoever writes one of the app's rows for them holds this first (`deliver.ts`): the last push told of every row
    // that isn't later than it.
    const [last] = await tx.select().from(people).where(theirs(row)).for("update");
    if (!last || last.mutedAt) return null;
    const waiting = and(
      eq(notifications.orgId, row.orgId),
      eq(notifications.userId, row.userId),
      eq(notifications.kind, APP_NOTICE_KIND),
      eq(notifications.waiting, true),
      eq(noticeAppSql, last.appId),
      isNull(notifications.doneAt),
      noticeShownSql(),
      or(isNull(notifications.snoozedUntil), lte(notifications.snoozedUntil, now)),
    );
    const [newest] = await tx
      .select()
      .from(notifications)
      .where(
        and(
          waiting,
          isNull(notifications.readAt),
          last.pushedAt ? gt(notifications.updatedAt, last.pushedAt) : undefined,
        ),
      )
      .orderBy(desc(notifications.updatedAt), desc(notifications.id))
      .limit(1);
    if (!newest) return null;
    const next = last.pushedAt && new Date(last.pushedAt.getTime() + APP_NOTICE_PUSH_EVERY_MS);
    if (next && next > now) {
      await putOff(tx, row, next);
      return null;
    }
    // It may have come after this push was asked for: it isn't told again.
    const pushedAt = newest.updatedAt > now ? newest.updatedAt : now;
    await tx.update(people).set({ pushedAt }).where(theirs(row));
    return {
      row: newest,
      waits: await waitsOf(tx, waiting),
      release: async () => {
        await db
          .update(people)
          .set({ pushedAt: last.pushedAt })
          .where(and(theirs(row), eq(people.pushedAt, pushedAt)));
      },
    };
  });
}

/** One of an app's that the person muted: it comes with no banner (ADR 0409 §11). */
export async function isMuted(db: Executor, row: Row): Promise<boolean> {
  if (row.kind !== APP_NOTICE_KIND) return false;
  const [found] = await db.select({ mutedAt: people.mutedAt }).from(people).where(theirs(row));
  return Boolean(found?.mutedAt);
}

/** One for each last push: whatever comes until then goes with it. */
const putOff = (tx: Executor, row: Row, at: Date) =>
  enqueue(tx, {
    orgId: row.orgId,
    kind: "push.send",
    payload: { notificationId: row.id },
    dedupeKey: `push.send:app:${appOf(row)}:${row.userId}:${at.getTime()}`,
    runAt: at,
    maxAttempts: 4,
  });

/** A row past the day's count stands for as many as it says. */
async function waitsOf(tx: Executor, waiting: ReturnType<typeof and>): Promise<number> {
  const [found] = await tx
    .select({ n: sql<number>`coalesce(sum(${notifications.count}), 0)::int` })
    .from(notifications)
    .where(waiting);
  return Number(found?.n ?? 0);
}
