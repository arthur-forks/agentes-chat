/** Telling whoever connected an account that it needs reconnecting (ADR 0408 §7), once each time, and nobody once it is over. */
import { and, eq, isNotNull, schema } from "@agenteschat/db";
import { adminsOf } from "../../notification-producers";
import { notify } from "../../notifications";
import { getMembership } from "../../organizations";
import type { AppRef } from "../database/records";
import type { AppStateDeps } from "../states";
import { resolveOthers, untold } from "../telling";

const { workspaceAppAccounts: accounts, workspaceApps } = schema;

const accountGroup = (appId: string, rest = "") => `app-account:${appId}:${rest}`;

export async function tellOfAccounts(deps: AppStateDeps, { id, orgId }: AppRef): Promise<void> {
  const { db } = deps;
  const [app] = await db.select().from(workspaceApps).where(eq(workspaceApps.id, id));
  const broken =
    app && !app.archivedAt
      ? await db
          .select()
          .from(accounts)
          .where(and(eq(accounts.appId, id), isNotNull(accounts.broken)))
      : [];
  /** Whoever connected it, else the app's owner, else whoever manages the workspace's apps. */
  const peopleFor = async (connectedBy: string | null) => {
    for (const one of [connectedBy, app?.ownerUserId ?? null])
      if (one && (await getMembership(db, one, orgId))) return [one];
    return adminsOf(deps, orgId, "manage_apps");
  };
  const now = await Promise.all(
    broken.map(async (one) => ({
      account: one.account,
      reason: one.broken as string,
      groupKey: accountGroup(id, `${one.id}:${one.revision}`),
      people: await peopleFor(one.connectedByUserId),
    })),
  );
  await resolveOthers(deps, orgId, "workspace_app_account", accountGroup(id), now);
  if (!app) return;
  for (const { account, reason, groupKey, people } of now)
    await notify(deps, {
      orgId,
      userIds: await untold(db, orgId, groupKey, people),
      kind: "workspace_app_account",
      groupKey,
      waiting: true,
      source: { workspaceAppId: id, label: app.name },
      latest: { title: account, reason },
    });
}
