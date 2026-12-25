/** The people an app is open to, and what one of them may see in the workspace themselves (ADR 0409 §6). */
import { and, type Database, type Executor, eq, inArray, rowsOf, schema, sql } from "@agenteschat/db";
import { accountInUse } from "../../standing";
import { channelReaderSql, fileSeenSql, taskSeenSql } from "../../task-access";
import type { AppRef } from "../database";
import { appLevelSql } from "../seen";
import { readsItem } from "./read";
import { type BoundPlace, HOLDS, type ItemKind } from "./readable";

const { artifacts, channels, issues, organizationMembers, users, workspaceApps } = schema;

export interface PersonInAudience {
  id: string;
  name: string;
  handle: string | null;
  picture: string | null;
}
/** `only`: these of them. */
export const peopleOf = (db: Executor, app: AppRef, only?: readonly string[]): Promise<PersonInAudience[]> =>
  db
    .select({ id: users.id, name: users.name, handle: organizationMembers.handle, picture: users.image })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .innerJoin(workspaceApps, and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, organizationMembers.orgId)))
    .where(
      and(
        eq(organizationMembers.orgId, app.orgId),
        only && inArray(organizationMembers.userId, [...only]),
        // Out of every audience while they are blocked or leaving (ADR 0414 §5), and in it again after.
        accountInUse,
        sql`(${appLevelSql(sql`${organizationMembers.userId}`)}) is not null`,
      ),
    )
    .orderBy(users.name, users.id);

export type ThingToSee = { place: BoundPlace } | { kind: Exclude<ItemKind, "message">; id: string };

/**
 * Whether a person may see it themselves, by the workspace's own rules (ADR 0151). False for whoever isn't a member, and
 * for what the app doesn't read: it learns nothing of a thing by asking who sees it.
 */
export async function canSee(
  db: Database,
  app: AppRef,
  places: readonly BoundPlace[],
  person: string,
  thing: ThingToSee,
): Promise<boolean> {
  const [member] = await db
    .select({ id: organizationMembers.userId })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(and(eq(organizationMembers.orgId, app.orgId), eq(organizationMembers.userId, person), accountInUse));
  if (!member) return false;
  if ("place" in thing) return thing.place.kind !== "channel" || seesChannel(db, thing.place, person);
  const { kind, id } = thing;
  let reads = false;
  for (const place of places) reads ||= HOLDS[place.kind].includes(kind) && (await readsItem(db, app, place, kind, id));
  if (!reads) return false;
  // A page the app reads is one that every member does.
  if (kind === "page") return true;
  const who = sql`${person}::text`;
  const [row] = rowsOf(
    await db.execute(
      kind === "file"
        ? sql`select 1 from ${artifacts} where ${artifacts}.id = ${id}::uuid and ${fileSeenSql(who)}`
        : sql`select 1 from ${issues} t where t.id = ${id}::uuid and ${taskSeenSql("t", who)}`,
    ),
  );
  return row !== undefined;
}

export async function seesChannel(
  db: Executor,
  { channelId }: Pick<BoundPlace, "channelId">,
  person: string,
): Promise<boolean> {
  const [row] = rowsOf(
    await db.execute(sql`select 1 from ${channels} c where c.id = ${channelId}::uuid and (c.visibility = 'public'
      or ${channelReaderSql(sql`c.id`, sql`${person}::text`)})`),
  );
  return row !== undefined;
}
