/**
 * What apps are built for, and how long this server keeps each of it (ADR 0403 §10, ADR 0410 §9): the numbers of the
 * protocol its processes speak and the majors of the App kit its page is written with. One before the newest is kept for 12
 * months from when this database's server first had the next, so whoever upgrades late has as long as anybody.
 */
import { APP_KEPT_MONTHS, APP_KITS, APP_PROTOCOLS, type AppMadeWith } from "@agenteschat/adapters";
import { type Database, type Executor, rowsOf, type SQL, schema, sql } from "@agenteschat/db";

const { serverTasks } = schema;

export type BuiltFor = "protocol" | "kit";
type Released = Record<BuiltFor, readonly number[]>;

/** What this release has, the newest last. */
let released: Released = { protocol: APP_PROTOCOLS, kit: APP_KITS };
/** For tests: a release with other numbers. Nothing, and it is this one again. */
export function setReleased(some: Partial<Released> = {}): void {
  released = { protocol: APP_PROTOCOLS, kit: APP_KITS, ...some };
}

/** What a build made now is for. */
export const newestOf = (what: BuiltFor): number => released[what].at(-1) as number;

/** Whether a build is for the newest of both. `kit` null: it has no page. */
export const isOfNewest = ({ protocol, kit }: AppMadeWith): boolean =>
  protocol === newestOf("protocol") && (kit === null || kit === newestOf("kit"));

const PREFIX = { protocol: "apps.protocol:", kit: "apps.kit:" } as const;

/** Once a server starts: writes down what it is the first to have. */
export async function noteReleased(db: Database, now = new Date()): Promise<void> {
  const names = (["protocol", "kit"] as const).flatMap((what) => released[what].map((one) => `${PREFIX[what]}${one}`));
  await db
    .insert(serverTasks)
    .values(names.map((name) => ({ name, ranAt: now })))
    .onConflictDoNothing();
}

const listed = (what: BuiltFor) => sql.raw(released[what].join(", "));

/** Until when the one in `column` is kept. Null: there is no newer one, or no server noted it yet. */
export function keptUntilSql(what: BuiltFor, column: SQL): SQL<Date | null> {
  if (released[what].length < 2) return sql<Date | null>`null::timestamptz`;
  return sql<Date | null>`(select min(had.ran_at) + ${sql.raw(`interval '${APP_KEPT_MONTHS} months'`)} from server_tasks had
    join unnest(array[${listed(what)}]) as later(number) on had.name = ${sql.raw(`'${PREFIX[what]}'`)} || later.number
    where later.number > ${column})`.mapWith(serverTasks.ranAt);
}

/** Whether this server still works with the one in `column`. */
export function keptSql(what: BuiltFor, column: SQL): SQL<boolean> {
  const has = sql`${column} in (${listed(what)})`;
  return released[what].length < 2
    ? sql<boolean>`(${has})`
    : sql<boolean>`(${has} and coalesce(${keptUntilSql(what, column)} > now(), true))`;
}

/** `keptSql` of one number. The newest is asked of nobody. */
export async function isKept(db: Executor, what: BuiltFor, number: number): Promise<boolean> {
  if (number === newestOf(what)) return true;
  const [row] = rowsOf<{ kept: boolean }>(
    await db.execute(sql`select ${keptSql(what, sql.raw(String(Number(number))))} as kept`),
  );
  return row?.kept === true;
}

/** Whether what was built for these still works here. */
export const isWhollyKept = async (db: Executor, { protocol, kit }: AppMadeWith): Promise<boolean> =>
  (await isKept(db, "protocol", protocol)) && (kit === null || (await isKept(db, "kit", kit)));
