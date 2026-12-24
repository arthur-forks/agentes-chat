/** Whom an app may notify (ADR 0409 §11): its audience, and the people beyond it that somebody approved. */
import { and, type Executor, eq, type SQL, schema, sql } from "@agenteschat/db";
import { accountInUse } from "../../standing";
import type { AppRef } from "../database";
import { type AppLevel, appLevelSql } from "../seen";

const { organizationMembers, users, workspaceAppNoticeOutsiders, workspaceApps } = schema;

export interface AppReader {
  userId: string;
  /** Null: beyond the audience, and approved. */
  level: AppLevel | null;
  /** Blocked, or leaving: they are told nothing new meanwhile, and keep what they have. */
  away: boolean;
}

const approvedSql = sql<boolean>`exists (select 1 from ${workspaceAppNoticeOutsiders} beyond
  where beyond.app_id = ${workspaceApps.id} and beyond.user_id = ${organizationMembers.userId})`;

const readersWhere = async (db: Executor, { id, orgId }: AppRef, which: SQL | undefined): Promise<AppReader[]> => {
  const rows = await db
    .select({
      userId: organizationMembers.userId,
      level: appLevelSql(sql`${organizationMembers.userId}`),
      approved: approvedSql,
      away: sql<boolean>`not ${accountInUse}`,
    })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .innerJoin(workspaceApps, and(eq(workspaceApps.id, id), eq(workspaceApps.orgId, organizationMembers.orgId)))
    .where(and(eq(organizationMembers.orgId, orgId), which))
    .orderBy(organizationMembers.userId);
  return rows.flatMap(({ approved, ...reader }) => (reader.level || approved ? [reader] : []));
};

/** Everyone the app may notify now, with their level in it. */
export const appReaders = (db: Executor, app: AppRef) => readersWhere(db, app, undefined);

export const mayNotify = async (db: Executor, app: AppRef, userId: string) =>
  (await readersWhere(db, app, eq(organizationMembers.userId, userId))).length > 0;
