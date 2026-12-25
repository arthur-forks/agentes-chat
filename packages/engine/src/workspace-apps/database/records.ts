/** Which app has a database, and the making and dropping of one with its row (ADR 0404 §5, §13). */
import { and, type Database, type Executor, eq, rowsOf, schema, sql, type Transaction } from "@agenteschat/db";
import { noSuchApp } from "../builds";
import type { CopyRef } from "../listeners/holds";
import { lockChanges } from "../migrations";
import { isThereSql } from "../seen";
import { findDrift } from "./check";
import {
  BackupRunning,
  createShape,
  dropShape,
  FUNCTIONS_SCHEMA,
  lockShapes,
  namesOf,
  SCHEMA_PATTERN,
  schemaNameOf,
  takeBackupTurn,
} from "./shape";

const { organizations, workspaceAppDatabases, workspaceApps } = schema;

export type AppDatabaseRecord = typeof workspaceAppDatabases.$inferSelect;
/** Which app, as whoever calls has already found it. */
export interface AppRef {
  id: string;
  orgId: string;
  /** The copy of a Listener that asks, which is refused once another has its key (`listeners/holds.ts`). */
  copy?: CopyRef;
}

export async function appDatabaseOf(db: Executor, app: AppRef): Promise<AppDatabaseRecord | null> {
  const [row] = await db
    .select()
    .from(workspaceAppDatabases)
    .where(and(eq(workspaceAppDatabases.appId, app.id), eq(workspaceAppDatabases.orgId, app.orgId)));
  return row ?? null;
}

/** The app's database, made now if it has none. Nothing is kept of one the standing check finds a fault with. */
export async function ensureAppDatabase(db: Database, app: AppRef, login: string | null): Promise<AppDatabaseRecord> {
  const known = await appDatabaseOf(db, app);
  if (known) return known;
  return db.transaction(async (tx) => {
    // The workspace, the app, then the shapes: what deletes one or the other takes them in the same order.
    await tx
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, app.orgId))
      .for("key share");
    const [there] = await tx
      .select({ id: workspaceApps.id })
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId), isThereSql))
      .for("update");
    if (!there) throw noSuchApp();
    const made = await appDatabaseOf(tx, app);
    if (made) return made;
    await lockShapes(tx);
    const [row] = await tx.insert(workspaceAppDatabases).values({ orgId: app.orgId, appId: app.id }).returning();
    const record = row as AppDatabaseRecord;
    await createShape(tx, namesOf(record.id), login);
    const [wrong] = await findDrift(tx, login, record.id);
    if (wrong) throw new Error(`an app's database was made wrong: ${wrong.wrong}`);
    return record;
  });
}

/**
 * Drops the databases of a workspace's apps, or of one, with every row in them and their records, for good. Works
 * whether apps are on or not. The caller holds the workspace's row where it deletes that too. Throws `BackupRunning`, which
 * hands a job back, while the backup service dumps the database.
 */
export async function dropAppDatabases(tx: Transaction, { orgId, appId }: { orgId: string; appId?: string }) {
  await tx
    .select({ id: workspaceApps.id })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.orgId, orgId), appId ? eq(workspaceApps.id, appId) : undefined))
    .orderBy(workspaceApps.id)
    .for("update");
  const those = and(eq(workspaceAppDatabases.orgId, orgId), appId ? eq(workspaceAppDatabases.appId, appId) : undefined);
  const { id, appId: of } = workspaceAppDatabases;
  const records = await tx.select({ id, appId: of }).from(workspaceAppDatabases).where(those).orderBy(of);
  if (records.length === 0) return;
  // Before the shapes, which every app waits for: migrations that run now hold the tables for minutes.
  for (const { appId } of records) await lockChanges(tx, appId);
  await lockShapes(tx);
  await takeBackupTurn(tx);
  for (const { id } of records) await dropShape(tx, namesOf(id));
  await tx.delete(workspaceAppDatabases).where(those);
}

/** Every hour, beside each server's start: `sweepAppDatabases`, which waits for the next hour where a backup runs. */
export const sweepLeftAppDatabases = (...asked: Parameters<typeof sweepAppDatabases>): Promise<number> =>
  sweepAppDatabases(...asked).catch((error) => {
    if (error instanceof BackupRunning) return 0;
    throw error;
  });

/**
 * Drops what is left of databases whose record is gone, each by itself. Answers how many went. `failed` hears of one that
 * couldn't.
 */
export async function sweepAppDatabases(
  db: Database,
  failed: (schema: string, error: unknown) => void,
): Promise<number> {
  const left = rowsOf<{ name: string }>(
    await db.execute(sql`
      with there as (
        select nspname as name from pg_namespace where nspname ~ ${SCHEMA_PATTERN}
        union
        select left(proname, 36) from pg_proc
          where pronamespace = to_regnamespace(${FUNCTIONS_SCHEMA}) and left(proname, 36) ~ ${SCHEMA_PATTERN})
      select name from there where not exists (
        select 1 from workspace_app_databases d where ${schemaNameOf(sql`d.id`)} = name)`),
  );
  let swept = 0;
  for (const { name } of left)
    try {
      await db.transaction(async (tx) => {
        await lockShapes(tx);
        await takeBackupTurn(tx);
        await dropShape(tx, namesOf(name.slice("app_".length)));
      });
      swept++;
    } catch (error) {
      if (error instanceof BackupRunning) throw error;
      failed(name, error);
    }
  return swept;
}
