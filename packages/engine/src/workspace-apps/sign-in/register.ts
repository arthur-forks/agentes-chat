/**
 * An app registers a Sign-in client of its own at a service that takes one (ADR 0408 §6), where nobody pasted any: one for
 * the app and the service, however many people sign in first at once, asked for no more often than the limits let it.
 */
import {
  APP_REGISTERED_MS,
  APP_REGISTRATIONS_AN_HOUR,
  APP_REGISTRATIONS_OF_ALL_AN_HOUR,
  type KeyWrapper,
  type RateLimiter,
  retryInSeconds,
} from "@agenteschat/adapters";
import { and, type Database, eq, isNotNull, isNull, lt, or, schema, sql } from "@agenteschat/db";
import { underLease } from "../../connectors/lease";
import { TooManyError } from "../../errors";
import type { AppRef } from "../database/records";
import { type SignInClient, sealClientSecret } from "./clients";
import { type AppSignIn, approvedHosts, hostsOf, returnUrlOf, serviceOf } from "./service";
import { ServiceAway, type ServiceMetadata, ServiceRefused, type SignInWire } from "./wire";

const {
  organizations,
  workspaceAppAccountSignIns: accountSignIns,
  workspaceAppSignInClients: clients,
  workspaceApps,
} = schema;

/** Longer than a client's two tries at a service may take. */
const LEASE_SECONDS = 45;
const DAY_MS = 86_400_000;

export interface RegisterDeps {
  db: Database;
  keyWrapper: KeyWrapper;
  rateLimiter: RateLimiter;
  publicUrl: string;
  wire: Pick<SignInWire, "register">;
}

const wait = (seconds: number, host: string) =>
  new TooManyError("The service asks to wait before it registers a client", "workspace_app.sign_in_wait", {
    seconds,
    host,
  });

/** "app · workspace", and the same in the few characters some services take in a name. */
async function namesOf(db: Database, app: AppRef): Promise<string[]> {
  const [found] = await db
    .select({ app: workspaceApps.name, workspace: organizations.name })
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .where(eq(workspaceApps.id, app.id));
  const cut = (text: string) => [...text.replace(/\s+/g, " ").trim()].slice(0, 190).join("");
  const name = cut(`${found?.app} · ${found?.workspace}`);
  const plain = cut(
    name
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .replace(/[^A-Za-z0-9 -]/g, " "),
  );
  return [name, plain || "agentes chat app"];
}

/** The app's client at the service, registered now where there is none to use. `ServiceRefused`: it takes none. */
export async function registeredClient(
  { db, keyWrapper, rateLimiter, publicUrl, wire }: RegisterDeps,
  app: AppRef,
  signIn: AppSignIn,
  { registrationUrl, authMethods }: ServiceMetadata & { registrationUrl: string },
): Promise<SignInClient> {
  const service = serviceOf(signIn);
  const { host } = hostsOf(service);
  const isIts = and(
    eq(clients.appId, app.id),
    eq(clients.authorizationUrl, service.authorizationUrl),
    eq(clients.tokenUrl, service.tokenUrl),
    eq(clients.issuer, service.issuer as string),
    isNotNull(clients.registrationUrl),
    isNull(clients.retiredAt),
  );
  const current = async () => (await db.select().from(clients).where(isIts))[0];

  /** Whether a sign-in may still be started with it: the service may have dropped one that nobody used for a day. */
  async function isUsable(one: SignInClient): Promise<boolean> {
    if (one.registrationUrl !== registrationUrl) return false;
    if (one.registeredReturnUrl !== returnUrlOf(publicUrl, one.id)) return false;
    if (one.secretExpiresAt && one.secretExpiresAt.getTime() <= Date.now()) return false;
    if (one.createdAt.getTime() > Date.now() - APP_REGISTERED_MS) return true;
    const used = await db
      .select({ id: accountSignIns.accountId })
      .from(accountSignIns)
      .where(eq(accountSignIns.clientId, one.id))
      .limit(1);
    return used.length > 0;
  }
  async function usable(): Promise<SignInClient | null> {
    const one = await current();
    if (!one?.clientId) return null;
    if (await isUsable(one)) return one;
    // The accounts that work with it go on: it takes no new sign-in, and another takes its place.
    await db
      .update(clients)
      .set({ retiredAt: new Date() })
      .where(and(eq(clients.id, one.id), isNull(clients.retiredAt)));
    return null;
  }

  async function asks() {
    for (const [key, limit] of [
      [`app-registers:${app.id}:${service.tokenUrl}`, APP_REGISTRATIONS_AN_HOUR],
      [`apps-register:${service.tokenUrl}`, APP_REGISTRATIONS_OF_ALL_AN_HOUR],
    ] as const) {
      const { allowed, resetAt } = await rateLimiter.consume(key, { limit, windowMs: 3_600_000 });
      if (!allowed) throw wait(retryInSeconds(resetAt), host);
    }
  }

  const known = await usable();
  if (known) return known;
  const lease = sql`now() + ${LEASE_SECONDS} * interval '1 second'`;
  let mine = "";
  /** How long the service asked to be left alone: nobody asks it meanwhile. */
  let heldMs = 0;
  return underLease<SignInClient>({
    async take() {
      const { authorizationUrl, tokenUrl, issuer } = service;
      const at = { orgId: app.orgId, appId: app.id, authorizationUrl, tokenUrl, issuer };
      const [made] = await db
        .insert(clients)
        .values({ id: crypto.randomUUID(), ...at, registrationUrl, registeringUntil: lease })
        .onConflictDoNothing()
        .returning();
      const [taken] = made
        ? [made]
        : await db
            .update(clients)
            .set({ registeringUntil: lease, registrationUrl })
            .where(
              and(
                isIts,
                isNull(clients.clientId),
                or(isNull(clients.registeringUntil), lt(clients.registeringUntil, sql`now()`)),
              ),
            )
            .returning();
      mine = taken?.id ?? "";
      return taken !== undefined;
    },
    async work() {
      const returnUrl = returnUrlOf(publicUrl, mine);
      const asked = { names: await namesOf(db, app), returnUrl, scope: signIn.scopes.join(" ") || null };
      try {
        const got = await wire.register({ registrationUrl, authMethods }, approvedHosts(service), asked, asks);
        const [kept] = await db
          .update(clients)
          .set({
            clientId: got.clientId,
            name: got.name,
            tokenAuthMethod: got.method,
            secretExpiresAt: got.secretExpiresAt,
            registeredReturnUrl: returnUrl,
            createdAt: new Date(),
            savedAt: new Date(),
            ...(await sealClientSecret(keyWrapper, app.orgId, mine, got.secret)),
          })
          .where(eq(clients.id, mine))
          .returning();
        // The app was deleted meanwhile.
        if (!kept) throw new ServiceAway("gone");
        return kept;
      } catch (error) {
        if (error instanceof ServiceRefused) await db.delete(clients).where(eq(clients.id, mine));
        if (!(error instanceof ServiceAway) || !error.waitMs) throw error;
        heldMs = Math.min(error.waitMs, DAY_MS);
        throw wait(Math.ceil(heldMs / 1000), host);
      }
    },
    give: () =>
      db
        .update(clients)
        .set({ registeringUntil: heldMs ? new Date(Date.now() + heldMs) : null })
        .where(eq(clients.id, mine)),
    async done() {
      const one = await usable();
      if (one) return { value: one };
      const left = ((await current())?.registeringUntil?.getTime() ?? 0) - Date.now();
      // Longer than anybody registers for: the service asked for it.
      if (left > LEASE_SECONDS * 1000) throw wait(Math.ceil(left / 1000), host);
      return null;
    },
  });
}
