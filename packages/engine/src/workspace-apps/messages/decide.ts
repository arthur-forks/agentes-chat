/**
 * What a person decides on an app's messages (ADR 0406 §6): that they go on, once the platform paused them, and that its
 * code is told once more of the places it lost, where it failed on that.
 */
import { and, type Database, eq, isNotNull } from "@agenteschat/db";
import type { AppRef } from "../database";
import { enqueueAppChanged } from "../database/changes";
import { auditManaged, onManagedApp } from "../managing";
import type { Asking } from "../requests";
import { hearing, lockHearing, takenBack } from "./state";

export type AskingMessages = Asking;

/** Messages that go on already stay as they are. What waited is told, and the ones that were skipped stay so. */
export const resumeMessages = ({ db }: { db: Database }, asking: AskingMessages): Promise<AppRef> =>
  onManagedApp(db, asking, { adds: true }, async (tx, app) => {
    const isPaused = (await lockHearing(tx, app))?.pausedAt;
    if (isPaused)
      await tx
        .update(hearing)
        .set({ pausedAt: null, failedInARow: 0, failedAt: null, error: null })
        .where(eq(hearing.appId, app.id));
    const again = await tx
      .update(takenBack)
      .set({ failedOn: null })
      .where(and(eq(takenBack.appId, app.id), isNotNull(takenBack.failedOn)))
      .returning({ need: takenBack.need });
    if (isPaused || again.length > 0) {
      await auditManaged(tx, asking, app, "messages_resumed", {});
      await enqueueAppChanged(tx, app, { state: true });
    }
    return { id: app.id, orgId: app.orgId };
  });
