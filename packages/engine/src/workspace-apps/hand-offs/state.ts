/**
 * How a page that waits for a person stands (ADR 0411 §10). Its row alone says so: whatever changes one leaves a job in its
 * transaction (`moved`), which has the card, the inboxes and the execution that waits follow (`settle.ts`).
 *
 * Every ending but "done" and "given up" is that of its Visit, written by `endVisits` in the same transaction. The first
 * ending is the one that counts, whoever comes with another: a row that is over is never written again.
 */
import { and, type Executor, eq, gt, inArray, isNotNull, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { enqueueBatch } from "../../outbox";

export const { workspaceAppHandOffs: handOffs, workspaceAppVisits } = schema;

export type HandOff = typeof handOffs.$inferSelect;
export type HandOffState = schema.WorkspaceAppHandOffState;

/** Job: one of these is another than it was. */
export const HAND_OFF_JOB = "workspace_app.hand_off";
/** What the job is told, for a card whose app is gone by then, with all that hung on it. */
export interface HandOffMoved {
  handOff: string;
  message: string | null;
}

/** Somebody may still come, or has it. */
export const isOpenHandOff = sql<boolean>`${handOffs.state} in ('waiting', 'held')`;

export const moved = (tx: Executor, rows: readonly HandOff[]) =>
  enqueueBatch(
    tx,
    rows.map(({ id, orgId, messageId }) => ({
      orgId,
      kind: HAND_OFF_JOB,
      payload: { handOff: id, message: messageId } satisfies HandOffMoved,
    })),
  );

/** These Visits ended, and with them whatever waited for a person there. */
export async function stopHandOffs(
  tx: Executor,
  visitIds: readonly string[],
  why: schema.WorkspaceAppVisitEnd,
  now: Date,
): Promise<void> {
  if (visitIds.length === 0) return;
  const ended = await tx
    .update(handOffs)
    .set({ state: why === "idle" || why === "time" ? "out_of_time" : "stopped", why, endedAt: now })
    .where(and(inArray(handOffs.visitId, [...visitIds]), isOpenHandOff))
    .returning();
  await moved(tx, ended);
}

/** What the execution that waits for it hears, as JSON. */
export const handOffOutcome = ({ state }: Pick<HandOff, "state">) => JSON.stringify({ status: state });

/** The Visits that wait for somebody whom these Needs of the app's stood for. */
export const visitsWaitingFor = (appId: string, needs: readonly string[]): SQL =>
  sql`${workspaceAppVisits.id} in (select h.visit_id from ${handOffs} h where h.app_id = ${appId}
    and h.state in ('waiting', 'held') and h.need in (${sql.join(
      needs.map((need) => sql`${need}`),
      sql`, `,
    )}))`;

/**
 * Whoever it asks is still who a person approved: the channel is the one its Need posts in, or the person the one it stands
 * for. Over `workspace_app_hand_offs` as `h`.
 */
export const stillAsksSql = sql<boolean>`(case when h.channel_id is not null
  then exists (select 1 from workspace_app_bound_places p join channels c on c.id = p.channel_id
    where p.app_id = h.app_id and p.need = h.need and p.channel_id = h.channel_id and p.posts_from is not null
      and p.stopped is null and c.archived_at is null and c.deleted_at is null)
  else exists (select 1 from workspace_app_bound_people p
    where p.app_id = h.app_id and p.need = h.need and p.user_id = h.person_user_id) end)`;

/** One that asks this person, whom they are said by. What is over is read by whoever it asked, wherever the Need went since. */
export const mayComeSql = (userId: string | SQL) => sql<boolean>`exists (select 1 from workspace_app_hand_offs h
  join organization_members om on om.org_id = h.org_id and om.user_id = ${userId}
  where h.id = ${handOffs.id} and (h.ended_at is not null or ${stillAsksSql}) and (h.person_user_id = ${userId} or exists (
    select 1 from channel_members cm where cm.channel_id = h.channel_id and cm.user_id = ${userId})))`;

export const byHandOff = (id: string) => eq(handOffs.id, id);

/**
 * A body came to wait for it, no longer than until `dueAt`: nobody may come after that. Never later than it was, and a page
 * that somebody has already is theirs.
 */
export async function comeUntil(tx: Executor, id: string, dueAt: Date | null): Promise<void> {
  if (!dueAt) return;
  const sooner = await tx
    .update(handOffs)
    .set({ dueAt })
    .where(and(byHandOff(id), isOpenHandOff, gt(handOffs.dueAt, dueAt)))
    .returning();
  await moved(tx, sooner);
}

/** The app's code has the browser again. Its time as a Visit goes on from here. */
// Never 0: it says too that somebody had it, for `resume` to have its computer let the code in again.
export const backToCode = (tx: Executor, visitId: string, now: Date) =>
  tx
    .update(workspaceAppVisits)
    .set({
      ...{ held: null, heldAt: null, usedAt: now },
      heldMs: sql`${workspaceAppVisits.heldMs} + greatest(1, extract(epoch from ${now.toISOString()}::timestamptz - ${workspaceAppVisits.heldAt}) * 1000)::bigint`,
    })
    .where(
      and(eq(workspaceAppVisits.id, visitId), isNull(workspaceAppVisits.endedAt), isNotNull(workspaceAppVisits.held)),
    );

/** Whoever had these has them no more, and somebody else may come. */
export async function letWait(tx: Executor, rows: readonly HandOff[]): Promise<void> {
  for (const { id, visitId } of rows) {
    await tx.update(workspaceAppVisits).set({ held: "waiting" }).where(eq(workspaceAppVisits.id, visitId));
    const [row] = await tx
      .update(handOffs)
      .set({ state: "waiting", controllerUserId: null, takenAt: null, seenAt: null })
      .where(byHandOff(id))
      .returning();
    if (row) await moved(tx, [row]);
  }
}
