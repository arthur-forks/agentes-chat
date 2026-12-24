/**
 * The Versions of a Workspace app (ADR 0403 §5): source files go in, and either a stored Version with its Declaration
 * comes out or what the source is refused for, with nothing kept.
 */
import { createHash } from "node:crypto";
import {
  APP_BUILDS_AN_HOUR,
  APP_ORG_BUILDS_AN_HOUR,
  type AppBuildProblem,
  type AppDeclaration,
  type AppFailure,
  type AppMadeWith,
  type AppProgram,
  type AppSandbox,
  type AppSourceFile,
  type BlobStoreResolver,
  type BuiltApp,
  limitHit,
  type PubSub,
  type RateLimiter,
  type ReplacedPackage,
} from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  type Executor,
  eq,
  inArray,
  isNull,
  or,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { mapInBatches } from "../batches";
import { ConflictError, NotFoundError, TooManyError, UnavailableError } from "../errors";
import { publishListChanged } from "../events";
import { assertStorageRoom } from "../limits";
import { assertCanWork } from "../standing";
import { editsApp } from "./apps";
import { away } from "./database/answers";
import { enqueueAppChanged } from "./database/changes";
import type { AppDatabases } from "./database/service";
import { ANY_SITE, type AppHost, approvedHosts, declaredHosts, hostsToApprove } from "./hosts";
import { type AppHeldBack, makeLive, migrationProblem } from "./live";
import {
  type AppShape,
  appliedMigrations,
  holdShape,
  migrationsOf,
  pendingMigrations,
  settleShape,
} from "./migrations";
import { forgetAppGrants, offeredTools, settleAppOffers } from "./offers";
import { appArchived, askForNewTools, askToGoLive, tellOfRequests } from "./requests";
import { secretProblems } from "./secrets";
import { type AppSkill, appSkills } from "./skills";
import { notePauses } from "./standing";

const { workspaceAppFiles, workspaceApps, workspaceAppVersionFiles, workspaceAppVersions } = schema;
type Role = schema.WorkspaceAppFileRole;

export interface AppVersionDeps {
  db: Database;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "build">;
  /** Null, or left out: this server's database keeps no apps' data, so none with App migrations is built. */
  appDatabases?: Pick<AppDatabases, "checkMigrations" | "migrate"> | null;
  rateLimiter: RateLimiter;
  /** Tells the screens that list apps when one goes live or is called something else. */
  pubsub?: PubSub;
}

export interface AppSubmission {
  orgId: string;
  appId: string;
  /** The number of the Version the source was changed from, which has to be the app's newest. Null: its first. */
  base: number | null;
  /** The whole source as it is after the change. */
  files: readonly AppSourceFile[];
  /** What changed, in its maker's words. */
  message: string;
  /** A person, or an agent and whom it did it for. */
  by: { userId: string | null; agentId?: string | null };
  signal?: AbortSignal;
  /** When whoever asked stops listening, by `performance.now()`: App migrations still running then are undone. */
  until?: number;
}

export interface AppVersion {
  id: string;
  orgId: string;
  appId: string;
  number: number;
  base: number | null;
  declaration: AppDeclaration & { skills: AppSkill[] };
  /** The opt-in pieces of the App kit its page imports. */
  pieces: string[];
  /** Its npm packages that the platform's own modules stand in for: `replacedLine` says one in words. */
  replaced: ReplacedPackage[];
  madeWith: AppMadeWith;
  message: string;
  by: { userId: string | null; agentId: string | null };
  createdAt: Date;
}

/** What a Version came to, for the limits on it (ADR 0403 §14). */
export interface AppSizes {
  sourceFiles: number;
  sourceBytes: number;
  bundleBytes: number;
  /** Null: it has no page. */
  pageBytes: number | null;
  packages: number;
}

/**
 * `live`: the Version is the app's live one now, as a Draft's is unless it waits for something (`waitsFor`) or, with
 * `heldBack`, its App migrations failed. `problems`: what in the source has to change, for whoever wrote it.
 */
export type AppSubmissionAnswer =
  | { ok: true; version: AppVersion; live: boolean; heldBack?: AppHeldBack; sizes: AppSizes }
  | { ok: false; problems: AppBuildProblem[] };

/** What of a Declaration needs a person's approval that this server can't ask for yet, a line each. */
export function notAskableYet({ needs, accounts, webhooks, listeners }: AppVersion["declaration"]): string[] {
  const named = (what: string, of: Record<string, unknown>) => Object.keys(of).map((name) => `${what} "${name}"`);
  return [
    ...named("the account", accounts),
    ...Object.entries(needs).map(([name, { need, label }]) => `the Need "${name}" (${need}: ${label})`),
    ...named("the App webhook", webhooks),
    ...named("the Listener", listeners),
  ];
}

/**
 * What of a Declaration holds a Version back until a person approved it (ADR 0401 §3), a line each: its outside hosts
 * beside the `approved` ones, which the app's request asks for, and what can't be asked for yet. Its tools are none,
 * since the agent that builds for the owner needs no approval to call them.
 */
export function waitsFor(
  declaration: AppVersion["declaration"],
  approved: readonly AppHost[],
): { hosts: string[]; notYet: string[] } {
  return {
    hosts: hostsToApprove(declaredHosts(declaration), approved).map(({ host, postReads }) =>
      host === ANY_SITE ? "any public site" : `the outside host ${host}${postReads ? ", whose POST only reads" : ""}`,
    ),
    notYet: notAskableYet(declaration),
  };
}
export async function waitsToGoLive(
  db: Executor,
  { appId, declaration }: Pick<AppVersion, "appId" | "declaration">,
): Promise<boolean> {
  const { hosts, notYet } = waitsFor(declaration, await approvedHosts(db, appId));
  return hosts.length > 0 || notYet.length > 0;
}

export const noSuchApp = () => new NotFoundError("This person has no such app", "workspace_app.not_found");

export const staleBase = (newest: number | null) =>
  new ConflictError(
    newest === null
      ? "The app has no Version yet: its first is made from none. Nothing was kept."
      : `The app's newest Version is ${newest}, and this change was made from another. Read Version ${newest}, make the change there and submit it again. Nothing was kept.`,
    "workspace_app.stale_base",
    { newest },
  );

/** No build was made and the source is not at fault. */
const notBuilt = ({ reason }: AppFailure) =>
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

/** Counts a build against the app's hour and the workspace's. */
async function consumeBuild(limiter: RateLimiter, orgId: string, appId: string) {
  for (const [what, key, limit] of [
    ["this app", `app:${appId}`, APP_BUILDS_AN_HOUR],
    ["this workspace's apps", `org:${orgId}`, APP_ORG_BUILDS_AN_HOUR],
  ] as const) {
    const rule = { limit, windowMs: 60 * 60_000 };
    const { allowed, resetAt } = await limiter.consume(`workspace-app-build:${key}`, rule);
    if (allowed) continue;
    const { words, retryAfter } = limitHit(rule, resetAt);
    throw new TooManyError(`Too many builds of ${what}: at most ${words}`, "rate_limited", { retryAfter, words });
  }
}

/**
 * Builds a change and keeps it as the app's next Version. The caller has checked that whoever is behind it may change
 * the app. Throws where no build was made: `workspace_app.stale_base`, `workspace_app.no_memory` (the wait for it is up
 * to 5 minutes), `workspace_app.not_building`, `rate_limited`, a workspace that may not work now, a full storage.
 */
export async function submitAppVersion(deps: AppVersionDeps, change: AppSubmission): Promise<AppSubmissionAnswer> {
  const { db } = deps;
  const { orgId, appId, base, by } = change;
  await assertCanWork(db, orgId, by.agentId);
  const newest = await newestNumber(db, orgId, appId);
  if (newest !== base) throw staleBase(newest);

  const { skills, problems } = appSkills(change.files);
  problems.push(...secretProblems(change.files));
  const tables = await checkTables(deps, change);
  problems.push(...tables.problems);
  if (problems.length > 0) return { ok: false, problems };

  await consumeBuild(deps.rateLimiter, orgId, appId);
  const answer = await deps.appSandbox.build({ orgId, files: change.files, signal: change.signal });
  if (!answer.ok) {
    if ("error" in answer) throw notBuilt(answer.error);
    return answer;
  }
  // A build and its wait take minutes, and in them the workspace may have been stopped or the asker have left it.
  await assertCanWork(db, orgId, by.agentId);
  if (by.userId !== null && !(await editsApp(db, { orgId, userId: by.userId, app: appId }))) throw noSuchApp();
  const { waits, ...kept } = await keep(deps, change, answer.built, skills, tables.shape);
  const heldBack = kept.live || waits ? null : await makeLive(deps, kept.version, change);
  if (!heldBack) {
    await publishListChanged(deps.pubsub, orgId, "workspace_apps");
    await tellOfRequests(deps, { orgId, appId });
  }
  return { ok: true, ...kept, ...(heldBack ? { heldBack } : { live: !waits }) };
}

/**
 * What is wrong with a source's App migrations that can be told before a build spends its memory: the database has its
 * say as they run. `shape`: how the app's tables stand where none of them is still to run, and null where one is.
 */
async function checkTables(
  { db, appDatabases }: AppVersionDeps,
  { orgId, appId, files }: AppSubmission,
): Promise<{ shape: AppShape | null; problems: AppBuildProblem[] }> {
  const { migrations, problems } = migrationsOf(files);
  if (problems.length > 0) return { shape: null, problems };
  const app = { id: appId, orgId };
  const shape = await settleShape(db, app);
  const { pending, problems: against } = pendingMigrations(
    migrations,
    await appliedMigrations(db, orgId, shape.versionId),
  );
  if (against.length > 0) return { shape: null, problems: against };
  if (pending.length === 0) return { shape, problems: [] };
  const failed = appDatabases ? await appDatabases.checkMigrations(app, pending) : { failure: away().failure };
  // Not the source's fault: nothing is built for what can't go live.
  if (failed && ["unreachable", "paused"].includes(failed.failure.code)) throw notBuilt(failed.failure);
  return { shape: null, problems: failed ? [migrationProblem(failed)] : [] };
}

async function newestNumber(db: Executor, orgId: string, appId: string) {
  const [newest] = await db
    .select({ number: workspaceAppVersions.number })
    .from(workspaceAppVersions)
    .where(and(eq(workspaceAppVersions.orgId, orgId), eq(workspaceAppVersions.appId, appId)))
    .orderBy(desc(workspaceAppVersions.number))
    .limit(1);
  return newest?.number ?? null;
}

const bytes = (text: string) => new TextEncoder().encode(text);

/**
 * Makes a Version live, unless a person has to approve something in it first or one made after it is live. Its App
 * migrations have run. The one place that does, so what it no longer offers agents ends with it: the caller forgets the
 * workspace's grants once `tx` is kept (`forgetAppGrants`).
 */
export async function putLive(
  tx: Transaction,
  { id, appId, orgId, number, declaration, userId, agentId }: typeof workspaceAppVersions.$inferSelect,
): Promise<boolean> {
  const of = declaration as unknown as AppVersion["declaration"];
  if (await waitsToGoLive(tx, { appId, declaration: of })) return false;
  const before = await asItIs(tx, appId);
  const [live] = await tx
    .update(workspaceApps)
    .set({ liveVersionId: id, name: of.name, updatedAt: new Date() })
    .where(
      and(
        eq(workspaceApps.id, appId),
        eq(workspaceApps.orgId, orgId),
        or(
          isNull(workspaceApps.liveVersionId),
          sql`(select v.number from ${workspaceAppVersions} v where v.id = ${workspaceApps.liveVersionId}) <= ${number}`,
        ),
      ),
    )
    .returning();
  if (!live) return false;
  const by = { userId, agentId };
  await settleAppOffers(tx, live, of, by);
  await askForNewTools(tx, live, { id, number, declaration: of, by }, before);
  await notePauses(tx, eq(workspaceApps.id, appId));
  await enqueueAppChanged(tx, live);
  return true;
}

/** What an app's live Version declares, and which of its tools agents are offered. */
async function asItIs(tx: Executor, appId: string) {
  const [live] = await tx
    .select({ declaration: workspaceAppVersions.declaration })
    .from(workspaceApps)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(eq(workspaceApps.id, appId));
  const declaration = (live?.declaration ?? null) as AppVersion["declaration"] | null;
  return { declaration, offered: await offeredTools(tx, appId) };
}

/** All a Version holds, by its role and its path there. */
function filesOf(source: readonly AppSourceFile[], built: BuiltApp): { role: Role; path: string; data: Uint8Array }[] {
  const { program, page, maps, lockfile, packages } = built;
  return [
    // The install wrote the lockfile anew: that one is the source's from here on, and none where there are no packages.
    ...source.flatMap(({ path, data }) => (path === "bun.lock" ? [] : [{ role: "source" as const, path, data }])),
    ...(lockfile ? [{ role: "source" as const, path: "bun.lock", data: lockfile }] : []),
    ...packages.map(({ name, data }) => ({ role: "package" as const, path: name, data })),
    ...Object.entries(program.modules).map(([path, text]) => ({ role: "program" as const, path, data: bytes(text) })),
    { role: "map" as const, path: "app.js.map", data: maps.app },
    ...(page ? [{ role: "page" as const, path: "page.js", data: page }] : []),
    ...(maps.page ? [{ role: "map" as const, path: "page.js.map", data: maps.page }] : []),
  ];
}

/** Object storage takes them side by side; more at a time holds more connections than one build may. */
const AT_A_TIME = 16;

const sizesOf = (files: { role: Role; path: string; data: Uint8Array }[]): AppSizes => {
  const of = (role: Role) => files.filter((file) => file.role === role);
  const bytesOf = (some: typeof files) => some.reduce((sum, { data }) => sum + data.byteLength, 0);
  const page = of("page");
  return {
    sourceFiles: of("source").length,
    sourceBytes: bytesOf(of("source")),
    bundleBytes: bytesOf(of("program").filter(({ path }) => path === "app.js")),
    pageBytes: page.length > 0 ? bytesOf(page) : null,
    packages: of("package").length,
  };
};

/**
 * Stores what the app doesn't have yet, and then the Version in one transaction, live where nothing holds it and the
 * app's tables still stand as in `shape`. Null: it has App migrations to run first. `waits`: for a person's approval.
 */
async function keep(
  deps: AppVersionDeps,
  change: AppSubmission,
  built: BuiltApp,
  skills: AppSkill[],
  shape: AppShape | null,
) {
  const { db } = deps;
  const { orgId, appId, base, by } = change;
  const declaration = { ...built.declaration, skills };
  const files = filesOf(change.files, built).map((file) => ({
    ...file,
    sha256: createHash("sha256").update(file.data).digest("hex"),
  }));
  const known = await db
    .select({ id: workspaceAppFiles.id, sha256: workspaceAppFiles.sha256 })
    .from(workspaceAppFiles)
    .where(
      and(
        eq(workspaceAppFiles.orgId, orgId),
        eq(workspaceAppFiles.appId, appId),
        inArray(
          workspaceAppFiles.sha256,
          files.map(({ sha256 }) => sha256),
        ),
      ),
    );
  const ids = new Map(known.map(({ id, sha256 }) => [sha256, id]));
  const { store, prefix, storageConfigId } = await deps.blobs.forOrg(orgId);
  const added: (typeof workspaceAppFiles.$inferInsert & { data: Uint8Array })[] = [];
  for (const { sha256, data } of files) {
    if (ids.has(sha256)) continue;
    const id = Bun.randomUUIDv7();
    ids.set(sha256, id);
    const blobKey = `${prefix}workspace-apps/${appId}/${id}`;
    added.push({ id, orgId, appId, sha256, size: data.byteLength, storageConfigId, blobKey, data });
  }
  const incoming = added.reduce((sum, { size }) => sum + size, 0);
  // The workspace's own bucket counts against no limit of ours.
  if (storageConfigId === null && incoming > 0) await assertStorageRoom(db, orgId, incoming);
  change.signal?.throwIfAborted();
  try {
    await mapInBatches(added, AT_A_TIME, ({ blobKey, data }) =>
      store.put(blobKey, data, { contentType: "application/octet-stream" }),
    );
    const { row, live, waits } = await db.transaction(async (tx) => {
      const { compatibilityDate, compatibilityFlags } = built.program;
      const [version] = await tx
        .insert(workspaceAppVersions)
        .values({
          orgId,
          appId,
          number: (base ?? 0) + 1,
          baseNumber: base,
          declaration,
          pieces: built.pieces,
          replaced: built.replaced,
          protocol: built.madeWith.protocol,
          appPackage: built.madeWith.app,
          kitMajor: built.madeWith.kit,
          compatibilityDate,
          compatibilityFlags,
          message: change.message,
          userId: by.userId,
          agentId: by.agentId ?? null,
        })
        .onConflictDoNothing()
        .returning();
      // Another change made from the same Version was built meanwhile, and is the next one.
      if (!version) throw staleBase(await newestNumber(tx, orgId, appId));
      if (added.length > 0) await tx.insert(workspaceAppFiles).values(added.map(({ data: _, ...file }) => file));
      await tx.insert(workspaceAppVersionFiles).values(
        files.map(({ role, path, sha256 }) => ({
          orgId,
          versionId: version.id,
          role,
          path,
          fileId: ids.get(sha256) as string,
        })),
      );
      const [app] = await tx
        .update(workspaceApps)
        .set({
          ...(by.agentId ? { builderAgentId: by.agentId } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId)))
        .returning();
      // Archived while this was built.
      if (app?.archivedAt) throw appArchived();
      const waits = await waitsToGoLive(tx, { appId, declaration });
      // Where it waits for more than can be asked, an approval of the rest would change nothing.
      if (app && waits && notAskableYet(declaration).length === 0)
        await askToGoLive(tx, app, { ...versionOf(version), by }, await asItIs(tx, appId));
      const ready = !waits && shape !== null && (await holdShape(tx, { id: appId, orgId }, shape));
      return { row: version, live: ready && (await putLive(tx, version)), waits };
    });
    if (live) forgetAppGrants(orgId);
    return { version: versionOf(row), live, waits, sizes: sizesOf(files) };
  } catch (error) {
    // Not after a commit whose answer was lost, nor where that can't be asked: a Version's files are never deleted.
    const isKept = await db
      .select({ id: workspaceAppFiles.id })
      .from(workspaceAppFiles)
      .where(eq(workspaceAppFiles.id, added[0]?.id ?? Bun.randomUUIDv7()))
      .then(
        ([row]) => row !== undefined,
        () => true,
      );
    if (!isKept) await mapInBatches(added, AT_A_TIME, ({ blobKey }) => store.delete(blobKey).catch(() => {}));
    throw error;
  }
}

export const versionOf = (row: typeof workspaceAppVersions.$inferSelect): AppVersion => ({
  id: row.id,
  orgId: row.orgId,
  appId: row.appId,
  number: row.number,
  base: row.baseNumber,
  declaration: row.declaration as unknown as AppVersion["declaration"],
  pieces: row.pieces,
  replaced: row.replaced,
  madeWith: { protocol: row.protocol, app: row.appPackage, kit: row.kitMajor },
  message: row.message,
  by: { userId: row.userId, agentId: row.agentId },
  createdAt: row.createdAt,
});

type ReadDeps = Pick<AppVersionDeps, "db" | "blobs">;
interface VersionRef {
  orgId: string;
  /** The Version's id. */
  id: string;
}

/** A file of a Version, where the storage keeps it. */
export interface StoredAppFile {
  path: string;
  size: number;
  blobKey: string;
  storageConfigId: string | null;
}

/** The files of one role in a Version, by their paths, without reading them. `folder`: only what is in it. */
export async function storedAppFiles(
  db: Executor,
  { orgId, id }: VersionRef,
  role: Role,
  folder = "",
): Promise<StoredAppFile[]> {
  return db
    .select({
      path: workspaceAppVersionFiles.path,
      size: workspaceAppFiles.size,
      blobKey: workspaceAppFiles.blobKey,
      storageConfigId: workspaceAppFiles.storageConfigId,
    })
    .from(workspaceAppVersionFiles)
    .innerJoin(workspaceAppFiles, eq(workspaceAppFiles.id, workspaceAppVersionFiles.fileId))
    .where(
      and(
        eq(workspaceAppVersionFiles.versionId, id),
        eq(workspaceAppVersionFiles.orgId, orgId),
        eq(workspaceAppVersionFiles.role, role),
        folder ? sql`starts_with(${workspaceAppVersionFiles.path}, ${folder})` : undefined,
      ),
    )
    .orderBy(workspaceAppVersionFiles.path);
}

export async function readAppFile(
  { blobs }: Pick<ReadDeps, "blobs">,
  orgId: string,
  { blobKey, storageConfigId }: Pick<StoredAppFile, "blobKey" | "storageConfigId">,
): Promise<Uint8Array> {
  const found = await (await blobs.forConfig(orgId, storageConfigId)).get(blobKey);
  // By its place there: a path is the app's own words, and this may end in the server's log.
  if (!found) throw new Error(`the storage no longer has an app's file, ${blobKey}`);
  return found.body;
}

/** The files of one role in a Version, by their paths: its source, or its page's script. `folder`: `migrations/` alone. */
export async function appVersionFiles(
  deps: ReadDeps,
  version: VersionRef,
  role: Role,
  folder = "",
): Promise<AppSourceFile[]> {
  const rows = await storedAppFiles(deps.db, version, role, folder);
  return mapInBatches(rows, AT_A_TIME, async (file) => ({
    path: file.path,
    data: await readAppFile(deps, version.orgId, file),
  }));
}

/** What a process of the Version runs: `AppCall.program`. */
export async function appVersionProgram(deps: ReadDeps, ref: VersionRef): Promise<AppProgram> {
  const [version] = await deps.db
    .select({
      compatibilityDate: workspaceAppVersions.compatibilityDate,
      compatibilityFlags: workspaceAppVersions.compatibilityFlags,
    })
    .from(workspaceAppVersions)
    .where(and(eq(workspaceAppVersions.id, ref.id), eq(workspaceAppVersions.orgId, ref.orgId)));
  if (!version) throw new NotFoundError("This app has no such Version");
  const modules = await appVersionFiles(deps, ref, "program");
  return {
    ...version,
    main: "main.js",
    modules: Object.fromEntries(modules.map(({ path, data }) => [path, new TextDecoder().decode(data)])),
  };
}
