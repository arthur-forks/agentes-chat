/**
 * The Sign-in clients of a workspace (ADR 0408 §6): the one a sign-in uses, and what whoever manages the workspace's apps
 * does with them: pasting one, replacing it and removing it. A secret goes in, and only the server's own request to the
 * token address it was saved for ever has it.
 */
import { APP_SIGN_IN_CLIENTS, type KeyWrapper } from "@agenteschat/adapters";
import {
  and,
  asc,
  count,
  type Database,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  schema,
  type Transaction,
} from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { openSecret, sealSecret } from "../../crypto";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { publishListChanged } from "../../events";
import { can, requireActiveMembership } from "../../organizations";
import { assertCanWork } from "../../standing";
import { areAppsOn } from "../../tools/scopes";
import { approvedAccounts } from "../accounts/approved";
import type { AccountBreak } from "../accounts/state";
import { enqueueAppChanged } from "../database/changes";
import type { AppRef } from "../database/records";
import { type ReachDeps, versionToAsk } from "../requests";
import { appNamed, isThereSql } from "../seen";
import {
  type AppSignIn,
  hostsOf,
  isFor,
  pastedClientId,
  returnUrlOf,
  type SignInService,
  serviceOf,
  takesInSignIn,
} from "./service";
import { CLIENT_ID, CLIENT_SECRET, type ClientShown } from "./wire";

const {
  users,
  workspaceAppAccountFields: fields,
  workspaceAppAccountReach: accountReach,
  workspaceAppAccountSignIns: accountSignIns,
  workspaceAppAccounts: accounts,
  workspaceAppSignInClients: clients,
  workspaceAppSignInStates: states,
  workspaceApps,
} = schema;

export type SignInClient = typeof clients.$inferSelect;
/** One the service knows: not one that is still being registered. */
type KnownClient = SignInClient & { clientId: string };

const isKnown = (one: SignInClient): one is KnownClient => one.clientId !== null && !one.retiredAt;

/** Which client an app's sign-in uses: one pasted for it alone, then the workspace's, then the one it registered itself. */
export function clientFor(all: readonly SignInClient[], appId: string, service: SignInService): KnownClient | null {
  const its = all.filter(isKnown).filter((one) => isFor(one, service));
  // Of two, the one that was saved for exactly this.
  const exact = [...its].sort((a, b) => Number(b.issuer === service.issuer) - Number(a.issuer === service.issuer));
  return (
    exact.find((one) => !one.registrationUrl && one.appId === appId) ??
    exact.find((one) => !one.registrationUrl && one.appId === null) ??
    exact.find((one) => one.registrationUrl && one.appId === appId) ??
    null
  );
}
export const clientsOf = (db: Executor, orgId: string): Promise<SignInClient[]> =>
  db.select().from(clients).where(eq(clients.orgId, orgId)).orderBy(asc(clients.createdAt), asc(clients.id));

const secretAad = (orgId: string, id: string) => `workspace-app-sign-in-client|${orgId}|${id}`;
export async function sealClientSecret(wrapper: KeyWrapper, orgId: string, id: string, secret: string | null) {
  if (secret === null) return { secretCiphertext: null, wrappedDataKey: null, kekId: null };
  const { ciphertext, wrappedDataKey, kekId } = await sealSecret(wrapper, secret, secretAad(orgId, id));
  return { secretCiphertext: ciphertext, wrappedDataKey, kekId };
}
/** As its token address is shown it. Throws where its secret doesn't open here. */
export async function shownClient(wrappers: KeyWrapper[], one: SignInClient): Promise<ClientShown> {
  const { orgId, id, clientId, secretCiphertext: ciphertext, wrappedDataKey, kekId, tokenAuthMethod: method } = one;
  const secret =
    ciphertext && wrappedDataKey && kekId
      ? await openSecret(wrappers, { ciphertext, wrappedDataKey, kekId }, secretAad(orgId, id))
      : null;
  return { clientId: clientId as string, secret, method };
}

/* What screens say of the client a sign-in uses. */

/** The client a sign-in uses, as anybody who may see the sign-in reads it. */
export interface SignInClientNamed {
  id: string;
  /** What the service knows it by: its id there, and its name where the service said one. */
  clientId: string;
  name: string | null;
  from: "app" | "workspace" | "registered";
}
/** A sign-in at a service, and with what. */
export interface SignInView {
  /** Where a person signs in, and where the client's secret goes. */
  host: string;
  tokenHost: string;
  scopes: string[];
  client: SignInClientNamed | null;
  /** With none saved, the app asks the service for one of its own first. */
  registers: boolean;
}
const named = (one: KnownClient): SignInClientNamed => ({
  id: one.id,
  clientId: one.clientId,
  name: one.name,
  from: one.registrationUrl ? "registered" : one.appId ? "app" : "workspace",
});
export function signInView(all: readonly SignInClient[], appId: string, signIn: AppSignIn): SignInView {
  const service = serviceOf(signIn);
  const client = clientFor(all, appId, service);
  return {
    ...hostsOf(service),
    scopes: signIn.scopes,
    client: client && named(client),
    registers: signIn.discoveryUrl !== undefined,
  };
}

/** Where a client may be pasted for a sign-in: for every app of the workspace, or for this one alone. */
export interface SignInPaste {
  workspace: { id: string; returnUrl: string };
  app: { id: string; returnUrl: string };
}
export function pasteView(publicUrl: string, app: AppRef, signIn: AppSignIn): SignInPaste {
  const service = serviceOf(signIn);
  const at = (appId: string | null) => {
    const id = pastedClientId(app.orgId, appId, service);
    return { id, returnUrl: returnUrlOf(publicUrl, id) };
  };
  return { workspace: at(null), app: at(app.id) };
}

/* The list, for whoever manages the workspace's apps. */

type Person = { id: string; name: string };
type NamedApp = { id: string; handle: string; name: string };

export interface SignInClientView {
  id: string;
  host: string;
  tokenHost: string;
  clientId: string;
  name: string | null;
  hasSecret: boolean;
  /** An app registered it by itself: there is nothing in it to change. */
  registered: boolean;
  /** The one app it is for. Null: every app of the workspace. */
  app: NamedApp | null;
  returnUrl: string;
  savedBy: Person | null;
  savedAt: Date;
  /** The apps that sign in there with it, whether or not somebody did yet. */
  apps: NamedApp[];
  /** The accounts that work with it now, which its removal stops, and whose they are. */
  accounts: number;
  accountsOf: NamedApp[];
  /** What the workspace's apps ask there. */
  scopes: string[];
}
/** A service an app may sign in at, for which nobody saved a client. */
export interface SignInWanted {
  host: string;
  tokenHost: string;
  app: NamedApp;
  account: string;
  scopes: string[];
  registers: boolean;
  paste: SignInPaste;
}

async function managing(db: Executor, orgId: string, userId: string) {
  const membership = await requireActiveMembership(db, userId, orgId);
  if (!areAppsOn() || !can(membership, "manage_apps")) throw new ForbiddenError();
}

/** The accounts that work with a client, and the apps they are of. */
const workingWith = (db: Executor, clientId: string) =>
  db
    .select({ app: { id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name } })
    .from(accountSignIns)
    .innerJoin(accounts, eq(accounts.id, accountSignIns.accountId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, accounts.appId))
    .where(and(eq(accountSignIns.clientId, clientId), isNull(accounts.broken), isThereSql))
    .orderBy(asc(workspaceApps.name), asc(workspaceApps.id));
const once = (apps: NamedApp[]) => [...new Map(apps.map((app) => [app.id, app])).values()];

export async function listSignInClients(
  { db, publicUrl }: { db: Database; publicUrl: string },
  { orgId, userId }: { orgId: string; userId: string },
): Promise<{ clients: SignInClientView[]; wanted: SignInWanted[] }> {
  await managing(db, orgId, userId);
  const [all, reaches, working, people] = await Promise.all([
    clientsOf(db, orgId),
    db
      .select({
        account: accountReach.account,
        signIns: accountReach.signIns,
        app: { id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name },
      })
      .from(accountReach)
      .innerJoin(workspaceApps, eq(workspaceApps.id, accountReach.appId))
      .where(and(eq(accountReach.orgId, orgId), isNull(workspaceApps.archivedAt)))
      .orderBy(asc(workspaceApps.name), asc(workspaceApps.id), asc(accountReach.approvedAt)),
    db
      .select({
        clientId: accountSignIns.clientId,
        broken: accounts.broken,
        app: { id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name },
      })
      .from(accountSignIns)
      .innerJoin(accounts, eq(accounts.id, accountSignIns.accountId))
      .innerJoin(workspaceApps, eq(workspaceApps.id, accounts.appId))
      .where(and(eq(accountSignIns.orgId, orgId), isNotNull(accountSignIns.clientId), isThereSql))
      .orderBy(asc(workspaceApps.name), asc(workspaceApps.id)),
    db
      .selectDistinct({ id: users.id, name: users.name })
      .from(users)
      .innerJoin(clients, eq(clients.savedByUserId, users.id))
      .where(eq(clients.orgId, orgId)),
  ]);
  /** Each way an app may sign in, with the client it uses: the last approved of an account is the one it asks for. */
  const last = new Map(reaches.map((one) => [`${one.app.id} ${one.account}`, one]));
  const uses = [...last.values()].flatMap(({ account, signIns, app }) => {
    const signIn = signIns.at(-1);
    return signIn ? [{ account, app, signIn, client: clientFor(all, app.id, serviceOf(signIn)) }] : [];
  });
  const shown = all
    .filter((one): one is KnownClient => one.clientId !== null)
    .map((one): SignInClientView => {
      const its = uses.filter(({ client }) => client?.id === one.id);
      const held = working.filter(({ clientId }) => clientId === one.id);
      return {
        id: one.id,
        ...hostsOf(one),
        clientId: one.clientId,
        name: one.name,
        hasSecret: one.secretCiphertext !== null,
        registered: one.registrationUrl !== null,
        app: one.appId ? (reaches.find(({ app }) => app.id === one.appId)?.app ?? held[0]?.app ?? null) : null,
        returnUrl: one.registeredReturnUrl ?? returnUrlOf(publicUrl, one.id),
        savedBy: people.find(({ id }) => id === one.savedByUserId) ?? null,
        savedAt: one.savedAt,
        apps: once([...its.map(({ app }) => app), ...held.map(({ app }) => app)]),
        accounts: held.filter(({ broken }) => broken === null).length,
        accountsOf: once(held.flatMap(({ broken, app }) => (broken === null ? [app] : []))),
        scopes: [...new Set(its.flatMap(({ signIn }) => signIn.scopes))],
      };
    });
  // One that takes no new sign-in is there for as long as an account still uses it.
  const isThere = ({ id }: SignInClientView) => {
    const row = all.find((one) => one.id === id);
    return !row?.retiredAt || working.some(({ clientId }) => clientId === id);
  };
  const wanted = uses
    .filter(({ client }) => !client)
    .map(
      ({ account, app, signIn }): SignInWanted => ({
        ...hostsOf(signIn),
        app,
        account,
        scopes: signIn.scopes,
        registers: signIn.discoveryUrl !== undefined,
        paste: pasteView(publicUrl, { id: app.id, orgId }, signIn),
      }),
    );
  return { clients: shown.filter(isThere), wanted };
}

/* Pasting, replacing and removing. */

export interface SignInClientGiven {
  clientId: string;
  /** Left out: the one that is saved stays, where the client id does. Null: it has none. */
  secret?: string | null;
  /** For a new one: the app and the account whose service it is for. */
  of?: { app: string; account: string };
  /** The accounts that stop with it, as the person was told: another number by now is refused. */
  accounts?: number;
}

const noClient = () =>
  new NotFoundError("This workspace has no such Sign-in client", "workspace_app.no_sign_in_client_there");

/** Stops every account that was signed in with a client: what they hold is gone. */
export async function stopAccountsOf(tx: Transaction, client: SignInClient, why: AccountBreak): Promise<void> {
  const its = await tx
    .select({ id: accounts.id, appId: accounts.appId })
    .from(accountSignIns)
    .innerJoin(accounts, eq(accounts.id, accountSignIns.accountId))
    .where(eq(accountSignIns.clientId, client.id))
    .orderBy(asc(accounts.id));
  const ids = its.map(({ id }) => id);
  if (ids.length === 0) return;
  await tx
    .update(accounts)
    .set({ broken: why, brokenAt: new Date(), brokenSaid: null })
    .where(inArray(accounts.id, ids));
  const nothing = { wrappedDataKey: null, kekId: null };
  await tx
    .update(fields)
    .set({ secretCiphertext: null, ...nothing })
    .where(inArray(fields.accountId, ids));
  await tx
    .update(accountSignIns)
    .set({ refreshCiphertext: null, ...nothing, expiresAt: null, renewingUntil: null, clientId: null })
    .where(inArray(accountSignIns.accountId, ids));
  for (const id of new Set(its.map(({ appId }) => appId)))
    await enqueueAppChanged(tx, { id, orgId: client.orgId }, { state: true });
}

/** Refuses what stops accounts, unless the person was told exactly which. */
async function confirmed(tx: Transaction, client: SignInClient, told: number | undefined) {
  const working = await workingWith(tx, client.id);
  if (working.length === (told ?? 0)) return;
  throw new ConflictError("Accounts stop working with this Sign-in client", "workspace_app.sign_in_client_in_use", {
    accounts: working.length,
    apps: once(working.map(({ app }) => app)).map(({ name }) => name),
    host: hostsOf(client).host,
  });
}

const auditClient = (
  tx: Executor,
  client: Pick<SignInClient, "id" | "orgId" | "authorizationUrl" | "tokenUrl" | "appId">,
  userId: string,
  what: "saved" | "replaced" | "removed",
  details: Record<string, unknown>,
) =>
  recordAudit(tx, {
    orgId: client.orgId,
    actor: { type: "person", id: userId },
    action: `workspace_app.sign_in_client_${what}`,
    target: { type: "workspace_app_sign_in_client", id: client.id },
    appId: client.appId,
    details: { ...hostsOf(client), ...details },
  });

const locked = async (tx: Transaction, orgId: string, id: string) =>
  (
    await tx
      .select()
      .from(clients)
      .where(and(eq(clients.id, id), eq(clients.orgId, orgId)))
      .for("update")
  )[0];

/** Saves a client pasted for a service, or changes the one that is saved under this id. */
export async function saveSignInClient(
  deps: ReachDeps & { keyWrapper: KeyWrapper },
  { orgId, userId, id }: { orgId: string; userId: string; id: string },
  given: SignInClientGiven,
): Promise<void> {
  const { db } = deps;
  await managing(db, orgId, userId);
  await assertCanWork(db, orgId);
  const clientId = given.clientId.trim();
  if (!CLIENT_ID.test(clientId)) throw new ValidationError("Check the client id", "workspace_app.sign_in_client_id");
  const secret = given.secret?.trim() || null;
  if (secret && !CLIENT_SECRET.test(secret))
    throw new ValidationError("Check the client secret", "workspace_app.sign_in_client_secret");
  const about = given.of && (await pastedFor(db, orgId, id, given.of));
  await db.transaction(async (tx) => {
    const found = await locked(tx, orgId, id);
    if (found?.registrationUrl) throw noClient();
    if (!found && !about) throw noClient();
    if (!found && about?.app) await checkRoom(tx, about.app.id);
    const isSame = found?.clientId === clientId;
    if (found && !isSame) {
      await confirmed(tx, found, given.accounts);
      await stopAccountsOf(tx, found, "client_gone");
      // A sign-in under way was started with the one before.
      await tx.delete(states).where(eq(states.clientId, id));
    }
    const keepsSecret = isSame && given.secret === undefined;
    const set = {
      clientId,
      savedByUserId: userId,
      savedAt: new Date(),
      ...(keepsSecret
        ? {}
        : { ...(await sealClientSecret(deps.keyWrapper, orgId, id, secret)), tokenAuthMethod: null, name: null }),
    };
    const service = found ?? { ...(about?.service as SignInService), appId: about?.app?.id ?? null };
    const { authorizationUrl, tokenUrl, issuer, appId } = service;
    const row = { id, orgId, appId, authorizationUrl, tokenUrl, issuer };
    await tx
      .insert(clients)
      .values({ ...row, ...set })
      .onConflictDoUpdate({ target: clients.id, set });
    if (isSame && !keepsSecret) await mendAccountsOf(tx, id, orgId);
    await auditClient(tx, row, userId, found ? "replaced" : "saved", {
      clientId,
      ...(found && !isSame ? { was: found.clientId, accounts: given.accounts ?? 0 } : {}),
      ...(isSame && !keepsSecret ? { secret: true } : {}),
      ...(about?.app ? { app: about.app.name } : {}),
    });
  });
  await publishListChanged(deps.pubsub, orgId, "workspace_apps");
}

/** A secret the service may take again: the accounts it refused for the one before try anew. */
async function mendAccountsOf(tx: Transaction, clientId: string, orgId: string): Promise<void> {
  const its = tx
    .select({ id: accountSignIns.accountId })
    .from(accountSignIns)
    .where(eq(accountSignIns.clientId, clientId));
  const mended = await tx
    .update(accounts)
    .set({ broken: null, brokenAt: null, brokenSaid: null })
    .where(and(inArray(accounts.id, its), eq(accounts.broken, "client_refused" satisfies AccountBreak)))
    .returning({ appId: accounts.appId });
  for (const id of new Set(mended.map(({ appId }) => appId)))
    await enqueueAppChanged(tx, { id, orgId }, { state: true });
}

/** What a new client is for: the service an approved account of an app signs in at. */
async function pastedFor(db: Database, orgId: string, id: string, of: { app: string; account: string }) {
  const [app] = await db.select().from(workspaceApps).where(appNamed(orgId, of.app));
  const version = app && (await versionToAsk(db, app));
  const declared =
    version && Object.hasOwn(version.declaration.accounts, of.account)
      ? version.declaration.accounts[of.account]
      : null;
  const approved = app
    ? (await approvedAccounts(db, app.id)).flatMap(({ account, signIns }) => (account === of.account ? signIns : []))
    : [];
  // The one it asks for now, or the last one that was approved.
  const signIn = [declared?.signIn, approved.at(-1)].find(
    (one) => one && approved.some((has) => takesInSignIn(has, one)),
  );
  if (!app || !signIn) throw noClient();
  const service = serviceOf(signIn);
  if (id === pastedClientId(orgId, null, service)) return { service, app: null };
  if (id === pastedClientId(orgId, app.id, service)) return { service, app };
  // The app signs in elsewhere since the person opened the form.
  throw noClient();
}

async function checkRoom(tx: Transaction, appId: string) {
  // Two that are saved at once wait for each other here.
  await tx.select({ id: workspaceApps.id }).from(workspaceApps).where(eq(workspaceApps.id, appId)).for("update");
  const [row] = await tx
    .select({ saved: count() })
    .from(clients)
    .where(and(eq(clients.appId, appId), isNull(clients.registrationUrl)));
  if ((row?.saved ?? 0) >= APP_SIGN_IN_CLIENTS)
    throw new ConflictError("The app has as many Sign-in clients as it may", "workspace_app.sign_in_clients_full", {
      max: APP_SIGN_IN_CLIENTS,
    });
}

/** Removes a client: the accounts that work with it stop at once. Nothing is called at the service. */
export async function removeSignInClient(
  deps: ReachDeps,
  { orgId, userId, id }: { orgId: string; userId: string; id: string },
  told: { accounts: number },
): Promise<void> {
  await managing(deps.db, orgId, userId);
  await deps.db.transaction(async (tx) => {
    const found = await locked(tx, orgId, id);
    if (!found?.clientId) throw noClient();
    await confirmed(tx, found, told.accounts);
    await stopAccountsOf(tx, found, "client_gone");
    await tx.delete(clients).where(eq(clients.id, id));
    await auditClient(tx, found, userId, "removed", {
      clientId: found.clientId,
      accounts: told.accounts,
      ...(found.registrationUrl ? { registered: true } : {}),
    });
  });
  await publishListChanged(deps.pubsub, orgId, "workspace_apps");
}
