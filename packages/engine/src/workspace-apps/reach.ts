/**
 * The pieces of an app's Reach (ADR 0401 §3): what each kind of widening is, what a person reads of it and what approving
 * it does. A new kind of piece is a new member of `ReachPiece` and a new entry of `KINDS`. One that a Version can't go live
 * without joins the app's request in `askToGoLive` (`requests.ts`), and one it can, in `askForNewTools`.
 */
import { and, type Executor, eq, isNull, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../audit";
import {
  type AccountToApprove,
  approvedAccounts,
  approvedOf,
  declaredAccounts,
  everyHost,
  fieldsOf,
  readsField,
} from "./accounts/approved";
import type { WorkspaceApp } from "./apps";
import type { AgentToApprove } from "./assignments/approved";
import { type AgentChoice, bindAgent } from "./assignments/bind";
import { appToolName } from "./call";
import { bindPerson, type PersonToApprove } from "./hand-offs/people";
import { ANY_SITE, type AppHost, declaredHosts, hostsToApprove } from "./hosts";
import { listenerOf } from "./listeners/approved";
import { approveMakes, type MakesAsk } from "./made/approved";
import { type AppToolApproval, type AppToolKind, appToolKind, offerTool, toolRow } from "./offers";
import { feedReach } from "./operator-feed";
import type { PlaceToApprove } from "./places/approved";
import { bindPlace, type PlaceChoice } from "./places/bind";
import { answersForPrivate } from "./places/held";
import { endsDraft, trackReachApproved, trackShared } from "./product-events";
import type { AppLevel } from "./seen";
import { type SignInClient, type SignInView, signInView } from "./sign-in/clients";
import { withSignIn } from "./sign-in/service";
import type { AppVersion } from "./versions";
import type { ViewAsk } from "./views/approved";
import type { BrowserToApprove } from "./visits/approved";
import { bindBrowser } from "./visits/bind";
import { approvedWebhooks, type WebhookToApprove, webhookOf } from "./webhooks/approved";
import { type AppWebhookCheck, checkOf } from "./webhooks/check";

const {
  organizationMembers,
  orgRoles,
  users,
  workspaceAppAccountReach,
  workspaceAppAudience,
  workspaceAppHosts,
  workspaceAppListenerReach,
  workspaceAppNoticeOutsiders,
  workspaceAppViewReach,
  workspaceAppWebhooks,
} = schema;

/** Whom an app may be open to beside its owner. */
export type ReachSubject = { type: "everyone" } | { type: "role"; id: string } | { type: "person"; id: string };

/** Someone may use the app, or have it changed. `from`: what they may do already, where the piece is the rest. */
export interface AudiencePiece {
  id: string;
  kind: "audience";
  who: ReachSubject;
  level: AppLevel;
  from?: AppLevel;
}
/** The workspace's agents may be given a tool of the app. `does`: what it may do, as it was asked. */
export interface ToolPiece {
  id: string;
  kind: "tool";
  tool: string;
  does: AppToolKind;
}
/**
 * The app may use an account somebody connects for it (ADR 0408 §7): its credential goes to these hosts and to no other,
 * and the app's code reads these fields itself. `adds`: what is new, where a smaller one was approved.
 */
export interface AccountPiece extends AccountToApprove {
  id: string;
  kind: "account";
}
/** The app may call an outside host. `postReads`: a tool that only reads may `POST` to it too. */
export interface HostPiece {
  id: string;
  kind: "host";
  host: string;
  postReads?: true;
}
/**
 * Outside services may call the app at an address of its own (ADR 0406 §9), with these methods. `unsigned`: by calls whose
 * signature the platform doesn't check. `adds`: what is new, where less was approved.
 */
export interface WebhookPiece extends Omit<WebhookToApprove, "unsigned"> {
  id: string;
  kind: "webhook";
  unsigned?: true;
}
/**
 * The app may read a channel, a folder or the wiki of the workspace, as itself (ADR 0409 §6), or post in a channel (§10):
 * which one, whoever approves it chooses. `adds`: it was given one already, and asks for these too since.
 */
export interface PlacePiece extends PlaceToApprove {
  id: string;
  kind: "place";
}
/** The app may notify someone it isn't open to: they get its words and no way in (ADR 0409 §11). */
export interface NotifyPiece {
  id: string;
  kind: "notify";
  person: string;
}
/** The app may keep a Listener running all the time, whatever keys of it its code starts (ADR 0407 §2). */
export interface ListenerPiece {
  id: string;
  kind: "listener";
  listener: string;
}
/** The app may ask each person who uses it to lend it what they see of the workspace (ADR 0409 §7). `label`: what for. */
export interface ViewPiece {
  id: string;
  kind: "view";
  label: string;
}
/**
 * The app may give an agent work (ADR 0409 §12): which one, and how far it may go, whoever approves it chooses. `label`: what
 * the app says it is for.
 */
export interface AgentPiece extends AgentToApprove {
  id: string;
  kind: "agent";
}
/** The app may make files, wiki pages or tasks in the workspace (ADR 0409 §9). `label`: what it makes them for. */
export interface MakesPiece extends MakesAsk {
  id: string;
  kind: "makes";
}
/**
 * The app may drive a browser on a connected computer, held to these sites (ADR 0411 §2): which computer, whoever approves
 * it chooses. It is a full browser, and only the page's own address is checked. `adds`: the sites that are new.
 */
export interface BrowserPiece extends BrowserToApprove {
  id: string;
  kind: "browser";
}
/** The app may ask a person to come to a page of its browser (ADR 0411 §10): whom, whoever approves it chooses. */
export interface PersonPiece extends PersonToApprove {
  id: string;
  kind: "person";
}
/** The app may read any public site. */
export interface WebPiece {
  id: string;
  kind: "web";
  anywhere: true;
}
/**
 * One widening, as a request keeps it. `anywhere`: it lets the app reach any address, not one that is named, so a person
 * ticks it by itself.
 */
export type ReachPiece = (
  | AudiencePiece
  | NotifyPiece
  | ToolPiece
  | AccountPiece
  | HostPiece
  | WebPiece
  | WebhookPiece
  | PlacePiece
  | ListenerPiece
  | ViewPiece
  | AgentPiece
  | BrowserPiece
  | PersonPiece
  | MakesPiece
) & {
  anywhere?: true;
};
type PieceOf<K extends ReachPiece["kind"]> = Extract<ReachPiece, { kind: K }>;

/** What of a tool its row on a request shows, beside what the piece keeps. */
export interface ToolPieceView extends ToolPiece {
  title: string;
  description: string;
  /** Whether a call asks a person first, unless whoever approves it says otherwise. */
  choice: AppToolApproval;
  decides: boolean;
}
/** What of an account its row shows: every field a person will fill in, the ones the app's code reads marked. */
export interface AccountPieceView extends AccountPiece {
  fields: { name: string; label: string | null; kind: "secret" | "plain" | "certificate"; readable: boolean }[];
  /** Where a person signs in at its service: with which of the workspace's Sign-in clients, or that none is saved yet. */
  signsIn?: SignInView;
}
/** What of a webhook its row shows: how its calls are checked, and the methods the app's code answers by itself. */
export interface WebhookPieceView extends WebhookPiece {
  check: AppWebhookCheck;
  respond: string[];
}
/** What of whom it opens to its row shows. */
export interface AudiencePieceView extends AudiencePiece {
  /**
   * The private channels the app reads, which whoever it opens to may come to see through it, and how many people more they
   * are. Null for one whose name the reader may not know. Only a member of them all approves it.
   */
  privately?: { places: (string | null)[]; more: number; member: boolean };
}
/** What of a place its row shows. `now`: the one it was given already, which a person may know of. */
export interface PlacePieceView extends PlacePiece {
  now?: string;
}
/** What of a browser its row shows. `now`: the id of the computer the app has already, which all of its browsers share. */
export interface BrowserPieceView extends BrowserPiece {
  now?: string;
}
/** What of a Listener its row shows: the hosts it may hold connections open to. `*`: any public site. */
export interface ListenerPieceView extends ListenerPiece {
  hosts: string[];
}
export type ReachPieceView = (
  | AudiencePieceView
  | PlacePieceView
  | NotifyPiece
  | ToolPieceView
  | AccountPieceView
  | HostPiece
  | WebPiece
  | WebhookPieceView
  | ListenerPieceView
  | ViewPiece
  | AgentPiece
  | BrowserPieceView
  | PersonPiece
  | MakesPiece
) & {
  anywhere?: true;
};

/** What a person chose of a piece as they approved it. */
export interface ReachChoice {
  approval?: AppToolApproval;
  /** Of a place: which one. */
  place?: PlaceChoice;
  /** Of an agent it gives work to: which one, and how far that may go. */
  agent?: AgentChoice;
  /** Of a browser: the id of the computer it runs on. Left out: the one the app has. */
  computer?: string;
  /** Of a person it may ask to come: whom, by their id. */
  person?: string;
  /** Of whom it opens to: they were told of the private channels the app reads. Of a place: that the channel is private. */
  knowsPrivate?: boolean;
}

export type ReachApp = Pick<WorkspaceApp, "id" | "orgId" | "handle" | "name">;
type Declaration = AppVersion["declaration"];

interface Approving {
  app: ReachApp;
  /** Of the Version the request names. */
  declaration: Declaration;
  by: string;
  choice: ReachChoice;
}

/** What of the app and its workspace a piece's row tells beside the piece. */
export interface ReachViewedFrom {
  appId: string;
  clients: readonly SignInClient[];
  /** What it says of each one it would open to, by the piece's id. */
  privately: ReadonlyMap<string, AudiencePieceView["privately"]>;
  /** The channel each of its Needs is bound to, of those the reader may know. */
  places: ReadonlyMap<string, string>;
  /** The computer the app's browsers run on. */
  computer: string | null;
}

interface ReachKind<P extends ReachPiece> {
  /** Null: the Version the request names has no such thing. */
  view(piece: P, declaration: Declaration, from: ReachViewedFrom): ReachPieceView | null;
  /**
   * Widens the app's Reach by it, in a transaction that holds the app's row. False: it is gone. A record: what its audit
   * entry says beside the piece.
   */
  approve(tx: Executor, piece: P, approving: Approving): Promise<boolean | Record<string, unknown>>;
}

/** Every kind of piece there is. */
const KINDS: { [K in ReachPiece["kind"]]: ReachKind<PieceOf<K>> } = {
  audience: {
    view(piece, _, { privately }) {
      const its = privately.get(piece.id);
      return its ? { ...piece, privately: its } : piece;
    },
    async approve(tx, { who, level }, { app, by, choice }) {
      // Whoever left the workspace since, and a role that was deleted, are nobody to open it to.
      if (!(await isThere(tx, app.orgId, who))) return false;
      // Whoever may use it already sees no more of what it reads.
      const [has] = await tx
        .select({ id: workspaceAppAudience.id })
        .from(workspaceAppAudience)
        .where(audienceRow(app.id, who));
      if (!has) await answersForPrivate(tx, app, by, choice.knowsPrivate === true);
      await openTo(tx, app, who, level, by);
      return true;
    },
  },
  notify: {
    view: (piece) => piece,
    async approve(tx, { person }, { app, by }) {
      if (!(await isThere(tx, app.orgId, { type: "person", id: person }))) return false;
      await tx
        .insert(workspaceAppNoticeOutsiders)
        .values({ orgId: app.orgId, appId: app.id, userId: person, approvedByUserId: by })
        .onConflictDoNothing();
      return true;
    },
  },
  tool: {
    view(piece, declaration) {
      const row = toolRow(declaration, piece.tool);
      return row && { ...piece, ...row };
    },
    async approve(tx, { tool, does }, { app, declaration, by, choice }) {
      await offerTool(tx, app, declaration, { tool, kind: does, approval: choice.approval }, by);
      return true;
    },
  },
  account: {
    view(piece, { accounts }, { appId, clients }) {
      const declared = Object.hasOwn(accounts, piece.account) ? accounts[piece.account] : undefined;
      if (!declared) return null;
      const fields = fieldsOf(declared).map(([name, field]) => ({
        name,
        label: field.label ?? null,
        kind: field.field,
        readable: readsField(field),
      }));
      const { signIn } = piece;
      return { ...piece, fields, ...(signIn ? { signsIn: signInView(clients, appId, signIn) } : {}) };
    },
    async approve(tx, { account, own = false, hosts, readable, signIn, held }, { app, by }) {
      // What was approved before goes on: a Version from then may still be gone back to.
      const has = approvedOf(await approvedAccounts(tx, app.id), { account, own });
      const set = {
        hosts: [...new Set([...(has?.hosts ?? []), ...hosts])],
        readable: [...new Set([...(has?.readable ?? []), ...readable])],
        held: held ?? has?.held ?? false,
        signIns: signIn ? withSignIn(has?.signIns ?? [], signIn) : (has?.signIns ?? []),
        approvedByUserId: by,
        approvedAt: new Date(),
      };
      const { appId: itsApp, account: itsName, own: itsOwn } = workspaceAppAccountReach;
      await tx
        .insert(workspaceAppAccountReach)
        .values({ orgId: app.orgId, appId: app.id, account, own, ...set })
        .onConflictDoUpdate({ target: [itsApp, itsName, itsOwn], set });
      return true;
    },
  },
  host: {
    view: (piece) => piece,
    async approve(tx, { host, postReads }, { app, by }) {
      await approveHost(tx, app, { host, postReads: postReads ?? false }, by);
      return true;
    },
  },
  web: {
    view: (piece) => piece,
    async approve(tx, _, { app, by }) {
      await approveHost(tx, app, { host: ANY_SITE, postReads: false }, by);
      return true;
    },
  },
  place: {
    view(piece, _, { places }) {
      const now = places.get(piece.need);
      return now ? { ...piece, now } : piece;
    },
    async approve(tx, piece, { app, by, choice }) {
      const { name, channelId, history } = await bindPlace(tx, app, piece, choice.place, {
        by,
        knowsPrivate: choice.knowsPrivate === true,
      });
      return {
        ...(name ? { place: name } : {}),
        ...(channelId ? { placeChannelId: channelId } : {}),
        ...(piece.is === "channel" ? { history, posts: piece.posts === true } : {}),
      };
    },
  },
  webhook: {
    view(piece, declaration) {
      const declared = webhookOf(declaration, piece.webhook);
      return declared ? { ...piece, check: checkOf(declared.signature), respond: declared.respond } : null;
    },
    async approve(tx, { webhook: name, methods, unsigned }, { app, by }) {
      // What was approved before goes on. The address is its name's for good, whatever became of it meanwhile (ADR 0406 §3).
      const has = (await approvedWebhooks(tx, app.id)).find(({ webhook }) => webhook === name);
      const set = {
        methods: [...new Set([...(has?.methods ?? []), ...methods])].sort(),
        unsigned: unsigned === true || has?.unsigned === true,
        approvedByUserId: by,
        approvedAt: new Date(),
      };
      await tx
        .insert(workspaceAppWebhooks)
        .values({ orgId: app.orgId, appId: app.id, name, keyId: crypto.randomUUID(), ...set })
        .onConflictDoUpdate({ target: [workspaceAppWebhooks.appId, workspaceAppWebhooks.name], set });
      return true;
    },
  },
  listener: {
    view: (piece, declaration) =>
      listenerOf(declaration, piece.listener) && {
        ...piece,
        hosts: [
          ...new Set(
            everyHost({ hosts: declaredHosts(declaration), accounts: declaredAccounts(declaration) }).map(
              ({ host }) => host,
            ),
          ),
        ],
      },
    async approve(tx, { listener: name }, { app, by }) {
      await tx
        .insert(workspaceAppListenerReach)
        .values({ orgId: app.orgId, appId: app.id, name, approvedByUserId: by })
        .onConflictDoNothing();
      return true;
    },
  },
  view: {
    view: (piece) => piece,
    async approve(tx, _, { app, by }) {
      await tx
        .insert(workspaceAppViewReach)
        .values({ orgId: app.orgId, appId: app.id, approvedByUserId: by })
        .onConflictDoNothing();
      return true;
    },
  },
  agent: {
    view: (piece) => piece,
    async approve(tx, { need }, { app, by, choice }) {
      const { id, name, level } = await bindAgent(tx, app, need, choice.agent, by);
      return { agentId: id, agentName: name, level };
    },
  },
  browser: {
    view: (piece, _, { computer }) => (computer ? { ...piece, now: computer } : piece),
    async approve(tx, piece, { app, by, choice }) {
      const { id, name } = await bindBrowser(tx, app, piece, choice.computer, by);
      return { machineId: id, computer: name };
    },
  },
  person: {
    view: (piece) => piece,
    async approve(tx, { need }, { app, by, choice }) {
      const { id, name } = await bindPerson(tx, app, need, choice.person, by);
      return { personId: id, name };
    },
  },
  makes: {
    view: (piece) => piece,
    async approve(tx, { what }, { app, by }) {
      await approveMakes(tx, app, what, by);
      return true;
    },
  },
};
const kindOf = <P extends ReachPiece>(piece: P) => KINDS[piece.kind] as unknown as ReachKind<P>;

export const viewPiece = (piece: ReachPiece, declaration: Declaration, from: ReachViewedFrom) =>
  kindOf(piece).view(piece, declaration, from);
export const approvePiece = (tx: Executor, piece: ReachPiece, approving: Approving) =>
  kindOf(piece).approve(tx, piece, approving);

/* The audience. */

export const subjectId = (who: ReachSubject) =>
  who.type === "everyone" ? "audience:everyone" : `audience:${who.type}:${who.id}`;
export const audiencePiece = (who: ReachSubject, level: AppLevel, from?: AppLevel): AudiencePiece => ({
  id: subjectId(who),
  kind: "audience",
  who,
  level,
  ...(from ? { from } : {}),
});

/** Has the app open to them at this level, as `by` approved. */
export async function openTo(
  tx: Executor,
  app: Pick<ReachApp, "id" | "orgId">,
  who: ReachSubject,
  level: AppLevel,
  by: string,
): Promise<void> {
  const shares = await endsDraft(tx, app);
  await tx
    .insert(workspaceAppAudience)
    .values({ orgId: app.orgId, appId: app.id, ...subjectColumns(who), level, approvedByUserId: by })
    .onConflictDoUpdate({
      target: [workspaceAppAudience.appId, workspaceAppAudience.userId, workspaceAppAudience.roleId],
      set: { level, approvedByUserId: by, approvedAt: new Date() },
    });
  if (shares) await trackShared(tx, app, by);
}

const subjectColumns = (who: ReachSubject) => ({
  userId: who.type === "person" ? who.id : null,
  roleId: who.type === "role" ? who.id : null,
});
export const subjectOf = ({
  userId,
  roleId,
}: Pick<typeof workspaceAppAudience.$inferSelect, "userId" | "roleId">): ReachSubject =>
  userId ? { type: "person", id: userId } : roleId ? { type: "role", id: roleId } : { type: "everyone" };

/** Whether it is someone of the workspace: a member, or a role other than everyone's own. */
export async function isThere(db: Executor, orgId: string, who: ReachSubject): Promise<boolean> {
  if (who.type === "everyone") return true;
  const [found] =
    who.type === "person"
      ? await db
          .select({ id: organizationMembers.userId })
          .from(organizationMembers)
          .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, who.id)))
      : await db
          .select({ id: orgRoles.id })
          .from(orgRoles)
          .where(and(eq(orgRoles.orgId, orgId), eq(orgRoles.id, who.id), eq(orgRoles.kind, "custom")));
  return found !== undefined;
}

/** The row of the audience that is this one's. */
export function audienceRow(appId: string, who: ReachSubject) {
  const { userId, roleId } = subjectColumns(who);
  return and(
    eq(workspaceAppAudience.appId, appId),
    userId === null ? isNull(workspaceAppAudience.userId) : eq(workspaceAppAudience.userId, userId),
    roleId === null ? isNull(workspaceAppAudience.roleId) : eq(workspaceAppAudience.roleId, roleId),
  );
}

/** Someone beyond the audience whom the app may notify. */
export const notifyPiece = (person: string): NotifyPiece => ({ id: `notify:${person}`, kind: "notify", person });

/* The tools. */

export const toolPieceId = (tool: string) => `tool:${tool}`;
/** The pieces that would offer agents the tools of a Version that `wanted` picks. A tool for the page alone is none. */
export const toolPieces = (declaration: Declaration, wanted: (tool: string) => boolean): ToolPiece[] =>
  declaration.tools.flatMap((tool) => {
    const name = appToolName(tool);
    if (!tool.agents || !wanted(name)) return [];
    return [{ id: toolPieceId(name), kind: "tool" as const, tool: name, does: appToolKind(tool, declaration) }];
  });

/* The accounts. */

export const accountPiece = (one: AccountToApprove): AccountPiece => ({
  id: `account:${one.account}`,
  kind: "account",
  ...one,
});

/* The webhooks. */

export const webhookPiece = ({ unsigned, adds, ...one }: WebhookToApprove): WebhookPiece => ({
  id: `webhook:${one.webhook}`,
  kind: "webhook",
  ...one,
  ...(unsigned ? { unsigned } : {}),
  ...(adds ? { adds } : {}),
});

/* The Listeners. */

export const listenerPiece = (listener: string): ListenerPiece => ({
  id: `listener:${listener}`,
  kind: "listener",
  listener,
});

/* The agents it gives work to. */

export const agentPiece = (one: AgentToApprove): AgentPiece => ({ id: `agent:${one.need}`, kind: "agent", ...one });

/* The browsers it drives. */

export const browserPiece = (one: BrowserToApprove): BrowserPiece => ({
  id: `browser:${one.need}`,
  kind: "browser",
  ...one,
});

/* The people it asks to come to a page. */

export const personPiece = (one: PersonToApprove): PersonPiece => ({
  id: `person:${one.need}`,
  kind: "person",
  ...one,
});

/* What people see of the workspace. */

export const personsViewPiece = ({ label }: ViewAsk): ViewPiece => ({ id: "view", kind: "view", label });

/* What it makes in the workspace. */

export const makesPiece = (one: MakesAsk): MakesPiece => ({ id: `makes:${one.what}`, kind: "makes", ...one });

/* The places of the workspace. */

export const placePiece = (one: PlaceToApprove): PlacePiece => ({ id: `place:${one.need}`, kind: "place", ...one });

/* The outside hosts. */

export const hostPiece = ({ host, postReads }: AppHost): HostPiece | WebPiece =>
  host === ANY_SITE
    ? { id: "web", kind: "web", anywhere: true }
    : { id: `host:${host}`, kind: "host", host, ...(postReads ? { postReads } : {}) };
/** The pieces that would let a Version call what it declares and nobody approved. */
export const hostPieces = (declared: readonly AppHost[], approved: readonly AppHost[]) =>
  hostsToApprove(declared, approved).map(hostPiece);

/** One that is approved already is asked for again only as its `POST` comes to read. */
const approveHost = (tx: Executor, app: ReachApp, { host, postReads }: AppHost, by: string) =>
  tx
    .insert(workspaceAppHosts)
    .values({ orgId: app.orgId, appId: app.id, host, postReads, approvedByUserId: by })
    .onConflictDoUpdate({
      target: [workspaceAppHosts.appId, workspaceAppHosts.host],
      set: {
        postReads: sql`${workspaceAppHosts.postReads} or excluded.post_reads`,
        approvedByUserId: by,
        approvedAt: new Date(),
      },
    });

/* The audit log. */

/** Who acts: a person, or an agent and the person it acts for. */
export interface ReachActor {
  userId: string | null;
  agentId?: string | null;
}

/** Whom a piece is about, by the name it has now: a log is read long after. */
async function nameOf(db: Executor, piece: ReachPiece): Promise<{ name?: string }> {
  const who = piece.kind === "notify" ? { type: "person", id: piece.person } : piece.kind === "audience" && piece.who;
  if (!who || !("id" in who)) return {};
  const { type, id } = who;
  const [found] =
    type === "person"
      ? await db.select({ name: users.name }).from(users).where(eq(users.id, id))
      : await db.select({ name: orgRoles.name }).from(orgRoles).where(eq(orgRoles.id, id));
  return found ?? {};
}

/** Whose entry in the audit log it is: an agent's on behalf of whoever it did it for, a person's, or the server's own. */
export const auditedAs = ({ userId, agentId }: ReachActor) => ({
  actor: agentId
    ? { type: "agent" as const, id: agentId }
    : userId
      ? { type: "person" as const, id: userId }
      : { type: "system" as const, id: null },
  onBehalfOfUserId: agentId ? userId : null,
});

/** An entry for one piece asked, approved, declined or taken back (ADR 0414 §12). */
export async function auditReach(
  tx: Executor,
  app: ReachApp,
  what: "requested" | "approved" | "declined" | "taken_back",
  piece: ReachPiece,
  by: ReachActor,
  more: Record<string, unknown> = {},
) {
  const { id: _, ...asked } = piece;
  await recordAudit(tx, {
    orgId: app.orgId,
    ...auditedAs(by),
    action: `workspace_app.reach_${what}`,
    target: { type: "workspace_app", id: app.id },
    details: { app: app.name, handle: app.handle, ...asked, ...(await nameOf(tx, piece)), ...more },
  });
  if (what === "approved" || what === "taken_back") await feedReach(tx, app, by.userId, what, piece.kind);
  // A tool's is told as it is offered (`offerTool`).
  if (what === "approved" && by.userId) await trackReachApproved(tx, app, by.userId, piece.kind);
}
