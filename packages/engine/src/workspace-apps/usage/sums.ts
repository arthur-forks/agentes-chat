/** What a workspace's two limits for its apps are held against (ADR 0413 §2). */
import { and, count, type Executor, eq, isNull, schema, sql } from "@agenteschat/db";
import { isAppSql } from "../seen";

const { workspaceApps, workspaceAppUsageDays: days } = schema;

/** Its apps, Drafts and Paused ones among them, Archived ones not. */
export async function countedApps(db: Executor, orgId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.orgId, orgId), isAppSql, isNull(workspaceApps.archivedAt)));
  return row?.n ?? 0;
}

/** Milliseconds of processor time its apps used in a UTC day, the ones that are gone by now among them. */
export async function computedMs(db: Executor, orgId: string, day: string): Promise<number> {
  const [row] = await db
    .select({ ms: sql<string>`coalesce(sum(${days.amount}), 0)` })
    .from(days)
    .where(and(eq(days.orgId, orgId), eq(days.day, day), eq(days.measure, "cpu_ms")));
  return Number(row?.ms ?? 0);
}
