/**
 * Reading an app's tables for whoever looks after it (ADR 0404 §12): as the app's own role, for the server's can't name
 * one of them and the app's can name nothing else, and as they stood at one moment.
 */
import { type Database, rowsOf, sql, type Transaction } from "@agenteschat/db";
import { quoted } from "./shape";

/** `settings`: the transaction's own, the times it may take among them. */
export function readingApp<T>(
  db: Database,
  schema: string,
  settings: Record<string, string>,
  read: (tx: Transaction, tables: string[]) => Promise<T>,
): Promise<T> {
  return db.transaction(
    async (tx) => {
      for (const [name, value] of Object.entries({ ...settings, search_path: "pg_catalog" }))
        await tx.execute(sql`select set_config(${name}, ${value}, true)`);
      await tx.execute(sql`set local role ${sql.raw(quoted(schema))}`);
      const tables = rowsOf<{ name: string }>(
        await tx.execute(sql`
          select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${schema} and c.relkind = 'r' order by c.relname`),
      );
      return read(
        tx,
        tables.map(({ name }) => name),
      );
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
