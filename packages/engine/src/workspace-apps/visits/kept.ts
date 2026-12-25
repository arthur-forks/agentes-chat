/**
 * The browser profiles that apps keep on a computer, for whoever looks after it (ADR 0110, its addendum on Workspace apps):
 * how many each app has, and deleting them. No name of one is known here but to the app itself. In system mode they are an
 * OS user's of the app's own, and no list has them.
 */
import { VISITS_PROTOCOL } from "@agenteschat/adapters";
import { and, asc, type Database, type Executor, eq, isNotNull, schema } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { NotFoundError } from "../../errors";
import type { MachineCaller } from "../../machine-hub";
import { MachineOfflineError, requireMachineManager } from "../../machines";
import { isThereSql } from "../seen";
import { createProfileRemovals, oweRemoval } from "./profiles";
import { browsers } from "./state";

const { workspaceApps } = schema;

interface KeptDeps {
  db: Database;
  hub?: Pick<MachineCaller, "call">;
}
interface Asking {
  orgId: string;
  userId: string;
}

export interface AppProfiles {
  app: { id: string; handle: string; name: string };
  /** The one used last first. Null: the computer is away, and only it knows. */
  profiles: { id: string; usedAt: string; bytes: number }[] | null;
}

const ASKED_FOR_MS = 15_000;

/** The apps that keep any there, or may, while the computer doesn't say. */
export async function appProfilesOn({ db, hub }: KeptDeps, asking: Asking, machineId: string): Promise<AppProfiles[]> {
  const machine = await requireMachineManager(db, asking.userId, asking.orgId, machineId);
  if (machine.executors.mode === "system" || machine.protocol < VISITS_PROTOCOL) return [];
  const apps = await db
    .selectDistinct({ id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name })
    .from(browsers)
    .innerJoin(workspaceApps, eq(workspaceApps.id, browsers.appId))
    .where(
      and(
        eq(browsers.orgId, asking.orgId),
        eq(browsers.machineId, machineId),
        isNotNull(browsers.openedAt),
        isThereSql,
      ),
    )
    .orderBy(asc(workspaceApps.name), asc(workspaceApps.id));
  const all = await Promise.all(
    apps.map(async (app) => {
      const said = await hub
        ?.call(machineId, { op: "visit.profiles", app: app.id }, { timeoutMs: ASKED_FOR_MS })
        .catch(() => null);
      return { app, profiles: said ? [...said.profiles].sort((a, b) => b.usedAt.localeCompare(a.usedAt)) : null };
    }),
  );
  return all.filter(({ profiles }) => profiles?.length !== 0);
}

/**
 * Deletes one of an app's, by the id its computer gave it, or all of them. `later`: the computer is away, and they go once
 * it is back.
 */
export async function deleteAppProfiles(
  { db, hub }: KeptDeps,
  asking: Asking,
  machineId: string,
  which: { app: string; profile?: string },
): Promise<{ later: boolean }> {
  const machine = await requireMachineManager(db, asking.userId, asking.orgId, machineId);
  const [app] = await db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId, name: workspaceApps.name })
    .from(browsers)
    .innerJoin(workspaceApps, eq(workspaceApps.id, browsers.appId))
    .where(
      and(
        eq(browsers.orgId, asking.orgId),
        eq(browsers.machineId, machineId),
        eq(browsers.appId, which.app),
        isThereSql,
      ),
    )
    .limit(1);
  if (!app) throw new NotFoundError("This computer has no browser of such an app", "workspace_app.not_found");
  const audit = (tx: Executor, count?: number) =>
    recordAudit(tx, {
      orgId: asking.orgId,
      actor: { type: "person", id: asking.userId },
      action: "workspace_app.browser_profiles_deleted",
      target: { type: "workspace_app", id: app.id },
      details: { app: app.name, computer: machine.name, ...(count ? { count } : {}) },
    });
  if (which.profile !== undefined) {
    // Away, it answers so: which ones there are only it could have said.
    if (!hub) throw new MachineOfflineError(machine.name, machine.kind);
    const { deleted } = await hub.call(machineId, { op: "visit.profile.delete", app: app.id, id: which.profile });
    if (deleted) await audit(db, 1);
    return { later: false };
  }
  await db.transaction(async (tx) => {
    await oweRemoval(tx, app, [machineId]);
    await audit(tx);
  });
  return { later: !hub || !(await createProfileRemovals({ db, machines: hub }).isClear(app, machineId)) };
}
