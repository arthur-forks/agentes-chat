/**
 * What an app declares of its accounts and what a person approved of them (ADR 0408 §7): the hosts each one's credential
 * may go to, and the fields the app's code may read. Read anew at each request, as the hosts are.
 */
import { hostOf, hostTakesIn } from "@agenteschat/adapters";
import { asc, type Executor, eq, schema } from "@agenteschat/db";
import { type ApprovedAgent, approvedAgents } from "../assignments/approved";
import { type ApprovedPerson, approvedPeople } from "../hand-offs/people";
import { type AppHost, approvedHosts } from "../hosts";
import { approvedListeners } from "../listeners/approved";
import { type ApprovedMakes, approvedMakes } from "../made/approved";
import { type ApprovedPlace, approvedPlaces } from "../places/approved";
import { type AppSignIn, takesInSignIn } from "../sign-in/service";
import type { AppVersion } from "../versions";
import { isViewApproved } from "../views/approved";
import { type ApprovedBrowser, approvedBrowsers } from "../visits/approved";
import { approvedWebhooks, type WebhookReach } from "../webhooks/approved";

const { workspaceAppAccountReach } = schema;
type Declaration = AppVersion["declaration"];
export type DeclaredAccount = Declaration["accounts"][string];

type DeclaredField = DeclaredAccount["fields"][string];

/** Its fields by name, in the order the app declares them. */
export const fieldsOf = ({ fields, order }: DeclaredAccount) =>
  order.map((name) => [name, fields[name] as DeclaredField] as const);

export interface AccountReach {
  account: string;
  /** Each person connects their own. Absent: the workspace shares one. */
  own?: true;
  hosts: string[];
  /** The fields the app's code gets as they are, its plain ones among them. */
  readable: string[];
  /** How a person signs in at its service. None: they type what it holds. */
  signIn?: AppSignIn;
  /** The app's own code signs in, keeps the sign-in and reads it. */
  held?: true;
}
/** What a person approved of one. `signIns`: every way to sign in there, for a Version may be gone back to. */
export interface ApprovedAccount extends Omit<AccountReach, "signIn" | "own" | "held"> {
  own: boolean;
  held: boolean;
  signIns: AppSignIn[];
}
export const isOwn = ({ scope }: Pick<DeclaredAccount, "scope">) => scope === "person";
/** What was approved of this very account: one that comes to be each person's own, or ceases to, is another (ADR 0401 §3). */
export const approvedOf = (
  approved: readonly ApprovedAccount[],
  { account, own = false }: { account: string; own?: boolean },
) => approved.find((one) => one.account === account && one.own === own);

export const readsField = (field: DeclaredField) =>
  field.field === "plain" || (field.field === "secret" && field.readable);

/** What of a field's value the app's code gets: itself, or a Stand-in (`hidden`), also where it became readable unapproved. */
export function heldAs(field: DeclaredField, name: string, approved: Pick<AccountReach, "readable"> | undefined) {
  if (!readsField(field) || !approved?.readable.includes(name)) return "hidden";
  return field.field === "plain" ? "plain" : "secret";
}

export const declaredAccounts = ({ accounts }: Pick<Declaration, "accounts">): AccountReach[] =>
  Object.entries(accounts).map(([account, one]) => ({
    account,
    ...(isOwn(one) ? { own: true as const } : {}),
    hosts: one.hosts,
    readable: Object.entries(one.fields).flatMap(([name, field]) => (readsField(field) ? [name] : [])),
    ...(one.signIn ? { signIn: one.signIn } : {}),
    ...(one.auth === "held" ? { held: true as const } : {}),
  }));

/** The app's own code signs in to it, and keeps the sign-in (ADR 0408 §8). */
export const isHeld = ({ auth }: Pick<DeclaredAccount, "auth">) => auth === "held";

/**
 * Whether this server connects an account of this kind: one the workspace shares or each person's own, whose fields a
 * person fills in, which signs in at its service, or which the app's own code signs in to and holds. A collection is one
 * the workspace shares, which people fill in or the app's code holds. No other is asked for yet, and so no Version that
 * declares one goes live: a collection that signs in at its service, and one of each person's own.
 */
export const isServed = ({ scope, many, auth, signIn }: DeclaredAccount) =>
  many ? scope === "app" && auth !== "oauth2" : auth !== "oauth2" || signIn !== undefined;

export const approvedAccounts = (db: Executor, appId: string): Promise<ApprovedAccount[]> =>
  db
    .select({
      account: workspaceAppAccountReach.account,
      own: workspaceAppAccountReach.own,
      hosts: workspaceAppAccountReach.hosts,
      readable: workspaceAppAccountReach.readable,
      signIns: workspaceAppAccountReach.signIns,
      held: workspaceAppAccountReach.held,
    })
    .from(workspaceAppAccountReach)
    .where(eq(workspaceAppAccountReach.appId, appId))
    .orderBy(asc(workspaceAppAccountReach.account), asc(workspaceAppAccountReach.own));

/** What an app was approved to reach, outside and in the workspace, and to be reached by. */
export interface ApprovedReach {
  hosts: AppHost[];
  accounts: ApprovedAccount[];
  webhooks: WebhookReach[];
  /** The places of the workspace it was given to read. */
  places: ApprovedPlace[];
  /** The Listeners it may keep running. */
  listeners: string[];
  /** Whether it may ask people for what they see (ADR 0409 §7). */
  view: boolean;
  /** The agents it may give work to (ADR 0409 §12). */
  agents: ApprovedAgent[];
  /** What it may make in the workspace (ADR 0409 §9). */
  makes: ApprovedMakes[];
  /** The browsers it may drive, and on which computer (ADR 0411 §2). */
  browsers: ApprovedBrowser[];
  /** Whom it may ask to come to a page (ADR 0411 §10). */
  people: ApprovedPerson[];
}
export async function approvedReach(db: Executor, appId: string): Promise<ApprovedReach> {
  const [hosts, accounts, webhooks, places, listeners, view, agents, makes, browsers, people] = await Promise.all([
    approvedHosts(db, appId),
    approvedAccounts(db, appId),
    approvedWebhooks(db, appId),
    approvedPlaces(db, appId),
    approvedListeners(db, appId),
    isViewApproved(db, appId),
    approvedAgents(db, appId),
    approvedMakes(db, appId),
    approvedBrowsers(db, appId),
    approvedPeople(db, appId),
  ]);
  return { hosts, accounts, webhooks, places, listeners, view, agents, makes, browsers, people };
}

/** An account nobody approved as it is declared. `adds`: what is new of one that was approved for less. */
export interface AccountToApprove extends AccountReach {
  adds?: { hosts: string[]; readable: string[]; signIn?: "elsewhere" | { scopes: string[] }; held?: true };
}
/** What is new of how one signs in: the addresses, or what it asks for there. Null: nothing. */
function newSignIn({ signIn }: AccountReach, { signIns }: ApprovedAccount) {
  if (!signIn || signIns.some((has) => takesInSignIn(has, signIn))) return null;
  const same = signIns.find((has) => takesInSignIn(has, { ...signIn, scopes: [] }));
  return same ? { scopes: signIn.scopes.filter((scope) => !same.scopes.includes(scope)) } : ("elsewhere" as const);
}
export const accountsToApprove = (
  declared: readonly AccountReach[],
  approved: readonly ApprovedAccount[],
): AccountToApprove[] =>
  declared.flatMap((one) => {
    const has = approvedOf(approved, one);
    if (!has) return [one];
    const hosts = one.hosts.filter((host) => !has.hosts.some((mine) => hostTakesIn(mine, host)));
    const readable = one.readable.filter((field) => !has.readable.includes(field));
    const signIn = newSignIn(one, has);
    // The platform kept its secret from the app's code, and now the code has it.
    const held: { held?: true } = one.held && !has.held ? { held: true } : {};
    if (hosts.length + readable.length === 0 && !signIn && !held.held) return [];
    return [{ ...one, adds: { hosts, readable, ...(signIn ? { signIn } : {}), ...held } }];
  });

/** Every host these reach by name: the ones called with an account may be called without it too. */
export const everyHost = ({
  hosts,
  accounts,
}: {
  hosts: readonly AppHost[];
  accounts: readonly Pick<AccountReach, "hosts">[];
}) => [...hosts, ...accounts.flatMap((one) => one.hosts.map((host): AppHost => ({ host, postReads: false })))];

const goesTo = (url: URL, one: Pick<AccountReach, "hosts"> | undefined) => {
  const host = hostOf(url);
  return !host.includes("*") && one !== undefined && one.hosts.some((mine) => hostTakesIn(mine, host));
};
/** The accounts an app would send to an address, whether or not it may by now. The ones its own code holds go as it writes them. */
export const declaredToward = (url: URL, declared: readonly AccountReach[]) =>
  declared.filter((one) => !one.held && goesTo(url, one));
/** The accounts whose credential may go to an address: declared for it, and approved for it. */
export const accountsToward = (url: URL, declared: readonly AccountReach[], approved: readonly ApprovedAccount[]) =>
  declaredToward(url, declared).filter((one) => goesTo(url, approvedOf(approved, one)));
