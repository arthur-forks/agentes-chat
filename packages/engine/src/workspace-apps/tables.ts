/**
 * What an app keeps, for its owner and whoever manages the workspace's apps (ADR 0404 §12): each table's name, how many
 * rows it has and its bytes, never a row. The rows leave by the download alone.
 */
import { APP_TABLE_ROWS_COUNTED, APP_TABLES_LOOK_MS } from "@agenteschat/adapters/app-guards";
import { type Database, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { requireActiveMembership } from "../organizations";
import { namesOf, quoted } from "./database/shape";
import { type AppDownload, appsWithData } from "./download";
import { type Asking, managedApp } from "./requests";

const { workspaceAppDatabases } = schema;

export interface AppTable {
  name: string;
  /** Null: it couldn't be counted in the time a look may take. */
  rows: number | null;
  /** It has more than `rows`: counting stops there. */
  more: boolean;
  /** With its indexes. */
  bytes: number;
}
export interface AppTables {
  app: { id: string; handle: string; name: string };
  /** By name. Null: its database failed the server's check, and nobody reads it (ADR 0404 §5). */
  tables: AppTable[] | null;
  /** The last zip of them this person asked for, until it goes. */
  download: AppDownload | null;
}

export async function appTables(db: Database, asking: Asking): Promise<AppTables> {
  const { orgId, userId } = asking;
  const app = await managedApp(db, asking, await requireActiveMembership(db, userId, orgId));
  const [[found], withData] = await Promise.all([
    db
      .select({ id: workspaceAppDatabases.id, broken: workspaceAppDatabases.broken })
      .from(workspaceAppDatabases)
      .where(eq(workspaceAppDatabases.appId, app.id)),
    appsWithData(db, { orgId, userId }),
  ]);
  return {
    app: { id: app.id, handle: app.handle, name: app.name },
    tables: !found ? [] : found.broken === null ? await look(db, namesOf(found.id).schema) : null,
    download: withData.find(({ id }) => id === app.id)?.download ?? null,
  };
}

/** Read as the app's own role, which can name nothing but its tables. */
function look(db: Database, name: string): Promise<AppTable[]> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`select set_config('search_path', 'pg_catalog', true)`);
      await tx.execute(sql`set local role ${sql.raw(quoted(name))}`);
      const found = rowsOf<{ name: string; bytes: number | string }>(
        await tx.execute(sql`
          select c.relname as name, pg_total_relation_size(c.oid) as bytes
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${name} and c.relkind = 'r' order by c.relname`),
      );
      const until = Date.now() + APP_TABLES_LOOK_MS;
      const tables: AppTable[] = [];
      for (const table of found) {
        const left = until - Date.now();
        // A table that is locked, or slow to read, costs only its own number.
        const counted =
          left > 0
            ? await tx
                .transaction(async (one) => {
                  await one.execute(sql`select set_config('statement_timeout', ${String(left)}, true)`);
                  const from = sql.raw(`${quoted(name)}.${quoted(table.name)}`);
                  const [row] = rowsOf<{ rows: number }>(
                    await one.execute(
                      sql`select count(*)::int as rows from (select from ${from} limit ${APP_TABLE_ROWS_COUNTED + 1}) r`,
                    ),
                  );
                  return row?.rows ?? null;
                })
                .catch(() => null)
            : null;
        tables.push({
          name: table.name,
          rows: counted === null ? null : Math.min(counted, APP_TABLE_ROWS_COUNTED),
          more: counted !== null && counted > APP_TABLE_ROWS_COUNTED,
          bytes: Number(table.bytes),
        });
      }
      return tables;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
