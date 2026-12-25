/**
 * The App hold (ADR 0414 §10): the operator stops one Workspace app that does harm, and nobody in the workspace lets it go.
 * Its code is killed at once, wherever it runs, and nothing of it runs or shows until the operator does. That it doesn't is
 * `standing.ts`'s to say, over what is written here, and `standing-sandbox.ts`'s to see to.
 */
import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, schema } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { publishListChanged } from "../events";
import type { StandingNotice } from "../standing";
import { enqueueAppChanged } from "./database/changes";
import { appNoticesShown, tellWaitingNotices } from "./notices/deliver";
import { forgetAppGrants } from "./offers";
import { isThereSql } from "./seen";
import type { StandingSandbox } from "./standing-sandbox";

const { workspaceApps } = schema;

export interface AppHoldDeps {
  db: Database;
  pubsub?: PubSub;
  /** Where the apps run. Absent: apps are off, and nothing of one does. */
  appSandbox?: Pick<StandingSandbox, "endApp"> | null;
}

export interface AppHoldChange {
  held: boolean;
  /** The operator's own, never shown to the workspace. */
  reason: string | null;
  /** `shown`: its owner and whoever manages the apps are told, and the audit log says it. `silent`: neither. */
  notice: StandingNotice;
}

/** As the operator reads it. All null while it isn't held. */
export interface AppHold {
  heldAt: Date | null;
  reason: string | null;
  notice: StandingNotice | null;
}

/**
 * Holds an app or lets it go. Held again it stays held since the first time, and one that was silent may be shown: what
 * people were told once isn't taken back. Null: the workspace has no such app.
 */
export async function setAppHold(
  deps: AppHoldDeps,
  orgId: string,
  appId: string,
  change: AppHoldChange,
): Promise<AppHold | null> {
  const done = await deps.db.transaction(async (tx) => {
    const [app] = await tx
      .select()
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId), isThereSql))
      .for("no key update");
    if (!app) return null;
    const { operatorHoldAt: since, operatorHoldNotice: before } = app;
    const wasShown = before === "shown";
    const after: AppHold = change.held
      ? {
          heldAt: since ?? new Date(),
          reason: change.reason,
          notice: wasShown ? "shown" : change.notice,
        }
      : { heldAt: null, reason: null, notice: null };
    const { heldAt: operatorHoldAt, reason: operatorHoldReason, notice: operatorHoldNotice } = after;
    await tx
      .update(workspaceApps)
      .set({ operatorHoldAt, operatorHoldReason, operatorHoldNotice })
      .where(eq(workspaceApps.id, appId));
    const isShown = after.notice === "shown";
    if (isShown !== wasShown)
      await recordAudit(tx, {
        orgId,
        actor: { type: "system", id: null },
        action: isShown ? "workspace_app.held" : "workspace_app.released",
        target: { type: "workspace_app", id: appId },
        details: { app: app.name, handle: app.handle },
      });
    const moved = (since === null) !== (operatorHoldAt === null);
    if (moved && !change.held) await tellWaitingNotices(tx, app);
    if (moved || isShown !== wasShown) await enqueueAppChanged(tx, app, { state: true });
    return { after, moved };
  });
  if (!done) return null;
  if (done.moved) {
    forgetAppGrants(orgId);
    await publishListChanged(deps.pubsub, orgId, "workspace_apps");
    await appNoticesShown(deps, { id: appId, orgId }, !change.held);
  }
  // Every time, not only as it began: asked again after a failure, it finishes the job. Told in vain, the workers go on.
  if (change.held) await deps.appSandbox?.endApp(appId);
  return done.after;
}
