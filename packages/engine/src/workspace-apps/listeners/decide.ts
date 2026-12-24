/** What a person decides on a Listener's key (ADR 0407 §10): it stops, starts, or starts anew. Whoever looks after the app does. */
import { APP_LISTENER_KEYS, APP_LISTENER_ORG_KEYS } from "@agenteschat/adapters";
import { and, type Database, eq, inArray, or, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { ConflictError, NotFoundError } from "../../errors";
import { enqueueAppChanged } from "../database/changes";
import { tellOfHalted } from "../executions/halted";
import { auditManaged, onManagedApp } from "../managing";
import type { Asking } from "../requests";
import { noKeyLeft } from "./door";
import { haltedTogether, isForKills } from "./read";
import { ANEW, clock, listeners } from "./state";

export const APP_LISTENER_ACTS = ["start", "stop", "restart"] as const;
export type AppListenerAct = (typeof APP_LISTENER_ACTS)[number];

export interface AskingListener extends Asking {
  /** Its key's id. */
  listener: string;
}

export const noListener = () => new NotFoundError("The app has no such Listener", "workspace_app.no_listener");
const DONE: Record<AppListenerAct, string> = {
  start: "listener_started",
  stop: "listener_stopped",
  restart: "listener_restarted",
};

/**
 * One that is so already stays as it is. A stop holds until a person's start: the app's code doesn't lift it. A start ends a
 * Halt, of every key that Halted together with it. A restart has the copy that runs end first.
 */
export async function changeListener(
  deps: { db: Database; now?: () => Date },
  asking: AskingListener,
  act: AppListenerAct,
): Promise<void> {
  const app = await onManagedApp(deps.db, asking, { adds: act !== "stop" }, async (tx, app) => {
    const its = UUID.test(asking.listener) && eq(listeners.id, asking.listener);
    const rows = await tx
      .select()
      .from(listeners)
      .where(and(eq(listeners.appId, app.id), its ? or(its, haltedTogether(app.id)) : sql`false`))
      .orderBy(listeners.id)
      .for("no key update");
    const row = rows.find(({ id }) => id === asking.listener);
    if (!row) throw noListener();
    const others = act !== "stop" && isForKills(row) ? rows.filter(({ id }) => id !== row.id) : [];
    const now = await clock(deps, tx);
    if (act === "stop") {
      if (row.stoppedBy === "person") return null;
      await tx
        .update(listeners)
        .set({ ...ANEW, stoppedAt: now, stoppedBy: "person", dueAt: null })
        .where(eq(listeners.id, row.id));
    } else {
      if (!row.declared)
        throw new ConflictError("The app's live version has no such Listener", "workspace_app.listener_not_live");
      const rests = row.stoppedAt !== null || row.haltedAt !== null;
      if (act === "start" && !rests) return null;
      const full = row.stoppedAt ? await noKeyLeft(tx, app) : null;
      if (full)
        throw new ConflictError(
          full === "app"
            ? `An app keeps ${APP_LISTENER_KEYS} keys running at most. Stop one first`
            : `A workspace's apps keep ${APP_LISTENER_ORG_KEYS} keys running at most. Stop one first`,
          full === "app" ? "workspace_app.listener_keys" : "workspace_app.listener_keys_workspace",
          { max: full === "app" ? APP_LISTENER_KEYS : APP_LISTENER_ORG_KEYS },
        );
      await tx
        .update(listeners)
        .set({
          ...{ ...ANEW, endedInARow: 0, startsFor: "started" },
          // The copy that runs, or is on its way out, ends first.
          ...(row.holder ? { restarts: true, dueAt: null } : { dueAt: now }),
        })
        .where(eq(listeners.id, row.id));
      if (others.length > 0)
        await tx
          .update(listeners)
          .set({ ...ANEW, endedInARow: 0, startsFor: "started", dueAt: now })
          .where(
            inArray(
              listeners.id,
              others.map(({ id }) => id),
            ),
          );
    }
    // Which key it was is the app's own data: the entry names the Listener.
    await auditManaged(tx, asking, app, DONE[act], {
      listener: row.name,
      ...(others.length > 0 ? { count: others.length + 1 } : {}),
    });
    await enqueueAppChanged(tx, app);
    return app;
  });
  if (app) await tellOfHalted(deps, app);
}
