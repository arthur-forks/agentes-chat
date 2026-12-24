/** An app's files on their way to where the workspace keeps new ones (`storage.migrate`, ADR 0019). */
import { APP_FILE_OLD_BYTES_MS } from "@agenteschat/adapters";
import { and, type Database, eq, isNotNull, isNull, ne, or, schema, sql } from "@agenteschat/db";
import type { StoredFile } from "./records";

const { workspaceAppStoredFiles: files, workspaceAppStoredTotals: totals } = schema;

/** The files its apps keep that aren't where new ones go. `target`: null is this server's storage. */
export const appFilesNotAt = (orgId: string, target: string | null) =>
  and(
    eq(files.orgId, orgId),
    sql`${files.state} = 'live'`,
    isNotNull(files.appId),
    target
      ? or(isNull(files.storageConfigId), ne(files.storageConfigId, target))
      : sql`${files.storageConfigId} is not null`,
  );

/**
 * Has one kept elsewhere from now on: `copy` puts its bytes at the key it is given. The copy is a file on its way until it
 * takes the place of the one it was made of, so what a server that ended leaves is swept as any other. One that was
 * replaced or deleted meanwhile stays so.
 */
export async function relocateAppFile(
  db: Database,
  { id: from, ...file }: StoredFile,
  to: { prefix: string; storageConfigId: string | null; partSize: number },
  copy: (key: string, beat: () => Promise<unknown>) => Promise<void>,
): Promise<void> {
  const id = Bun.randomUUIDv7();
  const { prefix, ...where } = to;
  const its = {
    ...file,
    ...where,
    id,
    blobKey: `${prefix}workspace-apps/${file.appId}/files/${id}`,
    storeUploadId: null,
  };
  await db.insert(files).values({ ...its, state: "writing", beatAt: new Date() });
  const drop = () => db.update(files).set({ state: "dropped", dropAfter: new Date() }).where(eq(files.id, id));
  try {
    await copy(its.blobKey, () => db.update(files).set({ beatAt: new Date() }).where(eq(files.id, id)));
  } catch (error) {
    await drop();
    throw error;
  }
  await db.transaction(async (tx) => {
    const appId = file.appId as string;
    await tx.select().from(totals).where(eq(totals.appId, appId)).for("update");
    const isStill = and(eq(files.id, from), sql`${files.state} = 'live'`);
    const [old] =
      file.storageConfigId === null
        ? await tx
            .update(files)
            .set({ state: "dropped", dropAfter: new Date(Date.now() + APP_FILE_OLD_BYTES_MS) })
            .where(isStill)
            .returning()
        : // A workspace's own bucket is theirs, and what was in it stays there.
          await tx.delete(files).where(isStill).returning();
    if (!old) {
      await tx.update(files).set({ state: "dropped", dropAfter: new Date() }).where(eq(files.id, id));
      return;
    }
    const [made] = await tx
      .update(files)
      .set({ state: "live", path: old.path })
      .where(and(eq(files.id, id), sql`${files.state} = 'writing'`))
      .returning({ id: files.id });
    if (!made) throw new Error("the copy of an app's file was swept before it was done");
    const ownBytes = (file.storageConfigId === null ? 0 : -file.size) + (to.storageConfigId === null ? 0 : file.size);
    await tx
      .update(totals)
      .set({
        ownBytes: sql`${totals.ownBytes} + ${ownBytes}`,
        platformBytes: sql`${totals.platformBytes} - ${ownBytes}`,
      })
      .where(eq(totals.appId, appId));
  });
}
