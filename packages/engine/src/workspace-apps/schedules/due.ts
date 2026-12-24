/**
 * Takes the slots whose time came (ADR 0406 §2). A slot is taken in one transaction, which writes its firing down and moves
 * its schedule on to the next: with two servers at it one of them does, and a firing that a server left is another's to run.
 */
import { APP_SLOT_LATE_MS } from "@agenteschat/adapters";
import { and, eq, inArray, isNotNull, lte, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import { holdApp } from "../executions/state";
import { actsSql } from "../standing";
import { type AppScheduleDeps, dueOf, firings, schedules, workspaceApps } from "./state";
import { slotAfter, slotsIn } from "./timing";

/** Apps whose slots one look takes. What is left comes with the next, a second later. */
const AT_A_LOOK = 200;

/** The apps with a slot whose time came. Those of an app that does nothing are looked at again once it acts. */
export async function appsWithSlots({ db }: AppScheduleDeps, now: Date): Promise<AppRef[]> {
  const due = lte(schedules.dueAt, now);
  const apps = await db
    .select({ id: schedules.appId, orgId: schedules.orgId, acts: actsSql() })
    .from(schedules)
    .innerJoin(workspaceApps, eq(workspaceApps.id, schedules.appId))
    .where(due)
    .groupBy(schedules.appId, schedules.orgId, workspaceApps.id)
    .orderBy(sql`min(${schedules.dueAt})`)
    .limit(AT_A_LOOK);
  const stopped = apps.filter(({ acts }) => !acts).map(({ id }) => id);
  if (stopped.length > 0)
    await db
      .update(schedules)
      .set({ dueAt: null })
      .where(
        inArray(
          schedules.id,
          db
            .select({ id: schedules.id })
            .from(schedules)
            .where(and(inArray(schedules.appId, stopped), due))
            .orderBy(schedules.id)
            .for("no key update", { skipLocked: true }),
        ),
      );
  return apps.filter(({ acts }) => acts).map(({ id, orgId }) => ({ id, orgId }));
}

/** Writes down a firing for each of the app's schedules whose slot came, and passes over the slot of one that is going. */
export const takeSlots = ({ db }: AppScheduleDeps, app: AppRef, now: Date): Promise<void> =>
  db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return;
    // What another server has at hand is that one's.
    const due = await tx
      .select()
      .from(schedules)
      .where(and(eq(schedules.appId, app.id), isNotNull(schedules.nextAt), lte(schedules.dueAt, now)))
      .orderBy(schedules.id)
      .for("no key update", { skipLocked: true });
    if (due.length === 0) return;
    const going = await tx
      .select({ id: firings.id, scheduleId: firings.scheduleId })
      .from(firings)
      .where(
        and(
          eq(firings.state, "going"),
          inArray(
            firings.scheduleId,
            due.map(({ id }) => id),
          ),
        ),
      );
    const fresh: (typeof firings.$inferInsert)[] = [];
    const moved: { id: string; nextAt: Date; dueAt: Date | null }[] = [];
    for (const one of due) {
      const { id, timing, nextAt } = one;
      if (!timing || !nextAt) continue;
      const { count, last: slot } = slotsIn(timing, nextAt, new Date(now.getTime() - one.offsetMs));
      const under = going.find(({ scheduleId }) => scheduleId === id);
      // It came while nothing could fire, not as this one was slow: it is fired for as soon as that one is over.
      const isOwed = under && now.getTime() - dueOf(one, nextAt).getTime() > APP_SLOT_LATE_MS;
      const next = slot && !isOwed ? slotAfter(timing, slot) : nextAt;
      moved.push({ id, nextAt: next, dueAt: isOwed ? null : dueOf(one, next) });
      if (!slot || isOwed) continue;
      if (under)
        await tx
          .update(firings)
          .set({ skipped: sql`${firings.skipped} + ${count}` })
          .where(eq(firings.id, under.id));
      else
        fresh.push({
          ...{ orgId: app.orgId, appId: app.id, scheduleId: id, slot, missed: count - 1 },
          ...{ state: "going", startedAt: now, dueAt: now },
        });
    }
    await move(tx, moved);
    // A slot is fired for once, also where the clock of the server that moved it on was behind.
    if (fresh.length > 0) await tx.insert(firings).values(fresh).onConflictDoNothing();
  });

const move = async (tx: Transaction, moved: { id: string; nextAt: Date; dueAt: Date | null }[]) => {
  if (moved.length === 0) return;
  const rows = moved.map(
    ({ id, nextAt, dueAt }) =>
      sql`(${id}::uuid, ${nextAt.toISOString()}::timestamptz, ${dueAt?.toISOString() ?? null}::timestamptz)`,
  );
  await tx.execute(sql`update workspace_app_schedules s set next_at = m.next_at, due_at = m.due_at
    from (values ${sql.join(rows, sql`, `)}) as m(id, next_at, due_at) where s.id = m.id`);
};
