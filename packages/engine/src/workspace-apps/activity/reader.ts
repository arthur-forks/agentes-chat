/**
 * Who reads what of an app's activity (ADR 0405 §10). Its owner reads everything, and so does whoever manages the
 * workspace's apps and is in its audience. Outside the audience they read the facts: whatever the app's code wrote but the
 * names of its functions and Steps is left out here, before it leaves the server.
 */
import { type Database, eq, type schema } from "@agenteschat/db";
import { ForbiddenError, NotFoundError } from "../../errors";
import { can, requireActiveMembership } from "../../organizations";
import { enqueueAppChanged } from "../database/changes";
import { workspaceApps } from "../executions/state";
import { answersForPrivate } from "../places/held";
import { audiencePiece, auditReach, openTo } from "../reach";
import { type Asking, appArchived, managedApp, type ReachDeps, reachChanged } from "../requests";
import { type AppLevel, appLevelSql, appNamed, managesApp } from "../seen";
import { appHeld, assertAppCanWork, isRowHeld } from "../standing";

type App = Awaited<ReturnType<typeof managedApp>>;

const noApp = () => new NotFoundError("This workspace has no such app", "workspace_app.not_found");
export const notManager = () =>
  new ForbiddenError("Your roles don't let you manage Workspace apps", "workspace_app.not_manager");

/** Whether whoever looks after an app reads what its code wrote too: at the level they have, of its audience. */
export const readsAllOf = (who: { manages: boolean; level: AppLevel | null }) => who.manages && who.level !== null;

export interface ActivityReader {
  app: App;
  /** False: the facts alone. */
  readsAll: boolean;
  /** Whether they manage the workspace's apps. */
  manages: boolean;
}

/** Throws what an app that isn't there answers, for whoever doesn't look after it: the edit level alone reads none of it. */
export async function activityReader(db: Database, asking: Asking): Promise<ActivityReader> {
  if (asking.asBuilder) return builderReader(db, asking);
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const app = await managedApp(db, asking, membership);
  const [found] = await db
    .select({ level: appLevelSql(asking.userId) })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  const level = (found?.level ?? null) as AppLevel | null;
  // `managedApp` lets in nobody else.
  return { app, readsAll: readsAllOf({ manages: true, level }), manages: can(membership, "manage_apps") };
}

/**
 * An agent reads for whoever it builds the app for (ADR 0412 §7): its owner, or somebody with the edit level, who doesn't
 * open the activity themselves. Whoever manages the workspace's apps alone reads through no agent.
 */
async function builderReader(db: Database, asking: Asking): Promise<ActivityReader> {
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const [found] = await db
    .select({ app: workspaceApps, level: appLevelSql(asking.userId) })
    .from(workspaceApps)
    .where(appNamed(asking.orgId, asking.app));
  if (found?.level !== "edit") throw noApp();
  if (isRowHeld(found.app)) throw appHeld();
  return { app: found.app, readsAll: true, manages: can(membership, "manage_apps") };
}

/**
 * Who reads what a test did (ADR 0412 §7, §10): whoever may try its app's Versions, all of it, and otherwise whoever reads
 * the app's own activity, as much as they read there. While the operator holds the app, only whoever looks after it, as of
 * its source (`publish.ts`).
 */
export async function testReader(db: Database, asking: Asking): Promise<ActivityReader> {
  if (asking.asBuilder) return builderReader(db, asking);
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const [found] = await db
    .select({ app: workspaceApps, level: appLevelSql(asking.userId) })
    .from(workspaceApps)
    .where(appNamed(asking.orgId, asking.app));
  if (found?.level !== "edit") return activityReader(db, asking);
  if (isRowHeld(found.app) && !managesApp(membership, asking.userId, found.app.ownerUserId)) throw appHeld();
  return { app: found.app, readsAll: true, manages: can(membership, "manage_apps") };
}

/**
 * The platform's words for why something failed, from the code it failed with. `threw`: the app's code did. `refused`: it
 * said no in its own words. `ended`: its process ended under it.
 */
export const APP_FAILURE_CAUSES = [
  "threw",
  "refused",
  "outside_call",
  "account",
  "not_allowed",
  "database",
  "limit",
  "timed_out",
  "ended",
  "platform",
] as const;
export type AppFailureCause = (typeof APP_FAILURE_CAUSES)[number];
const CAUSES: Record<string, AppFailureCause> = {
  failed: "threw",
  app_error: "refused",
  invalid_input: "threw",
  timed_out: "timed_out",
  unreachable: "ended",
  visit_expired: "ended",
  redirected: "outside_call",
  handshake_failed: "outside_call",
  navigation_stalled: "outside_call",
  element_not_found: "outside_call",
  no_browser: "outside_call",
  needs_reconnect: "account",
  no_connection: "account",
  host_not_approved: "not_allowed",
  insecure_address: "not_allowed",
  field_masked: "not_allowed",
  not_bound: "not_allowed",
  needs_approval: "not_allowed",
  read_only: "not_allowed",
  sql_refused: "database",
  sql_error: "database",
  ambiguous_columns: "database",
  answer_too_large: "limit",
  message_too_large: "limit",
  store_full: "limit",
  limit_reached: "limit",
  rate_limited: "limit",
  too_many_sockets: "limit",
};
/** How a `fetch` that nothing came back to reads in the log of what threw. */
export const NO_ANSWER = /^\s*(?:Uncaught )?TypeError: fetch failed/;

export interface AppFailureShown {
  cause: AppFailureCause;
  /** What it failed with, the app's own words among it. Null: for the reader to be let in first. */
  error: schema.WorkspaceAppStepError | null;
}
export function causeOf({ code, reason, message }: schema.WorkspaceAppStepError): AppFailureCause {
  if (code === "failed" && NO_ANSWER.test(message ?? "")) return "outside_call";
  if (code === "unreachable" && reason === "database") return "database";
  return Object.hasOwn(CAUSES, code) ? (CAUSES[code] as AppFailureCause) : "platform";
}
export function failureShown(error: schema.WorkspaceAppStepError, readsAll: boolean): AppFailureShown {
  return { cause: causeOf(error), error: readsAll ? error : null };
}

/** A command of a Visit. `target` null: it had none, or it is for the reader to be let in first. */
export interface AppVisitLine {
  at: string;
  ms: number;
  verb: string;
  target: string | null;
  error: string | null;
}
export const visitsShown = (visits: readonly schema.WorkspaceAppVisitLine[], readsAll: boolean): AppVisitLine[] =>
  visits.map(({ at, ms, verb, target = null, error = null }) => ({
    ...{ at, ms, verb, error },
    target: readsAll ? target : null,
  }));

/**
 * Opens an app to the person who asks, who manages the workspace's apps and isn't in its audience: from then on they read
 * all of its activity. It is their own approval, as it would be of anyone's request, and an audit entry.
 */
export async function joinAppAudience(deps: ReachDeps, asking: Asking): Promise<void> {
  const { orgId, userId } = asking;
  await deps.db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, userId, orgId);
    const app = await managedApp(tx, asking, membership, true);
    if (!can(membership, "manage_apps")) throw notManager();
    if (app.archivedAt) throw appArchived();
    await assertAppCanWork(tx, app);
    const who = { type: "person", id: userId } as const;
    const [found] = await tx
      .select({ level: appLevelSql(userId) })
      .from(workspaceApps)
      .where(eq(workspaceApps.id, app.id));
    if (found?.level) return;
    // Whoever lets themselves in where private channels are read is a member of them: they see nothing new there.
    await answersForPrivate(tx, app, userId, true);
    await openTo(tx, app, who, "use", userId);
    await auditReach(tx, app, "approved", audiencePiece(who, "use"), { userId });
    await enqueueAppChanged(tx, app);
  });
  await reachChanged(deps, orgId, asking.app);
}
