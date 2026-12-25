/**
 * App migrations (ADR 0404 §7): the numbered files that alone make and change an app's tables, which of them were
 * applied, and what a source is refused for because of them.
 *
 * They run on the apps' connections, and which Version is live stands in a table of the server's, so no one transaction
 * holds both. What holds them together is a mark: the migrations' own transaction writes on the app's schema which
 * Version they are of. Where it names another Version than the server's record does, the server ended between the two,
 * and `settleShape` finishes what was begun.
 */
import { createHash } from "node:crypto";
import {
  APP_MIGRATION_BYTES,
  APP_UPDATING_LOOK_MS,
  APP_UPDATING_WAIT_MS,
  type AppBuildProblem,
  type AppSourceFile,
  type BlobStoreResolver,
} from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  isNull,
  rowsOf,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { readableText } from "./apps";
import type { AppRef } from "./database/records";
import { schemaNameOf } from "./database/shape";
import { forgetAppGrants } from "./offers";
import type { ReachActor } from "./reach";
import { appVersionFiles, putLive, versionOf } from "./versions";

const { workspaceAppDatabases, workspaceAppFiles, workspaceApps, workspaceAppVersionFiles, workspaceAppVersions } =
  schema;

/** One file, by its path in the source. */
export interface AppMigration {
  file: string;
  text: string;
  /** Of the file as it is. */
  sha256: string;
}

/** Where a source keeps them. */
export const FOLDER = "migrations/";
const FILE = /^migrations\/(\d{4})_[A-Za-z0-9][\w-]*\.sql$/;
export const numberOf = (file: string) => Number(FILE.exec(file)?.[1]);
const digits = (n: number) => String(n).padStart(4, "0");
const problem = (file: string, text: string): AppBuildProblem => ({ kind: "migration", file, text });

/** The migrations of a source in their order, or what is wrong with how they are named. */
export function migrationsOf(files: readonly AppSourceFile[]): {
  migrations: AppMigration[];
  problems: AppBuildProblem[];
} {
  const problems: AppBuildProblem[] = [];
  const migrations: AppMigration[] = [];
  for (const { path, data } of files) {
    if (!path.toLowerCase().startsWith(FOLDER)) continue;
    if (!FILE.test(path))
      problems.push(
        problem(
          path,
          `${path} can't be there: the folder migrations holds App migrations alone, each named as migrations/0001_first_tables.sql.`,
        ),
      );
    else if (data.byteLength > APP_MIGRATION_BYTES)
      problems.push(
        problem(
          path,
          `${path} is larger than ${APP_MIGRATION_BYTES / 1024 / 1024} MB, the most one App migration has.`,
        ),
      );
    else {
      const text = readableText(data);
      if (text === null) problems.push(problem(path, `${path} isn't text in UTF-8.`));
      else migrations.push({ file: path, text, sha256: createHash("sha256").update(data).digest("hex") });
    }
  }
  migrations.sort((a, b) => numberOf(a.file) - numberOf(b.file) || (a.file < b.file ? -1 : 1));
  for (const [i, { file }] of migrations.entries()) {
    if (numberOf(file) === i + 1) continue;
    const before = migrations[i - 1]?.file;
    problems.push(
      problem(
        file,
        before !== undefined && numberOf(before) === numberOf(file)
          ? `${file} and ${before} have one number. App migrations run in the order of their numbers: give each its own.`
          : `${file} comes where migrations/${digits(i + 1)}_… is missing. App migrations are numbered from 0001 with none left out.`,
      ),
    );
    break;
  }
  return { migrations, problems };
}

/** What a Version's files say of its migrations: a file never changes, so its digest stands for what was applied. */
interface AppliedMigrations {
  /** Which Version's they are. */
  number: number;
  files: { file: string; sha256: string }[];
}

export async function appliedMigrations(
  db: Executor,
  orgId: string,
  versionId: string | null,
): Promise<AppliedMigrations | null> {
  if (!versionId) return null;
  const rows = await db
    .select({
      number: workspaceAppVersions.number,
      file: workspaceAppVersionFiles.path,
      sha256: workspaceAppFiles.sha256,
    })
    .from(workspaceAppVersionFiles)
    .innerJoin(workspaceAppFiles, eq(workspaceAppFiles.id, workspaceAppVersionFiles.fileId))
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceAppVersionFiles.versionId))
    .where(
      and(
        eq(workspaceAppVersionFiles.versionId, versionId),
        eq(workspaceAppVersionFiles.orgId, orgId),
        eq(workspaceAppVersionFiles.role, "source"),
        sql`starts_with(${workspaceAppVersionFiles.path}, ${FOLDER})`,
      ),
    )
    .orderBy(workspaceAppVersionFiles.path);
  const [first] = rows;
  return first ? { number: first.number, files: rows.map(({ file, sha256 }) => ({ file, sha256 })) } : null;
}

/**
 * Which migrations are still to be applied, or how the source goes against what was. `older`: the Version may be from
 * before some of them, which stay (ADR 0403 §6): they are `later`.
 */
export function pendingMigrations<T extends Pick<AppMigration, "file" | "sha256">>(
  migrations: readonly T[],
  applied: AppliedMigrations | null,
  { older = false } = {},
): { pending: T[]; later: string[]; problems: AppBuildProblem[] } {
  const problems: AppBuildProblem[] = [];
  const later: string[] = [];
  for (const [i, { file, sha256: was }] of (applied?.files ?? []).entries()) {
    const now = migrations[i];
    if (!now && older) {
      later.push(file);
      continue;
    }
    const back = `Put it back as it is in Version ${applied?.number}`;
    const next = `write what you want changed as a new App migration, after the last one`;
    if (!now)
      problems.push(problem(file, `${file} was applied already and is gone from the source. ${back}, and ${next}.`));
    else if (now.file !== file)
      problems.push(
        problem(now.file, `${now.file} stands where ${file} was applied already. ${back}, by that name, and ${next}.`),
      );
    else if (now.sha256 !== was)
      problems.push(problem(file, `${file} was applied already, so it can't change. ${back}, and ${next}.`));
  }
  return { pending: migrations.slice(applied?.files.length ?? 0), later, problems };
}

/** The App migrations of a Version, from its stored source. */
export async function versionMigrations(
  deps: { db: Executor; blobs: BlobStoreResolver },
  version: { orgId: string; id: string },
): Promise<AppMigration[]> {
  return migrationsOf(await appVersionFiles(deps, version, "source", FOLDER)).migrations;
}

/* The mark. */

/** What the migrations' transaction writes on the app's schema. An app's own SQL can't: the list has no such COMMENT. */
export const markOf = (versionId: string, lists: string) => `${SHAPED_BY}${versionId}, lists ${lists}`;
const SHAPED_BY = "Shaped by Version ";
const MARK = new RegExp(`^${SHAPED_BY}([0-9a-f-]{36}), lists ([0-9a-f]+)$`);

/**
 * The lock an app's migrations hold while they run, by the transaction they run in: it goes with that however it ends,
 * so a server that dies leaves no app updating.
 */
const LOCK = "workspace-app-tables:";
const changeLock = (appId: string | typeof workspaceApps.id) =>
  sql`hashtextextended(${LOCK}::text || ${appId}::text, 0)`;
/** Taken on the apps' own connection, `$1` being the app's id. */
export const TAKE_CHANGE_LOCK = `select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('${LOCK}' || $1::text, 0))`;
/** Waits for an app's migrations to end, and keeps others from starting until the transaction does. */
export const lockChanges = (tx: Transaction, appId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(${changeLock(appId)})`);
/** Whether an app's tables are being changed now, as a column of a query on `workspace_apps`. */
export const isUpdating = sql<boolean>`not pg_try_advisory_xact_lock_shared(${changeLock(workspaceApps.id)})`;

/**
 * What `read` finds of an app once its tables aren't being changed: the Version that is live by then. A change is most
 * often over before anyone notices, so whoever calls waits a little before being told that the app is `updating`.
 */
export async function onceUpdated<T extends { updating: boolean }>(
  read: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const until = performance.now() + APP_UPDATING_WAIT_MS;
  for (;;) {
    const found = await read();
    if (!found.updating || signal?.aborted || performance.now() > until) return found;
    await Bun.sleep(APP_UPDATING_LOOK_MS);
  }
}

/** Where an app's tables stand. */
export interface AppShape {
  /** What its schema says, for the migrations' transaction to find unchanged. */
  mark: string | null;
  versionId: string | null;
}

/** What an app's schema says of it, in a query over `workspace_app_databases`. */
const itsMark = sql<string | null>`(
  select obj_description(n.oid, 'pg_namespace') from pg_namespace n
  where n.nspname = ${schemaNameOf(sql`${workspaceAppDatabases.id}`)})`;

const marked = (where: SQL | undefined, db: Executor) =>
  db
    .select({
      id: workspaceAppDatabases.id,
      orgId: workspaceAppDatabases.orgId,
      appId: workspaceAppDatabases.appId,
      versionId: workspaceAppDatabases.shapeVersionId,
      mark: itsMark,
    })
    .from(workspaceAppDatabases)
    .where(where);
type Marked = Awaited<ReturnType<typeof marked>>[number];

/** Who is making which Version live. */
interface Begun {
  versionId: string;
  by: ReachActor;
}

/**
 * Where an app's tables stand, once a Version whose migrations were applied is live. Whoever is about to change them
 * asks this first, and whoever has. `begun`: for the audit log, which names nobody for another Version, whose server
 * ended in between.
 */
export async function settleShape(db: Database, app: AppRef, begun: Begun | null = null): Promise<AppShape> {
  const [found] = await marked(
    and(eq(workspaceAppDatabases.appId, app.id), eq(workspaceAppDatabases.orgId, app.orgId)),
    db,
  );
  return found ? settle(db, found, begun) : { mark: null, versionId: null };
}

/**
 * Whether an app's tables still stand as `shape` says. If so nothing changes them before `tx` ends. Never waits, and the
 * caller holds the app's row: a deletion takes that first, and then waits for the lock.
 */
export async function holdShape(tx: Transaction, app: AppRef, { mark }: AppShape): Promise<boolean> {
  const [lock] = rowsOf<{ held: boolean }>(
    await tx.execute(sql`select pg_try_advisory_xact_lock_shared(${changeLock(app.id)}) as held`),
  );
  if (!lock?.held) return false;
  const [now] = await marked(
    and(eq(workspaceAppDatabases.appId, app.id), eq(workspaceAppDatabases.orgId, app.orgId)),
    tx,
  );
  return (now?.mark ?? null) === mark;
}

/** `settleShape` for every app: what a server that ended in between left. `failed` hears of an app that can't be settled. */
export async function settleShapes(db: Database, failed: (appId: string, error: unknown) => void): Promise<void> {
  const unsettled = sql`${itsMark} not like ${SHAPED_BY}::text || coalesce(${workspaceAppDatabases.shapeVersionId}::text, 'none') || '%'`;
  for (const one of await marked(unsettled, db)) await settle(db, one, null).catch((error) => failed(one.appId, error));
}

async function settle(
  db: Database,
  { id, orgId, appId, versionId, mark }: Marked,
  begun: Begun | null,
): Promise<AppShape> {
  const [, named, lists] = MARK.exec(mark ?? "") ?? [];
  // One that says nothing says nothing against the record: a restore may have left it out.
  if (!named || named === versionId) return { mark, versionId };
  await db.transaction(async (tx) => {
    // The app before its database, as everything takes them.
    const [app] = await tx
      .select({ testOf: workspaceApps.testOf })
      .from(workspaceApps)
      .where(eq(workspaceApps.id, appId))
      .for("no key update");
    const testOf = app?.testOf ?? null;
    const [version] = await tx
      .select()
      .from(workspaceAppVersions)
      .where(
        and(
          eq(workspaceAppVersions.id, named),
          eq(workspaceAppVersions.appId, testOf ?? appId),
          eq(workspaceAppVersions.orgId, orgId),
        ),
      );
    if (!version) throw new Error("an app's tables say a Version changed them that the app doesn't have");
    const [now] = await tx
      .update(workspaceAppDatabases)
      .set({ shapeVersionId: named, checkedLists: lists })
      .where(
        and(
          eq(workspaceAppDatabases.id, id),
          versionId
            ? eq(workspaceAppDatabases.shapeVersionId, versionId)
            : isNull(workspaceAppDatabases.shapeVersionId),
        ),
      )
      .returning({ id: workspaceAppDatabases.id });
    // None: someone else settled it meanwhile, and made it live. A test's is of a Version that isn't, and stays so.
    if (now && !testOf) await putLive(tx, versionOf(version), { begun: begun?.versionId === named ? begun.by : null });
  });
  forgetAppGrants(orgId);
  return { mark, versionId: named };
}
