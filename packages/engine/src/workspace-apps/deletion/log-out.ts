/**
 * What a deleted app's own code still does (ADR 0414 §6): each of its accounts that hears what becomes of it is told
 * `removed`, so that it may log out of the service it holds a session at. Nothing else of the app runs, and whatever
 * hasn't ended in its time is dropped all the same.
 */
import { APP_LOG_OUT_MS } from "@agenteschat/adapters";
import { type Executor, eq, schema } from "@agenteschat/db";
import { mapInBatches } from "../../batches";
import { type AppCallDeps, callAppAccountChange } from "../call";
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

const connectedTo = (db: Executor, appId: string) =>
  db
    .select({ account: accounts.account, person: accounts.personUserId, signIn: signIns.signIn })
    .from(accounts)
    .leftJoin(signIns, eq(signIns.accountId, accounts.id))
    .where(eq(accounts.appId, appId));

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
  const logOuts = (await connectedTo(db, app.id)).flatMap(({ account, person }): LogOut[] => {
    const its = Object.hasOwn(declared, account) ? declared[account] : undefined;
    return its?.onChange ? [{ account, key: person ?? "", services: its.hosts }] : [];
  });
  return logOuts.length > 0 ? { version, logOuts } : null;
}

/** The services where a sign-in it holds may stay listed: nothing is asked of them as it goes. */
export async function signedInAt(db: Executor, app: { id: string }): Promise<string[]> {
  const live = await liveVersion(db, app);
  const declared = live ? versionOf(live).declaration.accounts : {};
  return sorted(
    (await connectedTo(db, app.id)).flatMap(({ account, signIn }) => {
      if (signIn) return [new URL(signIn.authorizationUrl).hostname];
      const its = Object.hasOwn(declared, account) ? declared[account] : undefined;
      return its && (its.onChange || its.auth === "held") ? its.hosts : [];
    }),
  );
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
    const answer = await callAppAccountChange(deps, version, { ...one, state: "removed", signal }).catch(() => null);
    if (!answer?.ok) left.push(one);
  });
  return left;
}
