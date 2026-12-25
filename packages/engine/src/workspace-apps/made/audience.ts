/**
 * Who sees what an app made (ADR 0409 §9): its audience, or fewer people of it. The workspace's own sharing says so on each
 * thing, so it is written there as the thing is made and again whenever the app's audience is another: whoever has a thing
 * from the app has it for as long as they may use the app.
 */
import { type Executor, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { AUDIENCE_MAX } from "../../task-access";
import { NotTaken } from "../app-files/path";
import type { AppRef } from "../database";
import { appLevelSql } from "../seen";

const { workspaceAppAudience: audience, workspaceApps } = schema;

export type Sharing = schema.WorkspaceAppMadeSharing;

export interface AudienceNow {
  /** Everyone in the workspace, whoever joins it later too. */
  everyone: boolean;
  /** By name, its owner too, and by role. */
  userIds: string[];
  roleIds: string[];
  /** Everybody whom those are now. */
  people: Set<string>;
  owner: string | null;
  /** The same for the same audience, and for no other. */
  digest: string;
}

export async function audienceNow(db: Executor, app: AppRef): Promise<AudienceNow> {
  const rows = await db
    .select({ userId: audience.userId, roleId: audience.roleId })
    .from(audience)
    .where(eq(audience.appId, app.id));
  const members = rowsOf<{ id: string; owner: string | null }>(
    await db.execute(sql`select m.user_id as id, ${workspaceApps.ownerUserId} as owner
      from ${workspaceApps} join organization_members m on m.org_id = ${workspaceApps.orgId}
      where ${workspaceApps.id} = ${app.id}::uuid and ${workspaceApps.orgId} = ${app.orgId}::uuid
        and (${appLevelSql(sql`m.user_id`)}) is not null
      order by m.user_id`),
  );
  const people = members.map(({ id }) => id);
  const owner = members[0]?.owner ?? null;
  const everyone = rows.some(({ userId, roleId }) => userId === null && roleId === null);
  // Whoever left the workspace is in no audience, whatever is still written of them.
  const named = rows.flatMap(({ userId }) => (userId && people.includes(userId) ? userId : []));
  const userIds = [...new Set([...(owner && people.includes(owner) ? [owner] : []), ...named])].sort();
  const roleIds = rows.flatMap(({ roleId }) => roleId ?? []).sort();
  const said = JSON.stringify([everyone, userIds, roleIds, everyone ? [] : people]);
  const digest = new Bun.CryptoHasher("sha256").update(said).digest("hex");
  return { everyone, userIds, roleIds, people: new Set(people), owner, digest };
}

/** Who sees a file or a page. `only`: these people of the audience. */
export function sharingOf(now: AudienceNow, only: readonly string[] | null): Sharing {
  if (only) return { everyone: false, userIds: only.filter((id) => now.people.has(id)).sort(), roleIds: [] };
  if (now.everyone) return { everyone: true, userIds: [], roleIds: [] };
  return { everyone: false, userIds: now.userIds, roleIds: now.roleIds };
}

/**
 * The same for a task, which is seen by people alone. Its list is held to the length of any task's: for an audience larger
 * than that and not everyone, whoever has the task sees it, and the app's owner.
 */
export function taskSharingOf(now: AudienceNow, only: readonly string[] | null, assigned: string | null): Sharing {
  if (!only && now.everyone) return { everyone: true, userIds: [], roleIds: [] };
  const all = only ? only.filter((id) => now.people.has(id)) : [...now.people];
  const some = [assigned, now.owner].filter((id) => id !== null && now.people.has(id)) as string[];
  const userIds = all.length > AUDIENCE_MAX ? [...new Set(some)] : all;
  return { everyone: false, userIds: userIds.sort(), roleIds: [] };
}

/** The people an app names for one thing, each of its audience. Null: all of it. */
export function chosenPeople(now: AudienceNow, asked: readonly string[] | undefined): string[] | null {
  if (!asked) return null;
  const people = [...new Set(asked)].sort();
  const stranger = people.find((id) => !now.people.has(id));
  if (stranger !== undefined) throw new NotTaken(`${JSON.stringify(stranger)} is nobody in the app's audience`);
  return people;
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((one, i) => one === [...b].sort()[i]);
export const sameSharing = (a: Sharing, b: Sharing): boolean =>
  a.everyone === b.everyone && sameList(a.userIds, b.userIds) && sameList(a.roleIds, b.roleIds);

/** Who sees a thing from now on, and what its row says of that. */
export interface Settled {
  to: Sharing;
  sharedAs: Sharing;
  theirs: boolean;
}
/**
 * A thing that a person shared since is `theirs` to share: from it go only the people and the roles that had it from the
 * app, `as`, and that the app's audience no longer holds. Whoever came to that audience later never had it from there.
 */
export function settled(theirs: boolean, is: Sharing, as: Sharing, next: Sharing): Settled {
  if (!theirs) return { to: next, sharedAs: next, theirs };
  const kept = (had: readonly string[], has: readonly string[], sees: readonly string[]) =>
    had.filter((id) => (next.everyone || has.includes(id)) && (is.everyone || sees.includes(id)));
  const sharedAs = {
    everyone: false,
    userIds: kept(as.userIds, next.userIds, is.userIds),
    roleIds: kept(as.roleIds, next.roleIds, is.roleIds),
  };
  if (is.everyone) return { to: is, sharedAs, theirs };
  const stays = (had: readonly string[], still: readonly string[]) => (id: string) =>
    !had.includes(id) || still.includes(id);
  const to = {
    everyone: false,
    userIds: is.userIds.filter(stays(as.userIds, sharedAs.userIds)),
    roleIds: is.roleIds.filter(stays(as.roleIds, sharedAs.roleIds)),
  };
  return { to, sharedAs, theirs };
}
