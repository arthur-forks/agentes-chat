/** What an app declares of its Listeners, and which of them a person lets it keep running (ADR 0407 §2). */
import { asc, type Executor, eq, schema, sql } from "@agenteschat/db";
import type { AppVersion } from "../versions";

const { workspaceAppListenerReach: reach } = schema;

/** Null: it declares none of this name. */
export const listenerOf = ({ listeners }: Pick<AppVersion["declaration"], "listeners">, name: string) =>
  Object.hasOwn(listeners, name) ? (listeners[name] ?? null) : null;

export const approvedListeners = (db: Executor, appId: string): Promise<string[]> =>
  db
    .select({ name: reach.name })
    .from(reach)
    .where(eq(reach.appId, appId))
    .orderBy(asc(reach.name))
    .then((rows) => rows.map(({ name }) => name));

/** The same for whoever looks after it, each with how many of its keys are started. */
export const approvedKeys = (db: Executor, appId: string) =>
  db
    .select({
      listener: reach.name,
      approvedAt: reach.createdAt,
      keys: sql<number>`(select count(*)::int from workspace_app_listeners l where l.app_id = workspace_app_listener_reach.app_id
        and l.name = workspace_app_listener_reach.name and l.declared and l.stopped_at is null)`,
    })
    .from(reach)
    .where(eq(reach.appId, appId))
    .orderBy(asc(reach.name));

export const listenersToApprove = (
  { listeners }: Pick<AppVersion["declaration"], "listeners">,
  approved: readonly string[],
): string[] => Object.keys(listeners).filter((name) => !approved.includes(name));
