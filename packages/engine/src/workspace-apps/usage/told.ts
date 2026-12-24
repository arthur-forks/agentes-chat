/** An app that met one of the platform's limits (ADR 0413 §6): whoever looks after it is told, once for each and day. */
import type { PubSub } from "@agenteschat/adapters";
import { type Database, eq, schema } from "@agenteschat/db";
import { adminsOf } from "../../notification-producers";
import { notify } from "../../notifications";
import { getMembership } from "../../organizations";
import type { AppRef } from "../database/records";
import { isLimitWord } from "./words";

const { workspaceApps } = schema;

/** Job `APP_LIMIT_JOB`. `word`: which limit, as it is counted. */
export async function tellOfLimit(
  deps: { db: Database; pubsub?: PubSub },
  { id, orgId }: AppRef,
  { word, day }: Record<string, unknown>,
): Promise<void> {
  if (typeof word !== "string" || !isLimitWord(word)) return;
  const [app] = await deps.db.select().from(workspaceApps).where(eq(workspaceApps.id, id));
  if (!app || app.archivedAt) return;
  const owner = app.ownerUserId;
  await notify(deps, {
    orgId,
    userIds:
      owner && (await getMembership(deps.db, owner, orgId)) ? [owner] : await adminsOf(deps, orgId, "manage_apps"),
    kind: "workspace_app_limit",
    groupKey: `app-limit:${id}:${day}:${word}`,
    source: { workspaceAppId: id, label: app.name },
    latest: { title: app.name, reason: word },
  });
}
