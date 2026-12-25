/**
 * What the things an app made are called, for its own page (ADR 0410 §3): by a name the app gave them itself. One that
 * somebody else changed since is a word of theirs, which the app knows only where it reads the thing (`places/named.ts`).
 */
import { type Executor, rowsOf, schema, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import type { NamedKind } from "../places/named";
import { uuidsSql } from "../places/read";

const {
  artifacts,
  artifactVersions,
  issueActivity,
  issues,
  wikiPages,
  workspaceAppMade: made,
  workspaceAppSealedFiles: sealed,
} = schema;

export async function ownNamed(
  db: Executor,
  app: AppRef,
  ids: readonly string[],
): Promise<{ kind: NamedKind; id: string; name: string }[]> {
  const its = sql`m.app_id = ${app.id}::uuid and m.id = any(${uuidsSql(ids)})`;
  const byIt = sql`t.deleted_at is null and t.updated_by_type = 'app' and t.updated_by_id = ${app.id}`;
  return rowsOf(
    await db.execute(sql`
      select 'file' as kind, t.id, t.title as name from ${made} m join ${artifacts} t on t.id = m.artifact_id
      where ${its} and ${byIt} and not exists (select 1 from ${sealed} s where s.artifact_id = t.id)
        and exists (select 1 from ${artifactVersions} v
          where v.artifact_id = t.id and v.version = t.current_version and v.file_name = t.title)
      union all select 'wiki', t.id, t.title from ${made} m join ${wikiPages} t on t.id = m.page_id where ${its} and ${byIt}
      union all select 'task', t.id, t.title from ${made} m join ${issues} t on t.id = m.issue_id
      where ${its} and not exists (select 1 from ${issueActivity} v
        where v.issue_id = t.id and v.event = 'renamed' and v.author_type <> 'app')`),
  );
}
