import { type Executor, schema } from "@agenteschat/db";

export interface AuditEntry {
  orgId: string;
  /** `app`: a Workspace app, for what it does to the workspace by itself (ADR 0414 §12). */
  actor: { type: "person" | "agent" | "system" | "app"; id: string | null };
  /** e.g. `storage.activated`, `artifact.version_created`. */
  action: string;
  target: { type: string; id: string | null };
  /** Never secrets: hints at most. */
  details?: Record<string, unknown>;
  /** An agent's: the run, its conversation and the person behind it (agent-audit.ts). */
  runId?: string | null;
  channelId?: string | null;
  onBehalfOfUserId?: string | null;
  outcome?: schema.AuditOutcome | null;
  /** The Workspace app it is about, where neither the target nor the actor is that app: its own list has it by this. */
  appId?: string | null;
}

function appOf({ appId, target, actor }: AuditEntry): string | null {
  if (appId) return appId;
  if (target.type === "workspace_app") return target.id;
  return actor.type === "app" ? actor.id : null;
}

/** Appends to the org's audit log (in the caller's transaction when given one). */
export async function recordAudit(db: Executor, entry: AuditEntry) {
  await db.insert(schema.auditLog).values({
    orgId: entry.orgId,
    actorType: entry.actor.type,
    actorId: entry.actor.id,
    action: entry.action,
    targetType: entry.target.type,
    targetId: entry.target.id,
    details: entry.details ?? {},
    runId: entry.runId || null,
    channelId: entry.channelId || null,
    onBehalfOfUserId: entry.onBehalfOfUserId ?? null,
    outcome: entry.outcome ?? null,
    appId: appOf(entry),
  });
}

/**
 * A change to one of the installation's own secrets (`instance_secrets`): every workspace works with it, so each
 * workspace's log says who changed it.
 */
export async function auditEveryOrg(
  tx: Executor,
  secret: string,
  actor: AuditEntry["actor"],
  action: string,
  details: Record<string, unknown>,
) {
  const orgs = await tx.select({ id: schema.organizations.id }).from(schema.organizations);
  for (const org of orgs) {
    await recordAudit(tx, { orgId: org.id, actor, action, target: { type: "instance_secret", id: secret }, details });
  }
}
