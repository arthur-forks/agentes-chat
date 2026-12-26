/**
 * What whoever looks after an app is told of its rebuild (ADR 0403 §10, ADR 0410 §9): that there is a Version to make live,
 * or what of the source has to change, and until when the live one works. Again 3 months and 1 month before that.
 */
import { APP_KEPT_TOLD_MONTHS } from "@agenteschat/adapters";
import { type Database, eq, isNull, schema } from "@agenteschat/db";
import { adminsOf } from "../../notification-producers";
import { type NotificationDeps, notify } from "../../notifications";
import { getMembership } from "../../organizations";
import type { AppRef } from "../database/records";
import { isRowHeld } from "../standing";
import { resolveOthers, untold } from "../telling";
import { appRebuild, target } from "./outcome";

const { workspaceAppRebuilds, workspaceApps } = schema;
const KIND = "workspace_app_update";
/** Of what broke, in the inbox: the first of it. The rest is on the app's Versions. */
const SAID = 300;

/** How many of the moments to tell it again have come. */
function timesTold(until: Date | null, now: Date): number {
  return APP_KEPT_TOLD_MONTHS.filter((months) => {
    if (!until) return false;
    const from = new Date(until);
    from.setUTCMonth(from.getUTCMonth() - months);
    return from <= now;
  }).length;
}

/**
 * Makes the inbox of the app's owner, or of whoever manages the workspace's apps where it has none who is there, say what
 * its rebuild came to, and nothing once a newer Version is live. Asking again does no more.
 */
export async function tellOfRebuild(deps: NotificationDeps, app: AppRef): Promise<void> {
  const { db } = deps;
  const [row] = await db.select().from(workspaceApps).where(eq(workspaceApps.id, app.id));
  const rebuild = row && !isRowHeld(row) ? await appRebuild(db, app) : null;
  const group = `app-update:${app.id}:`;
  if (!row || !rebuild) return resolveOthers(deps, app.orgId, KIND, group, []);
  const owner = row.ownerUserId;
  const people =
    owner && (await getMembership(db, owner, app.orgId)) ? [owner] : await adminsOf(deps, app.orgId, "manage_apps");
  const { protocol, kitMajor } = target();
  const { version, made, until, problems } = rebuild;
  const groupKey = `${group}${version}:${protocol}.${kitMajor}:${timesTold(until, deps.now?.() ?? new Date())}`;
  await resolveOthers(deps, app.orgId, KIND, group, [{ groupKey, people }]);
  await notify(deps, {
    orgId: app.orgId,
    userIds: await untold(db, app.orgId, groupKey, people),
    kind: KIND,
    groupKey,
    waiting: true,
    source: { workspaceAppId: app.id, label: row.name },
    latest: {
      title: row.name,
      statusTo: made === null ? "failed" : "ready",
      ...(made === null ? { text: problems[0]?.text.slice(0, SAID) } : { version: made }),
      ...(until && { until: until.toISOString() }),
    },
  });
}

/** Every hour: tells it again where the day for that came. `failed` hears of an app it didn't work for. */
export async function tellOfRebuilds(
  deps: NotificationDeps & { db: Database },
  failed: (appId: string, error: unknown) => void,
): Promise<void> {
  const apps = await deps.db
    .select({ id: workspaceAppRebuilds.appId, orgId: workspaceAppRebuilds.orgId })
    .from(workspaceAppRebuilds)
    .where(isNull(workspaceAppRebuilds.retryAt));
  for (const app of apps) await tellOfRebuild(deps, app).catch((error) => failed(app.id, error));
}
