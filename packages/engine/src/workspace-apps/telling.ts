/** Keeping the inboxes of whoever looks after an app at what stands of it now, whatever that is (ADR 0401 §7, ADR 0408 §7). */
import { and, type Executor, eq, inArray, isNotNull, isNull, like, schema, sql } from "@agenteschat/db";
import { type NotificationKind, resolveNotifications } from "../notifications";

const { notifications } = schema;

/**
 * Those of `userIds` this notice is for now: not whoever has it, nor whoever put it away. One that was taken from them
 * as the app was archived, or as they stopped looking after it, is told again.
 */
export async function untold(
  db: Executor,
  orgId: string,
  groupKey: string,
  userIds: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const its = and(eq(notifications.orgId, orgId), eq(notifications.groupKey, groupKey));
  await db
    .delete(notifications)
    .where(
      and(
        its,
        inArray(notifications.userId, [...userIds]),
        isNotNull(notifications.doneAt),
        eq(notifications.doneByUser, false),
      ),
    );
  const told = await db.select({ userId: notifications.userId }).from(notifications).where(its);
  return userIds.filter((id) => !told.some(({ userId }) => userId === id));
}

/**
 * Takes from the inboxes every notice of this kind whose group begins with `prefix` and is none of these, for these
 * people. Open rows are found by kind and group (`notifications_open_kind_idx`): without the kind, all of them are read.
 */
export async function resolveOthers(
  deps: Parameters<typeof resolveNotifications>[0] & { db: Executor },
  orgId: string,
  kind: NotificationKind,
  prefix: string,
  stay: readonly { groupKey: string; people: readonly string[] }[],
) {
  const open = await deps.db
    .select({ id: notifications.id, userId: notifications.userId, groupKey: notifications.groupKey })
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, orgId),
        eq(notifications.kind, kind),
        like(notifications.groupKey, `${prefix}%`),
        isNull(notifications.doneAt),
      ),
    );
  const over = open.filter(
    (one) => !stay.some(({ groupKey, people }) => groupKey === one.groupKey && people.includes(one.userId)),
  );
  await resolveNotifications(deps, orgId, { ids: over.map(({ id }) => id) });
}

/** Those of `userIds` who put this notice away with nothing more Halted since. */
export async function putAwaySince(db: Executor, orgId: string, groupKey: string, userIds: string[], newest: Date) {
  if (userIds.length === 0) return new Set<string>();
  const rows = await db
    .selectDistinct({ userId: notifications.userId })
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, orgId),
        eq(notifications.groupKey, groupKey),
        inArray(notifications.userId, userIds),
        notifications.doneByUser,
        sql`${notifications.doneAt} >= ${newest.toISOString()}::timestamptz`,
      ),
    );
  return new Set(rows.map(({ userId }) => userId));
}
