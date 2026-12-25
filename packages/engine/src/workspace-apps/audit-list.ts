/**
 * An app's own entries of the audit log, on its manage page (ADR 0414 §12): for its owner and whoever manages the
 * workspace's apps, neither of whom needs `view_audit`. They read there no more than they could elsewhere.
 */
import { and, type Database, desc, eq, inArray, lt, schema, sql } from "@agenteschat/db";
import { AUDIT_PAGE, AUDIT_PAGE_MAX, type AuditLogRow, type AuditRow, auditRowsOf, nextOf } from "../agent-audit";
import { readableArtifactIds } from "../artifacts";
import { listsAgentTo } from "../audience";
import { readableChannelIds } from "../channels";
import { type Membership, requireActiveMembership } from "../organizations";
import { type Asking, managedApp } from "./requests";

const { agents, auditLog, channels } = schema;

/**
 * What one person lends an app is between them, the app and the holders of `view_audit`. Whatever a person comes to lend
 * names its entries so, and stays out of here.
 */
const LENT = "workspace_app.own_";

export async function listAppAudit(
  db: Database,
  asking: Asking,
  { before, limit = AUDIT_PAGE }: { before?: string; limit?: number } = {},
): Promise<{ rows: AuditRow[]; next: string | null }> {
  const { orgId, userId } = asking;
  const membership = await requireActiveMembership(db, userId, orgId);
  const app = await managedApp(db, asking, membership);
  const most = Math.min(Math.max(limit, 1), AUDIT_PAGE_MAX);
  const found = await db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.orgId, orgId),
        eq(auditLog.appId, app.id),
        sql`not starts_with(${auditLog.action}, ${LENT})`,
        before ? lt(auditLog.id, before) : undefined,
      ),
    )
    .orderBy(desc(auditLog.id))
    .limit(most + 1);
  const page = found.slice(0, most);
  const rows = await auditRowsOf(db, orgId, userId, await asReadBy(db, orgId, { userId, membership }, page), new Set());
  return { rows, next: nextOf(found, page) };
}

interface Reader {
  userId: string;
  membership: Membership;
}

const idIn = ({ details }: AuditLogRow, key: string) => (typeof details[key] === "string" ? details[key] : null);

/**
 * The rows without the private channels, the files and the private agents this person doesn't know of: none is named to
 * them, by a name or an id. A channel whose entry doesn't say which it is stays unnamed too.
 */
async function asReadBy(
  db: Database,
  orgId: string,
  { userId, membership }: Reader,
  rows: AuditLogRow[],
): Promise<AuditLogRow[]> {
  const placeOf = (row: AuditLogRow) => idIn(row, "placeChannelId");
  const fileOf = (row: AuditLogRow) => (row.targetType === "artifact" ? row.targetId : null);
  const agentOf = (row: AuditLogRow) => (row.targetType === "agent" ? row.targetId : idIn(row, "agentId"));
  const [known, readable, listed] = await Promise.all([
    knownChannels(
      db,
      orgId,
      userId,
      rows.flatMap((row) => [row.channelId, placeOf(row)].filter((id) => id !== null)),
    ),
    readableArtifactIds(
      db,
      { type: "person", userId },
      orgId,
      rows.flatMap((row) => fileOf(row) ?? []),
    ),
    listedAgents(
      db,
      orgId,
      { userId, membership },
      rows.flatMap((row) => agentOf(row) ?? []),
    ),
  ]);
  return rows.map((row) => {
    const [place, file] = [placeOf(row), fileOf(row)];
    const details = { ...row.details };
    if (details.is === "channel" && !(place && known.has(place))) {
      delete details.place;
      delete details.placeChannelId;
    }
    const isHidden = file !== null && !readable.has(file);
    if (isHidden) delete details.title;
    const agent = agentOf(row);
    const isPrivate = agent !== null && !listed.has(agent);
    if (isPrivate) for (const name of ["agent", "agentName", "agentId"]) delete details[name];
    return {
      ...row,
      details,
      targetId: isHidden || (isPrivate && row.targetType === "agent") ? null : row.targetId,
      channelId: row.channelId && known.has(row.channelId) ? row.channelId : null,
    };
  });
}

/** Whichever agents of these this person may know of. */
async function listedAgents(
  db: Database,
  orgId: string,
  { userId, membership }: Reader,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const found = await db
    .select()
    .from(agents)
    .where(and(eq(agents.orgId, orgId), inArray(agents.id, [...new Set(ids)])));
  return new Set(found.filter((agent) => listsAgentTo(agent, userId, membership)).map(({ id }) => id));
}

/** Whichever channels of these are public, or read by them. */
async function knownChannels(db: Database, orgId: string, userId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const [read, open] = await Promise.all([
    readableChannelIds(db, orgId, userId, ids),
    db
      .select({ id: channels.id })
      .from(channels)
      .where(
        and(
          eq(channels.orgId, orgId),
          inArray(channels.id, [...new Set(ids)]),
          eq(channels.kind, "channel"),
          eq(channels.visibility, "public"),
        ),
      ),
  ]);
  return new Set([...read, ...open.map(({ id }) => id)]);
}
