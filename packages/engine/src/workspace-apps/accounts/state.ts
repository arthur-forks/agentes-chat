/**
 * Why a connected App account needs reconnecting (ADR 0408 §7), and what writes that down. A field that points at a Vault
 * item works for as long as whoever pointed it there may use the item, which is asked anew at each use: whatever may end it
 * calls `settlePointers` too, so that whoever connected the account hears of it at once and not from a call that fails.
 */
import { and, type Executor, eq, isNotNull, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { holdAppsOf, noteChange } from "../account-changes/state";
import { enqueueAppChanged } from "../database/changes";
import type { AppRef } from "../database/records";
import { holdCopy } from "../listeners/holds";

const { vaultItems, workspaceAppAccountFields: fields, workspaceAppAccounts: accounts } = schema;

export const ACCOUNT_BREAKS = [
  /** The app's own code said so, with what it said in `broken_said`. */
  "app",
  /** The Vault item a field points at was deleted. */
  "vault_gone",
  /** Whoever pointed a field at an item may not use it any more. */
  "vault_unshared",
  /** The app was taken off the item's list. */
  "vault_removed",
  /** The item holds no such value any more. */
  "vault_empty",
  /** A sealed value doesn't open here: the server came back from a backup without the secret it was sealed with. */
  "unreadable",
  /** The live Version asks for a field nobody filled in, or for one of another kind. */
  "fields",
  /** The live Version signs in elsewhere, or asks for more there. */
  "sign_in",
  /** The service refused to renew its sign-in, with what it said in `broken_said`. */
  "refused",
  /** Its certificate is past its last day. */
  "expired",
  /** Its sign-in is over, and the service gave nothing to renew it with. */
  "ended",
  /** The service doesn't take its Sign-in client any more: another secret, or one it forgot. */
  "client_refused",
  /** Its Sign-in client was removed, or replaced by another. */
  "client_gone",
  /** Its person let the app hold one of theirs, and the sign-in on the app's page isn't done yet. */
  "unpaired",
] as const;
/** What a service, the app's own code or a date says of an account: a request that went out before isn't the platform's to end. */
export const SAID_OUTSIDE: ReadonlySet<string> = new Set(["app", "refused", "ended", "expired", "client_refused"]);
/** As `workspace_app_accounts.broken` keeps it. */
export type AccountBreak = (typeof ACCOUNT_BREAKS)[number];

/** What of a Vault item a field points at. */
export const VAULT_PARTS = ["username", "secret"] as const;
export type VaultPart = (typeof VAULT_PARTS)[number];

/**
 * Over a row of the fields and, joined to its left, the item it points at: why that is no value of its any more. A personal
 * item is its owner's alone. A team's is for whoever its audience takes in, and stays for one who left the workspace: what
 * the team keeps goes on (ADR 0408 §7).
 */
export const pointerBreakSql = (): SQL<AccountBreak | null> => sql<AccountBreak | null>`case
  when ${fields.vaultPart} is null then null
  when ${vaultItems.id} is null then 'vault_gone'
  when ${vaultItems.ownerUserId} is not null and ${vaultItems.ownerUserId} is distinct from ${fields.pointedByUserId}
    then 'vault_unshared'
  when ${vaultItems.ownerUserId} is null and not ${vaultItems.audienceEveryone}
    and exists (select 1 from organization_members m
      where m.org_id = ${fields.orgId} and m.user_id = ${fields.pointedByUserId})
    and not ${fields.pointedByUserId} = any(${vaultItems.audienceUserIds})
    and not exists (select 1 from organization_member_roles held
      where held.org_id = ${fields.orgId} and held.user_id = ${fields.pointedByUserId}
        and held.role_id = any(${vaultItems.audienceRoleIds}))
    then 'vault_unshared'
  when (${fields.vaultPart} = 'username' and ${vaultItems.username} is null)
    or (${fields.vaultPart} = 'secret' and ${vaultItems.secretCiphertext} is null) then 'vault_empty'
  end`;

/**
 * An account needs reconnecting from now on, unless it did already or was connected anew since `revision`. False: nothing
 * changed. Whoever connected it is told once that is kept (`tell.ts`).
 */
export async function breakAccount(
  tx: Executor,
  app: AppRef,
  { id, revision }: { id: string; revision: string },
  why: AccountBreak,
  said: string | null = null,
): Promise<boolean> {
  await holdAppsOf(tx, [app.id]);
  await holdCopy(tx, app);
  const [broken] = await tx
    .update(accounts)
    .set({ broken: why, brokenAt: new Date(), brokenSaid: said })
    .where(and(eq(accounts.id, id), eq(accounts.revision, revision), isNull(accounts.broken)))
    .returning();
  if (!broken) return false;
  await noteChange(tx, app, broken, "needs_reconnect");
  await enqueueAppChanged(tx, app, { state: true });
  return true;
}

/** What was wrong is over by itself: the account works again as it was connected. */
export async function mendAccount(tx: Executor, app: AppRef, { id }: { id: string }): Promise<void> {
  await holdAppsOf(tx, [app.id]);
  const [mended] = await tx
    .update(accounts)
    .set({ broken: null, brokenAt: null, brokenSaid: null })
    .where(eq(accounts.id, id))
    .returning();
  if (mended) await noteChange(tx, app, mended, "connected");
  await enqueueAppChanged(tx, app, { state: true });
}

/** Marks every account whose field points at what it may not use any more. `which`: over the fields; none is all there are. */
export async function settlePointers(tx: Executor, which?: SQL): Promise<void> {
  const why = pointerBreakSql();
  const lost = await tx
    .select({ id: accounts.id, revision: accounts.revision, appId: accounts.appId, orgId: accounts.orgId, why })
    .from(fields)
    .innerJoin(accounts, eq(accounts.id, fields.accountId))
    .leftJoin(vaultItems, eq(vaultItems.id, fields.vaultItemId))
    .where(and(isNotNull(fields.vaultPart), isNull(accounts.broken), sql`(${why}) is not null`, which))
    .orderBy(accounts.id);
  for (const { why, appId, orgId, ...account } of lost)
    await breakAccount(tx, { id: appId, orgId }, account, why as AccountBreak);
}
/** The same for a workspace, after something of its Vault or of who is in it changed, in the transaction that changed it. */
export const settleOrgPointers = (tx: Executor, orgId: string) => settlePointers(tx, eq(fields.orgId, orgId));

/** Marks every account whose certificate is past its last day. */
export async function settleCertificates(tx: Executor): Promise<void> {
  const over = await tx
    .selectDistinct({ id: accounts.id, revision: accounts.revision, appId: accounts.appId, orgId: accounts.orgId })
    .from(fields)
    .innerJoin(accounts, eq(accounts.id, fields.accountId))
    .where(and(isNull(accounts.broken), sql`(${fields.certificate}->>'to')::timestamptz <= now()`))
    .orderBy(accounts.id);
  for (const { appId, orgId, ...account } of over) await breakAccount(tx, { id: appId, orgId }, account, "expired");
}

/** Which of the accounts an app declares and the workspace shares, by name, aren't connected or need it anew. */
export async function unconnected(
  db: Executor,
  appId: string,
  declared: Record<string, { scope: "app" | "person" }>,
): Promise<string[]> {
  const names = Object.keys(declared).filter((name) => declared[name]?.scope === "app");
  if (names.length === 0) return [];
  const working = await db
    .selectDistinct({ account: accounts.account })
    .from(accounts)
    .where(and(eq(accounts.appId, appId), isNull(accounts.personUserId), isNull(accounts.broken)));
  return names.filter((name) => !working.some(({ account }) => account === name));
}
