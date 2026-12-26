/**
 * How an app's Reach is asked, approved and taken back (ADR 0401 §3 to §5). A request lists each widening as a piece and
 * names one Version, and one stands open for an app at a time: what asks for something else takes its place. Whoever holds
 * `manage_apps` decides it, piece by piece. Narrowing is never asked.
 */
import { APP_AUDIENCE, APP_REACH_WHY_CHARS, hostTakesIn, type PubSub } from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  ne,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { UUID } from "../authority";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { publishListChanged } from "../events";
import { adminsOf } from "../notification-producers";
import { notificationSnippet, notify, resolveNotifications } from "../notifications";
import { can, getMembership, type Membership, requireActiveMembership } from "../organizations";
import { parseSkillMarkdown } from "../skills";
import { areAppsOn } from "../tools/scopes";
import { accountsToApprove, approvedReach, declaredAccounts } from "./accounts/approved";
import { dropAccount } from "./accounts/connect";
import { dropOwn } from "./accounts/own";
import { agentsToApprove, declaredAgents } from "./assignments/approved";
import { takeAgentsBack } from "./assignments/bind";
import { type GivenWork, givenWork } from "./assignments/switch";
import { enqueueAppChanged } from "./database/changes";
import { declaredPeople, peopleOfApp, peopleToApprove, takePeopleBack } from "./hand-offs/people";
import { ANY_SITE, declaredHosts } from "./hosts";
import { approvedKeys, listenersToApprove } from "./listeners/approved";
import { approvedMakes, dropMakes, MAKES, type Makes, makesToApprove } from "./made/approved";
import { mayNotify } from "./notices/people";
import { forgetAppGrants, offeredIn, offeredTools } from "./offers";
import { declaredPlaces, placesToApprove } from "./places/approved";
import { letReadAgain, takePlacesBack } from "./places/bind";
import { READS_SHOWN_DAYS, type ReadsOfPlace, readsOf } from "./places/counts";
import { type HeldPlace, heldPlaces, moreWith, privateOnes } from "./places/held";
import { publishVersion } from "./publish";
import {
  type AccountPiece,
  type AgentPiece,
  accountPiece,
  agentPiece,
  approvePiece,
  audiencePiece,
  audienceRow,
  auditReach,
  type BrowserPiece,
  browserPiece,
  type HostPiece,
  hostPiece,
  hostPieces,
  isThere,
  type ListenerPiece,
  listenerPiece,
  type MakesPiece,
  makesPiece,
  notifyPiece,
  type PersonPiece,
  type PlacePiece,
  personPiece,
  personsViewPiece,
  placePiece,
  type ReachActor,
  type ReachChoice,
  type ReachPiece,
  type ReachPieceView,
  type ReachSubject,
  type ReachViewedFrom,
  subjectId,
  subjectOf,
  toolPieces,
  type ViewPiece,
  viewPiece,
  type WebhookPiece,
  type WebPiece,
  webhookPiece,
} from "./reach";
import { type AppScheduleLine, schedulesOfApp } from "./schedules/read";
import { type AppLevel, appNamed, isThereSql, managesApp } from "./seen";
import { clientsOf } from "./sign-in/clients";
import { assertAppCanWork } from "./standing";
import {
  type AppVersion,
  type AppVersionDeps,
  appVersionFiles,
  notAskable,
  versionOf,
  waitsFor,
  waitsNow,
} from "./versions";
import { declaredView, viewToApprove } from "./views/approved";
import { dropViews } from "./views/lend";
import { approvedBrowsers, browsersToApprove, declaredBrowsers } from "./visits/approved";
import { browsersOfApp, takeBrowsersBack } from "./visits/bind";
import { declaredWebhooks, webhooksToApprove } from "./webhooks/approved";
import { calls, haltCalls, lockWebhook, webhooks, webhooksOfApp } from "./webhooks/state";

const {
  notifications,
  users,
  workspaceAppAccountReach,
  workspaceAppAccounts,
  workspaceAppAudience,
  workspaceAppHosts,
  workspaceAppListenerReach,
  workspaceAppNoticeOutsiders,
  workspaceAppRequests,
  workspaceApps,
  workspaceAppVersions,
  workspaceAppViewReach,
  workspaceAppViews,
} = schema;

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
  /**
   * It is read for an agent that builds the app, as the person it works for (`read_app_activity`): they own it or may have it
   * changed, and no other right of theirs counts. Never from a request.
   */
  asBuilder?: true;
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

/**
 * The Version a request names, and the one approving it `opens`: that one, or another that went live since, whose tools and
 * skills may be something else. `waits`: approving is to make the named one live, for it never was and is newer than the
 * live one, or the app is to go back to it, which was asked since the live one went live.
 */
async function versionsOf(db: Executor, row: RequestRow, app: App) {
  const ids = [row.versionId, ...(app.liveVersionId ? [app.liveVersionId] : [])];
  const found = await db.select().from(workspaceAppVersions).where(inArray(workspaceAppVersions.id, ids));
  const [of, now] = ids.map((id) => found.find((one) => one.id === id));
  // Its row goes with its app's: there is one.
  const named = versionOf(of as typeof workspaceAppVersions.$inferSelect);
  const live = now ? versionOf(now) : null;
  const waits =
    live === null ||
    (live.id !== named.id &&
      ((!named.liveAt && named.number > live.number) || (live.liveAt !== null && row.createdAt >= live.liveAt)));
  return { named, waits, opens: row.status === "pending" && live && !waits ? live : named };
}
async function waitingVersion(db: Executor, app: App, open: RequestRow | undefined): Promise<AppVersion | null> {
  if (!open) return null;
  const { named, waits } = await versionsOf(db, open, app);
  return waits ? named : null;
}

/** The Version a request made now is for: the live one, or the newest while none is. */
export async function versionToAsk(db: Executor, app: App): Promise<AppVersion | null> {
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
/** What a request asks of people, whichever Version it names. */
const ofPeople = ({ kind }: ReachPiece) => kind === "audience" || kind === "notify";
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
    /** Outside hosts it may call no more, each as it was approved: `*` is any public site. One in flight is cut. */
    hostsOut?: readonly string[];
    /** Outside hosts its live Version still calls and that were taken back, to ask for again. */
    hostsAgain?: readonly string[];
    /** Accounts it may use no more, each by its name: what is connected is disconnected, and what runs on it is cut. */
    accountsOut?: readonly string[];
    /** Accounts its live Version still uses and that were taken back, to ask for again. */
    accountsAgain?: readonly string[];
    /** App webhooks nobody may call any more, each by its name. What is kept of their calls waits for a person. */
    webhooksOut?: readonly string[];
    /** App webhooks its live Version still has and that were taken back, to ask for again. */
    webhooksAgain?: readonly string[];
    /** Listeners it may keep running no more, each by its name: their copies are told to end. */
    listenersOut?: readonly string[];
    /** Listeners its live Version still has and that were taken back, to ask for again. */
    listenersAgain?: readonly string[];
    /** It may ask people for what they see no more: every view it was lent ends (ADR 0409 §7). */
    viewOut?: boolean;
    /** Its live Version still asks for that and it was taken back: to ask for it again. */
    viewAgain?: boolean;
    /** What it may make in the workspace no more (ADR 0409 §9). What it made stays. */
    makesOut?: readonly Makes[];
    /** What its live Version still makes and that was taken back, to ask for again. */
    makesAgain?: readonly Makes[];
    /** Places of the workspace it may read no more, each by its Need. */
    placesOut?: readonly string[];
    /** Places its live Version still reads and that were taken back, or are gone, to ask for again. */
    placesAgain?: readonly string[];
    /** Places whose channel turned private: a member of it who manages the workspace's apps lets the app read there again. */
    placesOn?: readonly string[];
    /** Needs whose agents it may give work to no more: what they work on for it ends (ADR 0409 §13). */
    agentsOut?: readonly string[];
    /** Agents its live Version still gives work to and that were taken back, or deleted, to ask for again, by the Need. */
    agentsAgain?: readonly string[];
    /** Needs whose browsers it may drive no more: one that is open closes (ADR 0411 §2). */
    browsersOut?: readonly string[];
    /** Browsers its live Version still drives and that were taken back, or whose computer is gone, to ask for again. */
    browsersAgain?: readonly string[];
    /** Needs whose people it may ask to come no more: a page that waits for one stops waiting (ADR 0411 §10). */
    peopleOut?: readonly string[];
    /** People its live Version still asks and that were taken back, or left, to ask for again, by the Need. */
    peopleAgain?: readonly string[];
    /** People beyond the audience whom it may notify, or no more (ADR 0409 §11). One it is open to needs none of it. */
    notify?: readonly { person: string; on: boolean }[];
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
    const wasAsked = new Set(pieces.keys());
    const now = new Map((await audienceOf(tx, app.id)).map((row) => [subjectId(subjectOf(row)), row.level]));
    // Archived, nobody uses it: what narrows is still done, and nothing more is asked until it is restored.
    if (
      app.archivedAt &&
      (change.tools ||
        change.hostsAgain?.length ||
        change.accountsAgain?.length ||
        change.webhooksAgain?.length ||
        change.listenersAgain?.length ||
        change.placesAgain?.length ||
        change.agentsAgain?.length ||
        change.browsersAgain?.length ||
        change.peopleAgain?.length ||
        change.viewAgain ||
        change.makesAgain?.length ||
        change.placesOn?.length ||
        change.notify?.some(({ on }) => on) ||
        change.changes.some(({ who, level }) => widens(level, now.get(subjectId(who)))))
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
    const hostsOut = change.hostsOut?.length
      ? await tx
          .delete(workspaceAppHosts)
          .where(and(eq(workspaceAppHosts.appId, app.id), inArray(workspaceAppHosts.host, [...change.hostsOut])))
          .returning()
      : [];
    for (const one of hostsOut) await auditReach(tx, app, "taken_back", hostPiece(one), by);
    const accountsOut = change.accountsOut?.length
      ? await tx
          .delete(workspaceAppAccountReach)
          .where(
            and(
              eq(workspaceAppAccountReach.appId, app.id),
              inArray(workspaceAppAccountReach.account, [...change.accountsOut]),
            ),
          )
          .returning()
      : [];
    for (const one of accountsOut) {
      const { account, own, hosts, readable, held } = one;
      const piece = { account, ...(own ? { own } : {}), hosts, readable, ...(held ? { held } : {}) };
      await auditReach(tx, app, "taken_back", accountPiece(piece), by);
      const its = and(eq(workspaceAppAccounts.appId, app.id), eq(workspaceAppAccounts.account, account));
      const shared = await tx
        .select()
        .from(workspaceAppAccounts)
        .where(and(its, isNull(workspaceAppAccounts.personUserId)))
        .orderBy(workspaceAppAccounts.key);
      for (const one of shared) await dropAccount(tx, app, one, userId);
      await dropOwn(tx, its, userId, "reach");
    }
    const webhooksOut = await takeWebhooksBack(tx, app, change.webhooksOut ?? [], by);
    const listenersOut = change.listenersOut?.length
      ? await tx
          .delete(workspaceAppListenerReach)
          .where(
            and(
              eq(workspaceAppListenerReach.appId, app.id),
              inArray(workspaceAppListenerReach.name, [...change.listenersOut]),
            ),
          )
          .returning()
      : [];
    for (const { name } of listenersOut) await auditReach(tx, app, "taken_back", listenerPiece(name), by);
    const known = new Map((await heldPlaces(tx, app, userId)).map((one) => [one.need, one]));
    const auditPlace = (what: "approved" | "taken_back", need: string, is: HeldPlace["is"], more: object = {}) => {
      const { place, is: kind } = known.get(need) ?? {};
      const named = place && { place: place.name, ...(kind === "channel" ? { placeChannelId: place.id } : {}) };
      // What the app calls it is in its source, which may be another by now.
      const said = { label: undefined, ...named, ...more };
      return auditReach(tx, app, what, placePiece({ need, is, label: "" }), by, said);
    };
    const placesOut = await takePlacesBack(tx, app, change.placesOut ?? []);
    for (const { need, kind, withHistory, postsFrom } of placesOut)
      await auditPlace(
        "taken_back",
        need,
        kind,
        kind === "channel" ? { history: withHistory, posts: !!postsFrom } : {},
      );
    const agentsOut = await takeAgentsBack(tx, app, change.agentsOut ?? []);
    for (const { need, agentId, agentName, level } of agentsOut)
      await auditReach(tx, app, "taken_back", agentPiece({ need, label: "" }), by, {
        label: undefined,
        agentId,
        agentName,
        level,
      });
    const browsersOut = await takeBrowsersBack(tx, app, change.browsersOut ?? []);
    for (const { need, sites, machineId, computer } of browsersOut)
      await auditReach(tx, app, "taken_back", browserPiece({ need, sites, label: "" }), by, {
        label: undefined,
        machineId,
        computer,
      });
    const peopleOut = await takePeopleBack(tx, app, change.peopleOut ?? []);
    for (const { need, userId: personId, name } of peopleOut)
      await auditReach(tx, app, "taken_back", personPiece({ need, label: "" }), by, {
        ...{ label: undefined, personId, name },
      });
    if (change.placesOn?.length) {
      if (!can(membership, "manage_apps")) throw notManager();
      await assertAppCanWork(tx, app);
    }
    for (const need of change.placesOn ?? []) {
      const { kind } = await letReadAgain(tx, app, need, userId);
      await auditPlace("approved", need, kind, { again: true });
    }
    for (const { person, on } of change.notify ?? []) {
      const piece = notifyPiece(person);
      pieces.delete(piece.id);
      if (on) {
        if (!(await isThere(tx, orgId, { type: "person", id: person })))
          throw new ValidationError("The workspace has no such person or role", "workspace_app.no_such_subject");
        if (!(await mayNotify(tx, app, person))) pieces.set(piece.id, piece);
        continue;
      }
      const gone = await tx
        .delete(workspaceAppNoticeOutsiders)
        .where(and(eq(workspaceAppNoticeOutsiders.appId, app.id), eq(workspaceAppNoticeOutsiders.userId, person)))
        .returning();
      if (gone.length === 0) continue;
      narrowed = true;
      await auditReach(tx, app, "taken_back", piece, by);
    }
    const [viewOut] = change.viewOut
      ? await tx.delete(workspaceAppViewReach).where(eq(workspaceAppViewReach.appId, app.id)).returning()
      : [];
    if (viewOut) {
      await auditReach(tx, app, "taken_back", { id: "view", kind: "view", label: "" }, by, { label: undefined });
      await dropViews(tx, eq(workspaceAppViews.appId, app.id), userId, "reach");
      narrowed = true;
    }
    const makesOut = change.makesOut?.length ? await dropMakes(tx, app.id, change.makesOut) : [];
    for (const what of makesOut)
      await auditReach(tx, app, "taken_back", makesPiece({ what, label: "" }), by, { label: undefined });
    if (narrowed || makesOut.length > 0 || hostsOut.length + listenersOut.length > 0) await enqueueAppChanged(tx, app);
    if (
      accountsOut.length + webhooksOut + placesOut.length + agentsOut.length + browsersOut.length + peopleOut.length >
      0
    )
      await enqueueAppChanged(tx, app, { state: true });
    const asked = [...pieces.values()].filter(({ kind }) => kind === "audience");
    const audience = new Set([...now.keys(), ...asked.map(({ id }) => id)]);
    if (audience.size > APP_AUDIENCE)
      throw new ValidationError(
        `An app is open to at most ${APP_AUDIENCE} people and roles by name: a role holds as many people as you like`,
        "workspace_app.audience_full",
        { max: APP_AUDIENCE },
      );
    const version = (await waitingVersion(tx, app, open)) ?? (await versionToAsk(tx, app));
    if (change.tools !== undefined) {
      for (const [id, { kind }] of pieces) if (kind === "tool") pieces.delete(id);
      if (change.tools && version) {
        const offered = await offeredIn(tx, app, version.declaration);
        for (const piece of toolPieces(version.declaration, (tool) => !offered.has(tool))) pieces.set(piece.id, piece);
      }
    }
    if (!version) {
      if (pieces.size === 0) return;
      throw new ConflictError("The app has no Version yet: there is nothing to open", "workspace_app.no_version");
    }
    // Whoever it opens to needs what it calls, and a Version that waits needs the one taken back just now too.
    const asks = asked.some(({ id }) => !wasAsked.has(id));
    const waits =
      open !== undefined &&
      (viewOut !== undefined ||
        hostsOut.length + accountsOut.length + webhooksOut > 0 ||
        placesOut.length +
          listenersOut.length +
          agentsOut.length +
          browsersOut.length +
          peopleOut.length +
          makesOut.length >
          0) &&
      version.id !== app.liveVersionId;
    if (asks || waits) for (const piece of await missingPieces(tx, version)) pieces.set(piece.id, piece);
    if (
      change.hostsAgain?.length ||
      change.accountsAgain?.length ||
      change.webhooksAgain?.length ||
      change.listenersAgain?.length ||
      change.placesAgain?.length ||
      change.agentsAgain?.length ||
      change.browsersAgain?.length ||
      change.peopleAgain?.length ||
      change.viewAgain ||
      change.makesAgain?.length
    )
      for (const piece of await lostPieces(tx, app)) if (isAskedAgain(piece, change)) pieces.set(piece.id, piece);
    const send = change.send ?? !can(membership, "manage_apps");
    const why = change.why?.replace(/\s+/g, " ").trim().slice(0, APP_REACH_WHY_CHARS);
    await askFor(tx, app, version.id, open, [...pieces.values()], { by, why, send });
  });
  await reachChanged(deps, orgId, asking.app);
  return appAccess(deps.db, asking);
}

/** Takes the approval of these webhooks back, and answers of how many: their addresses answer nobody from then on. */
async function takeWebhooksBack(tx: Transaction, app: App, names: readonly string[], by: ReachActor): Promise<number> {
  let count = 0;
  for (const name of new Set(names)) {
    const webhook = await lockWebhook(tx, and(eq(webhooks.appId, app.id), eq(webhooks.name, name)));
    if (!webhook?.approvedAt) continue;
    count++;
    await tx.update(webhooks).set({ approvedAt: null }).where(eq(webhooks.id, webhook.id));
    await haltCalls(tx, eq(calls.webhookId, webhook.id), "taken_back", new Date());
    const { methods, unsigned } = webhook;
    await auditReach(tx, app, "taken_back", webhookPiece({ webhook: name, methods, unsigned }), by);
  }
  return count;
}

const isAskedAgain = (
  piece: DeclaredPiece,
  again: Pick<
    Parameters<typeof changeAppAccess>[2],
    | "hostsAgain"
    | "accountsAgain"
    | "webhooksAgain"
    | "listenersAgain"
    | "placesAgain"
    | "agentsAgain"
    | "browsersAgain"
    | "peopleAgain"
    | "viewAgain"
    | "makesAgain"
  >,
): boolean | undefined => {
  if (piece.kind === "account") return again.accountsAgain?.includes(piece.account);
  if (piece.kind === "webhook") return again.webhooksAgain?.includes(piece.webhook);
  if (piece.kind === "listener") return again.listenersAgain?.includes(piece.listener);
  if (piece.kind === "place") return again.placesAgain?.includes(piece.need);
  if (piece.kind === "agent") return again.agentsAgain?.includes(piece.need);
  if (piece.kind === "browser") return again.browsersAgain?.includes(piece.need);
  if (piece.kind === "person") return again.peopleAgain?.includes(piece.need);
  if (piece.kind === "view") return again.viewAgain;
  if (piece.kind === "makes") return again.makesAgain?.includes(piece.what);
  return again.hostsAgain?.includes(piece.kind === "web" ? ANY_SITE : piece.host);
};

/** A Version that is kept or goes live, for what it asks. */
type VersionAsking = Pick<AppVersion, "id" | "appId" | "declaration"> & { by: ReachActor };
/**
 * What of a Declaration a person approves before it is used: its accounts, outside hosts, webhooks, places, Listeners,
 * the agents it gives work to, the browsers it drives and the people it asks to come to one, each a piece, that it asks
 * people for what they see, and each kind of thing it makes in the workspace.
 */
type DeclaredPiece =
  | AccountPiece
  | HostPiece
  | WebPiece
  | WebhookPiece
  | PlacePiece
  | ListenerPiece
  | AgentPiece
  | BrowserPiece
  | PersonPiece
  | ViewPiece
  | MakesPiece;
async function unapproved(
  db: Executor,
  { appId, declaration }: Pick<AppVersion, "appId" | "declaration">,
): Promise<DeclaredPiece[]> {
  const approved = await approvedReach(db, appId);
  const view = viewToApprove(declaration, approved.view);
  return [
    ...accountsToApprove(declaredAccounts(declaration), approved.accounts).map(accountPiece),
    ...hostPieces(declaredHosts(declaration), approved.hosts),
    ...webhooksToApprove(declaredWebhooks(declaration), approved.webhooks).map(webhookPiece),
    ...placesToApprove(declaredPlaces(declaration), approved.places).map(placePiece),
    ...listenersToApprove(declaration, approved.listeners).map(listenerPiece),
    ...agentsToApprove(declaredAgents(declaration), approved.agents).map(agentPiece),
    ...browsersToApprove(declaredBrowsers(declaration), approved.browsers).map(browserPiece),
    ...peopleToApprove(declaredPeople(declaration), approved.people).map(personPiece),
    ...(view ? [personsViewPiece(view)] : []),
    ...makesToApprove(declaration, approved.makes).map(makesPiece),
  ];
}
/** What of its Declaration a Version waits for. None where it waits for more, for they alone wouldn't do. */
async function missingPieces(
  db: Executor,
  version: Pick<AppVersion, "appId" | "declaration">,
): Promise<DeclaredPiece[]> {
  const waits = waitsFor(version.declaration, await approvedReach(db, version.appId));
  return notAskable(waits).length > 0 ? [] : unapproved(db, version);
}
/**
 * What the app's live Version uses and nobody approves any more: such a call is refused, and the Version stays live. A
 * piece that was taken back is asked for again by a person, or by a later Version that waits for it.
 */
async function lostPieces(db: Executor, app: App): Promise<DeclaredPiece[]> {
  const live = app.liveVersionId ? await versionToAsk(db, app) : null;
  return live ? unapproved(db, live) : [];
}
/** What an app was as a Version of it came: the live Version's Declaration, and what was offered then. */
interface AppBefore {
  declaration: AppVersion["declaration"] | null;
  offered: ReadonlySet<string>;
}

/**
 * The tools a Version asks to offer agents: the ones the app asks for already, and, where it offers any, each that is
 * new or came to do more (ADR 0409 §2). None that was declined for this very Version.
 */
async function newTools(
  tx: Executor,
  app: App,
  version: VersionAsking,
  open: RequestRow | undefined,
  before: AppBefore,
) {
  const had = new Set(before.declaration ? toolPieces(before.declaration, () => true).map(({ tool }) => tool) : []);
  const offered = await offeredIn(tx, app, version.declaration);
  const wasAsked = new Set(piecesOf(open).map(({ id }) => id));
  const asksForTools = piecesOf(open).some(({ kind }) => kind === "tool");
  const declined = await declinedOf(tx, version.id);
  const isNew = (tool: string) =>
    before.declaration !== null &&
    (before.offered.has(tool) || ((before.offered.size > 0 || asksForTools) && !had.has(tool)));
  return toolPieces(version.declaration, (tool) => !offered.has(tool)).filter(
    ({ id, tool }) => wasAsked.has(id) || (isNew(tool) && !declined.has(id)),
  );
}

/** What a person left out as they decided a request for this Version. */
async function declinedOf(tx: Executor, versionId: string): Promise<Set<string>> {
  const decided = await tx
    .select()
    .from(workspaceAppRequests)
    .where(
      and(
        eq(workspaceAppRequests.versionId, versionId),
        inArray(workspaceAppRequests.status, ["approved", "declined"]),
      ),
    );
  return new Set(decided.flatMap((row) => piecesOf(row).flatMap(({ id }) => (row.approved?.includes(id) ? [] : [id]))));
}

/**
 * Asks for a Version's own pieces beside whom the app's open request opens it to, or would notify. Its builder's card asks for them,
 * unless whoever had it built may neither decide nor send it: then what is new goes to those who decide.
 */
async function askForVersion(
  tx: Executor,
  app: App,
  version: VersionAsking,
  open: RequestRow | undefined,
  pieces: readonly ReachPiece[],
): Promise<void> {
  const { userId } = version.by;
  const builder = userId && (await getMembership(tx, userId, app.orgId));
  const onCard = builder && managesApp(builder, userId, app.ownerUserId);
  const wasAsked = new Set(piecesOf(open).map(({ id }) => id));
  const people = piecesOf(open).filter(ofPeople);
  await askFor(tx, app, version.id, open, [...people, ...pieces], {
    by: open && people.length > 0 ? { userId: open.userId, agentId: open.agentId } : version.by,
    send: !onCard && pieces.some(({ id }) => !wasAsked.has(id)),
  });
}

/**
 * A Version went live: its app's open request asks for what of its tools that Version has, and one is made where the app
 * offers agents tools and this Version brings one more, or one that came to do more. In the transaction that made it live,
 * after `settleAppOffers`.
 */
export async function askForNewTools(tx: Executor, app: App, version: VersionAsking, before: AppBefore): Promise<void> {
  const open = await openRequest(tx, app.id);
  if (!open && (before.offered.size === 0 || !before.declaration)) return;
  // It is about a Version that waits to go live after this one.
  if (await waitingVersion(tx, app, open)) return;
  await askForVersion(tx, app, version, open, await newTools(tx, app, version, open, before));
}

/**
 * A Version waits for a person: the app's request asks for every account, outside host, webhook, place and Listener of it nobody approved yet,
 * with what else it would ask as it goes live, so that one decision is enough. One that asks for them already stays, with the Version
 * it names (ADR 0403 §6): approving it is what both wait for. In a transaction that holds the app's row.
 */
export async function askToGoLive(tx: Executor, app: App, version: VersionAsking): Promise<void> {
  const open = await openRequest(tx, app.id);
  const missing = await missingPieces(tx, version);
  if (missing.length === 0) return;
  const [live] = app.liveVersionId
    ? await tx.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, app.liveVersionId))
    : [];
  const before = {
    declaration: live ? versionOf(live).declaration : null,
    offered: await offeredTools(tx, app.id),
  };
  await askForVersion(tx, app, version, open, [...missing, ...(await newTools(tx, app, version, open, before))]);
}

/**
 * Somebody wants a Version live that waits for what can be asked: one gone back to whose host was taken back, or one its builder has
 * tried. It is asked for, unless that is done already. The request that asks it; null: it waits for what can't be asked.
 */
export async function askForWaiting(
  deps: ReachDeps,
  version: AppVersion,
  by: ReachActor,
): Promise<{ id: string; sent: boolean; version: number } | null> {
  const { orgId, appId } = version;
  await deps.db.transaction(async (tx) => {
    const [app] = await tx.select().from(workspaceApps).where(eq(workspaceApps.id, appId)).for("update");
    if (!app) throw noApp();
    if (app.archivedAt) throw appArchived();
    await assertAppCanWork(tx, app);
    if (!(await requestOf(tx, version))) await askToGoLive(tx, app, { ...version, by });
  });
  await reachChanged(deps, orgId, appId);
  return requestOf(deps.db, version);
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

async function requestView(db: Database, row: RequestRow, app: App, viewer: Viewer): Promise<ReachRequest> {
  const { named, opens } = await versionsOf(db, row, app);
  const [{ number }, { declaration }] = [named, opens];
  const from = {
    appId: app.id,
    clients: await clientsOf(db, app.orgId),
    computer: (await approvedBrowsers(db, app.id))[0]?.machineId ?? null,
    ...(await placesTold(db, row, app, viewer)),
  };
  const pieces = piecesOf(row).flatMap((piece) => viewPiece(piece, declaration, from) ?? []);
  const holders = row.status === "pending" ? await adminsOf({ db }, app.orgId, "manage_apps") : [];
  const [decider, decidedBy, newest] = await Promise.all([
    holders.length === 1 ? personOf(db, holders[0] as string) : null,
    row.decidedByUserId ? personOf(db, row.decidedByUserId) : null,
    db
      .select({ number: workspaceAppVersions.number })
      .from(workspaceAppVersions)
      // One that its builder still tries is nobody else's to read yet, and one the platform built again changes nothing.
      .where(
        and(
          eq(workspaceAppVersions.appId, app.id),
          eq(workspaceAppVersions.held, false),
          isNull(workspaceAppVersions.rebuiltOf),
        ),
      )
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
    opens: opens.id === named.id ? null : opens.number,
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

/** What of the app's places the pieces of a request tell: where it reads now, and who more would come to see that. */
async function placesTold(
  db: Database,
  row: RequestRow,
  app: App,
  { userId }: Viewer,
): Promise<Pick<ReachViewedFrom, "places" | "privately">> {
  const held = await heldPlaces(db, app, userId);
  const its = privateOnes(held);
  const places = new Map(held.flatMap(({ need, place, stopped }) => (place && !stopped ? [[need, place.id]] : [])));
  const privately: Map<string, { places: (string | null)[]; more: number; member: boolean }> = new Map();
  if (row.status === "pending" && its.length > 0)
    for (const piece of piecesOf(row)) {
      if (piece.kind !== "audience" || piece.from) continue;
      privately.set(piece.id, {
        places: its.map(({ place }) => place?.name ?? null),
        more: await moreWith(db, app, piece.who),
        member: its.every(({ member }) => member),
      });
    }
  return { places, privately };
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
          .where(and(eq(workspaceAppRequests.id, id), eq(workspaceAppRequests.orgId, orgId), isThereSql))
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
  /** The outside hosts it may call, each approved by a person. `*`: any public site. `used`: its live Version calls it. */
  hosts: { host: string; postReads: boolean; approvedAt: Date; used: boolean }[];
  /** What its live Version calls and nobody approves any more. `asked`: its open request asks for it. */
  hostsMissing: { host: string; postReads: boolean; asked: boolean }[];
  /** The accounts it may use, and the hosts each one's credential goes to. `used`: its live Version declares it. */
  accounts: { account: string; hosts: string[]; approvedAt: Date; used: boolean }[];
  /** What its live Version declares of accounts and nobody approves any more, or not all of. */
  accountsMissing: { account: string; hosts: string[]; asked: boolean }[];
  /**
   * The App webhooks somebody approved, each with an address of its own. `used`: its live Version has it. `paused`: since
   * its calls kept failing. `halted`: how many of them wait for a person.
   */
  webhooks: AppWebhookReach[];
  /** What its live Version has of webhooks and nobody approves any more, or not all of. */
  webhooksMissing: { webhook: string; methods: string[]; unsigned: boolean; asked: boolean }[];
  /**
   * The places of the workspace it was given to read or to post in, and how often it read each of the last fourteen days (UTC), today
   * last. `used`: its live Version has it. `hears`: and its code is told of each message, or of the answers where it only
   * posts. `again`: the reader may let it read there again, now that its channel is private.
   */
  places: (HeldPlace & { label: string | null; used: boolean; hears: boolean; again: boolean; reads: number[] })[];
  /** How often it searched, or asked who sees something: reads of no one place. */
  otherReads: number[];
  /** What its live Version reads and nobody gave it, or that is gone, or not all of. */
  placesMissing: { need: string; is: HeldPlace["is"]; label: string; asked: boolean }[];
  /** The Listeners it may keep running. `used`: its live Version has it. `keys`: how many of it are started. */
  listeners: { listener: string; approvedAt: Date; used: boolean; keys: number }[];
  /** What its live Version has of Listeners and nobody approves any more. */
  listenersMissing: { listener: string; asked: boolean }[];
  /**
   * It may ask people for what they see. `used`: its live Version does. `hears`: and it is told of each message in the
   * channels of whoever lends it while away. `lent`: by how many, whom it says to nobody.
   */
  view: { label: string | null; approvedAt: Date; used: boolean; hears: boolean; lent: number } | null;
  /** Its live Version asks for that and nobody approves it any more. */
  viewMissing: { label: string; asked: boolean } | null;
  /**
   * The agents it may give work to, and what became of that. `used`: its live Version does. What each of their managers
   * decided is said to whoever looks after the app too: nothing is worked on until they switch it on.
   */
  agents: (GivenWork & { label: string | null; used: boolean })[];
  /** What its live Version has of those and nobody approves any more. */
  agentsMissing: { need: string; label: string; asked: boolean }[];
  /**
   * The browsers it may drive, held to these sites, and the computer they run on. `openedAt`: when it last opened one. Of
   * the computer, `why` says why it opens none now.
   */
  browsers: AppBrowserReach[];
  /** What its live Version has of those and nobody approves any more, or not all sites of. */
  browsersMissing: { need: string; label: string; sites: string[]; asked: boolean }[];
  /** The people it may ask to come to a page, each whom somebody chose. */
  people: {
    need: string;
    label: string | null;
    person: { id: string; name: string };
    approvedAt: Date;
    used: boolean;
  }[];
  /** What its live Version has of those and nobody approves any more. */
  peopleMissing: { need: string; label: string; asked: boolean }[];
  /** What it may make in the workspace. `label`: null where its live Version no longer does. */
  makes: { what: Makes; label: string | null; approvedAt: Date; used: boolean }[];
  /** What its live Version makes and nobody approves any more. */
  makesMissing: { what: Makes; label: string; asked: boolean }[];
  /** When its code runs by itself. Nobody approves a schedule: these are facts beside what somebody did. */
  schedules: AppScheduleLine[];
  /** The people beyond its audience it may notify, each approved by a person. */
  notifies: { id: string; name: string; approvedAt: Date }[];
  /** How many of its tools agents could be given, and how many are offered to them. */
  tools: { count: number; offered: number };
  request: ReachRequest | null;
}

export interface AppWebhookReach {
  webhook: string;
  methods: string[];
  /** Calls to it with no signature the platform checks are taken. */
  unsigned: boolean;
  /** Null: taken back. It is listed for as long as calls of it wait for a person. */
  approvedAt: Date | null;
  used: boolean;
  pausedAt: Date | null;
  halted: number;
}

export type AppBrowserReach = Awaited<ReturnType<typeof browsersOfApp>>[number] & {
  label: string | null;
  used: boolean;
};

export async function appAccess(db: Database, asking: Asking): Promise<WorkspaceAppAccess> {
  const viewer = { membership: await requireActiveMembership(db, asking.userId, asking.orgId), userId: asking.userId };
  const app = await managedApp(db, asking, viewer.membership);
  const [
    owner,
    audience,
    version,
    hosts,
    accounts,
    missing,
    itsWebhooks,
    schedules,
    listeners,
    places,
    work,
    browsers,
    itsPeople,
    reads,
    notifies,
    [viewReach],
    viewsLent,
    makes,
    offered,
    open,
    holders,
  ] = await Promise.all([
    app.ownerUserId ? personOf(db, app.ownerUserId) : null,
    audienceOf(db, app.id),
    versionToAsk(db, app),
    db
      .select()
      .from(workspaceAppHosts)
      .where(eq(workspaceAppHosts.appId, app.id))
      .orderBy(sql`${workspaceAppHosts.host} = ${ANY_SITE}`, workspaceAppHosts.host),
    db
      .select()
      .from(workspaceAppAccountReach)
      .where(eq(workspaceAppAccountReach.appId, app.id))
      .orderBy(workspaceAppAccountReach.account),
    lostPieces(db, app),
    webhooksOfApp(db, app.id),
    schedulesOfApp(db, app.id, new Date()),
    approvedKeys(db, app.id),
    heldPlaces(db, app, asking.userId),
    givenWork(db, app, viewer),
    browsersOfApp(db, app.id),
    peopleOfApp(db, app.id),
    readsOf(db, app),
    db
      .select({
        id: users.id,
        name: users.name,
        approvedAt: workspaceAppNoticeOutsiders.approvedAt,
      })
      .from(workspaceAppNoticeOutsiders)
      .innerJoin(users, eq(users.id, workspaceAppNoticeOutsiders.userId))
      .where(eq(workspaceAppNoticeOutsiders.appId, app.id))
      .orderBy(workspaceAppNoticeOutsiders.approvedAt, users.id),
    db.select().from(workspaceAppViewReach).where(eq(workspaceAppViewReach.appId, app.id)),
    db.$count(workspaceAppViews, eq(workspaceAppViews.appId, app.id)),
    approvedMakes(db, app.id),
    offeredTools(db, app.id),
    openRequest(db, app.id),
    adminsOf({ db }, app.orgId, "manage_apps"),
  ]);
  const tools = version ? toolPieces(version.declaration, () => true) : [];
  const declared = version ? declaredHosts(version.declaration) : [];
  const declaredHere = version ? declaredPlaces(version.declaration) : [];
  const givesTo = version ? declaredAgents(version.declaration) : [];
  const drives = version ? declaredBrowsers(version.declaration) : [];
  const asksToCome = version ? declaredPeople(version.declaration) : [];
  const asksView = version && declaredView(version.declaration);
  const viewMissing = missing.find((one) => one.kind === "view");
  const isAsked = (piece: string) => piecesOf(open).some(({ id }) => id === piece);
  return {
    app: { id: app.id, handle: app.handle, name: app.name, draft: audience.length === 0 },
    owner,
    decides: can(viewer.membership, "manage_apps"),
    decider: holders.length === 1 ? await personOf(db, holders[0] as string) : null,
    audience: audience.map((row) => ({ who: subjectOf(row), level: row.level, approvedAt: row.approvedAt })),
    hosts: hosts.map((one) => ({
      host: one.host,
      postReads: one.postReads,
      approvedAt: one.approvedAt,
      used: declared.some(({ host }) => hostTakesIn(one.host, host)),
    })),
    hostsMissing: missing.flatMap((one) =>
      one.kind !== "web" && one.kind !== "host"
        ? []
        : [
            {
              host: one.kind === "web" ? ANY_SITE : one.host,
              postReads: one.kind === "host" && one.postReads === true,
              asked: isAsked(one.id),
            },
          ],
    ),
    // Approved both as one the workspace shares and as each person's own, it is one that is taken back whole.
    accounts: [...new Set(accounts.map(({ account }) => account))].map((account) => {
      const its = accounts.filter((one) => one.account === account);
      return {
        account,
        hosts: [...new Set(its.flatMap(({ hosts }) => hosts))],
        approvedAt: new Date(Math.max(...its.map(({ approvedAt }) => approvedAt.getTime()))),
        used: version !== null && Object.hasOwn(version.declaration.accounts, account),
      };
    }),
    accountsMissing: missing.flatMap((one) =>
      one.kind === "account" ? [{ account: one.account, hosts: one.hosts, asked: isAsked(one.id) }] : [],
    ),
    webhooks: itsWebhooks
      .filter(({ webhook: { approvedAt }, halted }) => approvedAt !== null || halted > 0)
      .map(({ webhook: { name, methods, unsigned, approvedAt, pausedAt }, halted }) => ({
        ...{ webhook: name, methods, unsigned, approvedAt, pausedAt, halted },
        used: version !== null && Object.hasOwn(version.declaration.webhooks, name),
      })),
    webhooksMissing: missing.flatMap((one) =>
      one.kind === "webhook"
        ? [{ webhook: one.webhook, methods: one.methods, unsigned: one.unsigned === true, asked: isAsked(one.id) }]
        : [],
    ),
    places: places.map((one) => ({
      ...one,
      label: declaredHere.find(({ need, is }) => need === one.need && is === one.is)?.label ?? null,
      used: declaredHere.some(({ need, is }) => need === one.need && is === one.is),
      hears: version?.declaration.messages.includes(one.need) ?? false,
      again: one.stopped === "private" && one.member && can(viewer.membership, "manage_apps"),
      reads: readsIn(reads, one.need),
    })),
    otherReads: readsIn(reads, ""),
    placesMissing: missing.flatMap((one) =>
      one.kind === "place" ? [{ need: one.need, is: one.is, label: one.label, asked: isAsked(one.id) }] : [],
    ),
    listeners: listeners.map((one) => ({
      ...one,
      used: version !== null && Object.hasOwn(version.declaration.listeners, one.listener),
    })),
    listenersMissing: missing.flatMap((one) =>
      one.kind === "listener" ? [{ listener: one.listener, asked: isAsked(one.id) }] : [],
    ),
    agents: work.map((one) => {
      const its = givesTo.find(({ need }) => need === one.need);
      return { ...one, label: its?.label ?? null, used: its !== undefined };
    }),
    agentsMissing: missing.flatMap((one) =>
      one.kind === "agent" ? [{ need: one.need, label: one.label, asked: isAsked(one.id) }] : [],
    ),
    browsers: browsers.map((one) => {
      const its = drives.find(({ need }) => need === one.need);
      return { ...one, label: its?.label ?? null, used: its !== undefined };
    }),
    browsersMissing: missing.flatMap((one) =>
      one.kind === "browser"
        ? [{ need: one.need, label: one.label, sites: one.adds?.length ? one.adds : one.sites, asked: isAsked(one.id) }]
        : [],
    ),
    people: itsPeople.map((one) => {
      const its = asksToCome.find(({ need }) => need === one.need);
      return { ...one, label: its?.label ?? null, used: its !== undefined };
    }),
    peopleMissing: missing.flatMap((one) =>
      one.kind === "person" ? [{ need: one.need, label: one.label, asked: isAsked(one.id) }] : [],
    ),
    view: viewReach
      ? {
          label: asksView?.label ?? null,
          approvedAt: viewReach.approvedAt,
          used: asksView !== null,
          hears: version?.declaration.lentView?.hears ?? false,
          lent: viewsLent,
        }
      : null,
    viewMissing: viewMissing ? { label: viewMissing.label, asked: isAsked(viewMissing.id) } : null,
    makes: MAKES.flatMap((what) => {
      const one = makes.find((its) => its.what === what);
      if (!one) return [];
      const label = version?.declaration.makes?.[what]?.label ?? null;
      return [{ ...one, label, used: label !== null }];
    }),
    makesMissing: missing.flatMap((one) =>
      one.kind === "makes" ? [{ what: one.what, label: one.label, asked: isAsked(one.id) }] : [],
    ),
    schedules,
    notifies,
    tools: { count: tools.length, offered: tools.filter(({ tool }) => offered.has(tool)).length },
    request: open ? await requestView(db, open, app, viewer) : null,
  };
}

const readsIn = (reads: readonly ReadsOfPlace[], need: string) =>
  reads.find((one) => one.need === need)?.days ?? new Array<number>(READS_SHOWN_DAYS).fill(0);

/* Deciding. */

const notManager = () =>
  new ForbiddenError("Your roles don't let you manage Workspace apps", "workspace_app.not_manager");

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
export interface ReachApproval extends ReachChoice {
  id: string;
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
  const toGoLive: { version: AppVersion; over: string | null }[] = [];
  const answer = await onOpen(deps, asking, async (tx, row, app, membership) => {
    if (!can(membership, "manage_apps")) throw notManager();
    // During a hold people take away and don't add (ADR 0414 §2): it can be declined, and its approval waits.
    if (approve.length > 0) await assertAppCanWork(tx, app);
    const pieces = piecesOf(row);
    if (approve.some(({ id }) => !pieces.some((piece) => piece.id === id)))
      throw new ValidationError("The request asks for no such thing", "workspace_app.no_such_piece");
    const { named, waits, opens } = await versionsOf(tx, row, app);
    const { declaration } = opens;
    const approved: string[] = [];
    // Whom it opens to first: of the private channels it reads already they are told, and a place of this very request says
    // itself that whoever the app is open to may come to see it.
    for (const piece of [...pieces.filter(ofPeople), ...pieces.filter((one) => !ofPeople(one))]) {
      const choice = chosen.get(piece.id);
      if (!choice) {
        await auditReach(tx, app, "declined", piece, { userId });
        continue;
      }
      const done = await approvePiece(tx, piece, { app, declaration, by: userId, choice });
      if (!done) continue;
      approved.push(piece.id);
      // A tool's own entry says what was chosen of it (`offerTool`).
      if (piece.kind !== "tool") await auditReach(tx, app, "approved", piece, { userId }, done === true ? {} : done);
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
    if (waits && !named.held) toGoLive.push({ version: named, over: app.liveVersionId });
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
  // The Version it names goes live now, over the one that was live as the person decided, with its App migrations and built
  // again where its build is gone, unless it waits for more or its builder still tries it. Where that comes to nothing, what
  // was approved stands, and its owner is offered the Version as any other.
  for (const { version, over } of toGoLive) {
    if ((await waitsNow(deps.db, version)).length > 0) continue;
    await publishVersion(deps, version, { over, by: { userId } }).catch((error) =>
      deps.log?.warn("an approved app's Version didn't go live", {
        appId: version.appId,
        // A refusal's words may quote the app's source.
        error: error?.code ?? String(error),
      }),
    );
  }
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
export async function reachChanged(deps: ReachDeps, orgId: string, app: string): Promise<void> {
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
    source: { requestId: open.id, workspaceAppId: appId, label: app.name },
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

/**
 * The app's open request that asks for what a Version waits for, all of it, whichever Version it names. For the live one,
 * what it came to ask: a request that stood before is none.
 */
export async function requestOf(
  db: Executor,
  version: AppVersion,
): Promise<{ id: string; sent: boolean; version: number } | null> {
  const [found] = await db
    .select({ row: workspaceAppRequests, number: workspaceAppVersions.number, live: workspaceApps.liveVersionId })
    .from(workspaceAppRequests)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceAppRequests.versionId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, workspaceAppRequests.appId))
    .where(and(eq(workspaceAppRequests.appId, version.appId), eq(workspaceAppRequests.status, "pending")));
  if (!found) return null;
  const { row, number, live } = found;
  const asked = new Set(piecesOf(row).map(({ id }) => id));
  const missing = await missingPieces(db, version);
  const itsOwn =
    live === version.id
      ? row.versionId === version.id && row.createdAt >= version.createdAt
      : missing.length > 0 && missing.every(({ id }) => asked.has(id));
  return itsOwn ? { id: row.id, sent: row.sentAt !== null, version: number } : null;
}

export type { AppLevel, ReachPiece, ReachPieceView, ReachSubject };
