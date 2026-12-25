/**
 * "What it read in your name" (ADR 0409 §8, ADR 0414 §8), and what each app holds of a person: read by that person alone.
 * No other route, download or read of the operator's has a line of it.
 */
import { and, type Database, desc, eq, or, type SQL, schema, sql } from "@agenteschat/db";
import { z } from "zod";
import { UUID } from "../../authority";
import { NotFoundError, ValidationError } from "../../errors";
import { requireActiveMembership } from "../../organizations";
import { areAppsOn } from "../../tools/scopes";
import type { AccountAsking } from "../accounts/connect";
import { appNamed } from "../seen";

const {
  channelMembers,
  channels,
  workspaceAppExecutions: executions,
  workspaceApps,
  workspaceAppScheduleFirings: firings,
  workspaceAppViewReads: reads,
  workspaceAppWebhookCalls: calls,
} = schema;

export const VIEW_READS_PAGE = 50;
export const VIEW_READ_KINDS = [
  "channel",
  "files",
  "wiki",
  "tasks",
] as const satisfies readonly schema.WorkspaceAppViewPlace[];
/** How the last thing that had it read came out. `going`: it runs still, or waits to. */
export const VIEW_STARTER_ENDS = ["going", "done", "failed", "halted", "stopped"] as const;
export type ViewStarterEnd = (typeof VIEW_STARTER_ENDS)[number];

/** So much of one place in a day (UTC), while they used the app or while they were away. */
export interface ViewRead {
  id: string;
  day: string;
  lastAt: Date;
  kind: schema.WorkspaceAppViewPlace;
  /** Of a channel. `name` null: one they are in no more. Null: of all of their channels, their list. */
  channel: { id: string; name: string | null } | null;
  reads: number;
  /** Messages, files, pages or tasks. */
  items: number;
  /** Null: they were using the app. `name`: as the app's code calls it. `ended` null: nobody knows any more. */
  away: { by: schema.WorkspaceAppViewStarter; name: string; ended: ViewStarterEnd | null } | null;
}

const keyOf = [reads.day, reads.kind, reads.place, reads.startedBy, reads.startedName] as const;
const cursorShape = z.tuple([z.iso.datetime({ offset: true }), z.string().max(1000)]);

/** The newest first. `next`: what `after` takes for the ones that follow. */
export async function viewReads(
  db: Database,
  { orgId, userId, app }: AccountAsking,
  { kind, search, after }: { kind?: schema.WorkspaceAppViewPlace; search?: string; after?: string } = {},
): Promise<{ reads: ViewRead[]; next: string | null }> {
  await requireActiveMembership(db, userId, orgId);
  // Also of an app that isn't open to them any more: what it read stays theirs to look at until it ages.
  const [found] = areAppsOn()
    ? await db.select({ id: workspaceApps.id }).from(workspaceApps).where(appNamed(orgId, app))
    : [];
  if (!found) throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
  const id = sql<string>`concat_ws(' ', ${sql.join([...keyOf], sql`, `)})`;
  const isMember = sql`exists (select 1 from ${channelMembers} where ${channelMembers.channelId} = ${channels.id}
    and ${channelMembers.userId} = ${userId})`;
  const said = search?.trim();
  const like = said ? `%${said.replace(/[\\%_]/g, "\\$&")}%` : null;
  const at = sql<string>`to_char(${reads.lastAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const rows = await db
    .select({
      ...{ id, at, day: reads.day, lastAt: reads.lastAt, kind: reads.kind, place: reads.place },
      ...{ reads: reads.reads, items: reads.items, by: reads.startedBy, name: reads.startedName },
      channel: channels.name,
      ended: endedSql,
    })
    .from(reads)
    .leftJoin(channels, and(sql`${channels.id}::text = ${reads.place}`, eq(channels.orgId, reads.orgId), isMember))
    .where(
      and(
        ...[eq(reads.orgId, orgId), eq(reads.appId, found.id), eq(reads.userId, userId)],
        kind && eq(reads.kind, kind),
        like !== null ? or(sql`${channels.name} ilike ${like}`, sql`${reads.startedName} ilike ${like}`) : undefined,
        after === undefined ? undefined : before(after, id),
      ),
    )
    .orderBy(desc(reads.lastAt), desc(id))
    .limit(VIEW_READS_PAGE + 1);
  const page = rows.slice(0, VIEW_READS_PAGE);
  const last = rows.length > VIEW_READS_PAGE ? page.at(-1) : undefined;
  return {
    reads: page.map(({ at: _, place, channel, by, name, ended, ...one }) => ({
      ...one,
      channel: one.kind === "channel" && UUID.test(place) ? { id: place, name: channel } : null,
      away: by === "" ? null : { by, name, ended },
    })),
    next: last ? Buffer.from(JSON.stringify([last.at, last.id])).toString("base64url") : null,
  };
}

function before(after: string, id: SQL): SQL {
  try {
    const [at, last] = cursorShape.parse(JSON.parse(Buffer.from(after, "base64url").toString()));
    return sql`(${reads.lastAt}, ${id}) < (${at}::timestamptz, ${last})`;
  } catch {
    throw new ValidationError("There is no such page", "workspace_app.bad_cursor");
  }
}

/** Over a row of the reads: how what started the last of them came out, as far as that is still kept. */
const endedSql = sql<ViewStarterEnd | null>`case ${reads.startedBy}
  when 'execution' then (select case x.state when 'done' then 'done' when 'halted' then 'halted'
      when 'cancelled' then 'stopped' else 'going' end
    from ${executions} x where x.id = ${reads.startedId} and x.app_id = ${reads.appId})
  when 'schedule' then (select case f.state when 'going' then 'going' when 'done' then 'done' else 'failed' end
    from ${firings} f where f.id = ${reads.startedId} and f.app_id = ${reads.appId})
  when 'webhook' then (select case c.state when 'kept' then 'going' when 'answering' then 'going'
      when 'handled' then 'done' when 'answered' then 'done' when 'halted' then 'halted'
      when 'discarded' then 'stopped' else 'failed' end
    from ${calls} c where c.id = ${reads.startedId} and c.app_id = ${reads.appId}) end`;
