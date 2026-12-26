/**
 * What changes a Workspace app's state and its owner (ADR 0401 §7, §9): a person who pauses, resumes, archives or
 * restores it, the platform where an app's code kept being ended or a workspace's apps used the day's computing, and an
 * owner who leaves. Whether an app acts is `standing.ts`' to say, over what is written here.
 */
import { APP_KILLS_IN_A_ROW, type AppKills, type PubSub } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, inArray, isNotNull, schema, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { publishListChanged, publishOrgEvent } from "../events";
import { adminsOf } from "../notification-producers";
import { notify } from "../notifications";
import { getMembership, requireActiveMembership } from "../organizations";
import type { AppAccountChanges } from "./account-changes";
import { waitAnew } from "./account-changes/state";
import { settleOwn } from "./accounts/own";
import { tellOfAccounts } from "./accounts/tell";
import { requireAppRoom } from "./apps";
import type { AppAssignments } from "./assignments";
import { type AppNews, allOfAppChanged, enqueueAppChanged } from "./database/changes";
import type { AppRef } from "./database/records";
import type { AppExecutions } from "./executions";
import { tellOfHalted, tellOfHaltedNow } from "./executions/halted";
import { haltAll } from "./executions/state";
import { lockHandles } from "./handles";
import { clock, haltListeners } from "./listeners/state";
import { settleMade } from "./made/settle";
import type { AppMessages } from "./messages";
import { pausedMessages } from "./messages/halted";
import { settleAppNotices } from "./notices/deliver";
import { forgetAppGrants } from "./offers";
import { feedPaused } from "./operator-feed";
import { trackArchived } from "./product-events";
import { type Asking, appArchived, forgetTold, managedApp, tellOfRequests } from "./requests";
import type { AppSchedules } from "./schedules";
import { schedules, startSchedulesAnew } from "./schedules/state";
import { isAppSql, isDraftSql } from "./seen";
import {
  type AppPlatformPause,
  type AppState,
  assertAppCanWork,
  notePauses,
  RESUME_ENDS,
  stateColumns,
  stateOf,
} from "./standing";
import { resolveOthers, untold } from "./telling";
import { endTests, testsOf } from "./tests/end";
import { tellOfRebuild } from "./upgrades/tell";
import { sweepComputing } from "./usage/computing";
import { settleViews } from "./views/lend";
import type { AppVisits } from "./visits/service";
import type { AppWebhooks } from "./webhooks";
import { haltAllCalls, webhooks } from "./webhooks/state";

const { organizationMembers, workspaceAppAudience, workspaceApps } = schema;

export interface AppStateDeps {
  db: Database;
  pubsub?: PubSub;
}

export const APP_STATE_ACTS = ["pause", "resume", "archive", "restore"] as const;
/** What a person does to an app's state. */
export type AppStateAct = (typeof APP_STATE_ACTS)[number];

/**
 * Pauses, resumes, archives or restores an app, for its owner and whoever manages the workspace's apps, whoever did the
 * act before. One that is so already stays as it is. A resume ends what a person ends: their pause, the one for code
 * that kept being ended, whose count starts over, and the one for an owner who left. Whatever else pauses the app goes
 * on until its own cause is over, as the answer says.
 */
export async function changeAppState(
  deps: AppStateDeps,
  asking: Asking,
  act: AppStateAct,
  by: { agentId?: string | null } = {},
): Promise<AppState & { app: { id: string; handle: string; name: string } }> {
  const { orgId, userId } = asking;
  const { app, changed } = await deps.db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, userId, orgId);
    // Before the app's row, as making one does.
    if (act === "restore") await lockHandles(tx, orgId);
    const app = await managedApp(tx, asking, membership, true);
    // Under a hold people take away and do not add (ADR 0414 §2).
    if (act === "resume" || act === "restore") await assertAppCanWork(tx, app);
    if (app.archivedAt && (act === "pause" || act === "resume")) throw appArchived();
    const set = await whatChanges(tx, app, act, userId);
    if (!set) return { app, changed: false };
    await tx.update(workspaceApps).set(set).where(eq(workspaceApps.id, app.id));
    await recordAudit(tx, {
      orgId,
      actor: by.agentId ? { type: "agent", id: by.agentId } : { type: "person", id: userId },
      onBehalfOfUserId: by.agentId ? userId : null,
      action: `workspace_app.${DONE[act]}`,
      target: { type: "workspace_app", id: app.id },
      details: { app: app.name, handle: app.handle },
    });
    if (act === "pause") await feedPaused(tx, app, "person", userId);
    if (act === "archive") {
      await trackArchived(tx, app, userId);
      await endTests(tx, testsOf(app.id));
    }
    if (act === "restore") {
      await haltAll(tx, app, new Date());
      await haltAllCalls(tx, app, new Date());
      await waitAnew(tx, app, new Date());
      await startSchedulesAnew(tx, app, new Date());
      await forgetTold(tx, app);
      await notePauses(tx, eq(workspaceApps.id, app.id));
    }
    await enqueueAppChanged(tx, app, { state: true });
    return { app, changed: true };
  });
  if (changed) await listsChanged(deps, orgId);
  const { id, handle, name } = app;
  const [now] = await deps.db.select(stateColumns()).from(workspaceApps).where(eq(workspaceApps.id, id));
  // Deleted since: it does nothing any more.
  const state: AppState = now
    ? stateOf(now)
    : { state: "archived", reasons: [], resumable: false, by: null, ownerTold: false };
  return { ...state, app: { id, handle, name } };
}
const DONE: Record<AppStateAct, string> = {
  pause: "paused",
  resume: "resumed",
  archive: "archived",
  restore: "restored",
};

type App = typeof workspaceApps.$inferSelect;

/** Null: the app is so already. */
async function whatChanges(tx: Transaction, app: App, act: AppStateAct, userId: string): Promise<Partial<App> | null> {
  const now = new Date();
  switch (act) {
    case "pause":
      return app.pausedAt ? null : { pausedAt: now, pausedByUserId: userId };
    case "resume": {
      if (!app.pausedAt && !app.killedAt && !app.ownerLeftAt) return null;
      return {
        pausedAt: null,
        pausedByUserId: null,
        killedAt: null,
        ownerLeftAt: null,
        resumedAt: now,
        // The person's own entry says it.
        notedPauses: app.notedPauses.filter((reason) => !(RESUME_ENDS as readonly string[]).includes(reason)),
      };
    }
    case "archive":
      return app.archivedAt ? null : { archivedAt: now, archivedByUserId: userId };
    case "restore": {
      if (!app.archivedAt) return null;
      await requireAppRoom(tx, app.orgId, app);
      return { archivedAt: null, archivedByUserId: null };
    }
  }
}

/** Every list of the workspace's apps, and what its agents were given of them. */
async function listsChanged({ pubsub }: AppStateDeps, orgId: string) {
  forgetAppGrants(orgId);
  await publishListChanged(pubsub, orgId, "workspace_apps");
}

/* The platform. */

/**
 * What follows where an app's code kept being ended (ADR 0402 §8), as the App sandbox tells it: five in a row since a person
 * last resumed the app. Its Listeners are Halted first, for they alone start a process again by themselves (ADR 0407 §6),
 * and after five more, or where it has none to halt, the app is Paused. Told of the same again, it does nothing.
 */
export async function pauseKilledApps(
  deps: Pick<AppStateDeps, "db"> & { now?: () => Date },
  killed: readonly AppKills[],
): Promise<void> {
  for (const { appId, orgId, times, inARow, reason } of killed) {
    const [first, last] = [times.at(-APP_KILLS_IN_A_ROW), times.at(-1)];
    if (first === undefined || last === undefined) continue;
    const halted = await deps.db.transaction(async (tx) => {
      const its = and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId));
      // What a test's code meets is said to whoever tries it, and pauses nothing.
      const [app] = await tx.select().from(workspaceApps).where(and(its, isAppSql)).for("no key update");
      const counts = (from: Date | null | undefined) => !from || from.getTime() < first;
      if (!app || app.killedAt || app.archivedAt || !counts(app.listenersHaltedAt)) return false;
      if (app.resumedAt && app.resumedAt.getTime() > first) return false;
      // Halted once already, and started again since by a person or a Version: the app has had its five more.
      const isSpent = app.listenersHaltedAt !== null && inARow >= 2 * APP_KILLS_IN_A_ROW;
      if (!isSpent && (await haltListeners(tx, app, reason, await clock(deps, tx)))) {
        await tx
          .update(workspaceApps)
          .set({ listenersHaltedAt: new Date(last) })
          .where(its);
        return true;
      }
      await tx.update(workspaceApps).set({ killedAt: new Date() }).where(its);
      await notePauses(tx, its);
      return false;
    });
    if (halted) await tellOfHalted(deps, { id: appId, orgId });
  }
}

/**
 * Every minute: the pauses that began or ended with nobody there to write it down. The day turned, a server that keeps
 * fewer protocol numbers started, or an app became its owner's alone while they can't use the workspace.
 */
export async function sweepAppPauses(deps: AppStateDeps & { now?: () => Date }): Promise<void> {
  await sweepComputing(deps);
  await deps.db.transaction((tx) => notePauses(tx, undefined));
}

/** The Drafts of someone who was blocked or let back, or whose account waits for its deletion or no longer does. */
export const noteOwnersPauses = (tx: Executor, ownerUserId: string) =>
  notePauses(tx, eq(workspaceApps.ownerUserId, ownerUserId));

/* An owner who leaves. */

/** Who may own an app that `heir` was to get: an outside collaborator never does (ADR 0401 §5). */
export async function mayOwnApps(db: Executor, orgId: string, heir: string): Promise<boolean> {
  const [member] = await db
    .select({ outsideOf: organizationMembers.outsideOf })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, heir)));
  return member?.outsideOf === null;
}

/**
 * Hands on the apps of an owner who leaves the workspace, in the transaction that takes them out (ADR 0401 §9): one with
 * an audience goes on, and one only they used is Paused until its new owner resumes it. Archived ones go along as they
 * are. `heir` null: nobody is there to have them, and whoever manages the workspace's apps looks after them.
 */
export async function passApps(
  tx: Executor,
  { orgId, from, heir, by }: { orgId: string; from: string; heir: string | null; by: string | null },
): Promise<void> {
  const apps = await tx
    .select({ app: workspaceApps, draft: isDraftSql })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.orgId, orgId), eq(workspaceApps.ownerUserId, from)))
    .orderBy(workspaceApps.id)
    .for("update");
  if (apps.length === 0) return;
  const ids = apps.map(({ app }) => app.id);
  // The app is theirs now, with nothing of an audience's to say of them.
  if (heir)
    await tx
      .delete(workspaceAppAudience)
      .where(and(inArray(workspaceAppAudience.appId, ids), eq(workspaceAppAudience.userId, heir)));
  for (const { app, draft } of apps) {
    const stops = draft && !app.archivedAt;
    await tx
      .update(workspaceApps)
      .set({ ownerUserId: heir, ...(stops ? { ownerLeftAt: new Date() } : {}) })
      .where(eq(workspaceApps.id, app.id));
    await recordAudit(tx, {
      orgId,
      actor: by ? { type: "person", id: by } : { type: "system", id: null },
      action: "workspace_app.passed",
      target: { type: "workspace_app", id: app.id },
      details: { app: app.name, handle: app.handle, from, to: heir },
    });
    await enqueueAppChanged(tx, app, { state: true, passed: !stops && !app.archivedAt });
  }
  await notePauses(tx, inArray(workspaceApps.id, ids));
}

/* What follows, once it is kept. */

interface ChangedDeps extends AppStateDeps {
  pubsub: PubSub;
  appExecutions?: Pick<AppExecutions, "goOn"> | null;
  appAssignments?: Pick<AppAssignments, "goOn"> | null;
  appWebhooks?: Pick<AppWebhooks, "goOn"> | null;
  appSchedules?: Pick<AppSchedules, "goOn"> | null;
  appVisits?: Pick<AppVisits, "tick"> | null;
  appMessages?: Pick<AppMessages, "goOn"> | null;
  appAccountChanges?: Pick<AppAccountChanges, "goOn"> | null;
}

/** Job `APP_CHANGED_JOB`: tells the pages and the inboxes, and where its state or its owner changed the lists, the inbox and its work. */
export async function appChanged(deps: ChangedDeps, app: AppRef, { state, passed }: AppNews): Promise<void> {
  await allOfAppChanged(deps.db, deps.pubsub, app);
  const [row] = await deps.db
    .select({ testOf: workspaceApps.testOf, channelId: workspaceApps.conversationChannelId })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  if (row?.channelId)
    await publishOrgEvent(deps.pubsub, {
      type: "channel.readers_changed",
      orgId: app.orgId,
      channelId: row.channelId,
    });
  // Nobody is told anything of a test: only what waits in it goes on.
  if (row?.testOf) return state ? itsWorkGoesOn(deps, app) : undefined;
  // Who may open a test, and whether it acts, is as its app has it.
  const tests = await testRefs(deps.db, app);
  for (const test of tests) await allOfAppChanged(deps.db, deps.pubsub, test);
  await settleAppNotices(deps, app);
  await settleViews(deps.db, app);
  await settleOwn(deps.db, app);
  await settleMade(deps, app);
  await tellOfAccounts(deps, app);
  await tellOfRebuild(deps, app);
  await deps.appVisits?.tick();
  if (!state) return;
  await listsChanged(deps, app.orgId);
  await tellOfRequests(deps, { orgId: app.orgId, appId: app.id });
  await tellOfPauses(deps, app, passed === true);
  await tellOfHaltedNow(deps, app);
  await itsWorkGoesOn(deps, app);
  await deps.appAssignments?.goOn(app);
  await deps.appWebhooks?.goOn(app);
  await deps.appSchedules?.goOn(app);
  await deps.appMessages?.goOn(app);
  for (const test of tests) await itsWorkGoesOn(deps, test);
}
const testRefs = (db: Database, app: AppRef): Promise<AppRef[]> =>
  db.select({ id: workspaceApps.id, orgId: workspaceApps.orgId }).from(workspaceApps).where(testsOf(app.id));
/** What an app and a test of it both have in flight. Refused by itself where it is Paused. */
async function itsWorkGoesOn(deps: Pick<ChangedDeps, "appExecutions" | "appAccountChanges">, app: AppRef) {
  await deps.appExecutions?.goOn(app);
  await deps.appAccountChanges?.goOn(app);
}

const pauseGroup = (appId: string, rest = "") => `app-paused:${appId}:${rest}`;

/**
 * Makes the inbox of whoever looks after an app say what the platform paused it for, once each time, and nothing that is
 * over: its owner, or whoever manages the workspace's apps where it has none who is there. An App hold that is shown is
 * told to all of them, and a silent one to nobody. Asking again does no more.
 */
async function tellOfPauses(deps: AppStateDeps, { id, orgId }: AppRef, passed: boolean): Promise<void> {
  const [app] = await deps.db.select().from(workspaceApps).where(eq(workspaceApps.id, id));
  const owner = app?.ownerUserId;
  const theirs = owner && (await getMembership(deps.db, owner, orgId)) ? [owner] : [];
  const managers = await adminsOf(deps, orgId, "manage_apps");
  const people = theirs.length > 0 ? theirs : managers;
  // What a person ends waits on them. The rest ends by itself.
  const since: Partial<Record<AppPlatformPause, { since: string; waiting: boolean }>> = {
    killed: { since: String(app?.killedAt?.getTime()), waiting: true },
    owner_left: { since: String(app?.ownerLeftAt?.getTime()), waiting: true },
    outdated: { since: String(app?.liveVersionId), waiting: true },
    database: { since: String(await brokenSince(deps.db, id)), waiting: false },
    files: { since: String(app?.liveVersionId), waiting: false },
  };
  const held =
    app?.operatorHoldNotice === "shown"
      ? [
          {
            ...{ reason: "app_hold" as const, waiting: false, people: [...new Set([...theirs, ...managers])] },
            groupKey: pauseGroup(id, `app_hold:${app.operatorHoldAt?.getTime()}`),
          },
        ]
      : [];
  const noted = app && !app.archivedAt ? (app.notedPauses as AppPlatformPause[]) : [];
  const ofPlatform = noted.flatMap((reason) => {
    const one = since[reason];
    return one ? [{ reason, waiting: one.waiting, groupKey: pauseGroup(id, `${reason}:${one.since}`), people }] : [];
  });
  const now = [...held, ...ofPlatform];
  // One webhook or schedule alone, or its messages, which kept failing: the app goes on (ADR 0406 §2, §5, §6).
  const paused = app && !app.archivedAt ? await pausedAlone(deps.db, id) : [];
  const alone = paused.map(({ kind, name, pausedAt }) => ({
    ...{ reason: kind, its: name === undefined ? {} : { [kind]: name }, waiting: true, people },
    groupKey: pauseGroup(id, `${kind} ${name ?? ""}:${pausedAt?.getTime()}`),
  }));
  await resolveOthers(deps, orgId, "workspace_app_paused", pauseGroup(id), [...now, ...alone]);
  if (!app) return;
  const source = { workspaceAppId: id, label: app.name };
  for (const { reason, its, waiting, groupKey, people } of [...now.map((one) => ({ ...one, its: {} })), ...alone])
    await notify(deps, {
      orgId,
      userIds: await untold(deps.db, orgId, groupKey, people),
      kind: "workspace_app_paused",
      groupKey,
      waiting,
      source,
      latest: { title: app.name, reason, ...its },
    });
  if (passed && !app.archivedAt)
    await notify(deps, {
      orgId,
      userIds: people,
      kind: "workspace_app_passed",
      groupKey: `app-passed:${id}`,
      source,
      latest: { title: app.name },
    });
}

async function pausedAlone(db: Executor, appId: string) {
  const hooks = await db
    .select({ name: webhooks.name, pausedAt: webhooks.pausedAt })
    .from(webhooks)
    .where(and(eq(webhooks.appId, appId), isNotNull(webhooks.pausedAt), isNotNull(webhooks.approvedAt)));
  const its = await db
    .select({ name: schedules.name, pausedAt: schedules.pausedAt })
    .from(schedules)
    .where(and(eq(schedules.appId, appId), isNotNull(schedules.pausedAt), isNotNull(schedules.timing)));
  const heard = await pausedMessages(db, appId);
  return [
    ...hooks.map((one) => ({ ...one, kind: "webhook" as const })),
    ...its.map((one) => ({ ...one, kind: "schedule" as const })),
    ...(heard ? [{ kind: "messages" as const, name: undefined, pausedAt: heard.pausedAt }] : []),
  ];
}

async function brokenSince(db: Executor, appId: string): Promise<number | undefined> {
  const databases = schema.workspaceAppDatabases;
  const [broken] = await db
    .select({ at: databases.brokenAt })
    .from(databases)
    .where(and(eq(databases.appId, appId), isNotNull(databases.brokenAt)));
  return broken?.at?.getTime();
}
