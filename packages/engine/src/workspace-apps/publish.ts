/**
 * An app's Versions as the people who look after it read them, and make one live (ADR 0403 §6, §13). Reading is for its
 * owner, whoever may have it changed and whoever manages the workspace's apps; making live for the first and the last.
 */
import { APP_FILE_SHOWN_CHARS, APP_VERSIONS_SHOWN } from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  type Executor,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  type SQL,
  schema,
  sql,
} from "@agenteschat/db";
import { recordAudit } from "../audit";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { publishListChanged } from "../events";
import { requireActiveMembership } from "../organizations";
import { areAppsOn } from "../tools/scopes";
import { type ApprovedReach, approvedReach } from "./accounts/approved";
import { readableText } from "./apps";
import { ensureBuilt, isBuilt } from "./builds";
import { appToolName } from "./call";
import { type AppFileChangeKind, type AppVersionChange, fileChanges, versionChanges } from "./compare";
import { enqueueAppChanged } from "./database/changes";
import { type AppInFlight, type AppMoving, executionsElsewhere } from "./executions/moving";
import { readAppFile } from "./files";
import { type AppListenerMove, listenersToMove } from "./listeners/state";
import { type AppHeldBack, makeLive } from "./live";
import { appliedMigrations, FOLDER, pendingMigrations, settleShape } from "./migrations";
import { type AppToolApproval, type AppToolKind, appToolChoice, appToolKind, endedOffers } from "./offers";
import { appArchived, askForWaiting, requestOf } from "./requests";
import { type AppScheduleStart, schedulesToStart } from "./schedules/state";
import { type AppLevel, appLevelSql, appNamed, isDraftSql, managesApp } from "./seen";
import { type AppState, appHeld, assertAppCanWork, isRowHeld, stateColumns, stateOf } from "./standing";
import { type AppRebuild, appRebuild } from "./upgrades/outcome";
import {
  type AppVersion,
  type AppVersionDeps,
  changeOf,
  comparedOf,
  type GoLive,
  isAfter,
  newestFirst,
  notAskable,
  sourceHashes,
  storedAppFiles,
  versionOf,
  type WaitsForPiece,
  waitsFor,
  waitsInWords,
  waitsNow,
  wentLive,
} from "./versions";
import { declaredWebhooks, type WebhookReach, webhookOf } from "./webhooks/approved";

const { agents, users, workspaceApps, workspaceAppVersions } = schema;

interface Asking {
  orgId: string;
  userId: string;
  /** Its handle or its id. */
  app: string;
}
type AppRow = typeof workspaceApps.$inferSelect;

export const noVersion = (number: number) =>
  new NotFoundError(`The app has no Version ${number}`, "workspace_app.no_version", { version: number });
/** The live one isn't the one its person looked at. `live`: which it is. */
const liveChanged = (live: number | null) =>
  new ConflictError(
    live === null
      ? "Nothing of the app is live any more. Look again before you make a Version live."
      : `Version ${live} went live meanwhile. Look again at what changes before you make another live.`,
    "workspace_app.live_changed",
    { live },
  );

/**
 * An app for whoever may read its source. To anyone else it answers as one that isn't there. While the operator holds it,
 * only whoever looks after it reads what its code is (ADR 0414 §10): they have the app to put right.
 */
export async function readable(db: Executor, { orgId, userId, app }: Asking) {
  const membership = await requireActiveMembership(db, userId, orgId);
  const [found] = areAppsOn()
    ? await db
        .select({ app: workspaceApps, level: appLevelSql(userId), draft: isDraftSql, ...stateColumns() })
        .from(workspaceApps)
        .where(appNamed(orgId, app))
    : [];
  const manages = found !== undefined && managesApp(membership, userId, found.app.ownerUserId);
  if (!found || !(manages || (found.level as AppLevel | null) === "edit"))
    throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
  if (!manages && isRowHeld(found.app)) throw appHeld();
  return { ...found, manages };
}

/**
 * The app for whoever makes its Versions live. Somebody who may only have it changed is told whose that is. One that is
 * Archived is restored first (ADR 0401 §7); one that is Paused goes on, for a new Version is what ends some pauses.
 */
async function managed(db: Executor, asking: Asking) {
  const found = await readable(db, asking);
  if (!found.manages)
    throw new ForbiddenError(
      "Only the app's owner, or someone who manages the workspace's apps, makes a Version live",
      "workspace_app.not_owner",
    );
  if (found.app.archivedAt) throw appArchived();
  return found;
}

const numbered = async (db: Executor, app: Pick<AppRow, "id">, where?: SQL): Promise<AppVersion | null> => {
  const [row] = await db
    .select()
    .from(workspaceAppVersions)
    .where(and(eq(workspaceAppVersions.appId, app.id), where))
    .orderBy(desc(workspaceAppVersions.number))
    .limit(1);
  return row ? versionOf(row) : null;
};
/** The Version of that number, or `workspace_app.no_version`. */
export async function versionNamed(db: Executor, app: Pick<AppRow, "id">, number: number): Promise<AppVersion> {
  const version = await numbered(db, app, eq(workspaceAppVersions.number, number));
  if (!version) throw noVersion(number);
  return version;
}
const liveOf = async (db: Executor, app: Pick<AppRow, "id" | "liveVersionId">) =>
  app.liveVersionId ? numbered(db, app, eq(workspaceAppVersions.id, app.liveVersionId)) : null;

/* Making one live. */

/** What a Version didn't go live for, where nobody did anything wrong by asking. */
export interface AppNotLive extends Pick<AppHeldBack, "text" | "file"> {
  /**
   * `source`: a new Version has to mend it. `server`: the same may work in a moment. `full`: the app's data has no room.
   */
  why: "source" | "server" | "full";
}

type PublishDeps = AppVersionDeps;

/**
 * Makes a Version live over the one that was live as somebody decided it (`over`), building it again where its build is
 * gone. Null: it is live. Throws `workspace_app.live_changed`, `workspace_app.needs_approval`, what a build throws, and
 * the workspace's own refusal while it may not work. `stillMay` throws where whoever decided it may no longer: a build
 * takes minutes.
 */
export async function publishVersion(
  deps: PublishDeps,
  version: AppVersion,
  how: GoLive,
  { stillMay, ...limits }: { stillMay?: () => Promise<unknown>; until?: number; signal?: AbortSignal } = {},
): Promise<AppNotLive | null> {
  const { db } = deps;
  await assertAppCanWork(db, { id: version.appId, orgId: version.orgId }, how.by.agentId);
  await assertApproved(db, version);
  await ensureBuilt(deps, version, { signal: limits.signal });
  await stillMay?.();
  const heldBack = await makeLive(deps, version, how, limits);
  if (!heldBack) {
    await wentLive(deps, version);
    return null;
  }
  const { why, text, file } = heldBack;
  if (why === "approval") throw needsApproval(version, await waitsNow(db, version));
  if (why === "archived") throw appArchived();
  if (why === "owner")
    throw new ForbiddenError(
      `Others use the app by now, so its owner makes Version ${version.number} live`,
      "workspace_app.not_owner",
    );
  if (why === "source" || why === "server" || why === "full") return { why, text, ...(file && { file }) };
  const [app] = await db.select().from(workspaceApps).where(eq(workspaceApps.id, version.appId));
  throw liveChanged((app && (await liveOf(db, app))?.number) ?? null);
}
const needsApproval = ({ number }: AppVersion, waits: readonly WaitsForPiece[]) =>
  new ConflictError(
    `Version ${number} can't go live yet: a person has to approve ${waitsInWords(waits).join(", ")} first.`,
    "workspace_app.needs_approval",
    { version: number },
  );
async function assertApproved(db: Executor, version: AppVersion) {
  const waits = await waitsNow(db, version);
  if (waits.length > 0) throw needsApproval(version, waits);
}

/** It isn't live, for a host or an account of its was taken back since it was: the request that asks for that again. */
export interface AppAsked {
  request: string;
}

/**
 * A person makes a Version of their app live, or goes back to an older one. `live`: the number of the one they saw live.
 * One that was live before, or was built again from one that was, and waits for something that was taken back since, is asked for instead: approving that is what
 * makes it live. `moving`: what is to become of the executions in flight, where they chose.
 */
export async function makeVersionLive(
  deps: PublishDeps,
  asking: Asking,
  { version: number, live, moving }: { version: number; live: number | null; moving?: AppMoving },
): Promise<AppNotLive | AppAsked | null> {
  const { app } = await managed(deps.db, asking);
  const [version, now] = await Promise.all([
    numbered(deps.db, app, eq(workspaceAppVersions.number, number)),
    liveOf(deps.db, app),
  ]);
  if (!version) throw noVersion(number);
  // Whoever clicked twice has what they asked for.
  if (now?.id === version.id) return null;
  if ((now?.number ?? null) !== live) throw liveChanged(now?.number ?? null);
  const how = { over: now?.id ?? null, by: { userId: asking.userId }, moving };
  if ((version.liveAt || version.rebuiltOf !== null) && (await waitsNow(deps.db, version)).length > 0) {
    const asked = await askForWaiting(deps, version, how.by);
    if (asked) return { request: asked.id };
  }
  return publishVersion(deps, version, how, { stillMay: () => managed(deps.db, asking) });
}

/** Whether an app's new Versions go live by themselves though others use it. It is about those to come. */
export async function setGoesLiveAlone(
  deps: Pick<AppVersionDeps, "db" | "pubsub">,
  asking: Asking,
  on: boolean,
): Promise<void> {
  const { orgId, userId } = asking;
  await deps.db.transaction(async (tx) => {
    const { app } = await managed(tx, asking);
    // Under a hold people take away and do not add (ADR 0414 §2).
    if (on) await assertAppCanWork(tx, app);
    const [changed] = await tx
      .update(workspaceApps)
      .set({ goesLiveAlone: on })
      .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.goesLiveAlone, !on)))
      .returning();
    if (!changed) return;
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: userId },
      action: "workspace_app.goes_live_alone_set",
      target: { type: "workspace_app", id: app.id },
      details: { app: app.name, handle: app.handle, on },
    });
  });
  await publishListChanged(deps.pubsub, orgId, "workspace_apps");
}

/** A Version its builder held back is tried: its owner is offered it from now on. */
export async function offerVersion(deps: Pick<AppVersionDeps, "db">, version: AppVersion): Promise<void> {
  await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(workspaceAppVersions)
      .set({ held: false })
      .where(and(eq(workspaceAppVersions.id, version.id), eq(workspaceAppVersions.held, true)))
      .returning();
    if (row) await enqueueAppChanged(tx, { id: version.appId, orgId: version.orgId });
  });
}

/**
 * The Version its owner is offered on the app's page: the newest that comes after the live one and never was live itself, the
 * platform's rebuild of the live one among them (ADR 0403 §10). One its builder still tries is none, and nor is one with something in it to be approved, which hides no other.
 */
export async function readyVersion(
  db: Executor,
  app: Pick<AppRow, "id">,
  live: Pick<AppVersion, "number" | "rebuiltOf"> | null,
): Promise<number | null> {
  const [made, approved] = await Promise.all([
    db
      .select()
      .from(workspaceAppVersions)
      .where(
        and(
          eq(workspaceAppVersions.appId, app.id),
          eq(workspaceAppVersions.held, false),
          // No earlier than the live one's source.
          gt(workspaceAppVersions.number, live ? changeOf(live) : 0),
        ),
      )
      .orderBy(...newestFirst()),
    approvedReach(db, app.id),
  ]);
  const newest = made
    .map(versionOf)
    .find((one) => (!live || isAfter(one, live)) && waitsFor(one.declaration, approved).length === 0);
  return newest && !newest.liveAt ? newest.number : null;
}

/* Reading them. */

/**
 * `live`: people use it now. `ready`: made after it, it can go live. `held`: its builder still tries it. `waits`: something
 * in it has to be approved first. `past`: it was live, or another went live over it.
 */
export type AppVersionState = "live" | "ready" | "held" | "waits" | "past";

function standsAs(version: AppVersion, live: AppVersion | null, approved: ApprovedReach): AppVersionState {
  if (version.id === live?.id) return "live";
  if (waitsFor(version.declaration, approved).length > 0) return "waits";
  if (version.held) return "held";
  return version.liveAt || (live && isAfter(live, version)) ? "past" : "ready";
}

export interface AppVersionLine {
  number: number;
  /** What changed in it, in its maker's words. */
  message: string;
  state: AppVersionState;
  /** The number of the Version whose source it is, which the platform built again (ADR 0403 §10). */
  rebuiltOf: number | null;
  by: { user: { id: string; name: string } | null; agent: { id: string; name: string } | null };
  createdAt: Date;
  /** When it last went live. */
  liveAt: Date | null;
}

async function linesOf(
  db: Executor,
  versions: AppVersion[],
  live: AppVersion | null,
  approved: ApprovedReach,
): Promise<AppVersionLine[]> {
  const ids = (of: "userId" | "agentId") => [...new Set(versions.flatMap(({ by }) => by[of] ?? []))];
  const [people, bots] = [ids("userId"), ids("agentId")];
  const [byUser, byAgent] = await Promise.all([
    people.length > 0 ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, people)) : [],
    bots.length > 0 ? db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, bots)) : [],
  ]);
  return versions.map((version) => ({
    number: version.number,
    message: version.message,
    state: standsAs(version, live, approved),
    rebuiltOf: version.rebuiltOf,
    by: {
      user: byUser.find(({ id }) => id === version.by.userId) ?? null,
      agent: byAgent.find(({ id }) => id === version.by.agentId) ?? null,
    },
    createdAt: version.createdAt,
    liveAt: version.liveAt,
  }));
}

/** What stands around an app's Versions, on their list and on the page of each. */
export interface AppVersionsHead {
  app: { id: string; handle: string; name: string; draft: boolean };
  /** Whether the reader makes them live. */
  manages: boolean;
  /** Whether new ones go live by themselves, once others use the app. */
  alone: boolean;
  standing: AppState;
  /** The number of the live one. */
  live: number | null;
}

function headOf(
  { app, draft, manages, ...found }: Awaited<ReturnType<typeof readable>>,
  live: AppVersion | null,
): AppVersionsHead {
  const { id, handle, name, goesLiveAlone: alone } = app;
  return { app: { id, handle, name, draft }, manages, alone, standing: stateOf(found), live: live?.number ?? null };
}

export interface AppVersions extends AppVersionsHead {
  /** What came of building the live one again for a newer App kit or protocol number. Null: there is no need. */
  rebuild: AppRebuild | null;
  /** The newest first. */
  versions: AppVersionLine[];
  /** Ask for the ones before this number for more of them. */
  next: number | null;
}

/** An app's history, `before` a number, some at a time. */
export async function appVersions(db: Database, asking: Asking, before?: number): Promise<AppVersions> {
  const found = await readable(db, asking);
  const live = await liveOf(db, found.app);
  const rows = await db
    .select()
    .from(workspaceAppVersions)
    .where(
      and(
        eq(workspaceAppVersions.appId, found.app.id),
        before === undefined ? undefined : lt(workspaceAppVersions.number, before),
      ),
    )
    .orderBy(desc(workspaceAppVersions.number))
    .limit(APP_VERSIONS_SHOWN + 1);
  const shown = rows.slice(0, APP_VERSIONS_SHOWN).map(versionOf);
  return {
    ...headOf(found, live),
    rebuild: await appRebuild(db, found.app),
    versions: await linesOf(db, shown, live, await approvedReach(db, found.app.id)),
    next: rows.length > shown.length ? (shown.at(-1)?.number ?? null) : null,
  };
}

/** A tool as a Version's page tells it. */
export interface AppVersionTool {
  name: string;
  title: string;
  description: string;
  does: AppToolKind;
  asks: AppToolApproval;
  /** False: for its page alone. */
  agents: boolean;
}

export interface AppVersionFile {
  path: string;
  size: number;
  change: AppFileChangeKind | null;
}

export interface AppVersionPage extends AppVersionsHead {
  version: AppVersionLine;
  /** The number of the Version it is compared with: the live one unless asked. Null: there is none to compare with. */
  against: number | null;
  /** Whether that one, or the live one, comes after it: making it live goes back. */
  older: { against: boolean; live: boolean };
  changes: AppVersionChange[];
  /** What the Versions between the two said of themselves, the newest first: those it brings, or going back takes away. */
  between: { number: number; message: string }[];
  /** How many more there are of them. */
  betweenMore: number;
  /**
   * The App migrations as they would go now: which run as it goes live, which ones made after it stay though it is from
   * before them, and what is in the way of both. None of what they did is undone by going back.
   */
  tables: { runs: string[]; stays: string[]; problem: string | null };
  /** What the app has in flight on other Versions, by its Durable function. Empty for the live one. */
  executions: AppInFlight[];
  /**
   * Its tools that agents have now and lose as it goes live, for they came to do more than was approved: they have them
   * again once that is.
   */
  endsForAgents: string[];
  /** The webhooks outside services may call once it goes live, and can't on the live one. Empty for the live one. */
  opens: WebhookReach[];
  /** The schedules that start once it goes live, or fire at other times. Empty for the live one. */
  starts: AppScheduleStart[];
  /** The Listeners whose copies end and start again as it goes live, or end for good, or start. Empty for the live one. */
  listeners: AppListenerMove[];
  /** What in it a person has to approve before it can go live. Its live Version waits for nothing. */
  waitsFor: WaitsForPiece[];
  /** The app's open request that asks for all of that, for whoever makes Versions live. It may name another Version. */
  request: string | null;
  /** Whether the reader may have it asked for: it was live, and a host or an account of it was taken back since. */
  mayAsk: boolean;
  /** Whether the reader may open its page as a test: they may have the app changed, and people don't use it already. */
  tries: boolean;
  /** Whether its build is still kept. If not, it is built again as it goes live. */
  built: boolean;
  /** What agents are told of the app: this line of it, its tools and its App skills. */
  description: string;
  tools: AppVersionTool[];
  skills: { name: string; description: string }[];
  /** The npm packages it asks for by name, as its lockfile has them, and how many come with those. */
  packages: { name: string; version: string }[];
  packagesMore: number;
  /** Its source, and the files the one it is compared with has and it hasn't. */
  files: AppVersionFile[];
}

/** One Version, read against another: the live one, or `against`. */
export async function appVersionPage(
  deps: Pick<AppVersionDeps, "db" | "blobs">,
  asking: Asking,
  number: number,
  against?: number,
): Promise<AppVersionPage> {
  const { db } = deps;
  const found = await readable(db, asking);
  const { app } = found;
  const [live, version, approved] = await Promise.all([
    liveOf(db, app),
    numbered(db, app, eq(workspaceAppVersions.number, number)),
    approvedReach(db, app.id),
  ]);
  if (!version) throw noVersion(number);
  const other = against === undefined ? live : await numbered(db, app, eq(workspaceAppVersions.number, against));
  if (against !== undefined && !other) throw noVersion(against);
  const base = other?.id === version.id ? null : other;
  const waits = version.id === live?.id ? [] : waitsFor(version.declaration, approved);
  const [files, before, built, [line], between, ends, asked, inFlight, starts, moves] = await Promise.all([
    sourceHashes(db, version.id),
    base ? sourceHashes(db, base.id) : [],
    isBuilt(db, version),
    linesOf(db, [version], live, approved),
    base ? messagesBetween(db, app.id, changeOf(base), changeOf(version)) : { messages: [], more: 0 },
    live && live.id !== version.id ? endedOffers(db, app, version.declaration) : [],
    found.manages && waits.length > 0 ? requestOf(db, version) : null,
    version.id === live?.id ? [] : executionsElsewhere(db, app, version),
    version.id === live?.id ? [] : schedulesToStart(db, version),
    version.id === live?.id ? [] : listenersToMove(db, version),
  ]);
  const changed = base ? fileChanges(before, files) : new Map<string, AppFileChangeKind>();
  const removed = before.filter(({ path }) => changed.get(path) === "removed");
  const { declaration } = version;
  return {
    ...headOf(found, live),
    version: line as AppVersionLine,
    against: base?.number ?? null,
    older: { against: base !== null && isAfter(base, version), live: live !== null && isAfter(live, version) },
    changes: base ? versionChanges(comparedOf(base, before), comparedOf(version, files)) : [],
    between: between.messages,
    betweenMore: between.more,
    tables: await tablesOf(db, app, files),
    executions: inFlight,
    endsForAgents: ends.filter((name) => declaration.tools.some((tool) => tool.agents && appToolName(tool) === name)),
    opens: declaredWebhooks(declaration).filter(
      ({ webhook }) => version.id !== live?.id && !(live && webhookOf(live.declaration, webhook)),
    ),
    starts,
    listeners: moves,
    waitsFor: waits,
    request: asked?.id ?? null,
    mayAsk:
      found.manages &&
      !asked &&
      (version.liveAt !== null || version.rebuiltOf !== null) &&
      waits.length > 0 &&
      notAskable(waits).length === 0,
    tries:
      found.level === "edit" &&
      version.id !== live?.id &&
      version.madeWith.kit !== null &&
      !app.archivedAt &&
      !isRowHeld(app),
    built,
    description: declaration.description,
    tools: declaration.tools.map((tool) => {
      const [name, does] = [appToolName(tool), appToolKind(tool, declaration)];
      return {
        name,
        title: tool.title ?? name,
        description: tool.description,
        does,
        asks: appToolChoice(tool, does, "app"),
        agents: tool.agents,
      };
    }),
    skills: declaration.skills,
    ...(await packagesOf(deps, version)),
    files: [
      ...files.map(({ path, size }) => ({ path, size, change: changed.get(path) ?? null })),
      ...removed.map(({ path, size }) => ({ path, size, change: "removed" as const })),
    ].sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
}

/** How many of the Versions between two are told by their words. */
const BETWEEN = 10;
async function messagesBetween(db: Executor, appId: string, one: number, other: number) {
  // The older of the two is what people had, or will have again: it brings nothing itself. Nor does a rebuild, which is
  // no change.
  const range = and(
    eq(workspaceAppVersions.appId, appId),
    gt(workspaceAppVersions.number, Math.min(one, other)),
    lte(workspaceAppVersions.number, Math.max(one, other)),
    isNull(workspaceAppVersions.rebuiltOf),
  );
  const rows = await db
    .select({
      number: workspaceAppVersions.number,
      message: workspaceAppVersions.message,
      all: sql<number>`(count(*) over ())::int`,
    })
    .from(workspaceAppVersions)
    .where(range)
    .orderBy(desc(workspaceAppVersions.number))
    .limit(BETWEEN);
  return { messages: rows.map(({ all: _, ...row }) => row), more: (rows[0]?.all ?? 0) - rows.length };
}

async function tablesOf(
  db: Database,
  { id, orgId }: Pick<AppRow, "id" | "orgId">,
  files: readonly { path: string; sha256: string }[],
): Promise<AppVersionPage["tables"]> {
  const { versionId } = await settleShape(db, { id, orgId });
  const { pending, later, problems } = pendingMigrations(
    files.flatMap(({ path, sha256 }) => (path.startsWith(FOLDER) ? [{ file: path, sha256 }] : [])),
    await appliedMigrations(db, orgId, versionId),
    { older: true },
  );
  return { runs: pending.map(({ file }) => file), stays: later, problem: problems[0]?.file ?? null };
}

/** The packages a source names, at the versions its lockfile holds them. */
async function packagesOf(deps: Pick<AppVersionDeps, "db" | "blobs">, version: AppVersion) {
  const [lockfile] = await storedAppFiles(deps.db, version, "source", "bun.lock");
  const isThere = lockfile?.path === "bun.lock";
  return packagesIn(isThere ? await readAppFile(deps, version.orgId, lockfile) : null);
}
/** The same of a lockfile as a build gave it: the packages by name, and how many more those bring. */
export function packagesIn(lockfile: Uint8Array | null): {
  packages: { name: string; version: string }[];
  packagesMore: number;
} {
  const text = lockfile && readableText(lockfile);
  if (!text) return { packages: [], packagesMore: 0 };
  const lock = Bun.JSONC.parse(text) as BunLock;
  const { dependencies = {}, devDependencies = {} } = lock?.workspaces?.[""] ?? {};
  const all = lock?.packages ?? {};
  const packages = Object.keys({ ...dependencies, ...devDependencies })
    .sort()
    .flatMap((name) => {
      const at = String(all[name]?.[0] ?? "");
      // Its entry is `<name>@<version>`, and a name may start with an @.
      return at ? [{ name, version: at.slice(at.lastIndexOf("@") + 1) }] : [];
    });
  return { packages, packagesMore: Object.keys(all).length - packages.length };
}
interface BunLock {
  workspaces?: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
  packages?: Record<string, [string, ...unknown[]]>;
}

/** One side of a file. `text` null: it isn't text. */
export interface AppFileSide {
  version: number;
  size: number;
  text: string | null;
  /** The text goes on: only its first `APP_FILE_SHOWN_CHARS` are here. */
  cut: boolean;
}
export interface AppVersionFilePage {
  app: AppVersionsHead["app"];
  path: string;
  /** Null: the Version hasn't this file, and the other one has. */
  now: AppFileSide | null;
  /** The number of the Version it is read against, and the file there. */
  against: number | null;
  before: AppFileSide | null;
}

/** One file of a Version's source, with how it stands in the one it is read against. */
export async function appVersionFile(
  deps: Pick<AppVersionDeps, "db" | "blobs">,
  asking: Asking,
  number: number,
  { path, against }: { path: string; against?: number },
): Promise<AppVersionFilePage> {
  const { db } = deps;
  const { app, draft } = await readable(db, asking);
  const [version, other] = await Promise.all([
    numbered(db, app, eq(workspaceAppVersions.number, number)),
    against === undefined ? liveOf(db, app) : numbered(db, app, eq(workspaceAppVersions.number, against)),
  ]);
  if (!version) throw noVersion(number);
  if (against !== undefined && !other) throw noVersion(against);
  const base = other?.id === version.id ? null : other;
  const side = async (of: AppVersion): Promise<AppFileSide | null> => {
    // By its whole path: a folder's name starts its files' paths, and so may a file's.
    const file = (await storedAppFiles(db, of, "source", path)).find((one) => one.path === path);
    if (!file) return null;
    const text = readableText(await readAppFile(deps, app.orgId, file));
    const cut = text !== null && text.length > APP_FILE_SHOWN_CHARS;
    return { version: of.number, size: file.size, text: cut ? text.slice(0, APP_FILE_SHOWN_CHARS) : text, cut };
  };
  const [now, before] = await Promise.all([side(version), base ? side(base) : null]);
  if (!now && !before) throw new NotFoundError(`Version ${number} has no file ${path}`, "workspace_app.no_file");
  const { id, handle, name } = app;
  return { app: { id, handle, name, draft }, path, now, against: base?.number ?? null, before };
}
