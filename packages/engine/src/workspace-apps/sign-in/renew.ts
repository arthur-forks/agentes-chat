/**
 * An account's sign-in renewed ahead of its token's end (ADR 0408 §6): one call at a time over every process, since a
 * service may take a refresh token once, and what it answers is kept before anything else is done with it. The service's no
 * makes the account need reconnecting. Its silence does not.
 */
import { APP_RENEW_AHEAD_MS, type KeyWrapper } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, lt, or, schema, sql } from "@agenteschat/db";
import { underLease } from "../../connectors/lease";
import { openSecret, sealSecret } from "../../crypto";
import { sealField } from "../accounts/service";
import { breakAccount } from "../accounts/state";
import type { AppRef } from "../database/records";
import { type SignInClient, shownClient, stopAccountsOf } from "./clients";
import { ServiceAway, ServiceRefused, type SignInTokens, type SignInWire, TOKEN_LASTS_MS } from "./wire";

const {
  workspaceAppAccountFields: fields,
  workspaceAppAccountSignIns: signIns,
  workspaceAppAccounts: accounts,
  workspaceAppSignInClients: clients,
} = schema;

/** The one field of an account that signs in at its service. */
export const TOKEN_FIELD = "token";

/** Longer than the service's two tries and every try to keep its answer may take together. */
const LEASE_SECONDS = 90;
/** How long after an answer that says nothing the service is left alone, unless it asks for more. */
const REST_MS = 5_000;
const MOST_REST_MS = 60_000;
/** The pauses between tries to keep what the service gave: nobody else has it. */
const SAVE_PAUSES_MS = [100, 500, 2_000, 5_000, 10_000, 20_000];

const refreshAad = (orgId: string, accountId: string) => `workspace-app-sign-in|${orgId}|${accountId}`;
export async function sealRefresh(wrapper: KeyWrapper, orgId: string, accountId: string, refresh: string | null) {
  if (refresh === null) return { refreshCiphertext: null, wrappedDataKey: null, kekId: null };
  const { ciphertext, wrappedDataKey, kekId } = await sealSecret(wrapper, refresh, refreshAad(orgId, accountId));
  return { refreshCiphertext: ciphertext, wrappedDataKey, kekId };
}
/** When a token ends that the service gave at `from`. Null: it isn't known to. */
export const endsAt = ({ lastsMs }: Pick<SignInTokens, "lastsMs">, from = new Date()) =>
  lastsMs ? new Date(from.getTime() + lastsMs) : null;

/** Whether a token is to be renewed before it is sent. */
export const isDue = (expiresAt: Date | null) =>
  expiresAt !== null && expiresAt.getTime() - Date.now() < APP_RENEW_AHEAD_MS;

export interface RenewalDeps {
  db: Database;
  keyWrappers: KeyWrapper[];
  wire: Pick<SignInWire, "tokens">;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}

export function createRenewal({ db, keyWrappers, wire, log }: RenewalDeps) {
  /** What this process renews now, by account: whoever needs the same one waits for it. */
  const running = new Map<string, Promise<void>>();
  /** The accounts whose service just didn't answer: not asked again until then. */
  const resting = new Map<string, { until: number; why: ServiceAway }>();

  const read = async (accountId: string) =>
    (
      await db
        .select({ signIn: signIns, account: accounts, client: clients })
        .from(signIns)
        .innerJoin(accounts, eq(accounts.id, signIns.accountId))
        .leftJoin(clients, eq(clients.id, signIns.clientId))
        .where(eq(signIns.accountId, accountId))
    )[0];

  /** Renews what is due. An account that can't be is written down as such. Throws where its token is over and stays so. */
  async function renewOnce(app: AppRef, accountId: string): Promise<void> {
    const row = await read(accountId);
    if (!row || row.account.broken || !isDue(row.signIn.expiresAt)) return;
    const { signIn, account, client } = row;
    const { refreshCiphertext: old, wrappedDataKey, kekId } = signIn;
    const isOver = () => (signIn.expiresAt?.getTime() ?? 0) <= Date.now();
    const breaks = (why: Parameters<typeof breakAccount>[3], said: string | null = null) =>
      db.transaction((tx) => breakAccount(tx, app, account, why, said));
    if (!old || !wrappedDataKey || !kekId) {
      if (isOver()) await breaks("ended");
      return;
    }
    if (!client?.clientId) return void (await breaks("client_gone"));
    const opened = await Promise.all([
      openSecret(keyWrappers, { ciphertext: old, wrappedDataKey, kekId }, refreshAad(app.orgId, accountId)),
      shownClient(keyWrappers, client),
    ]).catch(() => null);
    if (!opened) return void (await breaks("unreadable"));
    const [refresh, shown] = opened;

    let isOutdated = false;
    async function renew(): Promise<void> {
      try {
        const form = { grant_type: "refresh_token", refresh_token: refresh };
        const { method, ...got } = await wire.tokens((client as SignInClient).tokenUrl, shown, form);
        await keep(app, accountId, old as string, got);
        if (!shown.method) await rememberMethod(db, client as SignInClient, method);
      } catch (error) {
        if (!(error instanceof ServiceRefused)) throw error;
        if (error.isClient) isOutdated = !(await clientRefused(db, app, client as SignInClient, account, error.said));
        else await breaks("refused", error.said);
      }
    }

    const rest = resting.get(accountId);
    if (rest && rest.until > Date.now()) {
      if (isOver()) throw rest.why;
      return;
    }
    resting.delete(accountId);
    try {
      await underLease<void>({
        async take() {
          const taken = await db
            .update(signIns)
            .set({ renewingUntil: sql`now() + ${LEASE_SECONDS} * interval '1 second'` })
            .where(
              and(
                eq(signIns.accountId, accountId),
                eq(signIns.refreshCiphertext, old),
                eq(signIns.expiresAt, signIn.expiresAt as Date),
                or(isNull(signIns.renewingUntil), lt(signIns.renewingUntil, sql`now()`)),
              ),
            )
            .returning({ id: signIns.accountId });
          return taken.length > 0;
        },
        work: renew,
        give: () => db.update(signIns).set({ renewingUntil: null }).where(eq(signIns.accountId, accountId)),
        async done() {
          const now = await read(accountId);
          const isAsItWas =
            now &&
            !now.account.broken &&
            now.signIn.refreshCiphertext === old &&
            now.signIn.expiresAt?.getTime() === signIn.expiresAt?.getTime();
          return isAsItWas ? null : { value: undefined };
        },
      });
    } catch (error) {
      if (!(error instanceof ServiceAway)) throw error;
      const forMs = Math.min(error.waitMs ?? REST_MS, MOST_REST_MS);
      resting.set(accountId, { until: Date.now() + forMs, why: error });
      // What it has is good for a little longer.
      if (isOver()) throw error;
    }
    // Somebody saved another secret meanwhile.
    if (isOutdated) return renewOnce(app, accountId);
  }

  /** What the service gave takes the place of what it was given for, unless the account was connected anew meanwhile. */
  async function keep(app: AppRef, accountId: string, old: string, got: SignInTokens): Promise<void> {
    const wrapper = keyWrappers[0] as KeyWrapper;
    const { orgId } = app;
    const token = await sealField(wrapper, orgId, accountId, TOKEN_FIELD, got.token);
    const refresh = got.refresh ? await sealRefresh(wrapper, orgId, accountId, got.refresh) : {};
    for (let tries = 0; ; tries++) {
      try {
        return await db.transaction(async (tx) => {
          // The account first, as whoever connects it or stops it: two that wait for each other would both fail.
          await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
          const kept = await tx
            .update(signIns)
            .set({
              ...refresh,
              expiresAt: endsAt({ lastsMs: got.lastsMs ?? TOKEN_LASTS_MS }),
              renewingUntil: null,
            })
            .where(and(eq(signIns.accountId, accountId), eq(signIns.refreshCiphertext, old)))
            .returning({ id: signIns.accountId });
          if (kept.length > 0)
            await tx
              .update(fields)
              .set(token)
              .where(and(eq(fields.accountId, accountId), eq(fields.field, TOKEN_FIELD)));
        });
      } catch (error) {
        const pause = SAVE_PAUSES_MS[tries];
        log?.warn("a renewed sign-in of an app's isn't kept yet", { appId: app.id, tries, error: String(error) });
        if (pause === undefined) throw error;
        await Bun.sleep(pause);
      }
    }
  }

  return {
    /** Renews an account's token where it is about to end. It goes on for whoever needs it next, also once a caller is gone. */
    renew(app: AppRef, accountId: string): Promise<void> {
      const now = running.get(accountId);
      if (now) return now;
      const one = renewOnce(app, accountId).finally(() => running.delete(accountId));
      running.set(accountId, one);
      return one;
    },
    /** Once nothing is being renewed: a server that stops waits for what a service already answered. */
    async settled(): Promise<void> {
      while (running.size > 0) await Promise.allSettled(running.values());
    },
  };
}
export type Renewal = ReturnType<typeof createRenewal>;

/** How a service took a client is how it is shown there from now on. */
export const rememberMethod = (db: Database, { id, clientId }: SignInClient, tokenAuthMethod: string) =>
  db
    .update(clients)
    .set({ tokenAuthMethod })
    .where(and(eq(clients.id, id), eq(clients.clientId, clientId as string), isNull(clients.tokenAuthMethod)));

/**
 * A service doesn't take a client. One that a person pasted may have a new secret there, which they paste: the account that
 * met it says so. One the app registered is forgotten there: it takes no new sign-in, and all its accounts stop. False: the
 * client is saved otherwise by now, so the no was to what it was.
 */
export async function clientRefused(
  db: Database,
  app: AppRef,
  client: SignInClient,
  account: { id: string; revision: string } | null,
  said: string | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (client.registrationUrl) {
      await tx
        .update(clients)
        .set({ retiredAt: new Date() })
        .where(and(eq(clients.id, client.id), isNull(clients.retiredAt)));
      await stopAccountsOf(tx, client, "client_refused");
      return true;
    }
    const [now] = await tx
      .select({ clientId: clients.clientId, secretCiphertext: clients.secretCiphertext })
      .from(clients)
      .where(eq(clients.id, client.id))
      .for("share");
    if (now?.clientId !== client.clientId || now?.secretCiphertext !== client.secretCiphertext) return false;
    if (account) await breakAccount(tx, app, account, "client_refused", said);
    return true;
  });
}
