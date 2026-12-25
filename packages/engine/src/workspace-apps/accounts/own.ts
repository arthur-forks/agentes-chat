/**
 * A person's own App account (ADR 0408 §7, ADR 0409 §8): whose a call may use, asked anew at each use, what an app asks of
 * a person and they answered, and what ends it. How one is lent and taken back is `connect.ts`. "While I use it": in a call
 * that person is behind. "Also when I'm away": also in what nobody is behind, where the app's code names them. One
 * person's is never used in another's call, whatever its level.
 */
import { type AppCaller, type AppFailure, hostTakesIn } from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { holdAppsOf, noteChange } from "../account-changes/state";
import { enqueueAppChanged } from "../database/changes";
import type { AppRef } from "../database/records";
import { appLevelSql, isThereSql } from "../seen";
import type { AppPauseReason } from "../standing";
import type { AppVersion } from "../versions";
import {
  accountsToApprove,
  approvedAccounts,
  approvedOf,
  type DeclaredAccount,
  declaredAccounts,
  isOwn,
  isServed,
} from "./approved";

const { workspaceAppAccounts: accounts, workspaceAppLending: lending, workspaceApps } = schema;
type AccountRow = typeof accounts.$inferSelect;
type Declared = AppVersion["declaration"]["accounts"];

/** The names of the accounts each person connects for themselves. */
export const ownNames = (declared: Declared) =>
  Object.entries(declared).flatMap(([name, one]) => (isOwn(one) ? [name] : []));

/* Whose a call may use. */

/** The person behind a call, as it runs: one who looks at a page, or whom an agent works for. Null: nobody is there. */
export const presentIn = ({ via, person }: AppCaller): string | null =>
  via === "page" || via === "agent" ? (person?.id ?? null) : null;
/**
 * Whose own account `get` means. With a person behind the call it is theirs and no other's. With nobody it is the person
 * the code names, or the one what runs was started by. Null: nobody's.
 */
export function whoseOwn(caller: AppCaller, named: string | undefined): string | null {
  const present = presentIn(caller);
  if (present) return named === undefined || named === present ? present : null;
  return named ?? caller.person?.id ?? null;
}

/**
 * Over a row of `workspace_app_accounts`: whether the app may be lent it now by whoever's own it is. A member whose account
 * is in use (ADR 0414 §5), and whom the app is open to. What isn't so now may be so again, and nothing is removed for it here.
 */
export const isLentNowSql: SQL<boolean> = sql<boolean>`(exists (
  select 1 from organization_members mine join users u on u.id = mine.user_id
    where mine.org_id = workspace_app_accounts.org_id and mine.user_id = workspace_app_accounts.person_user_id
      and u.blocked_at is null and u.deletion_due_at is null)
  and (select ${appLevelSql(sql`workspace_app_accounts.person_user_id`)} from workspace_apps
    where workspace_apps.id = workspace_app_accounts.app_id) is not null)`;

/** Whether whoever's own it is agreed that it goes to this host. */
export const agreesTo = (agreed: readonly string[], host: string) => agreed.some((mine) => hostTakesIn(mine, host));
/** The hosts it would go to that its person has yet to agree to: until then it goes to the others alone. */
export const newHosts = ({ hosts }: Pick<DeclaredAccount, "hosts">, { agreedHosts }: Pick<AccountRow, "agreedHosts">) =>
  hosts.filter((host) => !agreesTo(agreedHosts, host));

/** The person this call would need it of hasn't lent it, not for this, or not any more. */
export const notLent = (account: string): AppFailure => ({
  code: "not_lent",
  what: account,
  reason: "account",
  retryable: false,
});

/* What was asked of a person, and what they answered. */

/** As a piece of the app's request names it. */
const whatOf = (account: string) => `account:${account}`;

/** They were asked for these accounts and answered, whatever they said. */
export async function noteAnswered(tx: Executor, { id, orgId }: AppRef, userId: string, names: readonly string[]) {
  if (names.length === 0) return;
  const rows = names.map((name) => ({ orgId, appId: id, userId, what: whatOf(name) }));
  await tx
    .insert(lending)
    .values(rows)
    .onConflictDoNothing({ target: [lending.appId, lending.userId, lending.what] });
}
/** They lent one, or took it back: an answer as well. `takenBackAt` null: they lend it. */
export async function noteLent(
  tx: Executor,
  { id, orgId }: AppRef,
  userId: string,
  account: string,
  takenBackAt: Date | null,
): Promise<void> {
  await tx
    .insert(lending)
    .values({ orgId, appId: id, userId, what: whatOf(account), takenBackAt })
    .onConflictDoUpdate({ target: [lending.appId, lending.userId, lending.what], set: { takenBackAt } });
}

/** What they answered of an app, by account. */
export async function answeredOf(
  db: Executor,
  appId: string,
  userId: string,
): Promise<Map<string, { takenBackAt: Date | null }>> {
  const rows = await db
    .select({ what: lending.what, takenBackAt: lending.takenBackAt })
    .from(lending)
    .where(and(eq(lending.appId, appId), eq(lending.userId, userId)));
  return new Map(rows.map(({ what, takenBackAt }) => [what.replace(/^account:/, ""), { takenBackAt }]));
}

/** What an app asks of the person who opens it. */
export interface AppLendingAsk {
  /** `card`: before its page, for they were never asked for some of it. `strip`: over its page, on every visit. */
  shows: "card" | "strip";
  why: "needs_reconnect" | "new_host" | "not_lent";
  account: string;
}
/** While one of these holds nobody can connect an account (ADR 0414 §2). */
const CLOSED: ReadonlySet<string> = new Set(["app_hold", "deleting", "workspace_hold"] satisfies AppPauseReason[]);

/** The own accounts a Version asks people for now: this server connects them, and a person approved them as they are. */
async function askedOf(db: Executor, appId: string, declared: Declared): Promise<string[]> {
  const names = ownNames(declared).filter((name) => isServed(declared[name] as DeclaredAccount));
  if (names.length === 0) return [];
  const waits = accountsToApprove(declaredAccounts({ accounts: declared }), await approvedAccounts(db, appId));
  return names.filter((name) => !waits.some(({ account }) => account === name));
}

/** Null: it asks nothing of theirs, or they gave it all. */
export async function lendingAsked(
  db: Executor,
  { id }: AppRef,
  declared: Declared,
  userId: string,
  { state, reason }: { state: string; reason?: string },
): Promise<AppLendingAsk | null> {
  if (state === "archived" || (reason && CLOSED.has(reason))) return null;
  const names = await askedOf(db, id, declared);
  if (names.length === 0) return null;
  const [rows, answered] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.appId, id), eq(accounts.personUserId, userId))),
    answeredOf(db, id, userId),
  ]);
  const asked = names.flatMap((account): (Omit<AppLendingAsk, "shows"> & { isNew: boolean })[] => {
    const one = declared[account] as DeclaredAccount;
    const row = rows.find((row) => row.account === account);
    if (!row) return [{ account, why: "not_lent", isNew: !answered.has(account) }];
    // They said the app may hold it: its page is where they sign in, and says so itself.
    if (row.broken === "unpaired") return [];
    if (row.broken) return [{ account, why: "needs_reconnect", isNew: false }];
    return newHosts(one, row).length > 0 ? [{ account, why: "new_host", isNew: false }] : [];
  });
  const first = (["needs_reconnect", "new_host", "not_lent"] as const).flatMap((why) =>
    asked.filter((one) => one.why === why),
  )[0];
  if (!first) return null;
  return { shows: asked.some(({ isNew }) => isNew) ? "card" : "strip", why: first.why, account: first.account };
}

/** Whether an app holds something of this person's, also what its live Version asks for no more. */
export async function holdsOf(db: Executor, { id }: AppRef, userId: string): Promise<boolean> {
  const [one] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.appId, id), eq(accounts.personUserId, userId)))
    .limit(1);
  return one !== undefined;
}

/* The audit log (ADR 0414 §12): the app, the account and the level, never what it holds. */

export const levelWord = (away: boolean) => (away ? "away" : "in_use");

type NamedApp = Pick<typeof workspaceApps.$inferSelect, "id" | "orgId" | "name" | "handle">;
export const auditOwn = (
  tx: Executor,
  app: NamedApp,
  /** Who did it: its person, or whoever removed them. Null: the server, as the app closed to them. */
  by: string | null,
  what: "lent" | "signed_in" | "renewed" | "level_changed" | "host_agreed" | "taken_back",
  account: string,
  details: Record<string, unknown> = {},
) =>
  recordAudit(tx, {
    orgId: app.orgId,
    actor: by ? { type: "person", id: by } : { type: "system", id: null },
    action: `workspace_app.own_account_${what}`,
    target: { type: "workspace_app", id: app.id },
    details: { app: app.name, handle: app.handle, account, ...details },
  });

/* Ending. */

/**
 * Removes the own accounts `which` picks, over the accounts, with what they held. `why`: beside the person's own word, that
 * they left, that the app closed to them, or that nobody approves the account any more.
 */
export async function dropOwn(
  tx: Transaction | Executor,
  which: SQL | undefined,
  by: string | null,
  why?: "left" | "closed" | "reach",
): Promise<AccountRow[]> {
  const theirs = and(isNotNull(accounts.personUserId), which);
  const from = await tx.selectDistinct({ appId: accounts.appId }).from(accounts).where(theirs);
  await holdAppsOf(
    tx,
    from.map(({ appId }) => appId),
  );
  const gone = await tx.delete(accounts).where(theirs).returning();
  if (gone.length === 0) return gone;
  const apps = await tx
    .select()
    .from(workspaceApps)
    .where(inArray(workspaceApps.id, [...new Set(gone.map(({ appId }) => appId))]));
  for (const row of gone) {
    const app = apps.find(({ id }) => id === row.appId);
    if (!app) continue;
    const of = row.personUserId === by ? {} : { person: row.personUserId };
    await auditOwn(tx, app, by, "taken_back", row.account, {
      level: levelWord(row.away),
      ...of,
      ...(why ? { why } : {}),
    });
    await noteChange(tx, app, row, why === "left" || why === "closed" ? "removed" : "disconnected");
  }
  for (const app of apps) await enqueueAppChanged(tx, app, { state: true });
  return gone;
}

/** A person leaves the workspace: what they lent its apps goes with them (ADR 0401 §9). Before their membership does. */
export const dropOwnOfMember = (tx: Executor, orgId: string, userId: string, by: string | null) =>
  dropOwn(tx, and(eq(accounts.orgId, orgId), eq(accounts.personUserId, userId)), by, "left");

/** Whom an app isn't open to any more: what they lent it goes, and it asks them anew if it opens to them again. */
export async function settleOwn(db: Database, { id }: AppRef): Promise<void> {
  // One that was deleted logs out of them first, and then they go with it.
  const [there] = await db
    .select({ id: workspaceApps.id })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.id, id), isThereSql));
  if (!there) return;
  const closedTo = (person: SQL) =>
    sql`(select ${appLevelSql(person)} from workspace_apps where workspace_apps.id = ${id}) is null`;
  await db.transaction(async (tx) => {
    const isClosed = closedTo(sql`workspace_app_accounts.person_user_id`);
    await dropOwn(tx, and(eq(accounts.appId, id), isClosed), null, "closed");
    await tx.delete(lending).where(and(eq(lending.appId, id), closedTo(sql`workspace_app_lending.user_id`)));
  });
}

/** Of a person's own accounts that they lend while away: the ones a Version would use at a host they haven't agreed to. */
export async function awaitingHosts(db: Executor, appId: string, declared: Declared) {
  const names = ownNames(declared);
  if (names.length === 0) return [];
  const approved = await approvedAccounts(db, appId);
  const rows = await db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.appId, appId),
        inArray(accounts.account, names),
        eq(accounts.away, true),
        isNull(accounts.broken),
        isLentNowSql,
      ),
    );
  return rows.flatMap((row) => {
    const one = declared[row.account] as DeclaredAccount;
    const goes = approvedOf(approved, { account: row.account, own: true })?.hosts ?? [];
    const hosts = newHosts(one, row).filter((host) => agreesTo(goes, host));
    return hosts.length > 0 ? [{ row, hosts }] : [];
  });
}

/** Whoever lends the app one of their own while they are away, and was never asked for another it wants: by that account. */
export async function awaitingAnswers(db: Executor, appId: string, declared: Declared) {
  const names = await askedOf(db, appId, declared);
  if (names.length === 0) return [];
  const [rows, answers] = await Promise.all([
    db
      .select({
        account: accounts.account,
        person: accounts.personUserId,
        isAway: sql<boolean>`${accounts.away} and ${isLentNowSql}`,
      })
      .from(accounts)
      .where(and(eq(accounts.appId, appId), isNotNull(accounts.personUserId))),
    db
      .select({ what: lending.what, person: lending.userId })
      .from(lending)
      .where(and(eq(lending.appId, appId), inArray(lending.what, names.map(whatOf)))),
  ]);
  const away = [...new Set(rows.flatMap(({ person, isAway }) => (person && isAway ? [person] : [])))];
  return names.flatMap((account) => {
    const knows = (person: string) =>
      rows.some((one) => one.person === person && one.account === account) ||
      answers.some((one) => one.person === person && one.what === whatOf(account));
    const people = away.filter((person) => !knows(person));
    return people.length > 0 ? [{ account, people }] : [];
  });
}
