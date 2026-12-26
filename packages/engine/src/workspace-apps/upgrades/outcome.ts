/** How the rebuild of an app's live Version came out, for whoever looks after the app (ADR 0403 §10, ADR 0410 §9). */
import type { AppBuildProblem } from "@agenteschat/adapters";
import { and, type Executor, eq, isNull, type SQL, schema, sql } from "@agenteschat/db";
import type { AppRef } from "../database/records";
import { keptUntilSql, newestOf } from "./served";

const { workspaceAppRebuilds, workspaceApps, workspaceAppVersions } = schema;

/** What a rebuild made now is for. */
export const target = () => ({ protocol: newestOf("protocol"), kitMajor: newestOf("kit") });

/** Over a row of `workspace_app_versions`: there is a newer number than one it was built for. */
export const isBehindSql = (): SQL =>
  sql`(${workspaceAppVersions.protocol} < ${target().protocol} or ${workspaceAppVersions.kitMajor} < ${target().kitMajor})`;

/** Over a rebuild joined to it: it was of this Version, and for what is the newest still. */
export const isOfNow = () =>
  and(
    eq(workspaceAppRebuilds.versionId, workspaceAppVersions.id),
    eq(workspaceAppRebuilds.protocol, target().protocol),
    eq(workspaceAppRebuilds.kitMajor, target().kitMajor),
  );

export interface AppRebuild {
  /** The live Version, which was built for what there is a newer one of. */
  version: number;
  /** The Version made from the same source, for its owner to make live. Null: none could be. */
  made: number | null;
  /** What in the source has to change first, each in the build's words with its place. Empty where one was made. */
  problems: string[];
  /** Until when the live Version works as it does. Null: nobody knows yet. */
  until: Date | null;
}

const placed = ({ file, line, text }: AppBuildProblem) =>
  file ? `${file}${line ? `, line ${line}` : ""}: ${text}` : text;

/** Null: the live Version is of the newest, or hasn't been built again yet. Of an Archived app there is none. */
export async function appRebuild(db: Executor, app: AppRef): Promise<AppRebuild | null> {
  const { protocol, kitMajor, number } = workspaceAppVersions;
  const [found] = await db
    .select({
      version: number,
      made: sql<
        number | null
      >`(select made.number from workspace_app_versions made where made.id = ${workspaceAppRebuilds.madeId})`,
      problems: workspaceAppRebuilds.problems,
      until:
        sql<Date | null>`least(${keptUntilSql("protocol", sql`${protocol}`)}, ${keptUntilSql("kit", sql`${kitMajor}`)})`.mapWith(
          workspaceAppRebuilds.updatedAt,
        ),
    })
    .from(workspaceApps)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .innerJoin(workspaceAppRebuilds, and(eq(workspaceAppRebuilds.appId, workspaceApps.id), isOfNow()))
    .where(
      and(
        eq(workspaceApps.id, app.id),
        eq(workspaceApps.orgId, app.orgId),
        isNull(workspaceApps.archivedAt),
        isNull(workspaceAppRebuilds.retryAt),
        isBehindSql(),
      ),
    );
  return found ? { ...found, problems: ((found.problems ?? []) as AppBuildProblem[]).map(placed) } : null;
}
