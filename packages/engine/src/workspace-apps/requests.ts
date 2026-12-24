/**
 * How an app's Reach is asked, approved and taken back (ADR 0401 §3 to §5). A request lists each widening as a piece and
 * names one Version, and one stands open for an app at a time: what asks for something else takes its place. Whoever holds
 * `manage_apps` decides it, piece by piece. Narrowing is never asked.
 */
import { APP_AUDIENCE, APP_REACH_WHY_CHARS, type PubSub } from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  type Executor,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  ne,
  schema,
  sql,
} from "@agenteschat/db";
import { UUID } from "../authority";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { publishListChanged } from "../events";
import { adminsOf } from "../notification-producers";
import { notificationSnippet, notify, resolveNotifications } from "../notifications";
import { can, getMembership, type Membership, requireActiveMembership } from "../organizations";
import { parseSkillMarkdown } from "../skills";
import { areAppsOn } from "../tools/scopes";
import { enqueueAppChanged } from "./database/changes";
import { type AppToolApproval, forgetAppGrants, offeredTools } from "./offers";
import { publishVersion } from "./publish";
import {
  approvePiece,
  audiencePiece,
  audienceRow,
  auditReach,
  isThere,
  type ReachActor,
  type ReachPiece,
  type ReachPieceView,
  type ReachSubject,
  subjectId,
  subjectOf,
  toolPieces,
  viewPiece,
} from "./reach";
import { type AppLevel, appNamed, managesApp } from "./seen";
import { type AppVersion, type AppVersionDeps, appVersionFiles, versionOf, waitsFor } from "./versions";

const { notifications, users, workspaceAppAudience, workspaceAppRequests, workspaceApps, workspaceAppVersions } =
  schema;

export type ReachRequestStatus = schema.WorkspaceAppRequestStatus;
type RequestRow = typeof workspaceAppRequests.$inferSelect;
type App = typeof workspaceApps.$inferSelect;

export interface ReachDeps {
  db: Database;
  pubsub?: PubSub;
}

export interface Asking {
  orgId: string;
  userId: string;
  /** Its handle or its id. */
  app: string;
}

const noApp = () => new NotFoundError("This workspace has no such app", "workspace_app.not_found");
const LEVELS: Record<AppLevel, number> = { use: 0, edit: 1 };
const widens = (to: AppLevel | null, has: AppLevel | undefined) => to !== null && (!has || LEVELS[to] > LEVELS[has]);
/** Something is asked of an app that was put away (ADR 0401 §7). */
export const appArchived = () =>
  new ConflictError(
    "The app is archived: its owner, or someone who manages the workspace's apps, restores it first.",
    "workspace_app.archived",
  );

/** Who reads or changes a request. */
interface Viewer {
  membership: Membership;
  userId: string;
}

/** An app for its owner or whoever manages the workspace's apps. Anyone else gets the answer of one that isn't there. */
export async function managedApp(db: Executor, { orgId, userId, app }: Asking, membership: Membership, lock = false) {
  const query = db.select().from(workspaceApps).where(appNamed(orgId, app));
  const [found] = areAppsOn() ? await (lock ? query.for("update") : query) : [];
  if (!found || !managesApp(membership, userId, found.ownerUserId)) throw noApp();
  return found;
}

/** The Version a request made now is for: the live one, or the newest while none is. */
async function versionToAsk(db: Executor, app: App): Promise<AppVersion | null> {
  const [row] = await db
    .select()
    .from(workspaceAppVersions)
    .where(
      and(
        eq(workspaceAppVersions.appId, app.id),
        app.liveVersionId ? eq(workspaceAppVersions.id, app.liveVersionId) : undefined,
      ),
    )
    .orderBy(desc(workspaceAppVersions.number))
    .limit(1);
  return row ? versionOf(row) : null;
}

const openRequest = async (db: Executor, appId: string): Promise<RequestRow | undefined> =>
  (
    await db
      .select()
      .from(workspaceAppRequests)
      .where(and(eq(workspaceAppRequests.appId, appId), eq(workspaceAppRequests.status, "pending")))
  )[0];
const piecesOf = (request: RequestRow | undefined) => (request?.pieces ?? []) as ReachPiece[];

/** An app's audience as it was approved, everyone first and the roles before the people. */
const audienceOf = (db: Executor, appId: string) =>
  db
    .select()
    .from(workspaceAppAudience)
    .where(eq(workspaceAppAudience.appId, appId))
    .orderBy(
      sql`${workspaceAppAudience.userId} is not null`,
      sql`${workspaceAppAudience.roleId} is not null`,
      workspaceAppAudience.approvedAt,
      workspaceAppAudience.id,
    );

/**
 * Leaves the app with one open request for these pieces, or with none where there are none, in a transaction that holds
 * the app's row. One for the same pieces stays as it is, for the Version it names: a newer one doesn't replace that (ADR
 * 0403 §6).
 */
async function askFor(
  tx: Executor,
  app: App,
  versionId: string,
  open: RequestRow | undefined,
  pieces: readonly ReachPiece[],
  { by, why, send }: { by: ReachActor; why?: string; send: boolean },
): Promise<void> {
  const same = (one: readonly ReachPiece[]) => JSON.stringify(one.map((piece) => Object.entries(piece).sort()).sort());
  if (open && same(piecesOf(open)) === same(pieces)) {
    if (send && !open.sentAt)
      await tx.update(workspaceAppRequests).set({ sentAt: new Date() }).where(eq(workspaceAppRequests.id, open.id));
    return;
  }
  const end = (set: Partial<RequestRow>) =>
    open && tx.update(workspaceAppRequests).set(set).where(eq(workspaceAppRequests.id, open.id));
  if (pieces.length === 0) return void (await end({ status: "withdrawn", decidedAt: new Date() }));
  await end({ status: "superseded", decidedAt: new Date() });
  const [made] = await tx
    .insert(workspaceAppRequests)
    .values({
      orgId: app.orgId,
      appId: app.id,
      versionId,
      pieces: [...pieces],
      why: why || (open?.why ?? null),
      userId: by.userId,
      agentId: by.agentId ?? null,
      // Whoever has the one before in their inbox has this one in its place.
      sentAt: send || open?.sentAt ? new Date() : null,
    })
    .returning({ id: workspaceAppRequests.id });
  await end({ supersededBy: made?.id });
  const asked = new Set(piecesOf(open).map((piece) => JSON.stringify(piece)));
  for (const piece of pieces)
    if (!asked.has(JSON.stringify(piece))) await auditReach(tx, app, "requested", piece, by, { why: why || undefined });
}

/** What someone manages of an app's audience: a level for each subject, or none (`null`). */
export interface AudienceChange {
  who: ReachSubject;
  level: AppLevel | null;
}

/**
 * Changes who an app is open to. What narrows is done at once, and what widens is asked in the app's request, beside what
 * it asks already. `tools`: whether that asks for the tools agents aren't offered too. For the app's owner and whoever
 * manages the workspace's apps. `send`: to the inbox of those who decide.
 */
export async function changeAppAccess(
  deps: ReachDeps,
  asking: Asking,
  change: {
    changes: readonly AudienceChange[];
    tools?: boolean;
    why?: string;
    agentId?: string | null;
    /** Left out: unless whoever asks decides it themselves. */
    send?: boolean;
  },
): Promise<WorkspaceAppAccess> {
  const { orgId, userId } = asking;
  const by = { userId, agentId: change.agentId };
  await deps.db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, userId, orgId);
    const app = await managedApp(tx, asking, membership, true);
    const open = await openRequest(tx, app.id);
    const pieces = new Map(piecesOf(open).map((piece) => [piece.id, piece]));
    const now = new Map((await audienceOf(tx, app.id)).map((row) => [subjectId(subjectOf(row)), row.level]));
    // Archived, nobody uses it: what narrows is still done, and nothing more is asked until it is restored.
    if (
      app.archivedAt &&
      (change.tools || change.changes.some(({ who, level }) => widens(level, now.get(subjectId(who)))))
    )
      throw appArchived();
    let narrowed = false;
    for (const { who, level } of change.changes) {
      // The owner is never in it: the app is theirs.
      if (who.type === "person" && who.id === app.ownerUserId) continue;
      const id = subjectId(who);
      const has = now.get(id);
      pieces.delete(id);
      if (level && widens(level, has)) {
        if (!(await isThere(tx, orgId, who)))
          throw new ValidationError("The workspace has no such person or role", "workspace_app.no_such_subject");
        pieces.set(id, audiencePiece(who, level, has));
      } else if (has && has !== level) {
        const row = audienceRow(app.id, who);
        if (level) await tx.update(workspaceAppAudience).set({ level }).where(row);
        else {
          await tx.delete(workspaceAppAudience).where(row);
          now.delete(id);
        }
        narrowed = true;
        await auditReach(tx, app, "taken_back", audiencePiece(who, has), by, level ? { keeps: level } : {});
      }
    }
    if (narrowed) await enqueueAppChanged(tx, app);
    const asked = [...pieces.values()].filter(({ kind }) => kind === "audience");
    const audience = new Set([...now.keys(), ...asked.map(({ id }) => id)]);
    if (audience.size > APP_AUDIENCE)
      throw new ValidationError(
        `An app is open to at most ${APP_AUDIENCE} people and roles by name: a role holds as many people as you like`,
        "workspace_app.audience_full",
        { max: APP_AUDIENCE },
      );
    const version = await versionToAsk(tx, app);
    if (change.tools !== undefined) {
      for (const [id, { kind }] of pieces) if (kind === "tool") pieces.delete(id);
      if (change.tools && version) {
        const offered = await offeredTools(tx, app.id);
        for (const piece of toolPieces(version.declaration, (tool) => !offered.has(tool))) pieces.set(piece.id, piece);
      }
    }
    if (!version) {
      if (pieces.size === 0) return;
      throw new ConflictError("The app has no Version yet: there is nothing to open", "workspace_app.no_version");
    }
    const send = change.send ?? !can(membership, "manage_apps");
    const why = change.why?.replace(/\s+/g, " ").trim().slice(0, APP_REACH_WHY_CHARS);
    await askFor(tx, app, version.id, open, [...pieces.values()], { by, why, send });
  });
  await reachChanged(deps, orgId, asking.app);
  return appAccess(deps.db, asking);
}

/**
 * A Version went live: its app's open request asks for what of its tools that Version has, and one is made where the app
 * offers agents tools and this Version brings one more, or one that came to do more (ADR 0409 §2). In the transaction that
 * made it live, after `settleAppOffers`. `before`: the Version that was live, and what was offered then. Its builder's
 * card asks for it, unless whoever had it built may neither decide nor send it: then it goes to those who decide.
 */
export async function askForNewTools(
  tx: Executor,
  app: App,
  version: { id: string; declaration: AppVersion["declaration"]; by: ReachActor },
  before: { declaration: AppVersion["declaration"] | null; offered: ReadonlySet<string> },
): Promise<void> {
  const open = await openRequest(tx, app.id);
  if (!open && (before.offered.size === 0 || !before.declaration)) return;
  const had = new Set(before.declaration ? toolPieces(before.declaration, () => true).map(({ tool }) => tool) : []);
  const offered = await offeredTools(tx, app.id);
  const wasAsked = new Set(piecesOf(open).map(({ id }) => id));
  const asksForTools = piecesOf(open).some(({ kind }) => kind === "tool");
  const isNew = (tool: string) =>
    before.declaration !== null &&
    (before.offered.has(tool) || ((before.offered.size > 0 || asksForTools) && !had.has(tool)));
  const tools = toolPieces(version.declaration, (tool) => !offered.has(tool)).filter(
    ({ id, tool }) => wasAsked.has(id) || isNew(tool),
  );
  const rest = piecesOf(open).filter(({ kind }) => kind !== "tool");
  const builder = version.by.userId && (await getMembership(tx, version.by.userId, app.orgId));
  const onCard = Boolean(builder) && managesApp(builder as Membership, version.by.userId as string, app.ownerUserId);
  await askFor(tx, app, version.id, open, [...rest, ...tools], {
    by: open ? { userId: open.userId, agentId: open.agentId } : version.by,
    send: !onCard && tools.some(({ id }) => !wasAsked.has(id)),
  });
}

/** A piece was approved by another way than the app's open request: it asks for the rest. */
export async function dropAsked(tx: Executor, appId: string, piece: string): Promise<void> {
  const open = await openRequest(tx, appId);
  const rest = piecesOf(open).filter(({ id }) => id !== piece);
  if (!open || rest.length === open.pieces.length) return;
  await tx
    .update(workspaceAppRequests)
    .set(rest.length > 0 ? { pieces: rest } : { status: "withdrawn", decidedAt: new Date() })
    .where(eq(workspaceAppRequests.id, open.id));
}

/* What a person reads of it. */

export interface ReachRequest {
  id: string;
  status: ReachRequestStatus;
  app: { id: string; handle: string; name: string };
  /** The number of the Version it is for. */
  version: number;
  /** The app's newest Version, where that is a later one: approving is still about the one named. */
  newer: number | null;
  /** The live Version, where that is a later one: what is approved opens it, and `pieces` and `skills` tell of it. */
  opens: number | null;
  why: string | null;
  askedBy: ReachActor;
  createdAt: Date;
  /** Whether it is in the inbox of those who manage the workspace's apps. */
  sent: boolean;
  pieces: ReachPieceView[];
  /** The App skills that come with the app's tools. */
  skills: { name: string; description: string }[];
  /** Whether the reader decides it, or sends it to who does. */
  decides: boolean;
  /** Who decides, where it is one person: "Ask Ada". */
  decider: { id: string; name: string } | null;
  decidedBy: { id: string; name: string } | null;
  decidedAt: Date | null;
  /** The ids of the pieces that were approved. */
  approved: string[];
  /** What took its place: the request that is asked now, or was last. */
  next: { id: string; version: number } | null;
}

/**
 * The Version a request names, and the one that approving it opens: a later one that went live since asks for the same,
 * and what it tells agents may be something else.
 */
async function versionsOf(db: Executor, row: RequestRow, app: App) {
  const ids = [row.versionId, ...(app.liveVersionId ? [app.liveVersionId] : [])];
  const found = await db.select().from(workspaceAppVersions).where(inArray(workspaceAppVersions.id, ids));
  const [of, live] = ids.map((id) => found.find((one) => one.id === id));
  // Its row goes with its app's: there is one.
  const named = versionOf(of as typeof workspaceAppVersions.$inferSelect);
  const opens = row.status === "pending" && live && live.number > named.number ? versionOf(live) : named;
  return { named, opens };
}

async function requestView(db: Database, row: RequestRow, app: App, viewer: Viewer): Promise<ReachRequest> {
  const { named, opens } = await versionsOf(db, row, app);
  const [{ number }, { declaration }] = [named, opens];
  const pieces = piecesOf(row).flatMap((piece) => viewPiece(piece, declaration) ?? []);
  const holders = row.status === "pending" ? await adminsOf({ db }, app.orgId, "manage_apps") : [];
  const [decider, decidedBy, newest] = await Promise.all([
    holders.length === 1 ? personOf(db, holders[0] as string) : null,
    row.decidedByUserId ? personOf(db, row.decidedByUserId) : null,
    db
      .select({ number: workspaceAppVersions.number })
      .from(workspaceAppVersions)
      // One that its builder still tries is nobody else's to read yet.
      .where(and(eq(workspaceAppVersions.appId, app.id), eq(workspaceAppVersions.held, false)))
      .orderBy(desc(workspaceAppVersions.number))
      .limit(1),
  ]);
  const newer = newest[0]?.number ?? number;
  return {
    id: row.id,
    status: row.status,
    app: { id: app.id, handle: app.handle, name: app.name },
    version: number,
    newer: newer > number ? newer : null,
    opens: opens.number > number ? opens.number : null,
    why: row.why,
    askedBy: { userId: row.userId, agentId: row.agentId },
    createdAt: row.createdAt,
    sent: row.sentAt !== null,
    pieces,
    skills: pieces.some(({ kind }) => kind === "tool") ? declaration.skills : [],
    decides: can(viewer.membership, "manage_apps"),
    decider,
    decidedBy,
    decidedAt: row.decidedAt,
    approved: row.approved ?? [],
    next: row.status === "superseded" ? await lastOf(db, row) : null,
  };
}

async function personOf(db: Executor, id: string) {
  const [found] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, id));
  return found ?? null;
}

/** The request at the end of what took this one's place. */
async function lastOf(db: Database, row: RequestRow): Promise<ReachRequest["next"]> {
  const [last] = await db
    .select({ id: workspaceAppRequests.id, version: workspaceAppVersions.number })
    .from(workspaceAppRequests)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceAppRequests.versionId))
    .where(and(eq(workspaceAppRequests.appId, row.appId), ne(workspaceAppRequests.id, row.id)))
    .orderBy(desc(workspaceAppRequests.createdAt), desc(workspaceAppRequests.id))
    .limit(1);
  return last ?? null;
}

const noRequest = () => new NotFoundError("There is no such request", "workspace_app.no_request");

/** A request with its app, for the app's owner and whoever manages the workspace's apps. */
async function requestFor(db: Executor, orgId: string, id: string, viewer: Viewer) {
  const [found] =
    areAppsOn() && UUID.test(id)
      ? await db
          .select({ row: workspaceAppRequests, app: workspaceApps })
          .from(workspaceAppRequests)
          .innerJoin(workspaceApps, eq(workspaceApps.id, workspaceAppRequests.appId))
          .where(and(eq(workspaceAppRequests.id, id), eq(workspaceAppRequests.orgId, orgId)))
      : [];
  if (!found || !managesApp(viewer.membership, viewer.userId, found.app.ownerUserId)) throw noRequest();
  return found;
}

interface AskingRequest {
  orgId: string;
  userId: string;
  /** The request's id. */
  request: string;
}

export async function reachRequest(db: Database, { orgId, userId, request }: AskingRequest): Promise<ReachRequest> {
  const viewer = { membership: await requireActiveMembership(db, userId, orgId), userId };
  const { row, app } = await requestFor(db, orgId, request, viewer);
  return requestView(db, row, app, viewer);
}

/** What an App skill that comes with a request's tools says to agents, in full. */
export async function requestedSkill(
  deps: Pick<AppVersionDeps, "db" | "blobs">,
  { orgId, userId, request }: AskingRequest,
  name: string,
): Promise<{ name: string; description: string; text: string }> {
  const viewer = { membership: await requireActiveMembership(deps.db, userId, orgId), userId };
  const { row, app } = await requestFor(deps.db, orgId, request, viewer);
  const { opens } = await versionsOf(deps.db, row, app);
  const skill = opens.declaration.skills.find((one) => one.name === name);
  const [file] = skill ? await appVersionFiles(deps, opens, "source", `skills/${skill.name}/SKILL.md`) : [];
  if (!skill || !file) throw new NotFoundError("The app has no such skill", "workspace_app.no_skill");
  return { ...skill, text: parseSkillMarkdown(new TextDecoder().decode(file.data)).body };
}

/** Who may use an app, and what is asked of it, as whoever manages it reads them. */
export interface WorkspaceAppAccess {
  app: { id: string; handle: string; name: string; draft: boolean };
  owner: { id: string; name: string } | null;
  /** Whether the reader decides what is asked. Its owner asks, and takes back. */
  decides: boolean;
  decider: ReachRequest["decider"];
  audience: { who: ReachSubject; level: AppLevel; approvedAt: Date }[];
  /** How many of its tools agents could be given, and how many are offered to them. */
  tools: { count: number; offered: number };
  request: ReachRequest | null;
}

export async function appAccess(db: Database, asking: Asking): Promise<WorkspaceAppAccess> {
  const viewer = { membership: await requireActiveMembership(db, asking.userId, asking.orgId), userId: asking.userId };
  const app = await managedApp(db, asking, viewer.membership);
  const [owner, audience, version, offered, open, holders] = await Promise.all([
    app.ownerUserId ? personOf(db, app.ownerUserId) : null,
    audienceOf(db, app.id),
    versionToAsk(db, app),
    offeredTools(db, app.id),
    openRequest(db, app.id),
    adminsOf({ db }, app.orgId, "manage_apps"),
  ]);
  const tools = version ? toolPieces(version.declaration, () => true) : [];
  return {
    app: { id: app.id, handle: app.handle, name: app.name, draft: audience.length === 0 },
    owner,
    decides: can(viewer.membership, "manage_apps"),
    decider: holders.length === 1 ? await personOf(db, holders[0] as string) : null,
    audience: audience.map((row) => ({ who: subjectOf(row), level: row.level, approvedAt: row.approvedAt })),
    tools: { count: tools.length, offered: tools.filter(({ tool }) => offered.has(tool)).length },
    request: open ? await requestView(db, open, app, viewer) : null,
  };
}

/* Deciding. */

/** The request as it is now, for whoever's hand came too late. */
const closed = (status: ReachRequestStatus) =>
  new ConflictError(
    status === "superseded"
      ? "The app asks for something else now: look at the new request."
      : "This request isn't open any more.",
    "workspace_app.request_closed",
    { status },
  );

/** Runs `change` on a request that is open, with its app's row and then its own held. */
async function onOpen(
  deps: ReachDeps,
  { orgId, userId, request }: AskingRequest,
  change: (tx: Executor, row: RequestRow, app: App, membership: Membership) => Promise<void>,
): Promise<ReachRequest> {
  const { app } = await requestFor(deps.db, orgId, request, {
    membership: await requireActiveMembership(deps.db, userId, orgId),
    userId,
  });
  await deps.db.transaction(async (tx) => {
    // The app before its request, as everything takes them. One deleted meanwhile took its request along.
    await tx.select({ id: workspaceApps.id }).from(workspaceApps).where(eq(workspaceApps.id, app.id)).for("update");
    // Read again in turn: whoever waited for it may have lost the key meanwhile.
    const membership = await requireActiveMembership(tx, userId, orgId);
    const found = await requestFor(tx, orgId, request, { membership, userId });
    if (found.row.status !== "pending") throw closed(found.row.status);
    if (found.app.archivedAt) throw appArchived();
    await change(tx, found.row, found.app, membership);
  });
  await reachChanged(deps, orgId, app.id);
  return reachRequest(deps.db, { orgId, userId, request });
}

/** Sends a request to the inbox of whoever manages the workspace's apps: its owner's to do. */
export const sendReachRequest = (deps: ReachDeps, asking: AskingRequest): Promise<ReachRequest> =>
  onOpen(deps, asking, async (tx, row) => {
    await tx
      .update(workspaceAppRequests)
      .set({ sentAt: sql`coalesce(${workspaceAppRequests.sentAt}, now())` })
      .where(eq(workspaceAppRequests.id, row.id));
  });

/** Takes an open request back: nothing is asked any more. */
export const withdrawReachRequest = (deps: ReachDeps, asking: AskingRequest): Promise<ReachRequest> =>
  onOpen(deps, asking, async (tx, row) => {
    await tx
      .update(workspaceAppRequests)
      .set({ status: "withdrawn", decidedAt: new Date() })
      .where(eq(workspaceAppRequests.id, row.id));
  });

/** A piece a person approves, by its id, with what they chose of it. */
export interface ReachApproval {
  id: string;
  approval?: AppToolApproval;
}

/**
 * Decides an open request: each piece named is approved and every other declined, for whoever manages the workspace's
 * apps. None named is "Not now". Two who decide at once: the second reads how it ended (`workspace_app.request_closed`).
 */
export async function decideReachRequest(
  deps: ReachDeps & Pick<AppVersionDeps, "blobs" | "appDatabases" | "appSandbox" | "rateLimiter" | "log">,
  asking: AskingRequest,
  approve: readonly ReachApproval[],
): Promise<ReachRequest> {
  const { userId } = asking;
  const chosen = new Map(approve.map((one) => [one.id, one]));
  let waited: AppVersion | null = null;
  const answer = await onOpen(deps, asking, async (tx, row, app, membership) => {
    if (!can(membership, "manage_apps"))
      throw new ForbiddenError("Your roles don't let you manage Workspace apps", "workspace_app.not_manager");
    const pieces = piecesOf(row);
    if (approve.some(({ id }) => !pieces.some((piece) => piece.id === id)))
      throw new ValidationError("The request asks for no such thing", "workspace_app.no_such_piece");
    const [found] = await tx.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, row.versionId));
    if (!found) throw noRequest();
    const version = versionOf(found);
    const approved: string[] = [];
    for (const piece of pieces) {
      const choice = chosen.get(piece.id);
      if (!choice) {
        await auditReach(tx, app, "declined", piece, { userId });
        continue;
      }
      const { declaration } = version;
      if (!(await approvePiece(tx, piece, { app, declaration, by: userId, choice }))) continue;
      approved.push(piece.id);
      // A tool's own entry says what was chosen of it (`offerTool`).
      if (piece.kind !== "tool") await auditReach(tx, app, "approved", piece, { userId });
    }
    await tx
      .update(workspaceAppRequests)
      .set({
        status: approved.length > 0 ? "approved" : "declined",
        approved,
        decidedByUserId: userId,
        decidedAt: new Date(),
      })
      .where(eq(workspaceAppRequests.id, row.id));
    if (approved.length === 0) return;
    await enqueueAppChanged(tx, app);
    if (!app.liveVersionId) waited = version;
  });
  await notify(deps, {
    orgId: asking.orgId,
    userIds: [answer.askedBy.userId, (await ownerOf(deps.db, answer.app.id)) ?? null],
    kind: "workspace_app_decided",
    groupKey: `app-decided:${answer.id}`,
    actor: { type: "user", id: userId },
    source: { requestId: answer.id, label: answer.app.name },
    latest: { title: answer.app.name, reason: answer.status },
  }).catch(() => []);
  // Nothing was live: the Version it names goes live now, with its App migrations, unless it waits for more. Where that
  // comes to nothing, what was approved stands, and its owner is offered the Version as any other.
  const version = waited as AppVersion | null;
  if (version && !version.held && waitsFor(version.declaration).length === 0)
    await publishVersion(deps, version, { over: null, by: { userId } }).catch((error) =>
      deps.log?.warn("an approved app's Version didn't go live", {
        appId: version.appId,
        // A refusal's words may quote the app's source.
        error: error?.code ?? String(error),
      }),
    );
  return answer;
}

async function ownerOf(db: Executor, appId: string) {
  const [found] = await db
    .select({ id: workspaceApps.ownerUserId })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, appId));
  return found?.id;
}

/* Telling. */

/** An app's requests in the inbox, each its own row. */
const requestGroup = (appId: string, requestId = "") => `app-request:${appId}:${requestId}`;

/** After a change of an app's Reach was kept: the screens read it again, agents' grants too, and the inbox follows. */
async function reachChanged(deps: ReachDeps, orgId: string, app: string): Promise<void> {
  forgetAppGrants(orgId);
  await publishListChanged(deps.pubsub, orgId, "workspace_apps");
  const [found] = await deps.db.select({ id: workspaceApps.id }).from(workspaceApps).where(appNamed(orgId, app));
  if (found) await tellOfRequests(deps, { orgId, appId: found.id });
}

/**
 * Makes the inboxes of those who decide say what an app asks now: its open request where it was sent, and none that is
 * over. Whatever changed the requests has been kept by then, and asking again does nothing more.
 */
export async function tellOfRequests(
  deps: ReachDeps,
  { orgId, appId }: { orgId: string; appId: string },
): Promise<void> {
  const [app] = await deps.db.select().from(workspaceApps).where(eq(workspaceApps.id, appId));
  // An Archived app asks for nothing until it is restored.
  const open = app && !app.archivedAt ? await openRequest(deps.db, appId) : undefined;
  const group = open && requestGroup(appId, open.id);
  const over = await deps.db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, orgId),
        like(notifications.groupKey, `${requestGroup(appId)}%`),
        group ? ne(notifications.groupKey, group) : undefined,
        isNull(notifications.doneAt),
      ),
    );
  await resolveNotifications(deps, orgId, { ids: over.map(({ id }) => id) });
  if (!app || !open?.sentAt || !group) return;
  const holders = await adminsOf(deps, orgId, "manage_apps");
  const told = await deps.db
    .select({ id: notifications.id, userId: notifications.userId, doneAt: notifications.doneAt })
    .from(notifications)
    .where(and(eq(notifications.orgId, orgId), eq(notifications.groupKey, group)));
  const lost = told.filter(({ userId, doneAt }) => doneAt === null && !holders.includes(userId));
  await resolveNotifications(deps, orgId, { ids: lost.map(({ id }) => id) });
  const untold = holders.filter((id) => !told.some(({ userId }) => userId === id));
  await notify(deps, {
    orgId,
    userIds: untold,
    kind: "workspace_app_request",
    groupKey: group,
    waiting: true,
    actor: open.agentId ? { type: "agent", id: open.agentId } : open.userId ? { type: "user", id: open.userId } : null,
    source: { requestId: open.id, label: app.name },
    latest: { title: app.name, ...(open.why ? { text: notificationSnippet(open.why) } : {}) },
  });
}

/** The app is restored: those who decide are told anew of what it asks, for the notice went as it was archived. */
export const forgetTold = (tx: Executor, { id, orgId }: Pick<App, "id" | "orgId">) =>
  tx
    .delete(notifications)
    .where(and(eq(notifications.orgId, orgId), like(notifications.groupKey, `${requestGroup(id)}%`)));

/** Who manages the workspace's apps changed: those who do now have in their inbox what waits, and nobody else has. */
export async function tellWhoDecides(deps: ReachDeps, orgId: string): Promise<void> {
  if (!areAppsOn()) return;
  const open = await deps.db
    .select({ appId: workspaceAppRequests.appId })
    .from(workspaceAppRequests)
    .where(
      and(
        eq(workspaceAppRequests.orgId, orgId),
        eq(workspaceAppRequests.status, "pending"),
        isNotNull(workspaceAppRequests.sentAt),
      ),
    );
  for (const { appId } of open) await tellOfRequests(deps, { orgId, appId });
}

/** The open request a Version came to ask as it went live, for its builder's card. One that stood before is none. */
export async function requestOf(
  db: Executor,
  version: Pick<AppVersion, "id">,
): Promise<{ id: string; sent: boolean } | null> {
  const [found] = await db
    .select({ id: workspaceAppRequests.id, sent: sql<boolean>`${workspaceAppRequests.sentAt} is not null` })
    .from(workspaceAppRequests)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceAppRequests.versionId))
    .where(
      and(
        eq(workspaceAppRequests.versionId, version.id),
        eq(workspaceAppRequests.status, "pending"),
        gte(workspaceAppRequests.createdAt, workspaceAppVersions.createdAt),
      ),
    );
  return found ?? null;
}

export type { AppLevel, ReachPiece, ReachPieceView, ReachSubject };
