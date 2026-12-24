/**
 * A person signs in at a service for an app's account (ADR 0408 §6): they are sent there with the workspace's Sign-in
 * client, come back to that client's own return address, and what they bring is traded once, for them alone. The account is
 * then connected as any other is, with the app's own check.
 */
import { createHash } from "node:crypto";
import { APP_ACCOUNT_SAID_CHARS, type RateLimiter } from "@agenteschat/adapters";
import { and, type Database, eq, gt, isNotNull, isNull, lt, or, schema, sql } from "@agenteschat/db";
import { issuerRefusal, OAUTH_STATE_TTL_MS } from "../../connectors/connections";
import { desktopReturnPath, isAppReturn, isDesktopReturn, oauthReturnTo } from "../../connectors/oauth-return";
import { openSecret, randomToken, sealSecret, sha256 } from "../../crypto";
import { ConflictError, ForbiddenError, NotFoundError } from "../../errors";
import { oneLine } from "../../mail/text";
import { redactCredentials } from "../../tool-detail";
import { isOwn } from "../accounts/approved";
import {
  type AccountAsking,
  type AccountLends,
  type AppAccountDeps,
  connectAppAccount,
  toConnect,
} from "../accounts/connect";
import { breakAccount } from "../accounts/state";
import type { AppRef } from "../database/records";
import { clientFor, clientsOf, type SignInClient, shownClient } from "./clients";
import { registeredClient } from "./register";
import { clientRefused, rememberMethod, TOKEN_FIELD } from "./renew";
import { type AppSignIn, approvedHosts, hostsOf, returnUrlOf, serviceOf } from "./service";
import { ServiceAway, type ServiceMetadata, ServiceRefused, type SignInTokens, type SignInWire } from "./wire";

const {
  workspaceAppAccountSignIns: accountSignIns,
  workspaceAppAccounts: accounts,
  workspaceAppSignInClients: clients,
  workspaceAppSignInStates: states,
  workspaceApps,
} = schema;
type StateRow = typeof states.$inferSelect;

export interface AppSignInDeps extends AppAccountDeps {
  rateLimiter: RateLimiter;
  publicUrl: string;
  wire: SignInWire;
}

/** How a sign-in ended, as the person who started it reads it once they are back. */
export const SIGN_IN_ENDS = [
  "connected",
  /** They, or the service, said no there. */
  "denied",
  /** Another service answered than the one asked, or it wouldn't say which it is. */
  "wrong_service",
  /** The service refused what they brought back, with what it said. */
  "refused",
  /** It refused the workspace's Sign-in client. */
  "client_refused",
  /** It didn't answer. */
  "unreachable",
  /** The app's own check of the account didn't pass: the sign-in waits for them to try again, or to connect it anyway. */
  "check_failed",
  "check_timed_out",
  "check_unavailable",
  /** Somebody else connected the account meanwhile, or the app asks for something else by now. */
  "changed",
  /** They may not connect it any more, or the app is archived. */
  "not_allowed",
] as const;
export type SignInEnd = (typeof SIGN_IN_ENDS)[number];
export interface SignInOutcome {
  id: string;
  app: { id: string; handle: string; name: string };
  account: string;
  ended: SignInEnd;
  said: string | null;
  /** It waits for `connectAppAccount` with this id, once more or without the check. */
  waits: boolean;
  /** The page on our site it was started on. */
  returnTo: string;
}

const stateAad = (orgId: string, id: string, what: "verifier" | "tokens") =>
  `workspace-app-sign-in-state|${orgId}|${id}|${what}`;

/* Going there. */

const noClient = (signIn: AppSignIn, said: string | null, registers: boolean) =>
  new ConflictError("This workspace has no Sign-in client for the service yet", "workspace_app.no_sign_in_client", {
    ...hostsOf(signIn),
    said,
    /** The service was asked for one of the app's own, and gave none. */
    registers,
  });
const unreachable = (signIn: AppSignIn) =>
  new ConflictError("The service didn't answer", "workspace_app.sign_in_unreachable", { host: hostsOf(signIn).host });

/** Starts a sign-in: the address at the service the person is sent to. */
export async function startAppSignIn(
  deps: AppSignInDeps,
  asking: AccountAsking,
  account: string,
  { over, returnTo, lends }: { over: string | null; returnTo?: string; lends?: AccountLends },
): Promise<{ url: string }> {
  const { db, publicUrl } = deps;
  const { orgId, userId } = asking;
  const { reader, declared } = await toConnect(db, asking, account, over);
  const { signIn } = declared;
  if (!signIn || isOwn(declared) !== (lends !== undefined)) throw notASignIn();
  const app = { id: reader.app.id, orgId };
  const service = serviceOf(signIn);
  const pasted = clientFor(
    (await clientsOf(db, orgId)).filter(({ registrationUrl }) => !registrationUrl),
    app.id,
    service,
  );
  const metadata = service.issuer ? await metadataOf(deps, signIn, service.issuer) : null;
  const client = pasted ?? (await ownClient(deps, app, signIn, metadata));
  const returnUrl = returnUrlOf(publicUrl, client.id);
  const [state, verifier, id] = [randomToken(32), randomToken(48), Bun.randomUUIDv7()];
  const sealed = await sealSecret(deps.keyWrapper, verifier, stateAad(orgId, id, "verifier"));
  // Another they left open for the same account is over with this one.
  await db.delete(states).where(and(eq(states.appId, app.id), eq(states.account, account), eq(states.userId, userId)));
  await db.insert(states).values({
    ...{ id, orgId, appId: app.id, account, userId, clientId: client.id, over, signIn, returnUrl, lends },
    stateHash: sha256(state),
    verifierCiphertext: sealed.ciphertext,
    verifierDataKey: sealed.wrappedDataKey,
    verifierKekId: sealed.kekId,
    issuer: metadata?.issuer ?? null,
    issuerRequired: metadata?.issuerRequired ?? false,
    returnTo: oauthReturnTo(returnTo),
    expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
  });
  const url = new URL(signIn.authorizationUrl);
  const asks = {
    client_id: client.clientId as string,
    redirect_uri: returnUrl,
    response_type: "code",
    ...(signIn.scopes.length > 0 ? { scope: signIn.scopes.join(" ") } : {}),
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  };
  for (const [name, value] of Object.entries(asks)) url.searchParams.set(name, value);
  return { url: url.href };
}

const notASignIn = () =>
  new ConflictError("Nobody signs in at a service for this account", "workspace_app.account_not_served");

/** What the service says of itself, which has to be what the app's source says of it. */
async function metadataOf({ wire }: AppSignInDeps, signIn: AppSignIn, issuer: string): Promise<ServiceMetadata> {
  const metadata = await wire.metadata(issuer, approvedHosts(signIn)).catch((error: unknown) => {
    if (error instanceof ServiceAway) throw unreachable(signIn);
    throw error;
  });
  const { authorizationUrl } = serviceOf(signIn);
  const isIts =
    metadata &&
    metadata.tokenUrl === signIn.tokenUrl &&
    URL.canParse(metadata.authorizationUrl) &&
    serviceOf({ ...signIn, authorizationUrl: metadata.authorizationUrl }).authorizationUrl === authorizationUrl;
  if (isIts) return metadata;
  throw new ConflictError(
    "The app signs in at other addresses than the ones the service gives",
    "workspace_app.sign_in_mismatch",
    { host: hostsOf(signIn).host },
  );
}

/** The client the app registers at the service, where it takes one. */
async function ownClient(
  deps: AppSignInDeps,
  app: AppRef,
  signIn: AppSignIn,
  metadata: ServiceMetadata | null,
): Promise<SignInClient> {
  const registrationUrl = metadata?.registrationUrl;
  if (!metadata || !registrationUrl || !metadata.hasPkce) throw noClient(signIn, null, false);
  try {
    return await registeredClient(deps, app, signIn, { ...metadata, registrationUrl });
  } catch (error) {
    if (error instanceof ServiceRefused) throw noClient(signIn, error.said, true);
    if (error instanceof ServiceAway) throw unreachable(signIn);
    throw error;
  }
}

/* Coming back. */

/** A sign-in that came back, before anything is done with what it brought. */
export interface SignInArrived {
  id: string;
  orgId: string;
  returnTo: string;
  /** What it brought is there to be taken: else the sign-in is over. */
  brings: boolean;
}

/**
 * A browser is back at a client's return address. Null: with nothing this server is waiting for there, whatever it says it
 * is. A page that is loaded again finds what the first one did.
 */
export async function arriveAppSignIn(
  { db }: { db: Database },
  clientId: string,
  back: { state?: string; code?: string; iss?: string; error?: string; error_description?: string },
): Promise<SignInArrived | null> {
  const [found] = back.state
    ? await db
        .update(states)
        .set({ arrivedAt: sql`coalesce(${states.arrivedAt}, now())` })
        .where(
          and(
            eq(states.stateHash, sha256(back.state)),
            eq(states.clientId, clientId),
            gt(states.expiresAt, sql`now()`),
          ),
        )
        .returning()
    : [];
  if (!found) return null;
  const { id, orgId, returnTo } = found;
  // The issuer first: a no from another service is nothing of this one's either.
  const end: SignInEnd | null = issuerRefusal(found, back.iss ?? (back.code ? undefined : (found.issuer ?? undefined)))
    ? "wrong_service"
    : !back.error && back.code
      ? null
      : (back.error ?? "access_denied") === "access_denied"
        ? "denied"
        : "refused";
  // Why the service wouldn't ask them at all: a scope it doesn't know, say, or a return address nobody registered there.
  const said = end === "refused" ? [back.error, back.error_description].filter(Boolean).join(": ") : "";
  if (end) await endIt(db, id, end, shownText(said) || null);
  return { id, orgId, returnTo, brings: end === null && found.takenAt === null };
}

const shownText = (text: string) => oneLine(redactCredentials(text.replace(/\p{C}/gu, " ")), APP_ACCOUNT_SAID_CHARS);

/** Ends one that nobody took yet: what comes for it later finds it over. */
const endIt = (db: Database, id: string, ended: SignInEnd, said: string | null) =>
  db
    .update(states)
    .set({ takenAt: new Date(), ended, said })
    .where(and(eq(states.id, id), isNull(states.takenAt)));

/**
 * What a person brought back is traded for the account's tokens, once, and the account is connected with them. Whoever
 * started it, and nobody else. Null: there is no such sign-in of theirs that waits.
 */
export async function finishAppSignIn(
  deps: AppSignInDeps,
  { userId, orgId }: { userId: string; orgId?: string },
  { state, code }: { state: string; code: string },
  { signal }: { signal?: AbortSignal } = {},
): Promise<SignInOutcome | null> {
  const { db } = deps;
  const [row] = await db
    .update(states)
    .set({ takenAt: new Date() })
    .where(
      and(
        eq(states.stateHash, sha256(state)),
        eq(states.userId, userId),
        orgId ? eq(states.orgId, orgId) : undefined,
        isNotNull(states.arrivedAt),
        isNull(states.takenAt),
        gt(states.expiresAt, sql`now()`),
      ),
    )
    .returning();
  if (!row) return null;
  await settle(deps, row, code, signal);
  return appSignInOutcome(deps, { userId, orgId: row.orgId, id: row.id });
}

async function settle(
  deps: AppSignInDeps,
  row: StateRow,
  code: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  const { db } = deps;
  const { id, orgId, appId, account, userId } = row;
  const end = (ended: SignInEnd, said: string | null = null) =>
    db.update(states).set({ ended, said }).where(eq(states.id, id));
  const asking = { orgId, userId, app: appId };
  try {
    // Whatever changed while they were away is known before their code is spent.
    await toConnect(db, asking, account, row.over);
  } catch (error) {
    return void (await end(endOf(error)));
  }
  const [client] = await db.select().from(clients).where(eq(clients.id, row.clientId));
  if (!client?.clientId) return void (await end("changed"));
  try {
    const verifier = await openSecret(
      deps.keyWrappers,
      { ciphertext: row.verifierCiphertext, wrappedDataKey: row.verifierDataKey, kekId: row.verifierKekId },
      stateAad(orgId, id, "verifier"),
    );
    const form = { grant_type: "authorization_code", code, redirect_uri: row.returnUrl, code_verifier: verifier };
    const shown = await shownClient(deps.keyWrappers, client);
    const { method, ...got } = await deps.wire.tokens(client.tokenUrl, shown, form);
    if (!shown.method) await rememberMethod(db, client, method);
    const sealed = await sealSecret(deps.keyWrapper, JSON.stringify(got), stateAad(orgId, id, "tokens"));
    await db
      .update(states)
      .set({ tokensCiphertext: sealed.ciphertext, tokensDataKey: sealed.wrappedDataKey, tokensKekId: sealed.kekId })
      .where(eq(states.id, id));
  } catch (error) {
    if (error instanceof ServiceAway) return void (await end("unreachable"));
    if (!(error instanceof ServiceRefused)) throw error;
    if (error.isClient) await clientRefused(db, { id: appId, orgId }, client, null, error.said);
    return void (await end(error.isClient ? "client_refused" : "refused", error.said));
  }
  try {
    await connectAppAccount(deps, asking, account, { over: row.over, signedIn: id }, { signal });
  } catch (error) {
    await settleSignedIn(db, id, { ended: endOf(error) });
  }
}

/** How a sign-in ends where the account can't be connected. */
function endOf(error: unknown): SignInEnd {
  if (error instanceof ForbiddenError || error instanceof NotFoundError) return "not_allowed";
  const isArchived = error instanceof ConflictError && error.code === "workspace_app.archived";
  if (isArchived) return "not_allowed";
  if (error instanceof ConflictError) return "changed";
  throw error;
}

/** How one ended, for whoever started it. Null: it is none of theirs, or it is over for good. */
export async function appSignInOutcome(
  { db }: { db: Database },
  { userId, orgId, id }: { userId: string; orgId: string; id: string },
): Promise<SignInOutcome | null> {
  const [row] = await db
    .select({ state: states, app: { id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name } })
    .from(states)
    .innerJoin(workspaceApps, eq(workspaceApps.id, states.appId))
    .where(and(eq(states.id, id), eq(states.userId, userId), eq(states.orgId, orgId)));
  if (!row?.state.ended) return null;
  const { account, ended, said, tokensCiphertext, returnTo: to } = row.state;
  const returnTo = isDesktopReturn(to) ? desktopReturnPath(to) : isAppReturn(to) ? "/" : to;
  return { id, app: row.app, account, ended: ended as SignInEnd, said, waits: tokensCiphertext !== null, returnTo };
}

/* What the service gave, until the account is connected with it. */

/** A sign-in that is done and waits to be kept: what `connectAppAccount` connects an account with. */
export interface SignedIn {
  id: string;
  clientId: string;
  signIn: AppSignIn;
  tokens: SignInTokens;
  /** Of their own account: how they lend it. */
  lends: AccountLends | null;
  fields: Record<string, { value: string }>;
}
export async function signedInAs(
  { db, keyWrappers }: Pick<AppAccountDeps, "db" | "keyWrappers">,
  { orgId, userId }: { orgId: string; userId: string },
  { id, appId, account }: { id: string; appId: string; account: string },
): Promise<SignedIn> {
  const its = and(
    eq(states.orgId, orgId),
    eq(states.userId, userId),
    eq(states.appId, appId),
    eq(states.account, account),
  );
  const [row] = await db
    .select()
    .from(states)
    .where(and(eq(states.id, id), its, gt(states.expiresAt, sql`now()`)));
  const { tokensCiphertext: ciphertext, tokensDataKey: wrappedDataKey, tokensKekId: kekId } = row ?? {};
  if (!row || !ciphertext || !wrappedDataKey || !kekId) throw signInOver();
  const json = await openSecret(keyWrappers, { ciphertext, wrappedDataKey, kekId }, stateAad(orgId, id, "tokens"));
  const tokens = JSON.parse(json) as SignInTokens;
  const { clientId, signIn, lends } = row;
  return { id, clientId, signIn, tokens, lends, fields: { [TOKEN_FIELD]: { value: tokens.token } } };
}
export const signInOver = () => new ConflictError("This sign-in is over. Sign in again.", "workspace_app.sign_in_over");

const NO_TOKENS = { tokensCiphertext: null, tokensDataKey: null, tokensKekId: null };
/** What was done with a sign-in that waited. `waits`: it still does. */
export const settleSignedIn = (
  db: Pick<Database, "update">,
  id: string,
  { ended, said = null, waits = false }: { ended: SignInEnd; said?: string | null; waits?: boolean },
) =>
  db
    .update(states)
    .set({ ended, said, ...(waits ? {} : NO_TOKENS) })
    .where(and(eq(states.id, id), isNotNull(states.tokensCiphertext)))
    .returning({ tradedAt: states.takenAt });

/* Every minute. */

/** Forgets the sign-ins nobody finished and the registered clients nobody uses, and says of an account that its token is over. */
export async function sweepAppSignIns(db: Database): Promise<void> {
  await db.delete(states).where(lt(states.expiresAt, sql`now()`));
  const uses = db.select({ one: sql`1` }).from(accountSignIns).where(eq(accountSignIns.clientId, clients.id));
  const begun = db.select({ one: sql`1` }).from(states).where(eq(states.clientId, clients.id));
  const isUnfinished = and(
    isNull(clients.clientId),
    lt(clients.createdAt, sql`now() - interval '1 hour'`),
    or(isNull(clients.registeringUntil), lt(clients.registeringUntil, sql`now()`)),
  );
  await db
    .delete(clients)
    .where(
      and(
        isNotNull(clients.registrationUrl),
        or(isNotNull(clients.retiredAt), isUnfinished),
        sql`not exists (${uses})`,
        sql`not exists (${begun})`,
      ),
    );
  const over = await db
    .select({ id: accounts.id, revision: accounts.revision, appId: accounts.appId, orgId: accounts.orgId })
    .from(accountSignIns)
    .innerJoin(accounts, eq(accounts.id, accountSignIns.accountId))
    .where(
      and(isNull(accounts.broken), isNull(accountSignIns.refreshCiphertext), lt(accountSignIns.expiresAt, sql`now()`)),
    );
  for (const { appId, orgId, ...account } of over)
    await db.transaction((tx) => breakAccount(tx, { id: appId, orgId }, account, "ended"));
}
