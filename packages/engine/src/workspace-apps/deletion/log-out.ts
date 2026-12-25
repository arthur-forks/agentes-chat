/**
 * What a deleted app's own code still does (ADR 0414 §6): each of its accounts that hears what becomes of it is told
 * `removed`, so that it may log out of the service it holds a session at. Nothing else of the app runs, and whatever
 * hasn't ended in its time is dropped all the same.
 */
import { APP_LOG_OUT_MS } from "@agenteschat/adapters";
import { and, type Executor, eq, inArray, schema } from "@agenteschat/db";
import { mapInBatches } from "../../batches";
import { changes, hears, keyForCode } from "../account-changes/state";
import type { DeclaredAccount } from "../accounts/approved";
import { type AppCallDeps, callAppAccountChanged } from "../call";
import { liveVersion } from "../executions/state";
import { type AppVersion, versionOf } from "../versions";

const { workspaceAppAccounts: accounts, workspaceAppAccountSignIns: signIns } = schema;

const AT_ONCE = 4;

/** An account that logs out by itself, with the services it does so of. */
export interface LogOut {
  account: string;
  /** The app's own key of one of a collection, or whose own it is. Empty: the one the workspace shares. */
  key: string;
  services: string[];
}

const connectedTo = (db: Executor, appIds: string[]) =>
  db
    .select({
      appId: accounts.appId,
      account: accounts.account,
      key: accounts.key,
      person: accounts.personUserId,
      signIn: signIns.signIn,
    })
    .from(accounts)
    .leftJoin(signIns, eq(signIns.accountId, accounts.id))
    .where(inArray(accounts.appId, appIds));

const sorted = (hosts: readonly string[]) => [...new Set(hosts)].sort();

/** The Version its code logs out on, an Archived app's last live one, and the accounts that do. */
export async function logOutsOf(
  db: Executor,
  app: { id: string },
): Promise<{ version: AppVersion; logOuts: LogOut[] } | null> {
  const live = await liveVersion(db, app);
  if (!live) return null;
  const version = versionOf(live);
  const { accounts: declared } = version.declaration;
  // One that somebody disconnected goes too, where its code hasn't logged out of it so far.
  const untold = db
    .select({ account: changes.account, key: changes.key })
    .from(changes)
    .where(and(eq(changes.appId, app.id), inArray(changes.state, ["disconnected", "removed"])));
  const its = [
    ...(await connectedTo(db, [app.id])).map((one) => ({
      account: one.account,
      key: keyForCode({ key: one.key, personUserId: one.person }),
    })),
    ...(await untold),
  ];
  const logOuts = [...new Map(its.map((one) => [JSON.stringify([one.account, one.key]), one])).values()].flatMap(
    ({ account, key }): LogOut[] =>
      hears(version.declaration, account) ? [{ account, key, services: declared[account]?.hosts ?? [] }] : [],
  );
  return logOuts.length > 0 ? { version, logOuts } : null;
}

/** By app, the services where a sign-in it holds may stay listed as it is deleted, by what its live Version declares. */
export async function signedInAt(
  db: Executor,
  apps: readonly { id: string; accounts: Record<string, DeclaredAccount> | null }[],
): Promise<Map<string, string[]>> {
  const connected = await connectedTo(
    db,
    apps.map(({ id }) => id),
  );
  const at = (id: string, declared: Record<string, DeclaredAccount>) =>
    connected.flatMap(({ appId, account, signIn }) => {
      if (appId !== id) return [];
      if (signIn) return [new URL(signIn.authorizationUrl).hostname];
      const its = Object.hasOwn(declared, account) ? declared[account] : undefined;
      return its && (its.onChange || its.auth === "held") ? its.hosts : [];
    });
  return new Map(apps.map(({ id, accounts }) => [id, sorted(at(id, accounts ?? {}))]));
}

/** The services of these that it didn't log out of. */
export const servicesOf = (logOuts: readonly LogOut[]): string[] => sorted(logOuts.flatMap(({ services }) => services));

/** Runs them, for `APP_LOG_OUT_MS` in all. Answers those that came to no good end. */
export async function runLogOuts(
  deps: AppCallDeps,
  version: AppVersion,
  logOuts: readonly LogOut[],
  ms = APP_LOG_OUT_MS,
): Promise<LogOut[]> {
  const signal = AbortSignal.timeout(ms);
  const left: LogOut[] = [];
  await mapInBatches(logOuts, AT_ONCE, async (one) => {
    if (signal.aborted) return void left.push(one);
    const answer = await callAppAccountChanged(
      deps,
      version,
      { state: "live" },
      { account: one.account, key: one.key, state: "removed", signal },
    ).catch(() => null);
    if (!answer?.ok) left.push(one);
  });
  return left;
}
