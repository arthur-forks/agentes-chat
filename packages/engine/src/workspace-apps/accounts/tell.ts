/** Telling whoever connected an account that it needs reconnecting (ADR 0408 §7), once each time, and nobody once it is over. */
import { and, eq, isNotNull, schema } from "@agenteschat/db";
import { adminsOf } from "../../notification-producers";
import { notify } from "../../notifications";
import { getMembership } from "../../organizations";
import type { AppRef } from "../database/records";
import type { AppStateDeps } from "../states";
import { resolveOthers, untold } from "../telling";
import { versionOf } from "../versions";
import { awaitingAnswers, awaitingHosts } from "./own";

const { workspaceAppAccounts: accounts, workspaceApps, workspaceAppVersions } = schema;

/** As `latest.reason`, beside the words of `ACCOUNT_BREAKS`: it would go to a host its person hasn't agreed to. */
const NEW_HOST = "new_host";
/** And: the app asks for another account of someone whose work goes on without them (ADR 0409 §8). */
const NEW_ACCOUNT = "new_account";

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
  /** Whose own it is, and nobody else of what they lent. Of a shared one whoever connected it, else the app's owner, else whoever manages the workspace's apps. */
  const peopleFor = async ({ personUserId, connectedByUserId }: (typeof broken)[number]) => {
    if (personUserId) return (await getMembership(db, personUserId, orgId)) ? [personUserId] : [];
    for (const one of [connectedByUserId, app?.ownerUserId ?? null])
      if (one && (await getMembership(db, one, orgId))) return [one];
    return adminsOf(deps, orgId, "manage_apps");
  };
  /** Where it opens, beside the app: what the person lends in their settings, or the app, whose card asks. */
  type Where = { own?: true; appHandle?: string };
  const now = await Promise.all(
    broken.map(async (one) => ({
      account: one.account,
      where: (one.personUserId === null ? {} : { own: true }) as Where,
      reason: one.broken as string,
      groupKey: accountGroup(id, `${one.id}:${one.revision}`),
      people: await peopleFor(one),
    })),
  );
  // Only what somebody lent while away waits on them where they are not (ADR 0408 §7): the page says it to anyone else.
  const [live] =
    app?.liveVersionId && !app.archivedAt
      ? await db.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, app.liveVersionId))
      : [];
  const declared = live ? versionOf(live).declaration.accounts : {};
  for (const { row, hosts } of await awaitingHosts(db, id, declared))
    now.push({
      account: row.account,
      where: { own: true },
      reason: NEW_HOST,
      groupKey: accountGroup(id, `${row.id}:${NEW_HOST}:${[...hosts].sort().join(" ")}`),
      people: [row.personUserId as string],
    });
  for (const { account, people } of await awaitingAnswers(db, id, declared))
    now.push({
      account,
      where: { appHandle: app?.handle },
      reason: NEW_ACCOUNT,
      groupKey: accountGroup(id, `${NEW_ACCOUNT}:${account}`),
      people,
    });
  await resolveOthers(deps, orgId, "workspace_app_account", accountGroup(id), now);
  if (!app) return;
  for (const { account, where, reason, groupKey, people } of now)
    await notify(deps, {
      orgId,
      userIds: await untold(db, orgId, groupKey, people),
      kind: "workspace_app_account",
      groupKey,
      waiting: true,
      source: { workspaceAppId: id, label: app.name, ...where },
      latest: { title: account, reason },
    });
}
