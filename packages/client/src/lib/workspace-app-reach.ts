/**
 * What a Workspace app asks to reach, as a person reads and decides it (ADR 0401 §4), and who may use it (§3): the ticks,
 * the groups, the words and what a change of access sends, one for the web and the phone. A new kind of piece gets its
 * group in `GROUPS` and its words in `pieceTitle`.
 */
import type { TFunction } from "i18next";
import { useState } from "react";
import type {
  WorkspaceAppAccess,
  WorkspaceAppAccessChange,
  WorkspaceAppLevel,
  WorkspaceAppReachApproval,
  WorkspaceAppReachPiece,
  WorkspaceAppReachRequest,
  WorkspaceAppSignIn,
  WorkspaceAppSubject,
  WorkspaceAppTool,
} from "../api/types";
import { joinNames, namesText } from "./format";
import { webhookNotes } from "./workspace-app-webhooks";

type Pieces = readonly WorkspaceAppReachPiece[];
type Ticks = ReadonlySet<string>;

/** What starts ticked, and what "Tick all" ticks: everything but what reaches anywhere, which a person ticks by itself. */
export const ticksOf = (pieces: Pieces): Set<string> =>
  new Set(pieces.filter(({ anywhere }) => !anywhere).map(({ id }) => id));

/** A group's button: `untick` once everything it would tick is ticked. Null where it would tick one thing or none. */
export function sweepOf(pieces: Pieces, ticks: Ticks): "tick" | "untick" | null {
  const swept = [...ticksOf(pieces)];
  if (swept.length < 2) return null;
  return swept.every((id) => ticks.has(id)) ? "untick" : "tick";
}
/** The ticks after that button. Unticking takes all of the group's, what reaches anywhere too. */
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
  webhook: "webhook",
  audience: "audience",
  notify: "audience",
  tool: "tool",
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
  const start = { id, ticks: ticksOf(pieces), choices: {} as Record<string, Choice>, later: new Set<string>() };
  const [state, setState] = useState(start);
  // Another request in the same place starts over.
  const now = state.id === id ? state : start;
  // Only with its box can it be left out: one thing alone has none, unless it reaches anywhere.
  const choiceOf = (piece: ToolPiece): Choice => now.choices[piece.id] ?? piece.choice;
  const boxed = pieces.length > 1 || pieces.some(({ anywhere }) => anywhere);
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
    /** Whether an account's own dialog comes right after the approval, or it is connected later. */
    connectsNow: (piece: string) => !now.later.has(piece),
    connectNow: (piece: string, yes: boolean) => {
      const later = new Set(now.later);
      if (yes) later.delete(piece);
      else later.add(piece);
      setState({ ...now, later });
    },
    /** The accounts to connect once it is approved, by their names. */
    toConnect: () =>
      pieces.flatMap((piece) =>
        isConnectedAfter(piece) && now.ticks.has(piece.id) && !now.later.has(piece.id) ? [piece.account] : [],
      ),
    approvals: (): WorkspaceAppReachApproval[] =>
      pieces
        .filter((piece) => now.ticks.has(piece.id))
        .map((piece) => ({
          id: piece.id,
          ...(piece.kind === "tool" ? { approval: now.choices[piece.id] ?? piece.choice } : {}),
        })),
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
  if (piece.kind === "notify") return t("workspaceApps.reach.notify", { who: names.person(piece.person) });
  const who = subjectName(t, piece.who, names);
  return t(`workspaceApps.reach.${piece.level === "use" ? "use" : piece.from ? "editToo" : "edit"}`, { who });
}

/** What a person has to know of a piece before they tick it, under its title. */
export function pieceNotes(t: TFunction, piece: WorkspaceAppReachPiece): string[] {
  if (piece.kind === "web") return [t("workspaceApps.reach.webLine")];
  if (piece.kind === "account")
    return [...(piece.anywhere ? [t("workspaceApps.reach.anywhereLine")] : []), ...accountNotes(t, piece)];
  if (piece.kind === "notify") return [t("workspaceApps.reach.notifyLine")];
  if (piece.kind === "webhook") return webhookNotes(t, piece);
  if (piece.anywhere) return [t("workspaceApps.reach.anywhereLine")];
  return piece.kind === "host" && piece.postReads ? [t("workspaceApps.reach.postReads")] : [];
}

const LABEL_SAID = 60;
/**
 * Fields by the labels the app gives them, inside a sentence of ours: each on one line, cut where it is long and in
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

/** Where an account's secret goes, and what of it the app's code reads itself. Of one it has already, what is new. */
function accountNotes(t: TFunction, { adds, hosts, readable, fields, signsIn, own }: AccountPiece): string[] {
  const labelOf = (name: string) => fields.find((field) => field.name === name)?.label ?? name;
  const read = (adds?.readable ?? readable).map(labelOf);
  return [
    ...(own ? [t("workspaceApps.reach.accountOwn")] : []),
    ...(!adds ? [t("workspaceApps.reach.accountHosts", { hosts: joinNames(hosts, t) })] : []),
    ...(adds?.hosts.length ? [t("workspaceApps.reach.accountMoreHosts", { hosts: joinNames(adds.hosts, t) })] : []),
    ...(read.length > 0
      ? [t("workspaceApps.reach.accountReads", { fields: fieldsSaid(t, read), count: read.length })]
      : []),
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
