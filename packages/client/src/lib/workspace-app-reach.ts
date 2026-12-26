/**
 * What a Workspace app asks to reach, as a person reads and decides it (ADR 0401 §4), and who may use it (§3): the ticks,
 * the groups, the words and what a change of access sends, one for the web and the phone. A new kind of piece gets its
 * group in `GROUPS` and its words in `pieceTitle`.
 */
import type { TFunction } from "i18next";
import { useState } from "react";
import type {
  AppAgentLevel,
  WorkspaceAppAccess,
  WorkspaceAppAccessChange,
  WorkspaceAppLevel,
  WorkspaceAppMakes,
  WorkspaceAppReachApproval,
  WorkspaceAppReachPiece,
  WorkspaceAppReachRequest,
  WorkspaceAppSignIn,
  WorkspaceAppSubject,
  WorkspaceAppTool,
} from "../api/types";
import { joinNames, namesText } from "./format";
import { listenerNotes } from "./workspace-app-listeners";
import { webhookNotes } from "./workspace-app-webhooks";

type Pieces = readonly WorkspaceAppReachPiece[];
type Ticks = ReadonlySet<string>;

export type PlacePiece = Extract<WorkspaceAppReachPiece, { kind: "place" }>;
/** A place a person picks: which channel, or which folder. The wiki is one. */
export const isPicked = (piece: WorkspaceAppReachPiece): piece is PlacePiece =>
  piece.kind === "place" && piece.is !== "wiki";
/** An agent it gives work to: a person picks which, and how far that may go (ADR 0409 §12). */
export type AgentPiece = Extract<WorkspaceAppReachPiece, { kind: "agent" }>;
/** A browser it drives on a connected computer: a person picks which (ADR 0411 §2). */
export type BrowserPiece = Extract<WorkspaceAppReachPiece, { kind: "browser" }>;
/** A person it asks to come to a page of its browser: whoever approves it picks whom (ADR 0411 §10). */
export type PersonPiece = Extract<WorkspaceAppReachPiece, { kind: "person" }>;
/** What stands on nothing until a person says which channel, folder, agent, computer or person it is. */
type Pickable = PlacePiece | AgentPiece | BrowserPiece | PersonPiece;
const isPickable = (piece: WorkspaceAppReachPiece): piece is Pickable =>
  isPicked(piece) || piece.kind === "agent" || piece.kind === "browser" || piece.kind === "person";
const nowOf = (piece: Pickable) => ("now" in piece ? piece.now : undefined);
/**
 * Of a channel, whether whoever approves it says how far back it reads. Not where that is all it asks for, nor where the
 * channel picked is the one it reads already and only posting there is new: it goes on reading as it does.
 */
export const choosesHistory = ({ history, adds, now }: PlacePiece, picked: string | undefined) => {
  const isOnly = (more: "history" | "post") => adds?.every((what) => what === more) === true;
  return history === true && !isOnly("history") && !(isOnly("post") && now !== undefined && picked === now);
};
/** Whom it opens to may come to see private channels, which whoever approves it is told of first. */
const isPrivately = (piece: WorkspaceAppReachPiece) => piece.kind === "audience" && piece.privately !== undefined;
/** What a person ticks by itself: it reaches anywhere, opens private channels to people, or waits for a place. */
const byItself = (piece: WorkspaceAppReachPiece) =>
  Boolean(piece.anywhere) || isPrivately(piece) || (isPickable(piece) && !nowOf(piece));

/** What starts ticked, and what "Tick all" ticks: everything but what a person ticks by itself. */
export const ticksOf = (pieces: Pieces): Set<string> =>
  new Set(pieces.filter((piece) => !byItself(piece)).map(({ id }) => id));

/** A group's button: `untick` once everything it would tick is ticked. Null where it would tick one thing or none. */
export function sweepOf(pieces: Pieces, ticks: Ticks): "tick" | "untick" | null {
  const swept = [...ticksOf(pieces)];
  if (swept.length < 2) return null;
  return swept.every((id) => ticks.has(id)) ? "untick" : "tick";
}
/** The ticks after that button. Unticking takes all of the group's, what was ticked by itself too. */
export function sweep(pieces: Pieces, ticks: Ticks): Set<string> {
  if (sweepOf(pieces, ticks) !== "untick") return new Set([...ticks, ...ticksOf(pieces)]);
  const ids = new Set(pieces.map(({ id }) => id));
  return new Set([...ticks].filter((id) => !ids.has(id)));
}

/** The headings of a long request, in order. */
const GROUPS = {
  account: "account",
  host: "outside",
  web: "outside",
  browser: "outside",
  listener: "listener",
  webhook: "webhook",
  place: "place",
  view: "place",
  makes: "place",
  audience: "audience",
  notify: "audience",
  tool: "tool",
  agent: "tool",
  person: "outside",
} as const satisfies Record<WorkspaceAppReachPiece["kind"], string>;
/** Past this many a request is read under headings. */
const FLAT = 6;

export function reachGroups(
  pieces: Pieces,
): { kind: (typeof GROUPS)[keyof typeof GROUPS] | null; pieces: WorkspaceAppReachPiece[] }[] {
  if (pieces.length <= FLAT) return [{ kind: null, pieces: [...pieces] }];
  return [...new Set(Object.values(GROUPS))]
    .map((kind) => ({ kind, pieces: pieces.filter((piece) => GROUPS[piece.kind] === kind) }))
    .filter((group) => group.pieces.length > 0);
}

/** A person's hand on an open request: what is ticked, what they chose of each tool, and what approving it sends. */
export function useReachTicks({ id, pieces }: Pick<WorkspaceAppReachRequest, "id" | "pieces">) {
  const start = {
    id,
    ticks: ticksOf(pieces),
    choices: {} as Record<string, Choice>,
    later: new Set<string>(),
    picks: {} as Record<string, string>,
    history: new Set<string>(),
    act: new Set<string>(),
  };
  const [state, setState] = useState(start);
  // Another request in the same place starts over.
  const now = state.id === id ? state : start;
  const choiceOf = (piece: ToolPiece): Choice => now.choices[piece.id] ?? piece.choice;
  // Only with its box can it be left out: one thing alone has none, unless a person has to mean it.
  const boxed = pieces.length > 1 || pieces.some((piece) => piece.anywhere || isPrivately(piece));
  /** Of a place or a computer, which one: picked, or the one it has already. Of an agent or a person, the one picked. */
  const pickOf = (piece: Pickable) => now.picks[piece.id] ?? nowOf(piece);
  /** How far an agent may go in its work: it only looks, until a person says more. */
  const levelOf = (piece: AgentPiece): AppAgentLevel => (now.act.has(piece.id) ? "act" : "look");
  /** Of a channel, whether it reads what was said before. One that asks for that alone does. */
  const readsHistory = (piece: PlacePiece) => !choosesHistory(piece, pickOf(piece)) || now.history.has(piece.id);
  const approvalOf = (piece: WorkspaceAppReachPiece, isPrivate: ReadonlySet<string>): WorkspaceAppReachApproval => {
    const { id } = piece;
    if (piece.kind === "tool") return { id, approval: choiceOf(piece) };
    if (isPrivately(piece)) return { id, knowsPrivate: true };
    if (piece.kind === "agent") return { id, agent: { id: pickOf(piece) ?? "", level: levelOf(piece) } };
    if (piece.kind === "browser") return { id, computer: pickOf(piece) };
    if (piece.kind === "person") return { id, person: pickOf(piece) };
    if (!isPicked(piece)) return { id };
    if (piece.is === "folder") return { id, place: { folder: pickOf(piece) } };
    const channel = pickOf(piece);
    const place = { channel, history: readsHistory(piece) };
    return { id, place, ...(channel && isPrivate.has(channel) ? { knowsPrivate: true as const } : {}) };
  };
  return {
    boxed,
    ticks: now.ticks as Ticks,
    count: pieces.filter((piece) => now.ticks.has(piece.id)).length,
    choiceOf,
    /** How the ticked tools ask. */
    toolChoices: (): Choice[] =>
      pieces.flatMap((piece) => (piece.kind === "tool" && now.ticks.has(piece.id) ? [choiceOf(piece)] : [])),
    tick: (piece: string, on: boolean) => {
      const ticks = new Set(now.ticks);
      if (on) ticks.add(piece);
      else ticks.delete(piece);
      setState({ ...now, ticks });
    },
    sweep: (some: Pieces) => setState({ ...now, ticks: sweep(some, now.ticks) }),
    choose: (piece: string, choice: Choice) => setState({ ...now, choices: { ...now.choices, [piece]: choice } }),
    pickOf,
    /** Which one a place or an agent is. Picking it ticks it. */
    pick: (piece: string, place: string) =>
      setState({ ...now, picks: { ...now.picks, [piece]: place }, ticks: new Set([...now.ticks, piece]) }),
    /** One of its browsers shows a certificate, which few computers may: all of an app's are on one. */
    showsCertificate: pieces.some((piece) => piece.kind === "browser" && (piece.certificates ?? []).length > 0),
    /** The computer of one browser, which all of an app's share (ADR 0411 §2). Picking it ticks that one. */
    pickComputer: (piece: string, computer: string) => {
      const all = pieces.filter(({ kind }) => kind === "browser").map(({ id }) => [id, computer]);
      setState({
        ...now,
        picks: { ...now.picks, ...Object.fromEntries(all) },
        ticks: new Set([...now.ticks, piece]),
      });
    },
    levelOf,
    setLevel: (piece: string, level: AppAgentLevel) => {
      const act = new Set(now.act);
      if (level === "act") act.add(piece);
      else act.delete(piece);
      setState({ ...now, act });
    },
    readsHistory,
    readHistory: (piece: string, yes: boolean) => {
      const history = new Set(now.history);
      if (yes) history.add(piece);
      else history.delete(piece);
      setState({ ...now, history });
    },
    /** Why its box can't be ticked: nothing is picked for it yet, or only a member of the private channels may. */
    held: (piece: WorkspaceAppReachPiece) =>
      (isPickable(piece) && !pickOf(piece)) || (piece.kind === "audience" && piece.privately?.member === false),
    /** Whether an account's own dialog comes right after the approval, or it is connected later. */
    connectsNow: (piece: string) => !now.later.has(piece),
    connectNow: (piece: string, yes: boolean) => {
      const later = new Set(now.later);
      if (yes) later.delete(piece);
      else later.add(piece);
      setState({ ...now, later });
    },
    /** The accounts to connect once it is approved, by their names. One that leads to the app's page comes last. */
    toConnect: () =>
      pieces
        .filter(isConnectedAfter)
        .filter(({ id }) => now.ticks.has(id) && !now.later.has(id))
        .toSorted((a, b) => Number(a.held ?? false) - Number(b.held ?? false))
        .map(({ account }) => account),
    /** `isPrivate`: the channels that were shown to them as private. */
    approvals: (isPrivate: ReadonlySet<string>): WorkspaceAppReachApproval[] =>
      pieces.filter((piece) => now.ticks.has(piece.id)).map((piece) => approvalOf(piece, isPrivate)),
  };
}
type Choice = WorkspaceAppTool["choice"];
/** An account whoever approves it may connect at once: one it uses already is connected, and one of each person's isn't theirs. */
export const isConnectedAfter = (piece: WorkspaceAppReachPiece): piece is AccountPiece =>
  piece.kind === "account" && !piece.adds && !piece.own;
export type ToolPiece = Extract<WorkspaceAppReachPiece, { kind: "tool" }>;

/* Its words. */

/** Who is who, as the screen knows them. */
export interface ReachNames {
  meId: string | null;
  person: (id: string) => string;
  agent: (id: string) => string;
  role: (id: string) => string | undefined;
}

export function subjectName(t: TFunction, who: WorkspaceAppSubject, names: ReachNames): string {
  if (who.type === "everyone") return t("vault.access.everyone");
  if (who.type === "person") return names.person(who.id);
  return t("workspaceApps.reach.role", { role: names.role(who.id) ?? "" });
}

export function pieceTitle(t: TFunction, piece: WorkspaceAppReachPiece, names: ReachNames): string {
  if (piece.kind === "tool") return t("workspaceApps.reach.tool", { tool: piece.title });
  if (piece.kind === "host") return t("workspaceApps.reach.host", { host: piece.host });
  if (piece.kind === "web") return t("workspaceApps.reach.web");
  if (piece.kind === "account")
    return t(`workspaceApps.reach.${piece.adds ? "accountMore" : "account"}`, { account: piece.account });
  if (piece.kind === "webhook")
    return t(`workspaceApps.reach.${piece.adds ? "webhookMore" : "webhook"}`, { webhook: piece.webhook });
  if (piece.kind === "listener") return t("workspaceApps.reach.listener", { listener: piece.listener });
  if (piece.kind === "notify") return t("workspaceApps.reach.notify", { who: names.person(piece.person) });
  if (piece.kind === "view") return t("workspaceApps.reach.view");
  if (piece.kind === "agent") return t("workspaceApps.reach.agent", { label: fieldsSaid(t, [piece.label]) });
  if (piece.kind === "person") return t("workspaceApps.reach.person", { label: fieldsSaid(t, [piece.label]) });
  if (piece.kind === "makes") return makesTitle(t, piece.what);
  if (piece.kind === "browser")
    return t("workspaceApps.reach.browser", { hosts: joinNames(piece.adds?.length ? piece.adds : piece.sites, t) });
  if (piece.kind === "place")
    return t(`workspaceApps.reach.${placeAsks(piece)}`, { label: fieldsSaid(t, [piece.label]) });
  const who = subjectName(t, piece.who, names);
  return t(`workspaceApps.reach.${piece.level === "use" ? "use" : piece.from ? "editToo" : "edit"}`, { who });
}

/** What it may make in the workspace, wherever that is said (ADR 0409 §9). */
export const makesTitle = (t: TFunction, what: WorkspaceAppMakes) => t(`workspaceApps.reach.${MAKES_TITLES[what]}`);
const MAKES_TITLES = { files: "makesFiles", pages: "makesPages", tasks: "makesTasks" } as const;
/** What the app says it needs a thing for. */
export const forLine = (t: TFunction, label: string) => t("workspaceApps.reads.for", { label: fieldsSaid(t, [label]) });

/** Of a browser that shows the certificates of these accounts: where their keys are meanwhile (ADR 0411 §9). */
export const certificateLine = (t: TFunction, accounts: readonly string[] = []) =>
  accounts.length > 0 ? [t("workspaceApps.reach.browserCertificate", { accounts: joinNames(accounts, t) })] : [];

/** What it asks to do in a place, or in one it has already. */
function placeAsks({ is, posts, reads, adds }: PlacePiece) {
  if (adds) return adds.includes("post") ? "postMore" : adds.includes("read") ? "readMore" : "channelMore";
  if (!posts) return is;
  return reads === false ? "channelPosts" : "channelBoth";
}
function placeNotes(t: TFunction, { is, posts, reads, adds }: PlacePiece): string[] {
  const isNew = (what: "read" | "post") => !adds || adds.includes(what);
  return [
    ...(reads !== false && isNew("read") ? [t(`workspaceApps.reach.${is}Line`)] : []),
    ...(posts && isNew("post") ? [t("workspaceApps.reach.postLine")] : []),
  ];
}

/** What a person has to know of a piece before they tick it, under its title. */
export function pieceNotes(t: TFunction, piece: WorkspaceAppReachPiece): string[] {
  if (piece.kind === "web") return [t("workspaceApps.reach.webLine")];
  if (piece.kind === "account")
    return [...(piece.anywhere ? [t("workspaceApps.reach.anywhereLine")] : []), ...accountNotes(t, piece)];
  if (piece.kind === "notify") return [t("workspaceApps.reach.notifyLine")];
  if (piece.kind === "webhook") return webhookNotes(t, piece);
  if (piece.kind === "listener") return listenerNotes(t, piece);
  if (piece.kind === "place") return placeNotes(t, piece);
  if (piece.kind === "agent") return [t("workspaceApps.reach.agentLine")];
  if (piece.kind === "person") return [t("workspaceApps.reach.personLine")];
  if (piece.kind === "browser") {
    const itself = [forLine(t, piece.label), t("workspaceApps.reach.browserLine")];
    return [...itself, ...certificateLine(t, piece.certificates)];
  }
  if (piece.kind === "view" || piece.kind === "makes")
    return [forLine(t, piece.label), t(`workspaceApps.reach.${piece.kind}Line`)];
  if (piece.kind === "audience") return piece.privately ? privatelyNotes(t, piece.privately) : [];
  if (piece.anywhere) return [t("workspaceApps.reach.anywhereLine")];
  return piece.kind === "host" && piece.postReads ? [t("workspaceApps.reach.postReads")] : [];
}

type Privately = NonNullable<Extract<WorkspaceAppReachPiece, { kind: "audience" }>["privately"]>;
/** Who may come to see which private channels once it opens to them, and that only a member of those approves it. */
function privatelyNotes(t: TFunction, { places, more, member }: Privately): string[] {
  const said = joinNames(
    places.map((name) => (name === null ? t("workspaceApps.reach.aPrivate") : `#${name}`)),
    t,
  );
  return [
    more > 0
      ? t("workspaceApps.reach.privately", { places: said, count: more })
      : t("workspaceApps.reach.privatelyAny", { places: said }),
    ...(member ? [] : [t("workspaceApps.reach.privateMember")]),
  ];
}

const LABEL_SAID = 60;
/**
 * Fields, and what a place is for, by the labels the app gives them, inside a sentence of ours: each on one line, cut where it is long and in
 * quotation marks no label can close, so that none reads as something we say.
 */
export const fieldsSaid = (t: TFunction, labels: readonly string[]) =>
  joinNames(
    labels.map((label) => {
      const [...said] = label
        .replace(/[\p{C}\p{Z}\s]+/gu, " ")
        .replace(/[\p{Pi}\p{Pf}"„‟＂「」『』〝〞〟]/gu, "'")
        .trim();
      return t("skills.one.quoted", {
        words: said.length > LABEL_SAID ? `${said.slice(0, LABEL_SAID - 1).join("")}…` : said.join(""),
      });
    }),
    t,
  );

/** The app's own code signs in to these hosts, and keeps and reads the sign-in. */
export const accountHeld = (t: TFunction, hosts: readonly string[]) =>
  t("workspaceApps.reach.accountHeld", { hosts: joinNames([...hosts], t) });
/** Where an account's secret goes, and what of it the app's code reads itself. Of one it has already, what is new. */
function accountNotes(t: TFunction, piece: AccountPiece): string[] {
  const { adds, hosts, readable, fields, signsIn, own, held } = piece;
  const labelOf = (name: string) => fields.find((field) => field.name === name)?.label ?? name;
  const read = (adds?.readable ?? readable).map(labelOf);
  // Nobody keeps this one from the code, whatever was approved of it before (ADR 0408 §8).
  const holds = adds ? adds.held || (held && adds.hosts.length > 0) : held;
  if (holds) return [...(own ? [t("workspaceApps.reach.accountOwn")] : []), accountHeld(t, hosts)];
  return [
    ...(own ? [t("workspaceApps.reach.accountOwn")] : []),
    ...(!adds ? [t("workspaceApps.reach.accountHosts", { hosts: joinNames(hosts, t) })] : []),
    ...(adds?.hosts.length ? [t("workspaceApps.reach.accountMoreHosts", { hosts: joinNames(adds.hosts, t) })] : []),
    ...(read.length > 0
      ? [t("workspaceApps.reach.accountReads", { fields: fieldsSaid(t, read), count: read.length })]
      : []),
    ...(!adds && fields.some(({ kind }) => kind === "certificate") ? [t("workspaceApps.accounts.signs")] : []),
    ...(signsIn ? signInNotes(t, signsIn, adds) : []),
  ];
}
/** Where someone signs in to connect it, what is asked there, and as which of the workspace's Sign-in clients. */
function signInNotes(t: TFunction, signsIn: WorkspaceAppSignIn, adds: AccountPiece["adds"]): string[] {
  const { host } = signsIn;
  if (adds && !adds.signIn) return [];
  if (adds?.signIn && adds.signIn !== "elsewhere")
    return [t("workspaceApps.reach.accountMoreScopes", { host, scopes: joinNames(adds.signIn.scopes, t) })];
  return [...signInAsks(t, signsIn), signInClientLine(t, signsIn)];
}
/** Where a person signs in and what is asked of the service there. */
export const signInAsks = (t: TFunction, { host, scopes }: Pick<WorkspaceAppSignIn, "host" | "scopes">) => [
  t("workspaceApps.reach.accountSignIn", { host }),
  ...(scopes.length > 0 ? [t("workspaceApps.reach.accountScopes", { scopes: joinNames(scopes, t) })] : []),
];
/** Which Sign-in client a sign-in uses, or that there is none yet. */
export function signInClientLine(t: TFunction, { host, client, registers }: WorkspaceAppSignIn): string {
  if (!client) return t(`workspaceApps.signIn.${registers ? "itself" : "none"}`, { host });
  if (client.from === "registered") return t("workspaceApps.signIn.withItself");
  return t(`workspaceApps.signIn.${client.from === "app" ? "withOwn" : "with"}`, { client: client.clientId });
}
export type AccountPiece = Extract<WorkspaceAppReachPiece, { kind: "account" }>;

export const reachTitle = (t: TFunction, { app, pieces }: Pick<WorkspaceAppReachRequest, "app" | "pieces">) =>
  t("workspaceApps.reach.asks", { app: app.name, count: pieces.length });

/** Which Version asks, and for whom. */
export function reachAsker(t: TFunction, request: WorkspaceAppReachRequest, names: ReachNames): string {
  const { version, askedBy } = request;
  const name = askedBy.userId && names.person(askedBy.userId);
  if (!name) return t("workspaceApps.reach.version", { version });
  if (!askedBy.agentId) return t("workspaceApps.reach.by", { version, name });
  return t("workspaceApps.reach.byFor", { version, name, agent: names.agent(askedBy.agentId) });
}

/** Where a request stands, for its chip. */
export function reachStanding(t: TFunction, request: WorkspaceAppReachRequest, { meId }: Pick<ReachNames, "meId">) {
  const { status, decides, decider, decidedBy, sent, approved, pieces } = request;
  switch (status) {
    case "pending":
      if (decides) return t("workspaceApps.reach.waitsForYou");
      if (!sent) return t("workspaceApps.reach.notSent");
      return sentTo(t, decider);
    case "approved": {
      const some = approved.length < pieces.length;
      if (some) return t("workspaceApps.reach.some", { count: approved.length, total: pieces.length });
      const mine = decidedBy?.id === meId;
      return mine || !decidedBy
        ? t(mine ? "workspaceApps.reach.approvedYou" : "workspaceApps.reach.approved")
        : t("workspaceApps.reach.approvedBy", { name: decidedBy.name });
    }
    case "declined":
      return t("workspaceApps.reach.declined");
    case "superseded":
      return t("workspaceApps.reach.outOfDate");
    case "withdrawn":
      return t("workspaceApps.reach.withdrawn");
  }
}
export const sentTo = (t: TFunction, decider: WorkspaceAppReachRequest["decider"]) =>
  decider ? t("workspaceApps.reach.sentTo", { name: decider.name }) : t("workspaceApps.reach.sent");

/** The button of whoever can't decide it: the one person who does by name, else those who manage apps. */
export const askWhom = (t: TFunction, { decider }: Pick<WorkspaceAppReachRequest, "decider">) =>
  decider ? t("workspaceApps.reach.ask", { name: decider.name }) : t("workspaceApps.reach.askManager");

/** What stands on a request that something else took the place of. */
export const staleText = (t: TFunction, { version, next }: WorkspaceAppReachRequest) =>
  next && next.version !== version
    ? t("workspaceApps.reach.stale", { version, next: next.version })
    : t("workspaceApps.reach.staleSame");

/**
 * On an open request, that the app has a later Version than the one it names, or that a later one is live, which the
 * approval opens. Null: neither.
 */
export const newerText = (t: TFunction, { version, newer, opens }: WorkspaceAppReachRequest) =>
  opens
    ? t("workspaceApps.reach.opens", { version: opens })
    : newer
      ? t("workspaceApps.reach.newer", { version: newer, of: version })
      : null;

/* What it may call outside. */

/** A host as a person reads it: by its name, or that it is every public site. */
export const hostTitle = (t: TFunction, host: string) => (host === "*" ? t("workspaceApps.outside.web") : host);

/** The outside hosts an app may call, as rows, and what each says of itself. */
export const outsideRows = (t: TFunction, hosts: WorkspaceAppAccess["hosts"]) =>
  hosts.map(({ host, postReads, used }) => ({
    host,
    title: hostTitle(t, host),
    lines: [
      ...(postReads ? [t("workspaceApps.reach.postReads")] : []),
      ...(used ? [] : [t("workspaceApps.outside.unused")]),
    ],
  }));

/* Who may use it. */

/** A subject as a list of who has access names it: `everyone`, `r:` a role, `u:` a person. */
export const subjectKey = (who: WorkspaceAppSubject) =>
  who.type === "everyone" ? "everyone" : `${who.type === "role" ? "r" : "u"}:${who.id}`;
const subjectOfKey = (key: string): WorkspaceAppSubject =>
  key === "everyone" ? { type: "everyone" } : { type: key.startsWith("r:") ? "role" : "person", id: key.slice(2) };

/** Who can use it, in one line: everyone, the first names of those who can, or its owner alone. */
export function accessText(t: TFunction, { audience, owner }: WorkspaceAppAccess, names: ReachNames): string {
  if (audience.length === 0)
    return t(owner?.id === names.meId ? "workspaceApps.share.nobodyYou" : "workspaceApps.share.nobody");
  if (audience.some(({ who }) => who.type === "everyone")) return t("vault.access.everyone");
  const named = audience.map(({ who }) => (who.type === "role" ? names.role(who.id) : subjectName(t, who, names)));
  return namesText(
    t,
    named.filter((name) => name !== undefined),
  );
}

export type AccessLevels = ReadonlyMap<string, WorkspaceAppLevel>;

/** Who has the app at which level, with what is asked already, and which of it waits. */
export function accessOf({ audience, request }: Pick<WorkspaceAppAccess, "audience" | "request">) {
  const asked = (request?.pieces ?? []).flatMap((piece) => (piece.kind === "audience" ? [piece] : []));
  return {
    levels: new Map([...audience, ...asked].map(({ who, level }) => [subjectKey(who), level])) as AccessLevels,
    waiting: new Set(asked.map(({ who }) => subjectKey(who))) as ReadonlySet<string>,
    /** Whether its request asks to offer agents its tools. */
    tools: request?.pieces.some(({ kind }) => kind === "tool") ?? false,
  };
}

/** What to send for an access changed on the screen. Null: nothing changed. */
export function accessChange(
  before: { levels: AccessLevels; tools: boolean },
  after: { levels: AccessLevels; tools: boolean; why?: string },
): WorkspaceAppAccessChange | null {
  const keys = new Set([...before.levels.keys(), ...after.levels.keys()]);
  const changes = [...keys]
    .filter((key) => before.levels.get(key) !== after.levels.get(key))
    .map((key) => ({ who: subjectOfKey(key), level: after.levels.get(key) ?? null }));
  const tools = after.tools === before.tools ? undefined : after.tools;
  if (changes.length === 0 && tools === undefined) return null;
  const why = after.why?.trim();
  return { changes, ...(tools === undefined ? {} : { tools }), ...(why ? { why } : {}) };
}
