/** What names an app by no foreign key: agents' grants, notices and jobs. */
import { APP_ERASE_ROWS, type PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, inArray, isNull, ne, or, schema, sql, type Transaction } from "@agenteschat/db";
import { resolveNotifications } from "../../notifications";
import { PRODUCT_EVENT_JOB } from "../../product-events";
import type { AppRef } from "../database/records";
import { APP_DOWNLOAD_DROP_JOB } from "../download";
import type { Step } from "./rows";

const { agentScopes, approvalRules, notifications, outbox, outboxDedupe } = schema;

/** Grants made as the app was being deleted: what agents had goes with the marking (`dropAppGrants`). */
export const dropLateGrants = (step: Step, { id, orgId }: AppRef): Promise<void> =>
  step(async (tx) => {
    for (const table of [agentScopes, approvalRules])
      await tx.delete(table).where(and(eq(table.orgId, orgId), eq(table.connectionId, id)));
  });

/** Every notice of the app's, from the inboxes of whoever has one open first, and then the rows. */
export async function dropNotices(
  deps: { db: Database; pubsub?: PubSub },
  step: Step,
  { id, orgId }: AppRef,
): Promise<void> {
  const its = and(
    eq(notifications.orgId, orgId),
    or(sql`${notifications.source}->>'workspaceAppId' = ${id}`, sql`strpos(${notifications.groupKey}, ${id}) > 0`),
  );
  const open = await deps.db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(its, isNull(notifications.doneAt)));
  if (open.length > 0) await resolveNotifications(deps, orgId, { ids: open.map((one) => one.id) });
  const { id: row } = notifications;
  const next = (tx: Transaction) =>
    tx
      .delete(notifications)
      .where(inArray(row, tx.select({ id: row }).from(notifications).where(its).limit(APP_ERASE_ROWS)))
      .returning({ id: row });
  while ((await step(next)).length > 0);
}

/**
 * Every job of the app's, the one that asks this included, whose row then isn't there to be marked done: one that runs finds
 * no app. Those of blobs name it in the blob's key, and a finished one's key is kept apart (`pruneDoneJobs`).
 *
 * A download's zip may be known to its job alone, for its request went with its person or gave way to a later one: its
 * bytes become a file nobody has any more, as those of the rows do (`takeAway` in `rows.ts`).
 */
export async function dropJobs(tx: Transaction, { id, orgId }: AppRef): Promise<void> {
  await tx.execute(sql`
    insert into workspace_app_stored_files (id, org_id, path, state, content_type, crc, part_size, drop_after, blob_key,
      storage_config_id, size, sha256)
    select distinct on (o.payload->>'downloadId') (o.payload->>'downloadId')::uuid, o.org_id, '', 'dropped',
      'application/octet-stream', 0, 0, now(), o.payload->>'blobKey', (o.payload->>'storageConfigId')::uuid, 0, ''
    from outbox o
    where o.org_id = ${orgId} and o.kind = ${APP_DOWNLOAD_DROP_JOB} and o.status <> 'done'
      and strpos(o.payload->>'blobKey', ${id}) > 0
    on conflict (id) do nothing`);
  await tx.delete(outbox).where(
    and(
      eq(outbox.orgId, orgId),
      // What product analytics is still to be told of it, its deletion too, is told.
      ne(outbox.kind, PRODUCT_EVENT_JOB),
      or(sql`strpos(${outbox.payload}::text, ${id}) > 0`, sql`strpos(${outbox.dedupeKey}, ${id}) > 0`),
    ),
  );
  await tx
    .delete(outboxDedupe)
    .where(and(eq(outboxDedupe.orgId, orgId), sql`strpos(${outboxDedupe.dedupeKey}, ${id}) > 0`));
}
