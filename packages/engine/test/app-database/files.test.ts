/**
 * An app's files deleted, restored and written at once (ADR 0415 §10), on a real PostgreSQL, whose connections stand in each
 * other's way as one in memory can't show. Run by `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type BlobStore, createMemoryBlobStore, singleStoreResolver } from "@agenteschat/adapters";
import { and, createDatabase, type DatabaseHandle, eq, schema, sql } from "@agenteschat/db";
import { setAppsOn } from "../../src/tools/scopes";
import { foldersIn } from "../../src/workspace-apps/app-files/archive";
import { writeWhole } from "../../src/workspace-apps/app-files/bytes";
import { deletedAppFiles, restoreAppFiles } from "../../src/workspace-apps/app-files/deleted";
import { deleteFile, deleteUnder, filesThere } from "../../src/workspace-apps/app-files/records";
import { sweepStoredFiles } from "../../src/workspace-apps/app-files/sweep";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "apps_files";
const { workspaceAppStoredFiles: files, workspaceAppStoredTotals: totals } = schema;
let admin: DatabaseHandle;
let handle: DatabaseHandle;
let app: { id: string; orgId: string };
let store: BlobStore;
let asking: { orgId: string; userId: string; app: string };
const db = () => handle.db;
const deps = (later = 0) => ({
  db: db(),
  blobs: singleStoreResolver(store),
  now: () => new Date(Date.now() + later),
});

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handle = createDatabase({ url: at.href, poolMax: 24 });
  await handle.migrate();
  store = createMemoryBlobStore();
  const userId = "user_files";
  await db().insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  const [org] = await db().insert(schema.organizations).values({ name: "Acme" }).returning();
  const orgId = org?.id as string;
  await db().insert(schema.organizationMembers).values({ orgId, userId, role: "member" });
  const [made] = await db()
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "files", name: "Files", ownerUserId: userId })
    .returning();
  app = { id: made?.id as string, orgId };
  asking = { orgId, userId, app: app.id };
}, 120_000);
afterAll(async () => {
  if (SERVER) setAppsOn(false);
  await handle?.close();
  await admin?.close();
});

const write = (path: string, text: string) => {
  const bytes = new TextEncoder().encode(text);
  return writeWhole(
    deps(),
    app,
    { path, size: bytes.byteLength, type: "text/plain", most: 1024 },
    (async function* () {
      yield bytes;
    })(),
  );
};
/** What the app's row says it keeps, beside what its files come to. */
async function counted() {
  const [row] = await db().select().from(totals).where(eq(totals.appId, app.id));
  const [sum] = await db()
    .select({
      files: sql<number>`count(*) filter (where ${files.state} = 'live')::int`,
      bytes: sql<number>`coalesce(sum(${files.size}) filter (where ${files.state} = 'live'), 0)::int`,
      deleted: sql<number>`count(*) filter (where ${files.state} = 'deleted')::int`,
    })
    .from(files)
    .where(eq(files.appId, app.id));
  return { said: { files: row?.files, bytes: row?.platformBytes, deleted: row?.deletedFiles }, there: sum };
}

describe.skipIf(!SERVER)("an app's files, on a real PostgreSQL", () => {
  test("a path written again while it is restored has one file, and nothing is lost or counted twice", async () => {
    for (let round = 0; round < 8; round++) {
      const paths = Array.from({ length: 6 }, (_, n) => `race/${round}/${n}.txt`);
      await Promise.all(paths.map((path) => write(path, `old ${path}`)));
      await deleteUnder(deps(), app, `race/${round}/`);
      const { files: gone, asOf } = await deletedAppFiles(deps(), asking, { find: `race/${round}/` });
      expect(gone).toHaveLength(6);
      const again = restoreAppFiles(deps(), asking, { find: `race/${round}/`, before: asOf });
      const one = restoreAppFiles(deps(), asking, { id: gone[0]?.id as string }).catch(() => null);
      await Promise.all([
        again,
        one,
        ...paths.map((path) => write(path, `new ${path}`)),
        deleteFile(deps(), app, `race/${round}/other.txt`).catch(() => null),
        sweepStoredFiles(deps()),
      ]);
      const live = await db()
        .select({ path: files.path })
        .from(files)
        .where(and(eq(files.appId, app.id), eq(files.state, "live"), sql`${files.path} like ${`race/${round}/%`}`));
      expect(new Set(live.map(({ path }) => path)).size).toBe(live.length);
      expect(await filesThere(db(), app, paths)).toHaveLength(6);
      const { said, there } = await counted();
      expect(said).toEqual(there as typeof said);
    }
  }, 60_000);

  test("one restored as its days end is either back whole or gone, never a file with no bytes", async () => {
    const paths = Array.from({ length: 20 }, (_, n) => `end/${n}.txt`);
    await Promise.all(paths.map((path) => write(path, path)));
    await deleteUnder(deps(), app, "end/");
    const { files: gone } = await deletedAppFiles(deps(), asking, { find: "end/" });
    const week = 7 * 86_400_000;
    // The sweep's clock says the days are over, and the person's that they aren't.
    await Promise.all([
      ...gone.map(({ id }) => restoreAppFiles(deps(), asking, { id }).catch(() => null)),
      sweepStoredFiles(deps(week + 60_000)),
    ]);
    for (const row of await filesThere(db(), app, paths)) expect(await store.get(row.blobKey)).not.toBeNull();
    const { said, there } = await counted();
    expect(said).toEqual(there as typeof said);
    expect((await foldersIn(db(), app, { inside: null })).folders).toContain("race/");
  }, 60_000);
});
