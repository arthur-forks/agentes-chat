/**
 * An app's tables dropped a few at a time (ADR 0404 §13): each drop holds a lock for all that hangs on a table, out of a
 * room the whole server shares, so one transaction that dropped them all made another app's statement fail.
 */
import { APP_DROP_LOCKS, APP_DROP_TABLES, APP_DROP_WAIT_MS } from "@agenteschat/adapters";
import { rowsOf, type SQL, sql, type Transaction } from "@agenteschat/db";
import { BusyJobError } from "../../outbox";
import { type AppDatabaseRecord, dropAppDatabase } from "../database/records";
import { lockShapes, mayBecome, namesOf, quoted, takeBackupTurn } from "../database/shape";
import { lockChanges } from "../migrations";

/**
 * What dropping a table locks, as PostgreSQL 18 was seen to: itself, its row type, its toast table and the schema, and then so
 * many for each thing on it. A foreign key is the dearest, at both of its ends.
 */
const LOCKS = { table: 8, identity: 2, keyOut: 5, keyIn: 6, view: 4 };
/** The app's own tables that go next, as many as one transaction may lock. */
async function nextOf(tx: Transaction, schemaName: string): Promise<string[]> {
  const those = rowsOf<{ name: string; locks: number }>(
    await tx.execute(sql`
      select c.relname as name, (${LOCKS.table}
        + (select count(*) from pg_attrdef d where d.adrelid = c.oid)
        + (select count(*) filter (where a.attnotnull) + ${LOCKS.identity} * count(*) filter (where a.attidentity <> '')
            from pg_attribute a where a.attrelid = c.oid and a.attnum > 0)
        + (select count(*) from pg_index i where i.indrelid = c.oid)
        + (select count(*) from pg_constraint k where k.conrelid = c.oid and k.contype not in ('n', 'f'))
        + ${LOCKS.keyOut} * (select count(*) from pg_constraint k where k.conrelid = c.oid and k.contype = 'f')
        + ${LOCKS.keyIn} * (select count(*) from pg_constraint k where k.confrelid = c.oid)
        + ${LOCKS.view} * (select count(distinct v.objid) from pg_depend v
            where v.refobjid = c.oid and v.refclassid = 'pg_class'::regclass and v.classid = 'pg_rewrite'::regclass))::int as locks
      from pg_class c
      where c.relnamespace = to_regnamespace(${schemaName}) and c.relkind in ('r', 'p') and not c.relispartition
        and pg_get_userbyid(c.relowner) = ${schemaName}
      order by c.relname limit ${APP_DROP_TABLES}`),
  );
  const next: string[] = [];
  let left = APP_DROP_LOCKS;
  for (const { name, locks } of those) {
    left -= locks;
    // One alone goes whatever it takes: an app's table can't take more than the room there is.
    if (left < 0 && next.length > 0) break;
    next.push(name);
  }
  return next;
}

/** Waits this long and no longer for a table that something still reads: whoever waits holds up all that comes after. */
const noLongWait = sql`set local lock_timeout = ${sql.raw(String(APP_DROP_WAIT_MS))}`;
const isLockTimeout = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  ((error as { code?: unknown }).code === "55P03" || isLockTimeout((error as { cause?: unknown }).cause));

/**
 * Drops the next of an app's tables, and with the last of them its functions, its schema, its role and its record. True:
 * there are more. Throws a handback where a backup runs (`BackupRunning`) or something of the app's is still read.
 */
export async function dropNextTables(
  tx: Transaction,
  { id, orgId }: { id: string; orgId: string },
  record: AppDatabaseRecord,
): Promise<boolean> {
  await tx.execute(noLongWait);
  try {
    // Its migrations hold the tables, and the shapes' lock is every app's: neither is waited for with the other held.
    await lockChanges(tx, id);
    await lockShapes(tx);
    await takeBackupTurn(tx);
    const { schema } = namesOf(record.id);
    const next = await nextOf(tx, schema);
    if (next.length > 0) {
      const run = (text: string): Promise<unknown> => tx.execute(sql.raw(text) as SQL);
      await run(mayBecome(schema));
      await run(`set local role ${quoted(schema)}`);
      await run(`drop table ${next.map((name) => `${quoted(schema)}.${quoted(name)}`).join(", ")} cascade`);
      await run("reset role");
      return true;
    }
    await dropAppDatabase(tx, { orgId, appId: id });
    return false;
  } catch (error) {
    if (isLockTimeout(error)) throw new BusyJobError("something of the app is still in use", APP_DROP_WAIT_MS);
    throw error;
  }
}
