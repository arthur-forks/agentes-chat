/**
 * A Vault item as the App accounts that point at it (ADR 0144, addendum of 2026-12-21): the apps its access list names,
 * and taking one off. Nobody adds an app from there.
 */
import { and, type Database, type Executor, eq, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { NotFoundError } from "../../errors";
import type { VaultItemApp } from "../../vault/service";
import { holdAppsOf } from "../account-changes/state";
import { isThereSql } from "../seen";
import { breakAccount } from "./state";

const { vaultUses, workspaceAppAccountFields: fields, workspaceAppAccounts: accounts, workspaceApps } = schema;

/** The apps with an account that points at an item. */
export async function appsOfItem(db: Executor, orgId: string, itemId: string): Promise<VaultItemApp[]> {
  const pointing = await db
    .select({
      id: workspaceApps.id,
      name: workspaceApps.name,
      account: accounts.account,
      key: accounts.key,
      field: fields.field,
      pointedByUserId: fields.pointedByUserId,
    })
    .from(fields)
    .innerJoin(accounts, eq(accounts.id, fields.accountId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, accounts.appId))
    .where(and(eq(fields.orgId, orgId), eq(fields.vaultItemId, itemId), isThereSql))
    .orderBy(workspaceApps.name, workspaceApps.id, accounts.account, accounts.key, fields.field);
  if (pointing.length === 0) return [];
  const used = await db
    .select({ app: vaultUses.workspaceAppId, at: sql<Date>`max(${vaultUses.createdAt})`.mapWith(vaultUses.createdAt) })
    .from(vaultUses)
    .where(and(eq(vaultUses.orgId, orgId), eq(vaultUses.itemId, itemId), eq(vaultUses.action, "app")))
    .groupBy(vaultUses.workspaceAppId);
  const apps = new Map<string, VaultItemApp>();
  for (const { id, name, key, ...field } of pointing) {
    const lastUsedAt = used.find(({ app }) => app === id)?.at?.toISOString() ?? null;
    const app = apps.get(id) ?? { id, name, fields: [], lastUsedAt };
    // One of a collection is told from the others by its key.
    app.fields.push(key ? { ...field, account: `${field.account}: ${key}` } : field);
    apps.set(id, app);
  }
  return [...apps.values()];
}

/**
 * Takes an app off an item's list, by `userId`, who manages the item: every account of the app's that points at it needs
 * reconnecting at once.
 */
export async function takeAppOffItem(
  db: Database,
  { orgId, userId, itemId, appId }: { orgId: string; userId: string; itemId: string; appId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await holdAppsOf(tx, [appId]);
    const pointing = await tx
      .select({ id: accounts.id, revision: accounts.revision, lentBy: accounts.personUserId })
      .from(fields)
      .innerJoin(accounts, eq(accounts.id, fields.accountId))
      .where(and(eq(fields.orgId, orgId), eq(fields.vaultItemId, itemId), eq(accounts.appId, appId)))
      .orderBy(accounts.id)
      .for("update");
    if (pointing.length === 0) throw new NotFoundError("The app doesn't use this item", "vault.app_not_there");
    for (const account of new Map(pointing.map((one) => [one.id, one])).values()) {
      await tx
        .update(fields)
        .set({ vaultItemId: null })
        .where(and(eq(fields.accountId, account.id), eq(fields.vaultItemId, itemId)));
      await breakAccount(tx, { id: appId, orgId }, account, "vault_removed");
    }
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: userId },
      action: "vault.app_removed",
      target: { type: "vault", id: itemId },
      details: { appId },
      // In the app's own list too, unless all it lost was lent: that is between the app and who lent it.
      ...(pointing.some(({ lentBy }) => lentBy === null) ? { appId } : {}),
    });
  });
}
