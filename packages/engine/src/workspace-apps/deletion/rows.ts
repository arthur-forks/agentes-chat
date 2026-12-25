/**
 * An app's rows taken away a few at a time, whatever tables there are: what goes with an app is what its foreign keys say
 * goes, read from the database, so a table that comes later goes along by itself. What belongs to a row goes before it: an
 * execution's Step receipts, for one, may be hundreds of thousands, and would all go in the one statement that took it.
 */
import { APP_ERASE_PAGE, APP_ERASE_ROWS } from "@agenteschat/adapters";
import { type Executor, rowsOf, type SQL, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database/records";

/** Does something in a transaction of its own, which holds the app's row. */
export type Step = <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>;

interface Key {
  /** The table with the reference, and its column. */
  table: string;
  column: string;
  /** Whose `id` it holds. */
  of: string;
  /** What becomes of a row whose other end goes: `n`, it stays and names nothing. */
  how: "c" | "a" | "r" | "n";
}

const keysUnder = async (db: Executor): Promise<Key[]> =>
  rowsOf<Key>(
    await db.execute(sql`
      with recursive its(oid) as (
        select 'workspace_apps'::regclass::oid
        union select k.conrelid from its join pg_constraint k on k.confrelid = its.oid and k.contype = 'f' and k.confdeltype <> 'n')
      select k.conrelid::regclass::text as "table", a.attname as "column", k.confrelid::regclass::text as "of",
        k.confdeltype::text as how
      from its join pg_constraint k on k.confrelid = its.oid and k.contype = 'f' and cardinality(k.conkey) = 1
        join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      order by 1, 2`),
  );

const ROOT = "workspace_apps";
const name = (of: string) => sql.identifier(of);
const among = (column: string, ids: readonly string[]) => sql`${name(column)} = any(${`{${ids.join(",")}}`}::uuid[])`;
/** Some of the table's rows among these, for one statement. */
const some = (table: string, which: SQL) =>
  sql`ctid = any(array(select ctid from ${name(table)} where ${which} limit ${APP_ERASE_ROWS}))`;

/**
 * Tables whose rows say where bytes are in the workspace's storage. Such a row becomes one of a file nobody has any more,
 * which the workers' minute takes from its store, again and again where that can't be reached (`app-files/sweep.ts`).
 */
const STORED: Record<string, SQL> = {
  workspace_app_files: sql`size, sha256, null::text`,
  workspace_app_downloads: sql`coalesce(size, 0), '', store_upload_id`,
};
function takeAway(table: string, which: SQL): SQL {
  const gone = sql`delete from ${name(table)} where ${some(table, which)}`;
  const stored = STORED[table];
  if (!stored) return sql`${gone} returning 1`;
  return sql`
    with gone as (${gone} returning *)
    insert into workspace_app_stored_files (id, org_id, path, state, content_type, crc, part_size, drop_after, blob_key,
      storage_config_id, size, sha256, store_upload_id)
    select id, org_id, '', 'dropped', 'application/octet-stream', 0, 0, now(), blob_key, storage_config_id, ${stored}
    from gone returning 1`;
}

/** Takes away all that goes with the app but its own row, and has what stays name it no more. */
export async function eraseRows(db: Executor, step: Step, { id }: AppRef): Promise<void> {
  const keys = await keysUnder(db);
  const under = (table: string) => keys.filter(({ of, how }) => of === table && how !== "n");
  const count = (statement: SQL) => step(async (tx) => rowsOf(await tx.execute(statement)).length);

  const erase = async ({ table, column }: Key, ids: readonly string[], above: readonly string[]): Promise<void> => {
    const which = among(column, ids);
    const its = under(table).filter(({ table: next }) => next !== table && !above.includes(next));
    if (its.length === 0) {
      while ((await count(takeAway(table, which))) > 0);
      return;
    }
    for (;;) {
      const page = await step(async (tx) =>
        rowsOf<{ id: string }>(
          await tx.execute(sql`select id from ${name(table)} where ${which} limit ${APP_ERASE_PAGE}`),
        ).map((row) => row.id),
      );
      if (page.length === 0) return;
      for (const key of its) await erase(key, page, [...above, table]);
      await count(takeAway(table, among("id", page)));
    }
  };
  for (const key of under(ROOT)) await erase(key, [id], [ROOT]);

  for (const { table, column } of keys.filter(({ of, how }) => of === ROOT && how === "n")) {
    // What it posted and made keeps the name of the app it was of.
    const named =
      table === "workspace_app_posts" || table === "workspace_app_made"
        ? sql`, app_name = (select a.name from workspace_apps a where a.id = ${id})`
        : sql``;
    const which = among(column, [id]);
    while (
      (await count(
        sql`update ${name(table)} set ${name(column)} = null${named} where ${some(table, which)} returning 1`,
      )) > 0
    );
  }
}
