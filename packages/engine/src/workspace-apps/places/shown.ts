/**
 * What people read, where they are, of the apps that read or post there (ADR 0409 §6): the "Apps here" of a channel, and the apps
 * one file of the Drive is shared with, which whoever may share it changes.
 */
import { and, type Database, eq, inArray, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { type ArtifactDeps, readableTitles, sharableFile } from "../../artifacts";
import { recordAudit } from "../../audit";
import { UUID } from "../../authority";
import { requireChannelAccess } from "../../channels";
import { NotFoundError, ValidationError } from "../../errors";
import { requirePermission } from "../../organizations";
import { isAppSql, isThereSql, seesAppSql } from "../seen";
import { actsSql, assertAppCanWork } from "../standing";
import { postsHereSql, readsHereSql } from "./approved";
import { isFileSql, isRoomSql } from "./never";
import { standsSql } from "./readable";
import { viewLentSql } from "./view";

const { artifacts, channelMembers, channels, users, workspaceApps, workspaceAppVersions } = schema;
const { workspaceAppBoundPlaces: places, workspaceAppSharedFiles: sharedFiles, workspaceAppViews: views } = schema;

export interface AppHere {
  id: string;
  handle: string;
  name: string;
  /** The person who answers for it. Null: nobody does now. */
  owner: string | null;
  /** The person asking may use it. */
  opens: boolean;
  /** It reads what is said there. False where it only posts, and hears the answers to that. */
  messages: boolean;
  /** It reads what was said before it was approved too. */
  history: boolean;
  /** It posts there. */
  posts: boolean;
  /** Who has it read there in their name also while they are away (ADR 0409 §8), by name. */
  lentBy: string[];
  /** It is paused, and neither reads nor posts until it is resumed. */
  paused: boolean;
}

/** The apps that read a channel or post in it, for whoever reads it: also the ones they may not use. */
export async function appsInChannel(
  db: Database,
  orgId: string,
  userId: string,
  channelId: string,
): Promise<AppHere[]> {
  await requireChannelAccess(db, userId, orgId, channelId);
  /** What a view reads there, whoever's it is: only of a channel, and while the app still asks for one. */
  const lentHere = (what: SQL) => sql`select ${what} from ${views} lv join ${users} u on u.id = lv.user_id
    join ${channelMembers} cm on cm.user_id = lv.user_id and cm.channel_id = ${channelId}::uuid
    join ${channels} c on c.id = cm.channel_id and ${isRoomSql("c")}
    where lv.app_id = workspace_apps.id and lv.away and ${viewLentSql} and exists (select 1 from ${workspaceAppVersions} v
      where v.id = workspace_apps.live_version_id and v.declaration->'lentView' is not null)`;
  return rowsOf<AppHere>(
    await db.execute(sql`select workspace_apps.id, workspace_apps.handle, workspace_apps.name,
        (select u.name from ${users} u where u.id = workspace_apps.owner_user_id) as owner,
        ${seesAppSql(userId)} as opens, coalesce(bool_or(p.with_history), false) as history,
        coalesce(bool_or(${readsHereSql}), false) as messages, coalesce(bool_or(${postsHereSql}), false) as posts,
        coalesce((${lentHere(sql`json_agg(u.name order by lower(u.name), u.id)`)}), '[]') as "lentBy",
        not ${actsSql()} as paused
      from ${workspaceApps} left join ${places} p on p.app_id = workspace_apps.id
        and p.channel_id = ${channelId}::uuid and ${standsSql}
      where workspace_apps.org_id = ${orgId}::uuid and workspace_apps.archived_at is null and ${isThereSql}
        and (p.id is not null or exists (${lentHere(sql`1`)}))
      group by workspace_apps.id order by lower(workspace_apps.name), workspace_apps.id`),
  );
}

export interface FileApp extends Pick<AppHere, "id" | "handle" | "name" | "owner"> {
  shared: boolean;
}

/**
 * The apps a file is shared with, which anyone who opens the file reads, and the ones it could be: an app this person sees
 * that already reads some of the Drive. An app the file was shared with stays listed after its last folder was taken back,
 * when it reads the file no more: it would again once a folder is approved.
 */
export async function appsOfFile(db: Database, orgId: string, userId: string, artifactId: string): Promise<FileApp[]> {
  await requirePermission(db, userId, orgId, "read");
  const [file] = await readableTitles(db, { type: "person", userId }, orgId, [artifactId]);
  if (file === undefined) throw new NotFoundError("Artifact not found");
  return fileApps(db, orgId, userId, artifactId);
}
const readsDriveSql = sql`exists (select 1 from ${places} p where p.app_id = workspace_apps.id and p.kind = 'folder'
  and ${standsSql})`;
const fileApps = async (db: Database, orgId: string, userId: string, artifactId: string) =>
  rowsOf<FileApp>(
    await db.execute(sql`select workspace_apps.id, workspace_apps.handle, workspace_apps.name,
        (select u.name from ${users} u where u.id = workspace_apps.owner_user_id) as owner,
        s.artifact_id is not null as shared
      from ${workspaceApps} left join ${sharedFiles} s
        on s.app_id = workspace_apps.id and s.artifact_id = ${artifactId}::uuid
      where workspace_apps.org_id = ${orgId}::uuid and workspace_apps.archived_at is null and ${isAppSql}
        and (s.artifact_id is not null or (${seesAppSql(userId)} and ${readsDriveSql}))
      order by lower(workspace_apps.name), workspace_apps.id`),
  );

/**
 * Shares a file with these apps and no other (ADR 0409 §6), to view. For whoever may share the file. An app has to read
 * some of the Drive already, and one the person doesn't see can only stay or be taken out.
 */
export async function shareFileWithApps(
  deps: ArtifactDeps,
  orgId: string,
  userId: string,
  artifactId: string,
  appIds: readonly string[],
): Promise<FileApp[]> {
  const { db } = deps;
  const file = await sharableFile(deps, userId, orgId, artifactId);
  const known = await fileApps(db, orgId, userId, file.id);
  const wanted = new Set(appIds);
  if ([...wanted].some((id) => !UUID.test(id) || !known.some((app) => app.id === id)))
    throw new ValidationError(
      "A file is shared with an app that reads some of the Drive",
      "workspace_app.not_in_drive",
    );
  await db.transaction(async (tx) => {
    // Under a hold people take away and do not add (ADR 0414 §2).
    for (const { id, shared } of known) if (!shared && wanted.has(id)) await assertAppCanWork(tx, { id, orgId });
    const added: string[] = [];
    if (wanted.size > 0) {
      const [ok] = rowsOf<{ ok: boolean }>(
        await tx.execute(
          sql`select ${isFileSql} as ok from ${artifacts} a where a.id = ${file.id}::uuid for share of a`,
        ),
      );
      // Of a confidential thread, whatever its sharing says.
      if (!ok?.ok) throw new ValidationError("No app reads this file", "workspace_app.not_shareable");
      const rows = await tx
        .insert(sharedFiles)
        .values([...wanted].map((appId) => ({ orgId, appId, artifactId: file.id, sharedByUserId: userId })))
        .onConflictDoNothing()
        .returning({ appId: sharedFiles.appId });
      added.push(...rows.map(({ appId }) => appId));
    }
    const its = and(eq(sharedFiles.orgId, orgId), eq(sharedFiles.artifactId, file.id));
    // Only the ones this person was shown: an app somebody added meanwhile stays.
    const out = known.flatMap(({ id, shared }) => (shared && !wanted.has(id) ? [id] : []));
    const removed = out.length
      ? await tx
          .delete(sharedFiles)
          .where(and(its, inArray(sharedFiles.appId, out)))
          .returning()
      : [];
    for (const [action, ids] of [
      ["artifact.shared_with_app", added],
      ["artifact.taken_from_app", removed.map(({ appId }) => appId)],
    ] as const)
      for (const id of ids)
        await recordAudit(tx, {
          orgId,
          actor: { type: "person", id: userId },
          action,
          target: { type: "artifact", id: file.id },
          appId: id,
          details: { app: known.find((app) => app.id === id)?.name, title: file.title },
        });
  });
  return fileApps(db, orgId, userId, file.id);
}
