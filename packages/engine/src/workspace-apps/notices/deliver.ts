/**
 * What an app raised or resolved, in the inboxes of the people it is for (ADR 0409 §11). A key is a row for each person,
 * past the day's count one row for all the rest, and only what is new and waits reaches a device.
 */
import {
  APP_NOTICE_PUSH_EVERY_MS,
  APP_NOTICES_INFORM_A_DAY,
  APP_NOTICES_WAIT_A_DAY,
  type PubSub,
} from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  like,
  ne,
  notInArray,
  or,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { publishUserEvent } from "../../events";
import { noticeOn, readNoticePrefs } from "../../notice-prefs";
import { adminsOf } from "../../notification-producers";
import { escapeLike, notificationView, notify, publishCounts } from "../../notifications";
import { getMembership } from "../../organizations";
import { enqueue } from "../../outbox";
import { enqueuePush } from "../../push";
import type { AppRef } from "../database";
import { isRowHeld } from "../standing";
import { type AppReader, appReaders } from "./people";
import { APP_NOTICE_KIND, noticeJob } from "./push";

const {
  notifications,
  organizationMembers,
  users,
  workspaceAppNoticeMore: mergedKeys,
  workspaceAppNoticePeople: people,
  workspaceAppNotices,
  workspaceApps,
} = schema;

export interface AppNoticeDeps {
  db: Database;
  pubsub?: PubSub;
  now?: () => Date;
}

type Notice = schema.WorkspaceAppNotice;
type Asked = typeof workspaceAppNotices.$inferSelect;
type App = typeof workspaceApps.$inferSelect;
type Row = typeof notifications.$inferSelect;

/** `of`: the key, and after it which asking made the row. */
const noticeGroup = (appId: string, of = "") => `app-notice:${appId}:${of}`;
const moreGroup = (appId: string, of = "") => `app-more:${appId}:${of}`;
const ofGroup = (prefix: string) => like(notifications.groupKey, `${escapeLike(prefix)}%`);

/**
 * What an app still has in the inboxes under these groups: what is open and, beside it, what the person put away, which
 * the app may yet end or update. The rest is over and only grows. Each of the two is an index's own condition, with the
 * kind (`notifications_open_kind_idx`, `notifications_app_put_away_idx`): said otherwise, every notification is read.
 */
const kept = ({ orgId }: AppRef, prefixes: string[], ids: string[] = []) =>
  and(
    eq(notifications.orgId, orgId),
    eq(notifications.kind, APP_NOTICE_KIND),
    or(
      ...[isNull(notifications.doneAt), sql`${notifications.doneByUser}`].flatMap((stays) =>
        prefixes.map((prefix) => and(ofGroup(prefix), stays)),
      ),
      ids.length > 0 ? inArray(notifications.id, ids) : undefined,
    ),
  );

const stillKept = or(isNull(notifications.doneAt), notifications.doneByUser);

/** Every one of the app's own, whichever key it stands for. */
const ofApp = (app: AppRef) => kept(app, [noticeGroup(app.id), moreGroup(app.id)]);

/** What stands for one key: its own rows, and the merged ones it is in. */
async function ofKey(db: Database, app: AppRef, key: string) {
  const merged = await db
    .select({ id: notifications.id })
    .from(mergedKeys)
    .innerJoin(notifications, eq(notifications.id, mergedKeys.notificationId))
    .where(and(eq(mergedKeys.appId, app.id), eq(mergedKeys.key, key), stillKept));
  return kept(
    app,
    [noticeGroup(app.id, `${key}:`)],
    merged.map(({ id }) => id),
  );
}

/** The two counts of a day, each with its limit. */
const LIMITS = { informs: APP_NOTICES_INFORM_A_DAY, waits: APP_NOTICES_WAIT_A_DAY };
const countOf = ({ waits }: Notice) => (waits ? "waits" : "informs");
/** Every day of a limit turns at midnight UTC (ADR 0413 §2). */
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/** Job `APP_NOTICE_JOB`. Run again, or beside another for the same key, it comes to what the app asked last. */
export async function deliverAppNotice(deps: AppNoticeDeps, app: AppRef, key: string): Promise<void> {
  const { db } = deps;
  const its = and(eq(workspaceAppNotices.appId, app.id), eq(workspaceAppNotices.key, key));
  const [asked] = await db.select().from(workspaceAppNotices).where(its);
  const [found] = asked ? await db.select().from(workspaceApps).where(eq(workspaceApps.id, app.id)) : [];
  // Of one the operator holds it waits, as asked, until the operator lets the app go (`tellWaitingNotices`).
  if (!asked || !found || isRowHeld(found)) return;
  const { notice } = asked;
  // Archived since: what it left open was cleared, and nothing more comes.
  const to = notice && !found.archivedAt ? await readersOf(db, app, notice) : [];
  const stays = to.map(({ userId }) => userId);
  // Raised or resolved again meanwhile, here and below: the job of that one does the rest.
  if (!(await clearKey(deps, app, asked, stays))) return;
  let reached = 0;
  if (notice)
    for (const reader of to.filter(({ away }) => !away)) {
      const done = await tellOne(deps, found, asked, notice, reader);
      if (done === "stale") return;
      if (done === "new") reached++;
    }
  if (notice) {
    // Whoever left the audience after it was read is among those told, and what followed from that may be over.
    await settleAppNotices(deps, app, key);
    await tellOwner(deps, found);
  }
  await db.transaction(async (tx) => {
    const [ended] = await tx
      .delete(workspaceAppNotices)
      .where(and(its, eq(workspaceAppNotices.asked, asked.asked)))
      .returning({ asked: workspaceAppNotices.asked });
    if (ended && notice && reached > 0)
      await recordAudit(tx, {
        orgId: app.orgId,
        actor: { type: "app", id: app.id },
        action: "workspace_app.notified",
        target: { type: "workspace_app", id: app.id },
        onBehalfOfUserId: notice.by,
        details: {
          app: found.name,
          handle: found.handle,
          people: reached,
          waits: notice.waits,
        },
      });
  });
}

async function readersOf(db: Database, app: AppRef, { to }: Notice): Promise<AppReader[]> {
  const readers = await appReaders(db, app);
  if (to === "audience") return readers.filter(({ level }) => level !== null);
  if ("person" in to) return readers.filter(({ userId }) => userId === to.person);
  return readers.filter(({ level }) => level === to.level);
}

/**
 * Whether this is still what the app asked last of the key. A newer asking waits until `tx` ends, so that its own job
 * finds what is written here.
 */
async function isAskedLast(tx: Transaction, { appId, key, asked }: Asked): Promise<boolean> {
  const [last] = await tx
    .select({ asked: workspaceAppNotices.asked })
    .from(workspaceAppNotices)
    .where(and(eq(workspaceAppNotices.appId, appId), eq(workspaceAppNotices.key, key)))
    .for("share");
  return last?.asked === asked;
}

/** What the person is told live once it is kept. */
interface Telling {
  row?: { row: Row; alert: boolean };
  gone?: string[];
}

/**
 * One person's inbox says what the app asks, once. `new`: it is one more for them. `stale`: the app asked something else
 * of the key meanwhile.
 */
async function tellOne(
  deps: AppNoticeDeps,
  app: App,
  asked: Asked,
  notice: Notice,
  reader: AppReader,
): Promise<"new" | "same" | "stale"> {
  const { orgId } = app;
  const { userId } = reader;
  const telling: Telling = {};
  const done = await deps.db.transaction(async (tx) => {
    if (!(await isAskedLast(tx, asked))) return "stale";
    const mine = await holdPerson(tx, app, userId);
    // Gone from the workspace since.
    if (!mine) return "same";
    // Later than their last push, which told of all that was there by then (`nextAppPush`).
    const clock = deps.now?.() ?? new Date();
    const now = mine.pushedAt && mine.pushedAt >= clock ? new Date(mine.pushedAt.getTime() + 1) : clock;
    const said = saying(app, notice, reader);
    const theirs = and(eq(notifications.orgId, orgId), eq(notifications.userId, userId));
    const ofThisAsking = noticeGroup(app.id, `${asked.key}:${asked.asked}`);

    const [last] = await tx
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          or(
            kept(app, [noticeGroup(app.id, `${asked.key}:`)]),
            and(eq(notifications.orgId, orgId), eq(notifications.groupKey, ofThisAsking)),
          ),
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(1);
    const same = last !== undefined && last.waiting === notice.waits && saysSame(last, said);
    if (last?.doneAt === null && last.waiting === notice.waits) {
      if (same) return "same";
      const [row] = await tx
        .update(notifications)
        .set({ ...said, readAt: null, updatedAt: now })
        .where(eq(notifications.id, last.id))
        .returning();
      if (row) telling.row = { row, alert: false };
      return "same";
    }
    // This very asking was told and put away already, or the person put away what says the same.
    if (last?.doneAt && (last.groupKey === ofThisAsking || (last.doneByUser && same))) return "same";
    // It waited and now informs, or the other way round: another one, counted as such.
    if (last && !last.doneAt) {
      await tx.update(notifications).set({ doneAt: now }).where(eq(notifications.id, last.id));
      telling.gone = [last.id];
    }

    const count = countOf(notice);
    const day = dayOf(now);
    const merged = await tx
      .select({ row: notifications })
      .from(mergedKeys)
      .innerJoin(notifications, eq(notifications.id, mergedKeys.notificationId))
      .where(and(eq(mergedKeys.appId, app.id), eq(mergedKeys.key, asked.key), theirs, isNull(notifications.doneAt)));
    if (merged.some(({ row }) => row.waiting === notice.waits)) return "same";
    for (const { row } of merged) {
      const left = await dropMerged(tx, row, [asked.key], now);
      telling.gone = [...(telling.gone ?? []), ...(left ? [] : [row.id])];
    }

    const today = mine.day === day ? { informs: mine.informs, waits: mine.waits } : { informs: 0, waits: 0 };
    const past = today[count] >= LIMITS[count];
    const row = past
      ? await mergeInto(tx, app, asked.key, { userId, waiting: notice.waits, day, now, said })
      : (
          await tx
            .insert(notifications)
            .values({
              orgId,
              userId,
              kind: APP_NOTICE_KIND,
              waiting: notice.waits,
              groupKey: ofThisAsking,
              ...said,
              createdAt: now,
              updatedAt: now,
            })
            .returning()
        )[0];
    if (!row) return "same";
    today[count]++;
    const prefs = await readNoticePrefs(tx, orgId, userId);
    // Their devices and the apps they have open hear of what waits, unless they muted this app, and not in a burst.
    const loud = notice.waits && !mine.mutedAt && noticeOn(prefs, { kind: APP_NOTICE_KIND, waiting: true });
    const alert = loud && (!mine.alertedAt || mine.alertedAt.getTime() + APP_NOTICE_PUSH_EVERY_MS <= now.getTime());
    await tx
      .update(people)
      .set({ day, ...today, ...(alert ? { alertedAt: now } : {}) })
      .where(and(eq(people.appId, app.id), eq(people.userId, userId)));
    if (loud) await enqueuePush(tx, row, now, prefs, `push.send:${row.id}:${asked.key}:${asked.asked}`);
    telling.row = { row, alert };
    return "new";
  });
  for (const id of telling.gone ?? [])
    await publishUserEvent(deps.pubsub, orgId, userId, { type: "notification.removed", id });
  if (telling.row)
    await publishUserEvent(deps.pubsub, orgId, userId, {
      type: "notification.upserted",
      notification: notificationView(telling.row.row),
      alert: telling.row.alert,
    });
  if (telling.row || telling.gone) await publishCounts(deps, orgId, userId);
  return done;
}

/** What the app sent them, held until the transaction ends: one at a time counts, and none while a push is chosen. */
async function holdPerson(tx: Transaction, { id, orgId }: AppRef, userId: string) {
  const [member] = await tx
    .select({ userId: organizationMembers.userId })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .for("key share");
  if (!member) return null;
  await tx.insert(people).values({ orgId, appId: id, userId }).onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(people)
    .where(and(eq(people.appId, id), eq(people.userId, userId)))
    .for("update");
  return row ?? null;
}

/** What a row says and where it leads. Beyond the audience it leads nowhere: the app isn't there for them. */
function saying(app: App, { title, line, link }: Notice, { level }: AppReader) {
  const opens = level ? { appHandle: app.handle, ...(link ? { appRoute: link } : {}) } : {};
  return {
    source: { workspaceAppId: app.id, label: app.name, ...opens } as Record<string, unknown>,
    latest: { title, ...(line ? { text: line } : {}) } as Record<string, unknown>,
  };
}
const saysSame = ({ latest, source }: Row, said: ReturnType<typeof saying>) =>
  latest.title === said.latest.title && latest.text === said.latest.text && source.appRoute === said.source.appRoute;

/** Past the day's count: the key joins the one row that stands for the rest of that day. */
async function mergeInto(
  tx: Transaction,
  { id: appId, orgId }: App,
  key: string,
  to: { userId: string; waiting: boolean; day: string; now: Date; said: ReturnType<typeof saying> },
): Promise<Row | undefined> {
  const { userId, waiting, day, now } = to;
  const { appRoute: _, ...source } = to.said.source;
  const groupKey = moreGroup(appId, `${waiting ? "waits" : "informs"}:${day}`);
  const [there] = await tx
    .select()
    .from(notifications)
    .where(and(eq(notifications.orgId, orgId), eq(notifications.userId, userId), eq(notifications.groupKey, groupKey)));
  const latest = { more: true, day };
  // One that was put away starts over, with what came since.
  if (there?.doneAt) await tx.delete(mergedKeys).where(eq(mergedKeys.notificationId, there.id));
  const count = there && !there.doneAt ? there.count + 1 : 1;
  const [row] = there
    ? await tx
        .update(notifications)
        .set({ count, source, latest, readAt: null, doneAt: null, doneByUser: false, updatedAt: now })
        .where(eq(notifications.id, there.id))
        .returning()
    : await tx
        .insert(notifications)
        .values({
          orgId,
          userId,
          kind: APP_NOTICE_KIND,
          waiting,
          groupKey,
          count,
          source,
          latest,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
  if (row) await tx.insert(mergedKeys).values({ orgId, appId, notificationId: row.id, key });
  return row;
}

/**
 * Takes keys out of a merged row, put away or not. The row as it is then, or null: it isn't open, for it stands for none
 * any more or was put away.
 */
async function dropMerged(tx: Transaction, row: Row, keys: string[], now: Date): Promise<Row | null> {
  const gone = await tx
    .delete(mergedKeys)
    .where(and(eq(mergedKeys.notificationId, row.id), inArray(mergedKeys.key, keys)))
    .returning({ key: mergedKeys.key });
  if (gone.length === 0) return row;
  const [left] = await tx
    .update(notifications)
    .set({
      count: sql`greatest(${notifications.count} - ${gone.length}, 0)`,
      doneAt: sql`case when ${notifications.count} <= ${gone.length}
        then coalesce(${notifications.doneAt}, ${now.toISOString()}::timestamptz) else ${notifications.doneAt} end`,
      doneByUser: sql`${notifications.doneByUser} and ${notifications.count} > ${gone.length}`,
    })
    .where(eq(notifications.id, row.id))
    .returning();
  return left && !left.doneAt ? left : null;
}

/**
 * Out of the inbox for good: what the person had put away themselves too, which then holds back nothing the app raises
 * later and can't be brought back. Gives the ones that were open.
 */
async function clearRows(tx: Transaction, which: SQL | undefined, now: Date) {
  const open = await tx
    .update(notifications)
    .set({ doneAt: now })
    .where(and(which, isNull(notifications.doneAt)))
    .returning({ id: notifications.id, userId: notifications.userId });
  await tx
    .update(notifications)
    .set({ doneByUser: false })
    .where(and(which, eq(notifications.doneByUser, true)));
  return open;
}

async function tellCleared(deps: AppNoticeDeps, orgId: string, rows: { id: string; userId: string }[]) {
  for (const { id, userId } of rows)
    await publishUserEvent(deps.pubsub, orgId, userId, { type: "notification.removed", id });
  for (const userId of new Set(rows.map((row) => row.userId))) await publishCounts(deps, orgId, userId);
}

/**
 * Clears a key for everyone it went to but `stays`, whoever left the audience meanwhile too; for `stays` as well where it
 * was resolved before it was raised anew. False: the app asked something else of the key meanwhile, and what is there
 * now is that one's.
 */
export async function clearKey(deps: AppNoticeDeps, app: AppRef, asked: Asked, stays: string[]): Promise<boolean> {
  const { db } = deps;
  const { key, notice } = asked;
  const now = deps.now?.() ?? new Date();
  const others = stays.length > 0 ? notInArray(notifications.userId, stays) : sql`true`;
  const ofAnother = ne(notifications.groupKey, noticeGroup(app.id, `${key}:${asked.asked}`));
  const own = await db.transaction(async (tx) =>
    (await isAskedLast(tx, asked))
      ? clearRows(
          tx,
          and(kept(app, [noticeGroup(app.id, `${key}:`)]), notice?.anew ? or(others, ofAnother) : others),
          now,
        )
      : null,
  );
  if (!own) return false;
  await tellCleared(deps, app.orgId, own);
  const merged = await db
    .select({ id: notifications.id, userId: notifications.userId })
    .from(mergedKeys)
    .innerJoin(notifications, eq(notifications.id, mergedKeys.notificationId))
    .where(and(eq(mergedKeys.appId, app.id), eq(mergedKeys.key, key), stillKept, notice?.anew ? undefined : others));
  for (const { id, userId } of merged) {
    const left = await db.transaction(async (tx) => {
      if (!(await isAskedLast(tx, asked))) return "stale";
      // As whoever adds to it does.
      await holdPerson(tx, app, userId);
      const [row] = await tx.select().from(notifications).where(eq(notifications.id, id)).for("update");
      return row ? dropMerged(tx, row, [key], now) : null;
    });
    if (left === "stale") return false;
    await publishUserEvent(
      deps.pubsub,
      app.orgId,
      userId,
      left
        ? { type: "notification.upserted", notification: notificationView(left), alert: false }
        : { type: "notification.removed", id },
    );
    await publishCounts(deps, app.orgId, userId);
  }
  return true;
}

/** The app went past a day's count for somebody: whoever looks after it hears of it once a day, for each of the two. */
async function tellOwner(deps: AppNoticeDeps, app: App): Promise<void> {
  const { db } = deps;
  const day = dayOf(deps.now?.() ?? new Date());
  for (const count of ["informs", "waits"] as const) {
    const [first] = await db
      .select({ userId: people.userId, name: users.name })
      .from(people)
      .innerJoin(users, eq(users.id, people.userId))
      .where(and(eq(people.appId, app.id), eq(people.day, day), gt(people[count], LIMITS[count])))
      .limit(1);
    if (!first) continue;
    const owner = app.ownerUserId;
    await notify(deps, {
      orgId: app.orgId,
      userIds:
        owner && (await getMembership(db, owner, app.orgId)) ? [owner] : await adminsOf(deps, app.orgId, "manage_apps"),
      kind: "workspace_app_noisy",
      groupKey: `app-noisy:${app.id}:${count}:${day}`,
      source: { workspaceAppId: app.id, label: app.name, userId: first.userId },
      latest: { names: [first.name], limit: LIMITS[count] },
    });
  }
}

/* What follows a change of the app's. */

/**
 * The app's state, or whom it is open to, changed: nobody keeps an open notification of an app that was put away or is
 * gone, nor whoever may not be notified any more, and whoever is only approved beyond the audience keeps it with no way
 * into the app (ADR 0409 §13). Asking again does no more. `key`: of that one alone.
 */
export async function settleAppNotices(deps: AppNoticeDeps, app: AppRef, key?: string): Promise<void> {
  const { db } = deps;
  const [found] = await db.select().from(workspaceApps).where(eq(workspaceApps.id, app.id));
  const stands = found && !found.archivedAt;
  // First: whoever is being told of one is done by then, and nobody else will be.
  if (!stands) await db.delete(workspaceAppNotices).where(eq(workspaceAppNotices.appId, app.id));
  const which = key === undefined ? ofApp(app) : await ofKey(db, app, key);
  const have = await db
    .select({ userId: notifications.userId })
    .from(notifications)
    .where(which)
    .groupBy(notifications.userId);
  if (have.length === 0) return;
  const readers = new Map(stands ? (await appReaders(db, app)).map(({ userId, level }) => [userId, level]) : []);
  const gone = have.flatMap(({ userId }) => (readers.has(userId) ? [] : [userId]));
  if (gone.length > 0) {
    const theirs = and(which, inArray(notifications.userId, gone));
    const cleared = await db.transaction((tx) => clearRows(tx, theirs, deps.now?.() ?? new Date()));
    await tellCleared(deps, app.orgId, cleared);
  }
  const outside = have.flatMap(({ userId }) => (readers.get(userId) === null ? [userId] : []));
  if (outside.length === 0) return;
  const rows = await db
    .update(notifications)
    .set({ source: sql`${notifications.source} - 'appHandle' - 'appRoute'` })
    .where(and(which, inArray(notifications.userId, outside), sql`${notifications.source}->'appHandle' is not null`))
    .returning();
  for (const row of rows.filter(({ doneAt }) => !doneAt))
    await publishUserEvent(deps.pubsub, app.orgId, row.userId, {
      type: "notification.upserted",
      notification: notificationView(row),
      alert: false,
    });
}

/**
 * The operator holds the app, or let it go: what it notified is out of every inbox meanwhile, by the inbox's own rule
 * (`noticeShownSql`), and nothing of it is over. Whoever has theirs open is told.
 */
export async function appNoticesShown(deps: AppNoticeDeps, app: AppRef, shown: boolean): Promise<void> {
  const open = and(ofApp(app), isNull(notifications.doneAt));
  const rows = await deps.db.select().from(notifications).where(open);
  if (!shown) return tellCleared(deps, app.orgId, rows);
  for (const row of rows)
    await publishUserEvent(deps.pubsub, app.orgId, row.userId, {
      type: "notification.upserted",
      notification: notificationView(row),
      alert: false,
    });
  for (const userId of new Set(rows.map((row) => row.userId))) await publishCounts(deps, app.orgId, userId);
}

/** What a held app had asked in the calls that were ending is told once it is let go. */
export async function tellWaitingNotices(tx: Transaction, app: AppRef): Promise<void> {
  const waits = await tx
    .select({ key: workspaceAppNotices.key })
    .from(workspaceAppNotices)
    .where(eq(workspaceAppNotices.appId, app.id));
  for (const { key } of waits) await enqueue(tx, noticeJob(app, key));
}
