/**
 * What becomes of an app's accounts, for its own code (ADR 0408 §7): whatever connects, replaces, disconnects, removes or
 * breaks one notes it here, in its own transaction, and the app's `onChange` is told of each in the order of its key.
 *
 * Whatever takes several rows takes them in one order: the app (`holdApp`, or `holdAppsOf` for whoever only changes an
 * account), its accounts (`lockAccounts`) or the line (`lockAccountChanges`), an account, its changes.
 */
import { and, asc, type Executor, eq, inArray, isNotNull, isNull, or, type schema as S, schema } from "@agenteschat/db";
import type { AppRef } from "../database/records";
import type { AppExecutionDeps } from "../executions/state";
import { versionOf } from "../versions";

export const { workspaceAppAccountChanges: changes, workspaceApps, workspaceAppVersions } = schema;

/** What the change of an account is told with (`tryHandler`, `callAppAccountChanged`). */
export type AppAccountChangeDeps = AppExecutionDeps;
export type AccountState = S.WorkspaceAppAccountState;
export type AccountChange = typeof changes.$inferSelect;

/** One account of an app, as its row has it. */
export interface ChangedAccount {
  account: string;
  key: string;
  personUserId: string | null;
}
/**
 * Holds these apps for a transaction that changes accounts of theirs, before it touches one: a note names its app, and
 * whoever disconnects an account holds the app before the account, so the other way round the two would wait for each other.
 */
export async function holdAppsOf(tx: Executor, appIds: readonly string[]): Promise<void> {
  const its = inArray(workspaceApps.id, [...new Set(appIds)]);
  if (appIds.length > 0)
    await tx
      .select({ id: workspaceApps.id })
      .from(workspaceApps)
      .where(its)
      .orderBy(asc(workspaceApps.id))
      .for("key share");
}

/** How the app's code knows an account: by its own key of one of many, by whose own it is, or by nothing where it is one. */
export const keyForCode = ({ key, personUserId }: Omit<ChangedAccount, "account">) => personUserId ?? key;

export const ofKey = (appId: string, { account, key }: Pick<AccountChange, "account" | "key">) =>
  and(eq(changes.appId, appId), eq(changes.account, account), eq(changes.key, key));

/**
 * Has the app told of this, where its live Version hears of the account. The one before it that ran out of tries, or waits
 * for another, is told no more: what it would have the code do is over. The caller holds the account's row.
 */
export async function noteChange(
  tx: Executor,
  { id: appId, orgId }: AppRef,
  account: ChangedAccount,
  state: AccountState,
): Promise<void> {
  const [live] = await tx
    .select({ version: workspaceAppVersions })
    .from(workspaceApps)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(eq(workspaceApps.id, appId));
  if (!live || !hears(versionOf(live.version).declaration, account.account)) return;
  const its = { account: account.account, key: keyForCode(account) };
  const wasTried = or(isNotNull(changes.haltedAt), and(isNotNull(changes.error), isNull(changes.claim)));
  await tx.delete(changes).where(and(ofKey(appId, its), wasTried));
  await tx.insert(changes).values({ appId, orgId, state, ...its });
}

/** An Archived app is restored: what its code never took waits for a person from now on, for nobody could decide on it. */
export const waitAnew = (tx: Executor, { id }: AppRef, now: Date) =>
  tx
    .update(changes)
    .set({ haltedAt: now, remindedAt: null })
    .where(and(eq(changes.appId, id), isNotNull(changes.haltedAt)));

/** Whether a Version's code is told of what becomes of this account. */
export const hears = ({ accounts }: ReturnType<typeof versionOf>["declaration"], account: string): boolean =>
  Object.hasOwn(accounts, account) && accounts[account]?.onChange === true;
