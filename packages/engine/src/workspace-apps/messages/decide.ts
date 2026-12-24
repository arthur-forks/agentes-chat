/** What a person decides on an app's messages (ADR 0406 §6): that they go on, once the platform paused them. */
import { type Database, eq } from "@agenteschat/db";
import type { AppRef } from "../database";
import { enqueueAppChanged } from "../database/changes";
import { auditManaged, onManagedApp } from "../managing";
import type { Asking } from "../requests";
import { hearing, lockHearing } from "./state";

export type AskingMessages = Asking;

/** Messages that go on already stay as they are. What waited is told, and the ones that were skipped stay so. */
export const resumeMessages = ({ db }: { db: Database }, asking: AskingMessages): Promise<AppRef> =>
  onManagedApp(db, asking, { adds: true }, async (tx, app) => {
    if ((await lockHearing(tx, app))?.pausedAt) {
      await tx
        .update(hearing)
        .set({ pausedAt: null, failedInARow: 0, failedAt: null, error: null })
        .where(eq(hearing.appId, app.id));
      await auditManaged(tx, asking, app, "messages_resumed", {});
      await enqueueAppChanged(tx, app, { state: true });
    }
    return { id: app.id, orgId: app.orgId };
  });
