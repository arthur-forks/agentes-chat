/**
 * An app's tools for agents (ADR 0409 §2): what each may do, which of them the workspace's agents can be given and
 * whether a call asks, as someone who manages its apps decided. Which agent has which is `agent_scopes`' to say, with the
 * app's id for a connection, and an offer that ends takes with it what was given of that one tool.
 */
import { createHash } from "node:crypto";
import { and, asc, type Database, type Executor, eq, inArray, isNull, or, schema, sql } from "@agenteschat/db";
import { ACCESS_COLUMNS, type AgentAccessFields, listsAgentTo } from "../audience";
import { recordAudit } from "../audit";
import { caches } from "../cache";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { can, type Membership, requireActiveMembership } from "../organizations";
import { areAppsOn, grantKey, isAllowed, toolAccess, toolAllowScope, toolDenyScope } from "../tools/scopes";
import type { WorkspaceApp } from "./apps";
import { appToolName } from "./call";
import { isUpdating } from "./migrations";
import { feedReach } from "./operator-feed";
import { trackReachApproved } from "./product-events";
import { auditedAs, type ReachApp, toolPieceId } from "./reach";
import { appArchived, dropAsked } from "./requests";
import { appNamed, isAppSql, managesApp } from "./seen";
import { type AppPauseReason, type AppStanding, assertAppCanWork, heldSql, isAppHeld, pausesSql } from "./standing";
import { type AppVersion, versionOf } from "./versions";

const {
  agentScopes,
  agents,
  approvalRules,
  approvals,
  routines,
  workspaceApps,
  workspaceAppTools,
  workspaceAppVersions,
} = schema;

export type AppToolKind = schema.WorkspaceAppToolKind;
export type AppToolApproval = schema.WorkspaceAppToolApproval;
type Declaration = AppVersion["declaration"];
type AppTool = Declaration["tools"][number];
type Offer = typeof workspaceAppTools.$inferSelect;

/** Whether anything the app does can leave the workspace: it holds an App account, calls an outside host or posts to a channel. */
const reachesOutside = ({ accounts, hosts, needs }: Declaration) =>
  Object.keys(accounts).length > 0 ||
  hosts.length > 0 ||
  Object.values(needs).some((one) => one.need === "channel" && one.post);

/** What a tool may do. The one place that says so: whatever comes to widen an app's Reach outside is asked for here. */
export function appToolKind(tool: Pick<AppTool, "kind">, declaration: Declaration): AppToolKind {
  if (tool.kind === "read") return "read";
  return reachesOutside(declaration) ? "external" : "internal";
}
const WIDTH: Record<AppToolKind, number> = { read: 0, internal: 1, external: 2 };
const ASKS: Record<AppToolApproval, number> = { never: 0, app: 1, ask: 2 };

/** What an agent holds to call them, beside the whole app (`connector:*`) and one by its name. */
export const APP_READ_SCOPE = "app:read";
export const APP_WRITE_SCOPE = "app:write";
export const appToolScope = (kind: AppToolKind) => (kind === "read" ? APP_READ_SCOPE : APP_WRITE_SCOPE);

/** What a Workspace app goes by among the connectors an agent may be given (the apps' `WORKSPACE_APP`). */
export const WORKSPACE_APP = "workspace_app";
/** On a join of an agent's grants: the app one names for its connection, but one the operator holds. None where apps are off. */
export const grantedApp = () =>
  and(
    eq(workspaceApps.id, agentScopes.connectionId),
    isNull(workspaceApps.archivedAt),
    sql`not ${heldSql}`,
    areAppsOn() ? undefined : sql`false`,
  );

const NO_CONNECTION = grantKey(null, "");
/** The connections an agent holds something of, a Workspace app's among them. */
export const heldConnections = (granted: Iterable<string>): string[] => [
  ...new Set([...granted].filter((key) => !key.startsWith(NO_CONNECTION)).map((key) => key.slice(0, key.indexOf("|")))),
];

/** What every provider takes for a tool's name. */
const TOOL_NAME_CHARS = 64;

/**
 * The name an agent sees: `<handle>_orders_list` for `orders.list`. The build refuses two tools of an app that come to
 * one name, and a name too long ends in a mark of its own, so that it stays the same from Version to Version.
 */
export function agentToolName(handle: string, tool: Pick<AppTool, "path">): string {
  const name = `${handle}_${tool.path.join("_")}`;
  if (name.length <= TOOL_NAME_CHARS) return name;
  const mark = createHash("sha256").update(tool.path.join(".")).digest("hex").slice(0, 8);
  return `${name.slice(0, TOOL_NAME_CHARS - mark.length - 1)}_${mark}`;
}

/** A tool agents may be given. */
export interface OfferedAppTool {
  tool: AppTool;
  /** The name an agent sees. */
  name: string;
  kind: AppToolKind;
  approval: AppToolApproval;
}

/** What of the offers holds for a Version: a tool it no longer has, keeps to its page or lets do more is not offered. */
function offeredOf(handle: string, declaration: Declaration, offers: readonly Offer[]): OfferedAppTool[] {
  const byTool = new Map(offers.map((offer) => [offer.tool, offer]));
  return declaration.tools.flatMap((tool) => {
    const offer = byTool.get(appToolName(tool));
    const kind = appToolKind(tool, declaration);
    if (!offer || !tool.agents || WIDTH[kind] > WIDTH[offer.kind]) return [];
    return [{ tool, name: agentToolName(handle, tool), kind, approval: offer.approval }];
  });
}

export interface AppOffering {
  app: Pick<WorkspaceApp, "id" | "orgId" | "handle" | "name" | "ownerUserId">;
  version: AppVersion;
  tools: OfferedAppTool[];
  standing: AppStanding;
}

/**
 * The workspace's apps that agents may be given tools of, by name. None where apps are off. `ids`: only these.
 */
export async function appOfferings(db: Executor, orgId: string, ids?: readonly string[]): Promise<AppOffering[]> {
  if (!areAppsOn() || ids?.length === 0) return [];
  return offeringsOf(await offersIn(db, orgId, ids));
}

/** The same for what an agent reads: nothing of an app the operator holds is in a prompt (ADR 0414 §10). */
export const appsForPrompt = async (db: Executor, orgId: string, ids: readonly string[]): Promise<AppOffering[]> =>
  (await appOfferings(db, orgId, ids)).filter(({ standing }) => !isAppHeld(standing));

/**
 * One of them as it is now, for a call: null where agents are offered nothing of it any more. `updating`: its tables are
 * being changed for its next Version, so what is read here is about to go (`onceUpdated`).
 */
export async function appOfferingNow(
  db: Executor,
  { orgId, id }: Pick<WorkspaceApp, "id" | "orgId">,
): Promise<{ offering: AppOffering | null; updating: boolean }> {
  const rows = areAppsOn() ? await offersIn(db, orgId, [id], { updating: isUpdating }) : [];
  return { offering: offeringsOf(rows)[0] ?? null, updating: rows.some(({ updating }) => updating) };
}

/**
 * Whether a person took a tool back from every agent while a call of it runs in `runs`: what the running call asks. Its
 * app Archived, or a later Version that has the tool no more or lets it do more, ends no call that runs (ADR 0402 §7):
 * the offer went with the Version there, and nobody took it. `name`: what the tool is called now.
 */
export async function offerWhileRunning(
  db: Executor,
  { id }: Pick<WorkspaceApp, "id">,
  { tool, kind }: Pick<OfferedAppTool, "tool" | "kind">,
  runs: Pick<AppVersion, "id">,
): Promise<{ stands: "taken_back" | "until_it_ends" } | { stands: "offered"; name: string; kind: AppToolKind }> {
  const path = appToolName(tool);
  const [found] = await db
    .select({ app: workspaceApps, version: workspaceAppVersions, offer: workspaceAppTools.tool })
    .from(workspaceApps)
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .leftJoin(workspaceAppTools, and(eq(workspaceAppTools.appId, workspaceApps.id), eq(workspaceAppTools.tool, path)))
    .where(eq(workspaceApps.id, id));
  if (!found) return { stands: "taken_back" };
  const { app, version, offer } = found;
  const declaration = version && versionOf(version).declaration;
  const now = declaration?.tools.find((one) => one.agents && appToolName(one) === path);
  const does = now && declaration ? appToolKind(now, declaration) : null;
  if (version?.id !== runs.id && (does === null || WIDTH[does] > WIDTH[kind])) return { stands: "until_it_ends" };
  if (offer === null || does === null) return { stands: "taken_back" };
  if (app.archivedAt) return { stands: "until_it_ends" };
  return { stands: "offered", name: agentToolName(app.handle, tool), kind: does };
}

const offersIn = <T extends { updating?: typeof isUpdating }>(
  db: Executor,
  orgId: string,
  ids?: readonly string[],
  more = {} as T,
) =>
  db
    .select({
      app: workspaceApps,
      pauses: pausesSql(),
      version: workspaceAppVersions,
      offer: workspaceAppTools,
      ...more,
    })
    .from(workspaceAppTools)
    .innerJoin(workspaceApps, eq(workspaceApps.id, workspaceAppTools.appId))
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(
      and(
        eq(workspaceAppTools.orgId, orgId),
        isNull(workspaceApps.archivedAt),
        ids && inArray(workspaceAppTools.appId, [...ids]),
      ),
    )
    .orderBy(asc(workspaceApps.name), asc(workspaceApps.handle));

function offeringsOf(
  rows: readonly {
    app: WorkspaceApp;
    pauses: AppPauseReason[];
    version: typeof workspaceAppVersions.$inferSelect;
    offer: Offer;
  }[],
): AppOffering[] {
  const byApp = new Map<string, Omit<AppOffering, "tools"> & { offers: Offer[] }>();
  for (const { app, pauses, version, offer } of rows) {
    const found = byApp.get(app.id);
    const [reason] = pauses;
    const standing: AppStanding = reason ? { state: "paused", reason } : { state: "live" };
    if (found) found.offers.push(offer);
    else byApp.set(app.id, { app, version: versionOf(version), standing, offers: [offer] });
  }
  return [...byApp.values()].flatMap(({ offers, ...offering }) => {
    const tools = offeredOf(offering.app.handle, offering.version.declaration, offers);
    return tools.length > 0 ? [{ ...offering, tools }] : [];
  });
}

/** The workspace's apps, whatever they offer: what a grant may name for a connection. */
export async function workspaceAppIds(db: Executor, orgId: string): Promise<string[]> {
  const rows = await db
    .select({ id: workspaceApps.id })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.orgId, orgId), isAppSql));
  return rows.map(({ id }) => id);
}

/**
 * What a routine's runs do without asking is kept by the agent's name for a tool ("Sempre nesta rotina"), which another
 * app's tool may have later: these names go, or become the tool's new one.
 */
async function settleOwnActions(tx: Executor, orgId: string, names: ReadonlyMap<string, string | null>) {
  if (names.size === 0) return;
  const kept = await tx
    .select({ id: routines.id, ownActions: routines.ownActions })
    .from(routines)
    .where(
      and(
        eq(routines.orgId, orgId),
        or(...[...names.keys()].map((name) => sql`${routines.ownActions} @> ${JSON.stringify([name])}::jsonb`)),
      ),
    )
    .for("update");
  for (const { id, ownActions } of kept)
    await tx
      .update(routines)
      .set({ ownActions: ownActions.flatMap((name) => (names.has(name) ? (names.get(name) ?? []) : name)) })
      .where(eq(routines.id, id));
}

/** A card of the app that is still open can't be approved for good any more: of these tools, or of any. */
const closeAlways = (tx: Executor, app: Pick<WorkspaceApp, "id" | "orgId">, tools?: readonly string[]) =>
  tx
    .update(approvals)
    .set({ approveAlways: null })
    .where(
      and(
        eq(approvals.orgId, app.orgId),
        eq(approvals.connectionId, app.id),
        eq(approvals.status, "pending"),
        tools && inArray(sql`${approvals.approveAlways}->>'tool'`, [...tools]),
      ),
    );

/** Takes from every agent what it was given of these tools by name, and what a person approved for good of them. */
async function takeBack(tx: Executor, app: Pick<WorkspaceApp, "id" | "orgId" | "handle">, paths: readonly string[]) {
  if (paths.length === 0) return;
  const names = paths.map((path) => agentToolName(app.handle, { path: path.split(".") }));
  await tx
    .delete(agentScopes)
    .where(
      and(
        eq(agentScopes.orgId, app.orgId),
        eq(agentScopes.connectionId, app.id),
        inArray(agentScopes.scope, names.map(toolAllowScope)),
      ),
    );
  // The cards before the rules, as a person deciding one takes them.
  await closeAlways(tx, app, [...paths, ...names]);
  await tx
    .delete(approvalRules)
    .where(
      and(
        eq(approvalRules.orgId, app.orgId),
        eq(approvalRules.connectionId, app.id),
        inArray(approvalRules.tool, [...paths]),
      ),
    );
  await settleOwnActions(tx, app.orgId, new Map(names.map((name) => [name, null])));
}

/** Every tool any Version of the app has had: one denied by name, or a routine's own, may not be in the live one. */
async function toolsEver(tx: Executor, appId: string): Promise<AppTool[]> {
  const versions = await tx
    .select({ declaration: workspaceAppVersions.declaration })
    .from(workspaceAppVersions)
    .where(eq(workspaceAppVersions.appId, appId));
  return versions.flatMap(({ declaration }) => (declaration as unknown as Declaration).tools);
}

/** What is offered of an app's tools, and what of it a Version keeps offered and ends. */
async function offersUnder(db: Executor, app: Pick<WorkspaceApp, "id" | "handle">, declaration: Declaration) {
  const offers = await db.select().from(workspaceAppTools).where(eq(workspaceAppTools.appId, app.id));
  const kept = new Map(offeredOf(app.handle, declaration, offers).map((one) => [appToolName(one.tool), one]));
  return { offers, kept, ended: offers.filter(({ tool }) => !kept.has(tool)).map(({ tool }) => tool) };
}
/** The tools agents have now and wouldn't once a Version with this Declaration is live. */
export const endedOffers = async (db: Executor, app: Pick<WorkspaceApp, "id" | "handle">, declaration: Declaration) =>
  (await offersUnder(db, app, declaration)).ended;

/**
 * A Version of the app goes live: the tools it no longer has, keeps to its page or lets do more than was offered are
 * not offered any longer, and one it adds is not offered yet. In the transaction that makes it live, which holds the
 * app's row. The caller forgets the workspace's grants once that is kept (`forgetAppGrants`).
 */
export async function settleAppOffers(
  tx: Executor,
  app: ReachApp,
  declaration: Declaration,
  by: { userId: string | null; agentId?: string | null },
): Promise<void> {
  const { offers, kept, ended } = await offersUnder(tx, app, declaration);
  if (ended.length > 0) {
    await tx
      .delete(workspaceAppTools)
      .where(and(eq(workspaceAppTools.appId, app.id), inArray(workspaceAppTools.tool, ended)));
    await takeBack(tx, app, ended);
    for (const tool of ended) {
      await feedReach(tx, app, by.userId, "taken_back", "tool");
      await recordAudit(tx, {
        orgId: app.orgId,
        ...auditedAs(by),
        action: "workspace_app.tool_withdrawn",
        target: { type: "workspace_app", id: app.id },
        details: { app: app.name, handle: app.handle, tool, reason: "version" },
      });
    }
  }
  // One that came to do less is held to that from now on.
  for (const { tool, kind } of offers) {
    const now = kept.get(tool)?.kind;
    if (now && now !== kind)
      await tx
        .update(workspaceAppTools)
        .set({ kind: now })
        .where(and(eq(workspaceAppTools.appId, app.id), eq(workspaceAppTools.tool, tool)));
  }
}

export const forgetAppGrants = (orgId: string) => caches.scopes.deletePrefix(`${orgId}:`);

/** The app's tools have new names after a new handle: what agents were given and denied by name follows them. */
export async function renameAppGrants(
  tx: Executor,
  app: Pick<WorkspaceApp, "id" | "orgId" | "handle">,
  handle: string,
): Promise<void> {
  const names = new Map(
    (await toolsEver(tx, app.id)).map((tool) => [agentToolName(app.handle, tool), agentToolName(handle, tool)]),
  );
  await closeAlways(tx, app, [...names.keys()]);
  await settleOwnActions(tx, app.orgId, names);
  const named = await tx
    .select({ id: agentScopes.id, scope: agentScopes.scope })
    .from(agentScopes)
    .where(
      and(
        eq(agentScopes.orgId, app.orgId),
        eq(agentScopes.connectionId, app.id),
        or(sql`${agentScopes.scope} like 'tool:%'`, sql`${agentScopes.scope} like 'deny:%'`),
      ),
    );
  const scopes = new Map(
    [...names].flatMap(([from, to]) => [toolAllowScope, toolDenyScope].map((scope) => [scope(from), scope(to)])),
  );
  for (const { id, scope } of named) {
    const to = scopes.get(scope);
    if (to) await tx.update(agentScopes).set({ scope: to }).where(eq(agentScopes.id, id));
  }
}

/** Everything agents were given of an app that is going away: no table takes it along. */
export async function dropAppGrants(
  tx: Executor,
  { orgId, id, handle }: Pick<WorkspaceApp, "id" | "orgId" | "handle">,
): Promise<void> {
  await closeAlways(tx, { orgId, id });
  const names = (await toolsEver(tx, id)).map((tool) => agentToolName(handle, tool));
  await settleOwnActions(tx, orgId, new Map(names.map((name) => [name, null])));
  await tx.delete(agentScopes).where(and(eq(agentScopes.orgId, orgId), eq(agentScopes.connectionId, id)));
  await tx.delete(approvalRules).where(and(eq(approvalRules.orgId, orgId), eq(approvalRules.connectionId, id)));
}

/** A tool of an app as its row shows it (ADR 0409 §2). */
export interface AppToolRow {
  /** As the app's code names it: `orders.list`. */
  tool: string;
  title: string;
  description: string;
  kind: AppToolKind;
  /**
   * `choice`: whether a call asks, as it stands. `app`: its own code decides at each call, which can be chosen only
   * where there is such code (`decides`).
   */
  choice: AppToolApproval;
  decides: boolean;
  offered: boolean;
  /** The agents that have it: how many, and those among them the person may see. */
  agents: { count: number; ids: string[] };
}

export interface AppTools {
  app: { id: string; handle: string; name: string };
  /** Whether the person decides any of it, who manages the workspace's apps. The app's owner reads and takes back. */
  manages: boolean;
  tools: AppToolRow[];
  /** The ones the app keeps for its page (`agents: false`). */
  pageOnly: { tool: string; title: string }[];
}

/** An app's live Version for whoever may look at its tools. Any other person gets the answer of an app that isn't there. */
async function toolsOf(db: Executor, { orgId, userId, app }: Asking, membership: Membership, lock = false) {
  const query = db.select().from(workspaceApps).where(appNamed(orgId, app));
  const [found] = areAppsOn() ? await (lock ? query.for("update") : query) : [];
  if (!found || !managesApp(membership, userId, found.ownerUserId))
    throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
  const [version] = found.liveVersionId
    ? await db.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, found.liveVersionId))
    : [];
  return { app: found, declaration: version ? versionOf(version).declaration : null };
}

interface Asking {
  orgId: string;
  userId: string;
  /** Its handle or its id. */
  app: string;
}

/** Its code decides at each call. Never of one that acts outside: that asks whatever the code says. */
const decides = (tool: Pick<AppTool, "approval">, kind: AppToolKind) => tool.approval === "code" && kind !== "external";

/**
 * Whether a call of it asks, whatever was chosen (`app`: nothing was, so it follows the app's code). A tool that says
 * nothing asks nobody.
 */
export function appToolChoice(
  tool: Pick<AppTool, "approval">,
  kind: AppToolKind,
  chosen: AppToolApproval,
): AppToolApproval {
  if (chosen !== "app") return chosen;
  if (tool.approval === "ask" || kind === "external") return "ask";
  return decides(tool, kind) ? "app" : "never";
}

/** Whether a tool does more than when an agent was given it for a call, or would ask where that call didn't. */
export const outgrew = (now: OfferedAppTool, listed: OfferedAppTool): boolean =>
  WIDTH[now.kind] > WIDTH[listed.kind] || ASKS[choiceOf(now)] > ASKS[choiceOf(listed)];
export const choiceOf = ({ tool, kind, approval }: OfferedAppTool) => appToolChoice(tool, kind, approval);

/** An app's tools with what was decided of each, and which agents have it. */
export async function appTools(db: Database, asking: Asking): Promise<AppTools> {
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const { app, declaration } = await toolsOf(db, asking, membership);
  const offers = await db.select().from(workspaceAppTools).where(eq(workspaceAppTools.appId, app.id));
  const offered = declaration ? offeredOf(app.handle, declaration, offers) : [];
  const holders = await agentsHolding(db, app, offered);
  const all = declaration?.tools ?? [];
  return {
    app: { id: app.id, handle: app.handle, name: app.name },
    manages: can(membership, "manage_apps"),
    tools: all
      .filter(({ agents }) => agents)
      .map((tool) => {
        const name = appToolName(tool);
        const kind = appToolKind(tool, declaration as Declaration);
        const live = offered.find((one) => one.tool === tool);
        const having = holders.get(name) ?? [];
        return {
          tool: name,
          title: tool.title ?? name,
          description: tool.description,
          kind,
          choice: appToolChoice(tool, kind, live?.approval ?? "app"),
          decides: decides(tool, kind),
          offered: live !== undefined,
          agents: {
            count: having.length,
            ids: having.filter((agent) => listsAgentTo(agent, asking.userId, membership)).map(({ id }) => id),
          },
        };
      }),
    pageOnly: all
      .filter(({ agents }) => !agents)
      .map((tool) => ({ tool: appToolName(tool), title: tool.title ?? appToolName(tool) })),
  };
}

/** What each agent holds of the apps, by app and then by agent, in the agents' names' order. */
async function grantsOf(db: Executor, orgId: string, apps: readonly string[]) {
  const rows =
    apps.length === 0
      ? []
      : await db
          .select({
            app: agentScopes.connectionId,
            agent: { id: agents.id, name: agents.name, ...ACCESS_COLUMNS },
            scope: agentScopes.scope,
          })
          .from(agentScopes)
          .innerJoin(agents, eq(agents.id, agentScopes.agentId))
          .where(
            and(
              eq(agentScopes.orgId, orgId),
              inArray(agentScopes.connectionId, [...apps]),
              isNull(agents.deletedAt),
              isNull(agents.archivedAt),
            ),
          )
          .orderBy(asc(agents.name), asc(agents.id));
  const byApp = new Map<string, Map<string, { agent: (typeof rows)[number]["agent"]; granted: Set<string> }>>();
  for (const { app, agent, scope } of rows) {
    if (app === null) continue;
    const byAgent = byApp.get(app) ?? new Map();
    const one = byAgent.get(agent.id) ?? { agent, granted: new Set<string>() };
    one.granted.add(grantKey(app, scope));
    byAgent.set(agent.id, one);
    byApp.set(app, byAgent);
  }
  return byApp;
}
/** Whether an agent that holds these has the tool, by the same reading as a call's. */
const hasTool = (granted: Set<string>, app: string, { name, kind }: Pick<OfferedAppTool, "name" | "kind">) =>
  isAllowed(toolAccess(granted, { name, scope: appToolScope(kind), connectionId: app }));

/** The agents that have each of an app's offered tools. */
async function agentsHolding(db: Executor, app: Pick<WorkspaceApp, "id" | "orgId">, tools: readonly OfferedAppTool[]) {
  const holders = [...((await grantsOf(db, app.orgId, tools.length > 0 ? [app.id] : [])).get(app.id)?.values() ?? [])];
  return new Map(
    tools.map((one) => [
      appToolName(one.tool),
      holders.filter(({ granted }) => hasTool(granted, app.id, one)).map(({ agent }) => agent),
    ]),
  );
}

/** How many agents have any tool of each app, by its id. `counts`: only those it says yes to. */
export async function agentsWithApps(
  db: Executor,
  orgId: string,
  offerings: readonly Pick<AppOffering, "app" | "tools">[],
  counts: (agent: AgentAccessFields & { id: string }) => boolean = () => true,
): Promise<Map<string, number>> {
  const byApp = await grantsOf(
    db,
    orgId,
    offerings.map(({ app }) => app.id),
  );
  return new Map(
    offerings.map(({ app, tools }) => [
      app.id,
      [...(byApp.get(app.id)?.values() ?? [])].filter(
        ({ agent, granted }) => counts(agent) && tools.some((tool) => hasTool(granted, app.id, tool)),
      ).length,
    ]),
  );
}

export interface AppToolDecision {
  /** As the app's code names it. */
  tool: string;
  /** What it does as the person saw it: an offer is of that, not of what a Version made of it meanwhile. */
  kind: AppToolKind;
  offered: boolean;
  /** Only for one that is offered. Left out: as it stands. */
  approval?: AppToolApproval;
}

const offerRow = (appId: string, tool: string) =>
  and(eq(workspaceAppTools.appId, appId), eq(workspaceAppTools.tool, tool));

const auditTool = async (
  tx: Executor,
  app: ReachApp,
  userId: string,
  action: "tool_offered" | "tool_withdrawn" | "tool_approval_set",
  details: { tool: string } & Record<string, unknown>,
) => {
  await recordAudit(tx, {
    orgId: app.orgId,
    actor: { type: "person", id: userId },
    action: `workspace_app.${action}`,
    target: { type: "workspace_app", id: app.id },
    details: { app: app.name, handle: app.handle, ...details },
  });
  if (action !== "tool_approval_set")
    await feedReach(tx, app, userId, action === "tool_offered" ? "approved" : "taken_back", "tool");
};

const toolChanged = () =>
  new ConflictError(
    "The app has a new Version, and this tool isn't what it was: look at it again.",
    "workspace_app.tool_changed",
  );

/**
 * Offers agents a tool of a Version, or changes whether an offered one asks, with its audit entry: in a transaction that
 * holds the app's row, for someone who manages the workspace's apps.
 */
export async function offerTool(
  tx: Executor,
  app: ReachApp,
  declaration: Declaration,
  asked: Pick<AppToolDecision, "tool" | "kind" | "approval">,
  userId: string,
): Promise<void> {
  const tool = declaration.tools.find((one) => appToolName(one) === asked.tool && one.agents);
  if (!tool || appToolKind(tool, declaration) !== asked.kind) throw toolChanged();
  const { kind } = asked;
  if (asked.approval === "app" && !decides(tool, kind))
    throw new ValidationError(
      "This tool has no code that decides whether it asks",
      "workspace_app.tool_decides_nothing",
    );
  const [stored] = await tx.select().from(workspaceAppTools).where(offerRow(app.id, asked.tool));
  // One offered as doing less isn't an offer of this.
  const offer = stored && WIDTH[kind] <= WIDTH[stored.kind] ? stored : undefined;
  const asks = appToolChoice(tool, kind, "app") === "ask";
  const approval = asked.approval ?? offer?.approval ?? (asks ? "ask" : "app");
  if (!offer) {
    await tx
      .insert(workspaceAppTools)
      .values({ orgId: app.orgId, appId: app.id, tool: asked.tool, kind, approval, offeredByUserId: userId })
      .onConflictDoUpdate({
        target: [workspaceAppTools.appId, workspaceAppTools.tool],
        set: { kind, approval, offeredByUserId: userId, offeredAt: new Date() },
      });
    await auditTool(tx, app, userId, "tool_offered", { tool: asked.tool, kind, approval });
    await trackReachApproved(tx, app, userId, "tool");
  } else if (offer.approval !== approval) {
    await tx.update(workspaceAppTools).set({ approval }).where(offerRow(app.id, asked.tool));
    await auditTool(tx, app, userId, "tool_approval_set", { tool: asked.tool, approval, before: offer.approval });
  }
}

/** The tools a Version would still offer agents, by what is offered now: a tool that does more in it is asked again. */
export async function offeredIn(
  db: Executor,
  app: Pick<WorkspaceApp, "id" | "handle">,
  declaration: Declaration,
): Promise<Set<string>> {
  const offers = await db.select().from(workspaceAppTools).where(eq(workspaceAppTools.appId, app.id));
  return new Set(offeredOf(app.handle, declaration, offers).map(({ tool }) => appToolName(tool)));
}

/** The names of the tools an app offers agents. */
export async function offeredTools(db: Executor, appId: string): Promise<Set<string>> {
  const offers = await db
    .select({ tool: workspaceAppTools.tool })
    .from(workspaceAppTools)
    .where(eq(workspaceAppTools.appId, appId));
  return new Set(offers.map(({ tool }) => tool));
}

/** A tool as a request for it shows it. Null: the Version keeps it to its page, or has none by the name. */
export function toolRow(declaration: Declaration, name: string) {
  const tool = declaration.tools.find((one) => appToolName(one) === name && one.agents);
  if (!tool) return null;
  const kind = appToolKind(tool, declaration);
  return {
    title: tool.title ?? name,
    description: tool.description,
    choice: appToolChoice(tool, kind, "app"),
    decides: decides(tool, kind),
  };
}

/**
 * Offers a tool of an app to agents or stops, and says whether its calls ask: for whoever manages the workspace's apps.
 * One the app asks for, or that acts outside, is offered asking every time, and only a person's "never" lifts that: a
 * later Version whose code no longer asks changes nothing.
 */
export async function decideAppTool(db: Database, asking: Asking, decision: AppToolDecision): Promise<AppTools> {
  const { orgId, userId } = asking;
  const membership = await requireActiveMembership(db, userId, orgId);
  await db.transaction(async (tx) => {
    const { app, declaration } = await toolsOf(tx, asking, membership, true);
    // What was offered, the app's owner takes back too (ADR 0401 §3): `toolsOf` lets nobody else through.
    if (decision.offered && !can(membership, "manage_apps"))
      throw new ForbiddenError("Your roles don't let you manage Workspace apps", "workspace_app.not_manager");
    if (!decision.offered) {
      const gone = await tx.delete(workspaceAppTools).where(offerRow(app.id, decision.tool)).returning();
      if (gone.length === 0) return;
      await takeBack(tx, app, [decision.tool]);
      await auditTool(tx, app, userId, "tool_withdrawn", { tool: decision.tool });
      return;
    }
    if (!declaration) throw toolChanged();
    if (app.archivedAt) throw appArchived();
    // Under a hold people take away and do not add (ADR 0414 §2): one that is offered may be made to ask each time.
    const tightens = decision.approval === "ask" && (await offeredIn(tx, app, declaration)).has(decision.tool);
    if (!tightens) await assertAppCanWork(tx, app);
    await offerTool(tx, app, declaration, decision, userId);
    await dropAsked(tx, app.id, toolPieceId(decision.tool));
  });
  forgetAppGrants(orgId);
  return appTools(db, asking);
}
