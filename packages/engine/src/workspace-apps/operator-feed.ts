/**
 * What the operator's events feed hears of Workspace apps (ADR 0414 §9, ADR 0056 §5): ids, counts and words of lists in the
 * code, and never a name, a host or anything an app's code or a person wrote. Written within the change it tells of, and
 * nothing where the operator API is off.
 */
import type { Executor } from "@agenteschat/db";
import { recordOperatorEvent } from "../operator-events";
import type { AppRef } from "./database/records";
import type { ReachPiece } from "./reach";
import type { AppPauseReason } from "./standing";
import { refusalOf } from "./usage/words";

export const feedCreated = (tx: Executor, app: AppRef, ownerUserId: string, agentId: string | null) =>
  recordOperatorEvent(tx, {
    ...{ type: "workspace_app.created", orgId: app.orgId, userId: ownerUserId },
    data: { appId: app.id, agentId },
  });

export const feedLive = (tx: Executor, app: AppRef, by: string | null, version: number, before: number | null) =>
  recordOperatorEvent(tx, {
    ...{ type: "workspace_app.version_live", orgId: app.orgId, userId: by },
    data: { appId: app.id, version, before },
  });

/** A piece that people let it have, or that it has no more. */
export const feedReach = (
  tx: Executor,
  app: AppRef,
  by: string | null,
  change: "approved" | "taken_back",
  kind: ReachPiece["kind"],
) =>
  recordOperatorEvent(tx, {
    ...{ type: "workspace_app.reach_changed", orgId: app.orgId, userId: by },
    data: { appId: app.id, change, kind },
  });

export const feedPaused = (tx: Executor, app: AppRef, reason: AppPauseReason, by: string | null = null) =>
  recordOperatorEvent(tx, {
    ...{ type: "workspace_app.paused", orgId: app.orgId, userId: by },
    data: { appId: app.id, reason },
  });

/** Told as a person deletes it, before its tables and its files have gone. */
export const feedDeleted = (tx: Executor, app: AppRef, by: string) =>
  recordOperatorEvent(tx, {
    ...{ type: "workspace_app.deleted", orgId: app.orgId, userId: by },
    data: { appId: app.id },
  });

/** An app was refused something at a limit, the first time in a UTC day. `word`: as it is counted. */
export async function feedLimitMet(tx: Executor, app: AppRef, word: string): Promise<void> {
  const refused = refusalOf(word);
  if (!refused) return;
  await recordOperatorEvent(tx, {
    ...{ type: "workspace_app.limit_reached", orgId: app.orgId },
    data: { appId: app.id, limit: refused.code, which: refused.limit },
  });
}
/** The workspace has as many apps as it may, or its apps used the day's computing. */
export const feedOrgLimit = (tx: Executor, orgId: string, limit: "apps" | "computing") =>
  recordOperatorEvent(tx, {
    ...{ type: "workspace_app.limit_reached", orgId },
    data: { appId: null, limit, which: null },
  });
