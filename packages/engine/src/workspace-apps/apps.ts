/**
 * Workspace apps (ADR 0401): whose one is, what it is called and how its source changes. An app starts as a Draft, which
 * only its owner can use, and its owner is always a person.
 */
import {
  APP_DRAFTS,
  APP_NAME_CHARS,
  type AppSourceFile,
  type BlobStoreResolver,
  type PubSub,
} from "@agenteschat/adapters";
import { and, type Database, desc, type Executor, eq, isNull, schema } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { mapInBatches } from "../batches";
import { toolPrefixOfConnection } from "../connectors/connections";
import { activeConnection } from "../connectors/transport";
import { ConflictError, ForbiddenError, isUniqueViolation, ValidationError } from "../errors";
import { publishListChanged } from "../events";
import { can, getMembership } from "../organizations";
import { assertCanWork } from "../standing";
import { noSuchApp } from "./builds";
import { enqueueAppChanged } from "./database/changes";
import { dropAppDatabases } from "./database/records";
import { appHandles, handleStarts, isReservedHandle, lockHandles } from "./handles";
import { dropAppGrants, forgetAppGrants, renameAppGrants } from "./offers";
import { feedCreated, feedOrgLimit } from "./operator-feed";
import { trackCreated } from "./product-events";
import { appArchived, tellOfRequests } from "./requests";
import { editsAppSql, isDraftSql } from "./seen";
import { appHeld, isRowHeld } from "./standing";
import { countedApps } from "./usage/sums";
import {
  type AppSubmissionAnswer,
  type AppVersion,
  type AppVersionDeps,
  appVersionFiles,
  staleBase,
  submitAppVersion,
  versionOf,
} from "./versions";

const {
  connectorConnections,
  organizationMembers,
  organizations,
  workspaceAppDownloads,
  workspaceAppFiles,
  workspaceApps,
  workspaceAppVersions,
} = schema;

export interface WorkspaceApp {
  id: string;
  orgId: string;
  handle: string;
  name: string;
  ownerUserId: string | null;
  liveVersionId: string | null;
}

const appOf = ({ id, orgId, handle, name, ownerUserId, liveVersionId }: typeof workspaceApps.$inferSelect) => ({
  id,
  orgId,
  handle,
  name,
  ownerUserId,
  liveVersionId,
});

const HANDLE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const APP_HANDLE_CHARS = 32;

function checkHandle(handle: string) {
  if (HANDLE.test(handle) && handle.length <= APP_HANDLE_CHARS) return handle;
  throw new ValidationError(
    `An app's handle is lowercase letters, digits and dashes, a letter first, up to ${APP_HANDLE_CHARS} characters`,
    "workspace_app.invalid_handle",
    { max: APP_HANDLE_CHARS },
  );
}
const handleTaken = (handle: string) =>
  new ConflictError(
    `The handle "${handle}" isn't free in this workspace: choose another.`,
    "workspace_app.handle_taken",
    {
      handle,
    },
  );

/** A handle from an app's name: "Pedidos & Peças" → `pedidos-pecas`. A name with no Latin letter gives `app`. */
function handleFrom(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!/^[a-z]/.test(words[0] ?? "")) words.unshift("app");
  return cutHandle(words.join("-"), APP_HANDLE_CHARS);
}
const cutHandle = (handle: string, max: number) => handle.slice(0, max).replace(/-+$/, "");

/** The workspace's handles an app can't take: another app's, and one that starts the names of other tools. */
async function takenHandles(db: Executor, orgId: string): Promise<(handle: string) => boolean> {
  const apps = new Set(await appHandles(db, orgId));
  const connections = await db
    .select({
      connector: connectorConnections.connector,
      label: connectorConnections.label,
      toolPrefix: connectorConnections.toolPrefix,
    })
    .from(connectorConnections)
    .where(activeConnection(orgId));
  const prefixes = connections.map(toolPrefixOfConnection);
  return (handle) =>
    apps.has(handle) || isReservedHandle(handle) || prefixes.some((prefix) => handleStarts(handle, prefix));
}

/** The first free handle for a name: `orders`, `orders-2`…, and `report-app` for a word that names other tools. */
function firstFree(from: string, taken: (handle: string) => boolean): string {
  const ending = (end: string) => `${cutHandle(from, APP_HANDLE_CHARS - end.length)}${end}`;
  const first = isReservedHandle(from) ? ending("-app") : from;
  let handle = first;
  for (let n = 2; taken(handle); n++) handle = `${cutHandle(first, APP_HANDLE_CHARS - `-${n}`.length)}-${n}`;
  return handle;
}

/**
 * The person's Drafts. An app stops being one when anyone but its owner may use it (ADR 0401 §7), and is one again when
 * nobody else may. Its tools offered to agents count for nothing: agents are not in an app's audience (§5).
 */
const draftsOf = (orgId: string, userId: string) =>
  and(
    eq(workspaceApps.orgId, orgId),
    eq(workspaceApps.ownerUserId, userId),
    isNull(workspaceApps.archivedAt),
    isDraftSql,
  );

/**
 * Whether the workspace has room for one more app of this owner's: a new one, or an Archived one that comes back, for
 * those count toward no limit (ADR 0401 §7). The caller holds the workspace's handles, so that two are counted in turn.
 */
export async function requireAppRoom(
  tx: Executor,
  orgId: string,
  app: { id: string | null; ownerUserId: string | null },
): Promise<void> {
  const [org] = await tx
    .select({ limit: organizations.limitApps })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  const limit = org?.limit ?? null;
  const apps = limit === null ? 0 : await countedApps(tx, orgId);
  if (limit !== null && apps >= limit)
    throw new ConflictError(
      `This workspace has ${apps} of ${limit} apps. Archive or delete one to make another. Nothing was changed.`,
      "workspace_app.apps_limit",
      { count: apps, limit },
    );
  if (limit !== null && apps + 1 === limit) await feedOrgLimit(tx, orgId, "apps");
  if (!app.ownerUserId || (app.id && !(await isDraft(tx, { id: app.id, orgId })))) return;
  if ((await tx.$count(workspaceApps, draftsOf(orgId, app.ownerUserId))) >= APP_DRAFTS)
    throw new ConflictError(
      `This person has ${APP_DRAFTS} Drafts, the most one person may have. Nothing was changed.`,
      "workspace_app.drafts_limit",
      { max: APP_DRAFTS },
    );
}

/** Why the person may not own a new app, or null: a member who holds `build_apps`, and no outside collaborator, may. */
export async function appAskerRefusal(db: Executor, orgId: string, userId: string): Promise<ForbiddenError | null> {
  const membership = await getMembership(db, userId, orgId);
  if (!membership) return new ForbiddenError("You are not a member of this organization");
  if (!can(membership, "build_apps"))
    return new ForbiddenError("Your roles don't let you ask for a Workspace app", "workspace_app.not_allowed");
  const [member] = await db
    .select({ outsideOf: organizationMembers.outsideOf })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)));
  return member?.outsideOf != null
    ? new ForbiddenError("An outside collaborator can't own a Workspace app", "workspace_app.outside_collaborator")
    : null;
}

/** Makes an empty Draft, `ownerUserId`'s own. A handle that isn't asked for comes from the name. */
export async function createWorkspaceApp(
  db: Database,
  ask: { orgId: string; ownerUserId: string; agentId: string; name: string; handle?: string },
): Promise<WorkspaceApp> {
  const { orgId, ownerUserId, agentId } = ask;
  const name = ask.name.replace(/\s+/g, " ").trim();
  if (!name || name.length > APP_NAME_CHARS)
    throw new ValidationError(`An app's name has 1 to ${APP_NAME_CHARS} characters`, "workspace_app.invalid_name", {
      max: APP_NAME_CHARS,
    });
  await assertCanWork(db, orgId, agentId);
  const refusal = await appAskerRefusal(db, orgId, ownerUserId);
  if (refusal) throw refusal;
  return db.transaction(async (tx) => {
    // One at a time in a workspace, so that two asked for at once are counted and named one after the other.
    await lockHandles(tx, orgId);
    await requireAppRoom(tx, orgId, { id: null, ownerUserId });
    // Held against their leaving: one who left meanwhile owns nothing, and one who leaves next hands this on too.
    const [member] = await tx
      .select({ id: organizationMembers.userId })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, ownerUserId)))
      .for("key share");
    if (!member) throw new ForbiddenError("You are not a member of this organization");
    const taken = await takenHandles(tx, orgId);
    const handle = ask.handle === undefined ? firstFree(handleFrom(name), taken) : checkHandle(ask.handle);
    if (ask.handle !== undefined && taken(handle)) throw handleTaken(handle);
    const [row] = await tx
      .insert(workspaceApps)
      .values({ orgId, handle, name, ownerUserId, builderAgentId: agentId })
      .returning();
    const app = appOf(row as typeof workspaceApps.$inferSelect);
    await recordAudit(tx, {
      orgId,
      actor: { type: "agent", id: agentId },
      onBehalfOfUserId: ownerUserId,
      action: "workspace_app.created",
      target: { type: "workspace_app", id: app.id },
      details: { app: name, handle },
    });
    await trackCreated(tx, app, ownerUserId);
    await feedCreated(tx, app, ownerUserId, agentId);
    return app;
  });
}

/**
 * The app a person may read and have changed: one they own or hold the edit level of, while they are a member. Any other
 * is as one that isn't there, so that nobody learns of an app that isn't open to them by its name.
 */
export async function editableApp(
  db: Executor,
  { orgId, userId, handle }: { orgId: string; userId: string; handle: string },
): Promise<WorkspaceApp> {
  const [row] = (await getMembership(db, userId, orgId))
    ? await db
        .select()
        .from(workspaceApps)
        .where(and(eq(workspaceApps.orgId, orgId), eq(workspaceApps.handle, handle), editsAppSql(userId)))
    : [];
  if (!row) throw noSuchApp();
  if (row.archivedAt) throw appArchived();
  // Its source is the app's own words, which an agent would take in (ADR 0414 §10).
  if (isRowHeld(row)) throw appHeld();
  return appOf(row);
}

/** Whether a person may still have an app changed, by its id. */
export async function editsApp(
  db: Executor,
  { orgId, userId, app }: { orgId: string; userId: string; app: string },
): Promise<boolean> {
  if (!(await getMembership(db, userId, orgId))) return false;
  const [found] = await db
    .select({ id: workspaceApps.id })
    .from(workspaceApps)
    .where(
      and(
        eq(workspaceApps.orgId, orgId),
        eq(workspaceApps.id, app),
        isNull(workspaceApps.archivedAt),
        editsAppSql(userId),
      ),
    );
  return found !== undefined;
}

/** Whether an app is a Draft: nobody but its owner may use it. */
export async function isDraft(db: Executor, { id, orgId }: Pick<WorkspaceApp, "id" | "orgId">): Promise<boolean> {
  const [found] = await db
    .select({ draft: isDraftSql })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.id, id), eq(workspaceApps.orgId, orgId)));
  return found?.draft ?? true;
}

/** The apps a person may read and have changed, by name. */
export async function editableApps(db: Executor, { orgId, userId }: { orgId: string; userId: string }) {
  if (!(await getMembership(db, userId, orgId))) return [];
  const rows = await db
    .select()
    .from(workspaceApps)
    .where(and(eq(workspaceApps.orgId, orgId), isNull(workspaceApps.archivedAt), editsAppSql(userId)))
    .orderBy(workspaceApps.name, workspaceApps.handle);
  return rows.map(appOf);
}

/** One Version of an app, its newest where no number is given. Null: it has none such. */
export async function appVersion(
  db: Executor,
  app: Pick<WorkspaceApp, "id" | "orgId">,
  number?: number,
): Promise<AppVersion | null> {
  const [row] = await db
    .select()
    .from(workspaceAppVersions)
    .where(
      and(
        eq(workspaceAppVersions.orgId, app.orgId),
        eq(workspaceAppVersions.appId, app.id),
        number === undefined ? undefined : eq(workspaceAppVersions.number, number),
      ),
    )
    .orderBy(desc(workspaceAppVersions.number))
    .limit(1);
  return row ? versionOf(row) : null;
}

/** The number of an app's live Version, or null while none is. */
export async function liveVersionNumber(db: Executor, app: WorkspaceApp): Promise<number | null> {
  if (!app.liveVersionId) return null;
  const [row] = await db
    .select({ number: workspaceAppVersions.number })
    .from(workspaceAppVersions)
    .where(and(eq(workspaceAppVersions.orgId, app.orgId), eq(workspaceAppVersions.id, app.liveVersionId)));
  return row?.number ?? null;
}

/** `to`, once it is known to be a handle and free, so that nothing is built for a change that can't be made. */
export async function freeAppHandle(db: Executor, app: WorkspaceApp, to: string): Promise<string> {
  const handle = checkHandle(to);
  // People and agents know it by then (ADR 0403 §12).
  if (handle !== app.handle && !(await isDraft(db, app)))
    throw new ConflictError(
      "The app's handle can only change while the app is a Draft, and others use it now.",
      "workspace_app.handle_fixed",
    );
  if (handle !== app.handle && (await takenHandles(db, app.orgId))(handle)) throw handleTaken(handle);
  return handle;
}

/** Changes a Draft's handle. */
export async function renameAppHandle(
  { db, pubsub }: { db: Database; pubsub?: PubSub },
  app: WorkspaceApp,
  to: string,
): Promise<WorkspaceApp> {
  const handle = checkHandle(to);
  try {
    await db.transaction(async (tx) => {
      await lockHandles(tx, app.orgId);
      const [before] = await tx
        .select({ id: workspaceApps.id, orgId: workspaceApps.orgId, handle: workspaceApps.handle })
        .from(workspaceApps)
        .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId)))
        .for("update");
      if (!before || before.handle === handle) return;
      await freeAppHandle(tx, app, handle);
      await tx.update(workspaceApps).set({ handle, updatedAt: new Date() }).where(eq(workspaceApps.id, app.id));
      await renameAppGrants(tx, before, handle);
    });
  } catch (error) {
    throw isUniqueViolation(error) ? handleTaken(handle) : error;
  }
  forgetAppGrants(app.orgId);
  await publishListChanged(pubsub, app.orgId, "workspace_apps");
  return { ...app, handle };
}

/** A change to one file of an app's source (ADR 0412 §2). */
export type AppFileChange =
  | { op: "write"; path: string; text: string }
  /** `find` stands in the file exactly once. */
  | { op: "replace"; path: string; find: string; with: string }
  | { op: "delete"; path: string }
  | { op: "rename"; path: string; to: string };

/** A file's text, or null where it is none: no UTF-8, or a NUL in it. */
export function readableText(data: Uint8Array): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}

/** The source after the changes, made in their order, or what in them can't be done. */
export function changedSource(
  files: readonly AppSourceFile[],
  changes: readonly AppFileChange[],
): { files: AppSourceFile[] } | { problems: string[] } {
  const now = new Map(files.map(({ path, data }) => [path, data]));
  const problems: string[] = [];
  for (const change of changes) {
    const { path } = change;
    const data = now.get(path);
    if (change.op === "write") {
      now.set(path, new TextEncoder().encode(change.text));
      continue;
    }
    if (!data) {
      problems.push(`${path}: there is no such file to ${change.op}`);
      continue;
    }
    if (change.op === "delete") now.delete(path);
    else if (change.op === "rename") {
      if (now.has(change.to)) problems.push(`${path}: there is already a file ${change.to}`);
      else {
        now.delete(path);
        now.set(change.to, data);
      }
    } else {
      const text = new TextDecoder().decode(data);
      const times = text.split(change.find).length - 1;
      if (times !== 1)
        problems.push(
          times === 0
            ? `${path}: the text to replace isn't in it. Read the file again and copy the text as it is: ${JSON.stringify(cut(change.find))}`
            : `${path}: the text to replace is in it ${times} times. Give more of what is around it: ${JSON.stringify(cut(change.find))}`,
        );
      // A function, so that a "$&" in the new text is itself.
      else now.set(path, new TextEncoder().encode(text.replace(change.find, () => change.with)));
    }
  }
  if (problems.length > 0) return { problems };
  return { files: [...now].map(([path, data]) => ({ path, data })) };
}
const cut = (text: string) => (text.length > 200 ? `${text.slice(0, 200)}…` : text);

export type AppChangeAnswer = AppSubmissionAnswer | { ok: false; unmade: string[] };

/**
 * Changes an app's source and builds it: `submitAppVersion`, over the files of `base`, the app's newest Version. The
 * caller has found the app as one the person may change (`editableApp`). `unmade`: changes that can't be made, and no build ran.
 */
export async function changeWorkspaceApp(
  deps: AppVersionDeps,
  app: WorkspaceApp,
  change: {
    base: number | null;
    changes: readonly AppFileChange[];
    message: string;
    held?: boolean;
    by: { userId: string; agentId: string };
    signal?: AbortSignal;
    until?: number;
  },
): Promise<AppChangeAnswer> {
  const { base, message, held, by, signal, until } = change;
  const newest = await appVersion(deps.db, app);
  if ((newest?.number ?? null) !== base) throw staleBase(newest?.number ?? null);
  const made = changedSource(newest ? await appVersionFiles(deps, newest, "source") : [], change.changes);
  if ("problems" in made) return { ok: false, unmade: made.problems };
  const { files } = made;
  return submitAppVersion(deps, { orgId: app.orgId, appId: app.id, base, files, message, held, by, signal, until });
}

/**
 * Deletes an app with its Versions and its database, and then the files of those from the storage. The files it kept for
 * itself (ADR 0415) are nobody's from then on, and `sweepStoredFiles` takes them.
 */
export async function removeWorkspaceApp(
  { db, blobs, pubsub }: { db: Database; blobs: BlobStoreResolver; pubsub?: PubSub },
  { orgId, id }: { orgId: string; id: string },
): Promise<void> {
  const files = await db.transaction(async (tx) => {
    // A Version being kept waits for the row, and then finds no app to belong to and takes its own files back.
    const [app] = await tx
      .select({ id: workspaceApps.id, orgId: workspaceApps.orgId, handle: workspaceApps.handle })
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, id), eq(workspaceApps.orgId, orgId)))
      .for("update");
    if (!app) return [];
    const kept = [];
    for (const files of [workspaceAppFiles, workspaceAppDownloads])
      kept.push(
        ...(await tx
          .select({ blobKey: files.blobKey, storageConfigId: files.storageConfigId })
          .from(files)
          .where(and(eq(files.appId, id), eq(files.orgId, orgId)))),
      );
    await dropAppDatabases(tx, { orgId, appId: id });
    await dropAppGrants(tx, app);
    await enqueueAppChanged(tx, app);
    await tx.delete(workspaceApps).where(and(eq(workspaceApps.id, id), eq(workspaceApps.orgId, orgId)));
    return kept;
  });
  forgetAppGrants(orgId);
  await publishListChanged(pubsub, orgId, "workspace_apps");
  // What it asked is asked no more.
  await tellOfRequests({ db, pubsub }, { orgId, appId: id });
  await mapInBatches(files, 16, async ({ blobKey, storageConfigId }) => {
    // A file the storage would not give up is left there: the app is gone either way.
    await (await blobs.forConfig(orgId, storageConfigId)).delete(blobKey).catch(() => {});
  });
}
