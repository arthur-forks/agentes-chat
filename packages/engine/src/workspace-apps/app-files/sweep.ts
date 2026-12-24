/** What is left of an app's files that nobody finds any more: their bytes, and then their rows. */
import { APP_FILE_WRITING_MS, APP_FILES_DELETED, APP_PICKED_WRITING_MS } from "@agenteschat/adapters";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, rowsOf, schema, sql } from "@agenteschat/db";
import { mapInBatches } from "../../batches";
import type { AppFileDeps, StoredFile } from "./records";

const { workspaceAppStoredFiles: files, workspaceAppStoredHours: hours, workspaceAppStoredTotals: totals } = schema;

const AT_ONCE = 16;
const PAGE = 500;
/** One look ends after this long, and the next one goes on. */
const LOOK_MS = 30_000;
/** A store that can't be reached now, a workspace's own bucket whose key was taken back among them, is asked again then. */
const AGAIN_MS = 60 * 60_000;

/** Takes a dropped file's bytes from its store, however much of it came, and then forgets it. */
export async function dropBytes({ db, blobs }: AppFileDeps, row: StoredFile): Promise<void> {
  const store = await blobs.forConfig(row.orgId, row.storageConfigId);
  await store.delete(row.blobKey);
  // Nothing is there where it was put together.
  if (row.storeUploadId) await store.parts.abort({ key: row.blobKey, id: row.storeUploadId, partSize: row.partSize });
  await db.delete(files).where(eq(files.id, row.id));
}

/** Deleted files let go of in one transaction: the app's own writes wait for it. */
const LET_GO_AT_ONCE = 10_000;

/** Deleted files whose days are over, and an app's oldest past the number that is kept: nobody restores them any more. */
async function letGoOfDeleted({ db }: AppFileDeps, now: Date, until: number): Promise<void> {
  const isDeleted = sql`${files.state} = 'deleted'`;
  const over = await db
    .selectDistinct({ appId: files.appId })
    .from(files)
    .where(and(isDeleted, lte(files.dropAfter, now), isNotNull(files.appId)));
  const many = await db.select({ appId: totals.appId }).from(totals).where(gt(totals.deletedFiles, APP_FILES_DELETED));
  for (const appId of new Set([...over, ...many].map((one) => one.appId as string)))
    for (let left = true; left && Date.now() < until; )
      left = await db.transaction(async (tx) => {
        const [its] = await tx.select().from(totals).where(eq(totals.appId, appId)).for("update");
        if (!its) return false;
        const past = Math.max(its.deletedFiles - APP_FILES_DELETED, 0);
        const ofIt = and(eq(files.appId, appId), isDeleted);
        const gone = rowsOf<{ id: string }>(
          await tx.execute(sql`
            update ${files} set state = 'dropped', drop_after = ${now.toISOString()}::timestamptz where id in (
              (select ${files.id} from ${files} where ${ofIt} and ${lte(files.dropAfter, now)} limit ${LET_GO_AT_ONCE})
              union
              (select ${files.id} from ${files} where ${ofIt} order by ${files.deletedAt}
                limit ${Math.min(past, LET_GO_AT_ONCE)}))
            returning id`),
        ).length;
        if (gone > 0)
          await tx
            .update(totals)
            .set({ deletedFiles: sql`${totals.deletedFiles} - ${gone}` })
            .where(eq(totals.appId, appId));
        return gone >= LET_GO_AT_ONCE;
      });
}

/** The workers' minute. */
export async function sweepStoredFiles(deps: AppFileDeps): Promise<{ dropped: number; failed: number }> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const before = (ms: number) => sql`${new Date(now.getTime() - ms).toISOString()}::timestamptz`;
  // Left by a server that ended, or by a person who sends no more: every byte it said would come counts as written, for nobody knows how many did.
  await db.execute(sql`
    with gone as (
      update ${files} set state = 'dropped', drop_after = ${now.toISOString()}::timestamptz
      where state = 'writing' and beat_at < ${before(APP_FILE_WRITING_MS)}
        and (picked_by_user_id is null or beat_at < ${before(APP_PICKED_WRITING_MS)})
      returning app_id, org_id, storage_config_id, size)
    insert into ${hours} as h (app_id, org_id, hour, bytes, platform_bytes)
    select app_id, org_id, date_trunc('hour', ${now.toISOString()}::timestamptz), sum(size),
      coalesce(sum(size) filter (where storage_config_id is null), 0)
    from gone where app_id is not null group by app_id, org_id
    on conflict (app_id, hour) do update set
      bytes = h.bytes + excluded.bytes, platform_bytes = h.platform_bytes + excluded.platform_bytes`);
  await db.delete(hours).where(lt(hours.hour, new Date(now.getTime() - 3 * 24 * 60 * 60_000)));

  const until = Date.now() + LOOK_MS;
  await letGoOfDeleted(deps, now, until);
  let [dropped, failed] = [0, 0];
  const due = [
    and(sql`${files.state} = 'dropped'`, lte(files.dropAfter, now)),
    // Its app is gone: whatever it was, it is nobody's.
    and(isNull(files.appId), ne(files.state, "dropped")),
  ];
  for (const which of due)
    while (Date.now() < until) {
      const page = await db.select().from(files).where(which).orderBy(asc(files.id)).limit(PAGE);
      const left: string[] = [];
      await mapInBatches(page, AT_ONCE, (row) => dropBytes(deps, row).catch(() => void left.push(row.id)));
      if (left.length > 0)
        await db
          .update(files)
          .set({ state: "dropped", dropAfter: new Date(now.getTime() + AGAIN_MS) })
          .where(inArray(files.id, left));
      dropped += page.length - left.length;
      failed += left.length;
      if (page.length < PAGE) break;
    }
  return { dropped, failed };
}
