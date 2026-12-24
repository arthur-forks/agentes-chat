/**
 * What an app declares of its accounts and what a person approved of them (ADR 0408 §7): the hosts each one's credential
 * may go to, and the fields the app's code may read. Read anew at each request, as the hosts are.
 */
import { hostOf, hostTakesIn } from "@agenteschat/adapters";
import { asc, type Executor, eq, schema } from "@agenteschat/db";
import { type AppHost, approvedHosts } from "../hosts";
import type { AppVersion } from "../versions";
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
  hosts: string[];
  /** The fields the app's code gets as they are, its plain ones among them. */
  readable: string[];
}

export const readsField = (field: DeclaredField) =>
  field.field === "plain" || (field.field === "secret" && field.readable);

/** What of a field's value the app's code gets: itself, or a Stand-in (`hidden`), also where it became readable unapproved. */
export function heldAs(field: DeclaredField, name: string, approved: AccountReach | undefined) {
  if (!readsField(field) || !approved?.readable.includes(name)) return "hidden";
  return field.field === "plain" ? "plain" : "secret";
}

export const declaredAccounts = ({ accounts }: Pick<Declaration, "accounts">): AccountReach[] =>
  Object.entries(accounts).map(([account, { hosts, fields }]) => ({
    account,
    hosts,
    readable: Object.entries(fields).flatMap(([name, field]) => (readsField(field) ? [name] : [])),
  }));

/**
 * Whether this server connects an account of this kind: one the workspace shares, whose fields a person types. No other
 * is asked for yet, and so no Version that declares one goes live: a sign-in at a service, one the app holds itself, a
 * certificate, a collection, a person's own, and a handler that hears what becomes of it.
 */
export const isServed = ({ scope, many, auth, fields, onChange }: DeclaredAccount) =>
  scope === "app" &&
  !many &&
  auth === "secrets" &&
  !onChange &&
  Object.values(fields).every(({ field }) => field !== "certificate");

export const approvedAccounts = (db: Executor, appId: string): Promise<AccountReach[]> =>
  db
    .select({
      account: workspaceAppAccountReach.account,
      hosts: workspaceAppAccountReach.hosts,
      readable: workspaceAppAccountReach.readable,
    })
    .from(workspaceAppAccountReach)
    .where(eq(workspaceAppAccountReach.appId, appId))
    .orderBy(asc(workspaceAppAccountReach.account));

/** What an app was approved to reach outside, and to be reached by. */
export interface ApprovedReach {
  hosts: AppHost[];
  accounts: AccountReach[];
  webhooks: WebhookReach[];
}
export async function approvedReach(db: Executor, appId: string): Promise<ApprovedReach> {
  const [hosts, accounts, webhooks] = await Promise.all([
    approvedHosts(db, appId),
    approvedAccounts(db, appId),
    approvedWebhooks(db, appId),
  ]);
  return { hosts, accounts, webhooks };
}

/** An account nobody approved as it is declared. `adds`: what is new of one that was approved for less. */
export interface AccountToApprove extends AccountReach {
  adds?: { hosts: string[]; readable: string[] };
}
export const accountsToApprove = (
  declared: readonly AccountReach[],
  approved: readonly AccountReach[],
): AccountToApprove[] =>
  declared.flatMap((one) => {
    const has = approved.find(({ account }) => account === one.account);
    if (!has) return [one];
    const hosts = one.hosts.filter((host) => !has.hosts.some((mine) => hostTakesIn(mine, host)));
    const readable = one.readable.filter((field) => !has.readable.includes(field));
    return hosts.length + readable.length > 0 ? [{ ...one, adds: { hosts, readable } }] : [];
  });

/** Every host these reach by name: the ones called with an account may be called without it too. */
export const everyHost = ({ hosts, accounts }: { hosts: readonly AppHost[]; accounts: readonly AccountReach[] }) => [
  ...hosts,
  ...accounts.flatMap((one) => one.hosts.map((host): AppHost => ({ host, postReads: false }))),
];

/** The accounts whose credential may go to an address: declared for it, and approved for it. */
export function accountsToward(url: URL, declared: readonly AccountReach[], approved: readonly AccountReach[]) {
  const host = hostOf(url);
  const takes = (one: AccountReach | undefined) =>
    !host.includes("*") && one?.hosts.some((mine) => hostTakesIn(mine, host));
  return declared.filter((one) => takes(one) && takes(approved.find(({ account }) => account === one.account)));
}
