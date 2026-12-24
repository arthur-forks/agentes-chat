/** What an app's places are bound to, as whoever looks after the app reads it (ADR 0409 §6, ADR 0401 §5). */
import { type Executor, rowsOf, schema, sql } from "@agenteschat/db";
import { ForbiddenError } from "../../errors";
import { maySql } from "../../permissions";
import type { AppRef } from "../database";
import type { ReachSubject } from "../reach";
import { appLevelSql } from "../seen";
import type { AppPlaceKind } from "./approved";

const { channelMembers, channels, driveFolders, organizationMemberRoles, organizationMembers } = schema;
const { workspaceAppBoundPlaces: places, workspaceApps } = schema;

export interface HeldPlace {
  need: string;
  is: AppPlaceKind;
  /** The channel or folder. Null: the reader may not know of it, or it is gone. */
  place: { id: string; name: string } | null;
  /** Of the Drive: the files shared with everyone, wherever they are. */
  everywhere: boolean;
  /** Of a channel: it reads what is said there. False where it only posts, and hears the answers to that. */
  messages: boolean;
  /** Of a channel: what was said before it was approved too. */
  history: boolean;
  /** Of a channel: it posts there. */
  posts: boolean;
  /** A channel that is private now. */
  private: boolean;
  /** The reader is a member of that channel. */
  member: boolean;
  /** Why the app reads nothing of it: its channel turned private since, or it is gone. */
  stopped: schema.WorkspaceAppPlaceStop | null;
  approvedAt: Date;
}

export async function heldPlaces(db: Executor, app: Pick<AppRef, "id" | "orgId">, userId: string) {
  const rows = rowsOf<
    Omit<HeldPlace, "place" | "approvedAt"> & { id: string | null; name: string; at: string; known: boolean }
  >(
    await db.execute(sql`select p.need, p.kind as "is", coalesce(c.id, f.id) as id, coalesce(c.name, f.name, '') as name,
        p.everywhere, (p.with_history or p.reads_from < 'infinity') as messages, p.with_history as history,
        p.posts_from is not null as posts, p.stopped, p.approved_at as at,
        coalesce(c.visibility = 'private', false) as private, m.id is not null as member,
        (c.id is null or c.visibility = 'public' or m.id is not null
          or ${maySql(sql`p.org_id`, userId, "administrator")}) as known
      from ${places} p left join ${channels} c on c.id = p.channel_id and c.deleted_at is null
        left join ${driveFolders} f on f.id = p.folder_id
        left join ${channelMembers} m on m.channel_id = c.id and m.user_id = ${userId}
      where p.app_id = ${app.id}::uuid and p.org_id = ${app.orgId}::uuid order by p.approved_at, p.need`),
  );
  return rows.map(
    ({ id, name, at, known, ...row }): HeldPlace => ({
      ...row,
      place: id && known ? { id, name } : null,
      approvedAt: new Date(at),
    }),
  );
}

/**
 * The private channels an app reads now, or posts in and hears the answers of: whoever it is opened to may come to see what
 * is said there.
 */
export const privateOnes = (held: readonly HeldPlace[]) => held.filter((one) => one.private && !one.stopped);

/** How many people the app would be open to that it isn't open to now. */
export async function moreWith(db: Executor, app: Pick<AppRef, "id" | "orgId">, who: ReachSubject): Promise<number> {
  const them =
    who.type === "everyone"
      ? sql`true`
      : who.type === "person"
        ? sql`om.user_id = ${who.id}`
        : sql`exists (select 1 from ${organizationMemberRoles} r where r.org_id = om.org_id
            and r.user_id = om.user_id and r.role_id = ${who.id}::uuid)`;
  const [found] = rowsOf<{ count: number }>(
    await db.execute(sql`select count(*)::int as count from ${organizationMembers} om
      join ${workspaceApps} on ${workspaceApps}.id = ${app.id}::uuid
      where om.org_id = ${app.orgId}::uuid and ${them} and (${appLevelSql(sql`om.user_id`)}) is null`),
  );
  return found?.count ?? 0;
}

/**
 * Whoever opens an app to more people answers for the private channels it reads (ADR 0409 §6): a member of each, who was
 * told of them.
 */
export async function answersForPrivate(tx: Executor, app: AppRef, by: string, told: boolean): Promise<void> {
  const its = privateOnes(await heldPlaces(tx, app, by));
  if (its.length === 0) return;
  if (!its.every(({ member }) => member))
    throw new ForbiddenError(
      "The app reads a private channel you aren't a member of: only a member of it opens the app to more people",
      "workspace_app.not_in_channel",
    );
  if (!told)
    throw new ForbiddenError(
      "The app reads private channels, and whoever it is opened to may come to see what is said there: say that you know",
      "workspace_app.private_places",
    );
}
