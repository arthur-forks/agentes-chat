/** A change to one thing of an app, a webhook, a schedule or how it hears of messages: by whoever looks after the app, or by the platform. */
import { type Database, eq, schema, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { ForbiddenError } from "../errors";
import { can, requireActiveMembership } from "../organizations";
import { assertCanWork } from "../standing";
import type { AppRef } from "./database";
import { enqueueAppChanged } from "./database/changes";
import { holdApp } from "./executions/state";
import { type Asking, appArchived, managedApp } from "./requests";

const { workspaceApps } = schema;

export type ManagedApp = Awaited<ReturnType<typeof managedApp>>;

/** Runs `change` with the app held. */
export async function onManagedApp<T>(
  db: Database,
  asking: Asking,
  /** `adds`: people take away under a hold and do not add (ADR 0414 §2). `manages`: only whoever manages the apps. */
  { adds, manages }: { adds: boolean; manages?: boolean },
  change: (tx: Transaction, app: ManagedApp) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, asking.userId, asking.orgId);
    const app = await managedApp(tx, asking, membership);
    if (manages && !can(membership, "manage_apps"))
      throw new ForbiddenError("Your roles don't let you manage Workspace apps", "workspace_app.not_manager");
    if (adds) await assertCanWork(tx, asking.orgId);
    const held = await holdApp(tx, app);
    if (!held || held.pause === "archived") throw appArchived();
    return change(tx, app);
  });
}

/** `action` without the `workspace_app.` before it. */
export const auditManaged = (
  tx: Transaction,
  { userId }: Asking,
  app: ManagedApp,
  action: string,
  more: Record<string, unknown>,
) =>
  recordAudit(tx, {
    orgId: app.orgId,
    actor: { type: "person", id: userId },
    action: `workspace_app.${action}`,
    target: { type: "workspace_app", id: app.id },
    details: { app: app.name, handle: app.handle, ...more },
  });

/** The platform paused one that kept failing, and it alone (ADR 0406 §2, §5, §6). An app's messages have no name. */
export async function pausedOne(
  tx: Transaction,
  app: AppRef,
  what: "schedule" | "webhook" | "messages",
  name?: string,
): Promise<void> {
  const [named] = await tx
    .select({ app: workspaceApps.name, handle: workspaceApps.handle })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  await recordAudit(tx, {
    orgId: app.orgId,
    actor: { type: "system", id: null },
    action: `workspace_app.${what}_paused`,
    target: { type: "workspace_app", id: app.id },
    details: { ...named, ...(name === undefined ? {} : { [what]: name }) },
  });
  await enqueueAppChanged(tx, app, { state: true });
}
