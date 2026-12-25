/** The workspace's own search, over what an app may read and nothing else (ADR 0409 §6). */
import { APP_SEARCH_FOUND, type SearchHit, type SearchKind } from "@agenteschat/adapters";
import { and, type Executor, eq, inArray, schema, sql } from "@agenteschat/db";
import { type SearchDeps, searchVisible } from "../../search";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { itemsNamed, readPage } from "./read";
import { type AppPlace, HOLDS, type ItemKind, KINDS } from "./readable";

const OF: Record<ItemKind, SearchKind> = { message: "message", task: "issue", file: "file", page: "wiki" };
const KIND_OF = new Map(Object.entries(OF).map(([kind, of]) => [of, kind as ItemKind]));
/** Long enough to tell what it is, and to be read whole there is `read`. */
const TEXT_CHARS = 300;

export interface FoundInPlace {
  /** Not of what was found in a person's name. */
  need?: string;
  /** Of a message found in a person's name: the channel it was said in. */
  channel?: { id: string; name: string };
  kind: ItemKind;
  id: string;
  title: string;
  text: string;
  at: string;
}

/**
 * Over `search_documents`: what is there of the places, each document by the row it is of, as that is now. So none is found
 * that the app couldn't read, also in the moment before the index hears that one was limited, sealed or moved.
 */
function inPlaces(app: AppRef, places: readonly AppPlace[]) {
  const d = sql.raw(`"search_documents"`);
  const conditions = places.flatMap((place) =>
    HOLDS[place.kind].map((kind) => {
      const { table, as, reads } = KINDS[kind];
      return sql`(${d}.kind = ${OF[kind]} and exists (
        select 1 from ${table} where ${as}.id = ${d}.source_id and ${reads(app, place)}))`;
    }),
  );
  return sql`(${sql.join(conditions, sql` or `)})`;
}

export async function searchPlaces(
  deps: SearchDeps,
  app: AppRef,
  places: readonly AppPlace[],
  { text, limit = APP_SEARCH_FOUND }: { text: string; limit?: number },
): Promise<FoundInPlace[]> {
  if (places.length === 0 || !text.trim()) return [];
  // An index kept elsewhere knows channels alone, and an app's places are more than that.
  const index = await deps.search.forOrg(app.orgId);
  if (index.backend !== "postgres") throw refusal("unreachable", { reason: "search" });
  const kinds = [...new Set(places.flatMap(({ kind }) => HOLDS[kind]))];
  const hits = await searchVisible(
    { ...deps, search: { forOrg: async () => index } },
    {
      orgId: app.orgId,
      text,
      limit,
      kinds: kinds.map((kind) => OF[kind]),
      visibleChannelIds: [],
      only: inPlaces(app, places),
    },
  );
  const found = new Map<string, FoundInPlace>();
  for (const place of places)
    for (const kind of HOLDS[place.kind]) {
      const its = hits.filter((hit) => KIND_OF.get(hit.kind) === kind && !found.has(hit.sourceId));
      for (const one of await told(deps, app, place, kind, its)) found.set(one.id, one);
    }
  return hits.flatMap(({ sourceId }) => found.get(sourceId) ?? []);
}

/** What was found, as it is now: the index may hold the words from before an edit. */
async function told(
  { db }: SearchDeps,
  app: AppRef,
  place: AppPlace,
  kind: ItemKind,
  hits: readonly SearchHit[],
): Promise<FoundInPlace[]> {
  const ids = hits.map(({ sourceId }) => sourceId);
  const short = (text: string) => text.slice(0, TEXT_CHARS);
  const of = { ...(place.kind === "view" ? {} : { need: place.need }), kind };
  if (kind === "message") {
    const said = await itemsNamed(db, app, place, kind, ids);
    const channels = place.kind === "view" ? await channelsOf(db, said) : null;
    return said.map(({ id, text, at, author }) => ({
      ...{ ...of, id, title: author.name, text: short(text), at },
      ...(channels ? { channel: channels.get(id) } : {}),
    }));
  }
  if (kind === "task")
    return (await itemsNamed(db, app, place, kind, ids)).map(({ id, title, description, at }) => ({
      ...{ ...of, id, title, text: short(description), at },
    }));
  if (kind === "file")
    return (await itemsNamed(db, app, place, kind, ids)).map(({ id, name, at }) => ({
      ...{ ...of, id, title: name, text: short(hits.find(({ sourceId }) => sourceId === id)?.snippet ?? ""), at },
    }));
  const pages = await Promise.all(ids.map((id) => readPage(db, app, place, id)));
  return pages.flatMap((page) =>
    page ? [{ ...of, id: page.id, title: page.title, text: short(page.text), at: page.at }] : [],
  );
}

/** Where each of these was said, by its id. */
async function channelsOf(db: Executor, said: readonly { id: string }[]) {
  const { channels, messages } = schema;
  if (said.length === 0) return new Map<string, { id: string; name: string }>();
  const rows = await db
    .select({ message: messages.id, id: channels.id, name: channels.name })
    .from(messages)
    .innerJoin(channels, and(eq(channels.id, messages.channelId), eq(channels.orgId, messages.orgId)))
    .where(
      inArray(
        messages.id,
        said.map(({ id }) => id),
      ),
    );
  return new Map(rows.map(({ message, ...channel }) => [message, channel]));
}
