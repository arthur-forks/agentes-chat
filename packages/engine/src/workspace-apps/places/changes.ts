/**
 * What changed in a place since an app last asked (ADR 0409 §6). The triggers of the migration `workspace_apps` note each item with the
 * transaction that touched it, once however often it is touched. What is told is only what was noted by transactions older
 * than any that still runs, in their order: nothing that is committed late is passed over, whatever a clock says of it.
 */
import { APP_CHANGED_DAYS, APP_READ_ITEMS } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, lt, rowsOf, schema, sql } from "@agenteschat/db";
import { z } from "zod";
import { NotTaken } from "../app-files/path";
import type { AppRef } from "../database";
import { type Items, itemsNamed, packed, unpacked } from "./read";
import type { BoundPlace, ItemKind } from "./readable";

const { workspaceAppBoundPlaces: places, workspaceAppTouched: touched } = schema;
const DAY_MS = 86_400_000;

/** The place as it was bound, the kind, the last transaction and item that were told, and when. */
const sinceOf = z.tuple([
  z.uuid(),
  z.enum(["message", "task", "file", "page"]),
  z.string().regex(/^\d{1,20}$/),
  z.uuid(),
  z.number(),
]);
/** Before every item of a transaction. */
const NONE_YET = "00000000-0000-0000-0000-000000000000";

export type Changed<K extends ItemKind> =
  | { startOver: true }
  | { startOver: false; changed: Items[K][]; gone: string[]; since: string; more: boolean };

/** How far transactions have come: every one below `horizon` is over, and none has a number from `next` on. */
async function transactions(db: Database, place: BoundPlace) {
  const [now] = rowsOf<{ horizon: string; next: string; settled: string; at: string | number }>(
    await db.execute(sql`select pg_snapshot_xmin(pg_current_snapshot())::text as horizon,
      pg_snapshot_xmax(pg_current_snapshot())::text as next, extract(epoch from now()) * 1000 as at,
      (select p.settled_xact::text from ${places} p where p.id = ${place.id}::uuid) as settled`),
  );
  return {
    horizon: now?.horizon ?? "0",
    next: BigInt(now?.next ?? 0),
    settled: BigInt(now?.settled ?? 0),
    at: Math.floor(Number(now?.at ?? 0)),
  };
}

/**
 * What a transaction did that began before the place was bound may not have been noted. From this number on every one was,
 * for it began once the place was there to see.
 */
const settle = (db: Database, place: BoundPlace) =>
  db
    .update(places)
    .set({ settledXact: sql`pg_snapshot_xmax(pg_current_snapshot())` })
    .where(and(eq(places.id, place.id), isNull(places.settledXact)));

/** This moment, for what `changes` tells after it. */
export async function sinceNow(db: Database, place: BoundPlace, kind: ItemKind): Promise<string> {
  await settle(db, place);
  const { horizon, at } = await transactions(db, place);
  return packed([place.id, kind, horizon, NONE_YET, at]);
}

export async function changesOf<K extends ItemKind>(
  db: Database,
  app: AppRef,
  place: BoundPlace,
  kind: K,
  given: string,
): Promise<Changed<K>> {
  const [placeId, ofKind, xact, item, givenAt] = unpacked(given, sinceOf, "since");
  if (ofKind !== kind) throw new NotTaken("since is of another list");
  await settle(db, place);
  const { horizon, next, settled, at } = await transactions(db, place);
  const [from, until] = [BigInt(xact), BigInt(horizon)];
  if (
    // The place was bound anew since: to another channel, with its history, or after it was taken back.
    placeId !== place.id ||
    // What was noted then is no longer kept.
    at - givenAt > APP_CHANGED_DAYS * DAY_MS ||
    // It is of a database that was restored since, whose transactions count from less.
    from > next ||
    // One that began before the place was bound may have ended after the list was read, unnoted.
    (from < settled && until >= settled)
  )
    return { startOver: true };
  const rows = await db
    .select({ id: touched.itemId, xact: touched.xact })
    .from(touched)
    .where(
      and(
        eq(touched.placeId, place.id),
        eq(touched.kind, kind),
        sql`${touched.xact} < ${horizon}::xid8`,
        sql`(${touched.xact}, ${touched.itemId}) > (${xact}::xid8, ${item}::uuid)`,
      ),
    )
    .orderBy(touched.xact, touched.itemId)
    .limit(APP_READ_ITEMS + 1);
  const told = rows.slice(0, APP_READ_ITEMS);
  const more = rows.length > told.length;
  const ids = told.map(({ id }) => id);
  // Read after they were found: one that is touched again meanwhile is told of again.
  const items = await itemsNamed(db, app, place, kind, ids);
  const byId = new Map(items.map((one) => [one.id, one]));
  const last = more ? told.at(-1) : undefined;
  // Nothing older than what this one came to is told later: a horizon only moves on.
  const to = last ? [last.xact, last.id] : until > from ? [horizon, NONE_YET] : [xact, item];
  return {
    startOver: false,
    changed: ids.flatMap((id) => byId.get(id) ?? []),
    gone: ids.filter((id) => !byId.has(id)),
    since: packed([place.id, kind, ...to, at]),
    more,
  };
}

/** Lets go of what no `since` reaches back to any more. */
export const forgetTouched = (db: Database, now = new Date()) =>
  db.delete(touched).where(lt(touched.at, new Date(now.getTime() - (APP_CHANGED_DAYS + 1) * DAY_MS)));
