/**
 * Taking an app out as an App package (ADR 0403 §11): the source of one Version, for its owner and whoever manages the
 * workspace's apps. Nothing but the source goes: no data, file, account, secret, approval, person or id of this workspace.
 */
import { and, asc, type Database, type Executor, eq, schema } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { ForbiddenError } from "../../errors";
import { requireActiveMembership } from "../../organizations";
import { readable, versionNamed } from "../publish";
import { appLevelSql, isThereSql, managesApp } from "../seen";
import { type AppVersion, type AppVersionDeps, appVersionFiles, versionOf } from "../versions";
import { writeAppPackage } from "./format";

const { workspaceApps, workspaceAppVersions } = schema;
type AppRow = typeof workspaceApps.$inferSelect;
type ReadDeps = Pick<AppVersionDeps, "db" | "blobs">;

export interface AppPackageFile {
  name: string;
  bytes: Uint8Array;
}

async function fileOf(deps: ReadDeps, app: AppRow, version: AppVersion): Promise<AppPackageFile> {
  const bytes = writeAppPackage(version, app.originId, await appVersionFiles(deps, version, "source"));
  return { name: `${app.handle}-v${version.number}.zip`, bytes };
}

/** One Version's source as a file, and an entry of the audit log that says who took it. */
async function packaged(deps: ReadDeps, app: AppRow, version: AppVersion, userId: string): Promise<AppPackageFile> {
  const file = await fileOf(deps, app, version);
  await recordAudit(deps.db, {
    orgId: app.orgId,
    actor: { type: "person", id: userId },
    action: "workspace_app.exported",
    target: { type: "workspace_app", id: app.id },
    details: { app: app.name, handle: app.handle, version: version.number },
  });
  return file;
}

/**
 * One Version of an app as an App package. `check`: only whether it can be had, with nothing written down. Open while
 * the workspace or the app is on hold, and before a purge (ADR 0414).
 */
export async function exportAppPackage(
  deps: ReadDeps,
  asking: { orgId: string; userId: string; app: string },
  number: number,
  { check = false }: { check?: boolean } = {},
): Promise<AppPackageFile> {
  const { app, manages } = await readable(deps.db, asking);
  if (!manages)
    throw new ForbiddenError(
      "Only the app's owner, or someone who manages the workspace's apps, takes it out as an App package",
      "workspace_app.not_owner",
    );
  const version = await versionNamed(deps.db, app, number);
  return check ? fileOf(deps, app, version) : packaged(deps, app, version, asking.userId);
}

/**
 * The apps in a workspace's own export (ADR 0055 §6): each one's live Version, of the apps the person may take out.
 * `leftOut`: the others they know of, and why. Those of a server that has turned apps off by now are in it too.
 */
export async function appsToExport(db: Executor, { orgId, userId }: { orgId: string; userId: string }) {
  const membership = await requireActiveMembership(db, userId, orgId);
  const rows = await db
    .select({ app: workspaceApps, live: workspaceAppVersions, level: appLevelSql(userId) })
    .from(workspaceApps)
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(and(eq(workspaceApps.orgId, orgId), isThereSql))
    .orderBy(asc(workspaceApps.createdAt));
  const goes: { app: AppRow; version: AppVersion }[] = [];
  const leftOut: { kind: string; label: string; reason: string }[] = [];
  for (const { app, live, level } of rows) {
    const manages = managesApp(membership, userId, app.ownerUserId);
    if (manages && live) goes.push({ app, version: versionOf(live) });
    else if (manages || level !== null)
      leftOut.push({ kind: "app", label: app.name, reason: manages ? "app_not_live" : "app_of_another" });
  }
  return { goes, leftOut };
}

/** One of them as its file. Null: it can't be taken out any more, or its source can't be had, for whatever reason. */
export async function exportedApp(
  deps: { db: Database; blobs: ReadDeps["blobs"] },
  { app, version }: { app: AppRow; version: AppVersion },
  userId: string,
): Promise<AppPackageFile | null> {
  const { goes } = await appsToExport(deps.db, { orgId: app.orgId, userId });
  if (!goes.some((one) => one.app.id === app.id)) return null;
  return packaged(deps, app, version, userId).catch((error) => {
    // The person's own access ended, not the app's file: that ends the archive.
    if (error instanceof ForbiddenError) throw error;
    return null;
  });
}
