/**
 * What a Version's build made and how long it is kept (ADR 0403 §9). Source and lockfile stay for as long as the app; the
 * rest, its npm packages with it, stays for the live Version, for one still in use and for the newest few, and is built
 * again from the source where an older one goes live.
 */
import { createHash } from "node:crypto";
import {
  APP_BUILD_NEEDED_MS,
  APP_BUILDS_AN_HOUR,
  APP_BUILDS_KEPT,
  APP_ORG_BUILDS_AN_HOUR,
  type AppFailure,
  type AppSandbox,
  type AppSourceFile,
  type BlobStoreResolver,
  type BuiltApp,
  limitHit,
  type RateLimiter,
} from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  inArray,
  ne,
  rowsOf,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { mapInBatches } from "../batches";
import { ConflictError, NotFoundError, TooManyError, UnavailableError } from "../errors";
import { assertStorageRoom } from "../limits";
import type { AppRef } from "./database/records";
import { isThereSql } from "./seen";
import { isWhollyKept } from "./upgrades/served";
import { type AppVersion, appVersionFiles } from "./versions";

const { workspaceAppFiles, workspaceApps, workspaceAppVersionFiles, workspaceAppVersions } = schema;
type Role = schema.WorkspaceAppFileRole;

export const noSuchApp = () => new NotFoundError("This person has no such app", "workspace_app.not_found");

/** Object storage takes them side by side; more at a time holds more connections than one build may. */
const AT_A_TIME = 16;
const bytes = (text: string) => new TextEncoder().encode(text);

/** No build was made and the source is not at fault. */
export const notBuilt = ({ reason }: AppFailure) =>
  reason === "server_memory"
    ? new UnavailableError(
        "The server has no memory free for builds. Nothing is wrong with the app: submit it again later.",
        "workspace_app.no_memory",
      )
    : new UnavailableError(
        "The server's App sandbox isn't building apps right now. Nothing is wrong with the app: submit it again later. If it goes on, whoever runs the server has to look at it.",
        "workspace_app.not_building",
        reason ? { reason } : undefined,
      );

/**
 * Counts a build against the app's hour and the workspace's. What an App package holds is no app yet: its builds count
 * against `importer`, whoever brings it.
 */
export async function consumeBuild(limiter: RateLimiter, by: AppRef | { orgId: string; importer: string }) {
  const { orgId } = by;
  const [whose, counted] =
    "importer" in by
      ? ["the App packages this person brings", `importer:${by.importer}`]
      : ["this app", `app:${by.id}`];
  for (const [what, key, limit] of [
    [whose, counted, APP_BUILDS_AN_HOUR],
    ["this workspace's apps", `org:${orgId}`, APP_ORG_BUILDS_AN_HOUR],
  ] as const) {
    const rule = { limit, windowMs: 60 * 60_000 };
    const { allowed, resetAt } = await limiter.consume(`workspace-app-build:${key}`, rule);
    if (allowed) continue;
    const { words, retryAfter } = limitHit(rule, resetAt);
    throw new TooManyError(`Too many builds of ${what}: at most ${words}`, "rate_limited", { retryAfter, words });
  }
}

/** A file on its way into a Version. */
export interface VersionFile {
  role: Role;
  path: string;
  data: Uint8Array;
}

/** What a build made, by its role and its path there. */
export function outputOf({ program, page, maps, packages }: BuiltApp): VersionFile[] {
  return [
    ...packages.map(({ name, data }) => ({ role: "package" as const, path: name, data })),
    ...Object.entries(program.modules).map(([path, text]) => ({ role: "program" as const, path, data: bytes(text) })),
    { role: "map" as const, path: "app.js.map", data: maps.app },
    ...(page ? [{ role: "page" as const, path: "page.js", data: page }] : []),
    ...(maps.page ? [{ role: "map" as const, path: "page.js.map", data: maps.page }] : []),
  ];
}

/** A file that was to be shared went with an older Version's build meanwhile, or came with another's: look again. */
class Changed extends Error {}
/** How often a store looks again: each time others were quicker, which they are a time or two. */
const LOOKS = 4;

/** How `storeVersionFiles` goes about it. */
interface Storing {
  signal?: AbortSignal;
  /** Makes the app itself first, in the same transaction. */
  makes?: (tx: Transaction) => Promise<unknown>;
}

/**
 * Stores what the app doesn't have yet of `files`, and then, in one transaction with the app's row held, gives them to the
 * Version that `keep` makes or finds there, and goes on with `then`. What nothing came of is taken back out of the storage.
 */
export async function storeVersionFiles<K extends { versionId: string }, T>(
  deps: { db: Database; blobs: BlobStoreResolver },
  app: AppRef,
  files: readonly VersionFile[],
  keep: (tx: Transaction) => Promise<K>,
  then: (tx: Transaction, kept: K) => Promise<T>,
  how: Storing = {},
): Promise<T> {
  for (let looks = 1; ; looks++) {
    try {
      return await store(deps, app, files, keep, then, how);
    } catch (error) {
      if (!(error instanceof Changed) || looks === LOOKS) throw error;
    }
  }
}

async function store<K extends { versionId: string }, T>(
  { db, blobs }: { db: Database; blobs: BlobStoreResolver },
  { id: appId, orgId }: AppRef,
  given: readonly VersionFile[],
  keep: (tx: Transaction) => Promise<K>,
  then: (tx: Transaction, kept: K) => Promise<T>,
  { signal, makes }: Storing,
): Promise<T> {
  const files = given.map((file) => ({ ...file, sha256: createHash("sha256").update(file.data).digest("hex") }));
  const hashes = [...new Set(files.map(({ sha256 }) => sha256))];
  const knownOf = (some: Executor) =>
    some
      .select({ id: workspaceAppFiles.id, sha256: workspaceAppFiles.sha256, lostAt: workspaceAppFiles.lostAt })
      .from(workspaceAppFiles)
      .where(
        and(
          eq(workspaceAppFiles.orgId, orgId),
          eq(workspaceAppFiles.appId, appId),
          inArray(workspaceAppFiles.sha256, hashes),
        ),
      );
  const known = await knownOf(db);
  const ids = new Map(known.map(({ id, sha256 }) => [sha256, id]));
  const { store: storage, prefix, storageConfigId } = await blobs.forOrg(orgId);
  const added: (typeof workspaceAppFiles.$inferInsert & { data: Uint8Array })[] = [];
  for (const { sha256, data } of files) {
    if (ids.has(sha256)) continue;
    const id = Bun.randomUUIDv7();
    ids.set(sha256, id);
    const blobKey = `${prefix}workspace-apps/${appId}/${id}`;
    added.push({ id, orgId, appId, sha256, size: data.byteLength, storageConfigId, blobKey, data });
  }
  // What the storage lost is put there again under its own name, whichever Version it was of.
  const again = known.flatMap(({ id, sha256, lostAt }) => {
    const data = lostAt && files.find((file) => file.sha256 === sha256)?.data;
    return data ? [{ id, blobKey: `${prefix}workspace-apps/${appId}/${id}`, data }] : [];
  });
  const incoming = added.reduce((sum, { size }) => sum + size, 0);
  // The workspace's own bucket counts against no limit of ours.
  if (storageConfigId === null && incoming > 0) await assertStorageRoom(db, orgId, incoming);
  signal?.throwIfAborted();
  try {
    await mapInBatches([...added, ...again], AT_A_TIME, ({ blobKey, data }) =>
      storage.put(blobKey, data, { contentType: "application/octet-stream" }),
    );
    return await db.transaction(async (tx) => {
      await makes?.(tx);
      // Before everything of the app's, and against what takes away files nothing holds any more.
      const [app] = await tx
        .select({ id: workspaceApps.id })
        .from(workspaceApps)
        .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId), isThereSql))
        .for("no key update");
      if (!app) throw noSuchApp();
      const still = new Set((await knownOf(tx)).map(({ id }) => id));
      if (known.some(({ id }) => !still.has(id))) throw new Changed();
      for (const { id, blobKey } of again)
        await tx
          .update(workspaceAppFiles)
          .set({ blobKey, storageConfigId, lostAt: null })
          .where(eq(workspaceAppFiles.id, id));
      const kept = await keep(tx);
      const mine =
        added.length > 0
          ? await tx
              .insert(workspaceAppFiles)
              .values(added.map(({ data: _, ...file }) => file))
              .onConflictDoNothing()
              .returning({ id: workspaceAppFiles.id })
          : [];
      if (mine.length < added.length) throw new Changed();
      await tx.insert(workspaceAppVersionFiles).values(
        files.map(({ role, path, sha256 }) => ({
          orgId,
          versionId: kept.versionId,
          role,
          path,
          fileId: ids.get(sha256) as string,
        })),
      );
      return then(tx, kept);
    });
  } catch (error) {
    // Not after a commit whose answer was lost, nor where that can't be asked: what a Version has is never deleted here.
    const isKept = await db
      .select({ id: workspaceAppFiles.id })
      .from(workspaceAppFiles)
      .where(eq(workspaceAppFiles.id, added[0]?.id ?? Bun.randomUUIDv7()))
      .then(
        ([row]) => row !== undefined,
        () => true,
      );
    if (!isKept) await mapInBatches(added, AT_A_TIME, ({ blobKey }) => storage.delete(blobKey).catch(() => {}));
    throw error;
  }
}

/** Whether what was built of a Version is there, and none of it known to be lost. */
export async function isBuilt(db: Executor, { id }: Pick<AppVersion, "id">): Promise<boolean> {
  const [program] = await db
    .select({ lost: sql<boolean>`bool_or(${workspaceAppFiles.lostAt} is not null)` })
    .from(workspaceAppVersionFiles)
    .innerJoin(workspaceAppFiles, eq(workspaceAppFiles.id, workspaceAppVersionFiles.fileId))
    .where(and(eq(workspaceAppVersionFiles.versionId, id), ne(workspaceAppVersionFiles.role, "source")))
    // One that has its page's script and no program isn't built.
    .having(sql`bool_or(${workspaceAppVersionFiles.role} = 'program')`);
  return program?.lost === false;
}

/** What `kept` says is what `now` says too. What only `now` has is a newer server's to add. */
function saysTheSame(kept: unknown, now: unknown): boolean {
  if (Array.isArray(kept))
    return Array.isArray(now) && now.length === kept.length && kept.every((one, i) => saysTheSame(one, now[i]));
  if (typeof kept !== "object" || kept === null) return kept === now;
  if (typeof now !== "object" || now === null) return false;
  return Object.entries(kept).every(([key, value]) => saysTheSame(value, (now as Record<string, unknown>)[key]));
}

const differs = (number: number, why: string) =>
  new ConflictError(
    `Version ${number} was built too long ago to be kept built, and its source no longer builds to what it was: ${why} Have a new Version made from it.`,
    "workspace_app.not_rebuilt",
    { version: number },
  );

/**
 * Has a Version built, for it is about to go live: from its stored source, where what was built of it is gone by now.
 * Throws where no build was made, as `submitAppVersion` does, and `workspace_app.not_rebuilt` where another came of it.
 * `byPlatform`: nobody asked for it, so its computing isn't the workspace's (ADR 0413 §2).
 */
export async function ensureBuilt(
  deps: {
    db: Database;
    blobs: BlobStoreResolver;
    appSandbox: Pick<AppSandbox, "build">;
    rateLimiter: RateLimiter;
  },
  version: AppVersion,
  { signal, byPlatform }: { signal?: AbortSignal; byPlatform?: boolean } = {},
): Promise<void> {
  const { db } = deps;
  const app = { id: version.appId, orgId: version.orgId };
  const need = async (some: Executor) => {
    await some
      .update(workspaceAppVersions)
      .set({ neededUntil: new Date(Date.now() + APP_BUILD_NEEDED_MS) })
      .where(eq(workspaceAppVersions.id, version.id));
  };
  const there = await db.transaction(async (tx) => {
    // In turn with a clean-up, which holds it too: it leaves what is marked, or it is over and this builds again.
    await tx.select({ id: workspaceApps.id }).from(workspaceApps).where(eq(workspaceApps.id, app.id)).for("update");
    await need(tx);
    // One whose protocol or App kit this server no longer keeps would be live and do nothing (ADR 0403 §10).
    return (await isBuilt(tx, version)) && (await isWhollyKept(tx, version.madeWith));
  });
  if (there) return;
  await consumeBuild(deps.rateLimiter, app);
  const files: AppSourceFile[] = await appVersionFiles(deps, version, "source");
  const answer = await deps.appSandbox.build({ orgId: version.orgId, appId: app.id, byPlatform, files, signal });
  if (!answer.ok) {
    if ("error" in answer) throw notBuilt(answer.error);
    throw differs(version.number, answer.problems.map(({ text }) => text).join("\n\n"));
  }
  const { skills: _, ...declaration } = version.declaration;
  if (!saysTheSame(declaration, answer.built.declaration))
    throw differs(version.number, "what it declares is something else.");
  await storeVersionFiles(
    deps,
    app,
    outputOf(answer.built),
    async (tx) => {
      // Where two asked at once the other's is there by now, and is of the same source.
      await tx
        .delete(workspaceAppVersionFiles)
        .where(
          and(eq(workspaceAppVersionFiles.versionId, version.id), sql`${workspaceAppVersionFiles.role} <> 'source'`),
        );
      // It runs as its new build is made to. The day whose runtime it was written for stays its own (ADR 0402 §13).
      const { protocol, app: appPackage, kit: kitMajor } = answer.built.madeWith;
      await tx
        .update(workspaceAppVersions)
        .set({ protocol, appPackage, kitMajor })
        .where(eq(workspaceAppVersions.id, version.id));
      return { versionId: version.id };
    },
    need,
    { signal },
  );
}

/**
 * Over a row of `workspace_app_versions`: what was built of it may go. One of its app's newest never is, nor one that an
 * execution is on, is to move to, or may be put back on.
 */
const disposable = sql`(
  (${workspaceAppVersions.neededUntil} is null or ${workspaceAppVersions.neededUntil} < now())
  and not exists (select 1 from workspace_apps live where live.live_version_id = ${workspaceAppVersions.id})
  and not exists (select 1 from workspace_app_executions going
    where going.version_id = ${workspaceAppVersions.id} and going.ended_at is null)
  and not exists (select 1 from workspace_app_executions coming
    where coming.moves_to_id = ${workspaceAppVersions.id} and coming.ended_at is null)
  and not exists (select 1 from workspace_app_executions moved
    where moved.moved_from_id = ${workspaceAppVersions.id} and moved.ended_at is null)
  and (select count(*) from workspace_app_versions newer
    where newer.app_id = ${workspaceAppVersions.appId} and newer.number > ${workspaceAppVersions.number}) >= ${APP_BUILDS_KEPT}
  and exists (select 1 from workspace_app_version_files built
    where built.version_id = ${workspaceAppVersions.id} and built.role <> 'source'))`;

/** Takes away what was built of an app's older Versions, and every file no Version has any more. */
export async function pruneAppBuilds(
  { db, blobs }: { db: Database; blobs: BlobStoreResolver },
  { id: appId, orgId }: AppRef,
): Promise<void> {
  const gone = await db.transaction(async (tx) => {
    // Whatever stores files holds it too, and a start of a Durable execution: neither begins on what goes here.
    const [app] = await tx
      .select({ id: workspaceApps.id })
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId)))
      .for("update");
    if (!app) return [];
    const old = await tx
      .select({ id: workspaceAppVersions.id })
      .from(workspaceAppVersions)
      .where(and(eq(workspaceAppVersions.appId, appId), disposable));
    if (old.length === 0) return [];
    await tx.delete(workspaceAppVersionFiles).where(
      and(
        inArray(
          workspaceAppVersionFiles.versionId,
          old.map(({ id }) => id),
        ),
        sql`${workspaceAppVersionFiles.role} <> 'source'`,
      ),
    );
    return tx
      .delete(workspaceAppFiles)
      .where(
        and(
          eq(workspaceAppFiles.appId, appId),
          sql`not exists (select 1 from ${workspaceAppVersionFiles} held where held.file_id = ${workspaceAppFiles.id})`,
        ),
      )
      .returning({ blobKey: workspaceAppFiles.blobKey, storageConfigId: workspaceAppFiles.storageConfigId });
  });
  await mapInBatches(gone, AT_A_TIME, async ({ blobKey, storageConfigId }) => {
    // One the storage would not give up is left there: nothing names it any more.
    await (await blobs.forConfig(orgId, storageConfigId)).delete(blobKey).catch(() => {});
  });
}

/** The same for every app: what was still in use when its next Version was kept. `failed` hears of an app it didn't work for. */
export async function pruneBuilds(
  deps: { db: Database; blobs: BlobStoreResolver },
  failed: (appId: string, error: unknown) => void,
): Promise<number> {
  const apps = rowsOf<{ id: string; orgId: string }>(
    await deps.db.execute(sql`
      select distinct ${workspaceAppVersions.appId} as id, ${workspaceAppVersions.orgId} as "orgId"
      from ${workspaceAppVersions} where ${disposable}`),
  );
  for (const app of apps) await pruneAppBuilds(deps, app).catch((error) => failed(app.id, error));
  return apps.length;
}

/**
 * Another Version of the app is live: processes of its older ones end with their last call (ADR 0402 §7), but for a
 * Version that a Durable execution is still on.
 */
export async function retireOldVersions(
  { db, appSandbox }: { db: Database; appSandbox: Pick<AppSandbox, "retire"> },
  { id, orgId }: AppRef,
): Promise<void> {
  const keep = rowsOf<{ id: string }>(
    await db.execute(sql`
      select v.id from workspace_app_versions v join workspace_apps a on a.id = v.app_id
      where a.id = ${id} and a.org_id = ${orgId} and (a.live_version_id = v.id or exists (
        select 1 from workspace_app_executions going where going.version_id = v.id and going.ended_at is null))`),
  );
  await appSandbox.retire(
    id,
    keep.map((one) => one.id),
  );
}
