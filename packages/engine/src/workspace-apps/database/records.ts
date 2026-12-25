/** Which app has a database, and the making and dropping of one with its row (ADR 0404 §5, §13). */
import {
  and,
  type Database,
  type Executor,
  eq,
  rowsOf,
  type SQL,
  type SQLWrapper,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { noSuchApp } from "../builds";
import type { CopyRef } from "../listeners/holds";
import { lockChanges } from "../migrations";
import { isKeptSql } from "../seen";
import type { AppVersion } from "../versions";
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
  /**
   * Set where the call is a test's (ADR 0412 §5): `id` is then the test's own row, by which all it keeps is told apart, and
   * this is the app itself. Whatever answers its code carries it as it is, and guesses it from nothing else.
   */
  test?: AppTest;
}
export interface AppTest {
  /** The app whose Version is tried. */
  of: string;
  /** What that Version asks for, for a refusal to say what of it needs somebody's approval. */
  declaration: AppVersion["declaration"];
  /** The run, the execution or the key of a Listener whose code asks: what it does is written down with it. */
  run?: string;
}
/** The app itself, where a test of it asks: what a person approved, bound and connected is that one's. */
export const appItself = ({ id, orgId, test }: AppRef): AppRef => ({ id: test?.of ?? id, orgId });

/** Whether `column` names the app or a test of it: a test has no allowance of its own (ADR 0413 §3). */
export const isOfAppSql = (column: SQLWrapper, app: AppRef): SQL =>
  sql`${column} in (select a.id from workspace_apps a
    where a.org_id = ${app.orgId} and ${appItself(app).id} in (a.id, a.test_of) and a.deleted_at is null)`;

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
      .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId), isKeptSql))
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
 * Drops an app's database, with every row in it and its record, for good. Works whether apps are on or not. Throws
 * `BackupRunning`, which hands a job back, while the backup service dumps the database.
 */
export async function dropAppDatabase(tx: Transaction, { orgId, appId }: { orgId: string; appId: string }) {
  const app = { id: appId, orgId };
  await tx.select({ id: workspaceApps.id }).from(workspaceApps).where(eq(workspaceApps.id, appId)).for("update");
  const record = await appDatabaseOf(tx, app);
  if (!record) return;
  // Before the shapes, which every app waits for: migrations that run now hold the tables for minutes.
  await lockChanges(tx, appId);
  await lockShapes(tx);
  await takeBackupTurn(tx);
  await dropShape(tx, namesOf(record.id));
  await tx.delete(workspaceAppDatabases).where(eq(workspaceAppDatabases.id, record.id));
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
