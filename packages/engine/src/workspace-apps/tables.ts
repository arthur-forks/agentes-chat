/**
 * What an app keeps, for its owner and whoever manages the workspace's apps (ADR 0404 §12): each table's name, how many
 * rows it has and its bytes, never a row, and how many files. The rows leave by the download alone.
 */
import { APP_TABLE_ROWS_COUNTED, APP_TABLES_LOOK_MS } from "@agenteschat/adapters/app-guards";
import { type Database, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { requireActiveMembership } from "../organizations";
import { type AppFolders, foldersIn } from "./app-files/archive";
import { filesKept } from "./app-files/records";
import { readingApp } from "./database/read";
import { namesOf, quoted } from "./database/shape";
import { type Asking, managedApp } from "./requests";

const { workspaceAppDatabases } = schema;

export interface AppTable {
  name: string;
  /** Null: it couldn't be counted in the time a look may take. */
  rows: number | null;
  /** It has more than `rows`: counting stops there. */
  more: boolean;
  /** With its indexes: as they are, or as they last were known while the table is locked. */
  bytes: number;
}
export interface AppTables {
  app: { id: string; handle: string; name: string };
  /** By name. Null: its database failed the server's check, and nobody reads it (ADR 0404 §5). */
  tables: AppTable[] | null;
  /** The files it keeps for itself (ADR 0415), and what they take. `folders`: some are in one. */
  files: { count: number; bytes: number; folders: boolean };
}

export async function appTables(db: Database, asking: Asking): Promise<AppTables> {
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const app = await managedApp(db, asking, membership);
  const [found] = await db
    .select({ id: workspaceAppDatabases.id, broken: workspaceAppDatabases.broken })
    .from(workspaceAppDatabases)
    .where(eq(workspaceAppDatabases.appId, app.id));
  return {
    app: { id: app.id, handle: app.handle, name: app.name },
    tables: !found ? [] : found.broken === null ? await look(db, namesOf(found.id).schema) : null,
    files: {
      ...(await filesKept(db, app)),
      folders: (await foldersIn(db, app, { inside: null, limit: 1 })).folders.length > 0,
    },
  };
}

/** The folders of its files, a level at a time, for whoever takes one of them out. */
export async function appFolders(
  db: Database,
  asking: Asking,
  { inside, after }: { inside?: string; after?: string } = {},
): Promise<AppFolders> {
  const app = await managedApp(db, asking, await requireActiveMembership(db, asking.userId, asking.orgId));
  return foldersIn(db, app, { inside: inside || null, after });
}

/** What one table may keep another waiting for: an App migration can hold its lock for minutes. */
const LOCK_WAIT = "200ms";

/** `name`: the schema of an app, or of a test. */
export function look(db: Database, name: string): Promise<AppTable[]> {
  return readingApp(db, name, { lock_timeout: LOCK_WAIT }, async (tx, names) => {
    // What the catalog says of their size waits for no lock, and is as old as the last time each was tended.
    const known = new Map(
      rowsOf<{ name: string; bytes: number | string }>(
        await tx.execute(sql`
          select c.relname as name, sum(part.relpages::bigint) * current_setting('block_size')::int as bytes
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          join pg_class part on part.oid in (c.oid, c.reltoastrelid)
            or part.oid in (select indexrelid from pg_index where indrelid in (c.oid, c.reltoastrelid))
          where n.nspname = ${name} and c.relkind = 'r' group by c.relname`),
      ).map(({ name, bytes }) => [name, Number(bytes)]),
    );
    const until = Date.now() + APP_TABLES_LOOK_MS;
    /** A number of one table, by itself: one that is locked, or slow to read, costs only that. */
    const ask = async (query: ReturnType<typeof sql>): Promise<number | null> => {
      const left = until - Date.now();
      if (left <= 0) return null;
      return tx
        .transaction(async (one) => {
          await one.execute(sql`select set_config('statement_timeout', ${String(left)}, true)`);
          const [row] = rowsOf<{ number: number | string }>(await one.execute(query));
          return row ? Number(row.number) : null;
        })
        .catch(() => null);
    };
    const tables: AppTable[] = [];
    for (const table of names) {
      const from = `${quoted(name)}.${quoted(table)}`;
      const bytes = await ask(sql`select pg_total_relation_size(${from}::regclass) as number`);
      // One whose size waited in vain is locked: its rows would wait too.
      const rows =
        bytes === null
          ? null
          : await ask(
              sql`select count(*)::int as number from (select from ${sql.raw(from)} limit ${APP_TABLE_ROWS_COUNTED + 1}) r`,
            );
      tables.push({
        name: table,
        rows: rows === null ? null : Math.min(rows, APP_TABLE_ROWS_COUNTED),
        more: rows !== null && rows > APP_TABLE_ROWS_COUNTED,
        bytes: bytes ?? known.get(table) ?? 0,
      });
    }
    return tables;
  });
}
