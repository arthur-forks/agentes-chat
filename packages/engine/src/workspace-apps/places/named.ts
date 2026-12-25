/** What a thing of the workspace is called, for whoever may read it as an app does (ADR 0410 §6). */
import { type Executor, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import { uuidsSql } from "./read";
import { type AppPlace, channelReadSql, HOLDS, type ItemKind, KINDS } from "./readable";

const { channels } = schema;

export const NAMED_KINDS = ["channel", "file", "wiki", "task"] as const;
export type NamedKind = (typeof NAMED_KINDS)[number];
const ITEM_OF = { file: "file", wiki: "page", task: "task" } as const satisfies Record<
  Exclude<NamedKind, "channel">,
  ItemKind
>;

/** Of what is asked, by kind and id, the names of all that these places have the app read. */
export async function namedIn(
  db: Executor,
  app: AppRef,
  places: readonly AppPlace[],
  ids: Partial<Record<NamedKind, readonly string[]>>,
): Promise<{ kind: NamedKind; id: string; name: string }[]> {
  const any = (conditions: SQL[]) => sql`(${sql.join(conditions, sql` or `)})`;
  const parts = NAMED_KINDS.flatMap((kind) => {
    const asked = ids[kind] ?? [];
    if (asked.length === 0) return [];
    if (kind === "channel") {
      const its = places.filter((place) => place.kind === "channel" || place.kind === "view");
      if (its.length === 0) return [];
      return [
        sql`select 'channel' as kind, c.id, c.name from ${channels} c where c.id = any(${uuidsSql(asked)})
          and ${any(its.map((place) => channelReadSql(app, place)))}`,
      ];
    }
    const item = ITEM_OF[kind];
    const its = places.filter((place) => HOLDS[place.kind].includes(item));
    if (its.length === 0) return [];
    const { table, as, reads } = KINDS[item];
    return [
      sql`select ${kind}::text as kind, ${as}.id, ${as}.title as name from ${table} where ${as}.id = any(${uuidsSql(asked)})
        and ${any(its.map((place) => reads(app, place)))}`,
    ];
  });
  return parts.length === 0 ? [] : rowsOf(await db.execute(sql.join(parts, sql` union all `)));
}
