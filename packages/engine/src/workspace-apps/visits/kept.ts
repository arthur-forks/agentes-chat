/**
 * The browser profiles that apps keep on a computer, for whoever looks after it (ADR 0110, its addendum on Workspace apps):
 * how many each app has, and deleting them. No name of one is known here but to the app itself. In system mode they are an
 * OS user's of the app's own, and no list has them.
 */
import { VISITS_PROTOCOL, type VisitProfile } from "@agenteschat/adapters";
import { and, asc, type Database, type Executor, eq, inArray, isNotNull, or, schema } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { NotFoundError } from "../../errors";
import type { MachineCaller } from "../../machine-hub";
import { MachineOfflineError, requireMachineManager } from "../../machines";
import { isThereSql } from "../seen";
import { createProfileRemovals, oweRemoval, withTests } from "./profiles";
import { browsers, visits } from "./state";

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
  profiles: VisitProfile[] | null;
}

const ASKED_FOR_MS = 15_000;

/** The apps that keep any there, or may, while the computer doesn't say. */
export async function appProfilesOn({ db, hub }: KeptDeps, asking: Asking, machineId: string): Promise<AppProfiles[]> {
  const machine = await requireMachineManager(db, asking.userId, asking.orgId, machineId);
  if (machine.executors.mode === "system" || machine.protocol < VISITS_PROTOCOL) return [];
  const inTests = db
    .select({ id: workspaceApps.testOf })
    .from(visits)
    .innerJoin(workspaceApps, eq(workspaceApps.id, visits.appId))
    .where(and(eq(visits.machineId, machineId), isNotNull(visits.openedAt), isNotNull(workspaceApps.testOf)));
  const apps = await db
    .selectDistinct({ id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name })
    .from(browsers)
    .innerJoin(workspaceApps, eq(workspaceApps.id, browsers.appId))
    .where(
      and(
        eq(browsers.orgId, asking.orgId),
        eq(browsers.machineId, machineId),
        or(isNotNull(browsers.openedAt), inArray(browsers.appId, inTests)),
        isThereSql,
      ),
    )
    .orderBy(asc(workspaceApps.name), asc(workspaceApps.id));
  const all = await Promise.all(
    apps.map(async (app) => {
      const each = await withTests(db, { id: app.id, orgId: asking.orgId });
      const asks = each.map(({ id }) =>
        hub?.call(machineId, { op: "visit.profiles", app: id }, { timeoutMs: ASKED_FOR_MS }),
      );
      const said = await Promise.all(asks).catch(() => null);
      const kept = said?.flatMap((one) => one?.profiles ?? []);
      return { app, profiles: (hub && kept?.sort((a, b) => b.usedAt.localeCompare(a.usedAt))) ?? null };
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
    for (const { id } of await withTests(db, app)) {
      const { deleted } = await hub.call(machineId, { op: "visit.profile.delete", app: id, id: which.profile });
      if (!deleted) continue;
      await audit(db, 1);
      break;
    }
    return { later: false };
  }
  const each = await withTests(db, app);
  await db.transaction(async (tx) => {
    for (const one of each) await oweRemoval(tx, one, [machineId]);
    await audit(tx);
  });
  if (!hub) return { later: true };
  const removals = createProfileRemovals({ db, machines: hub });
  const areGone = await Promise.all(each.map((one) => removals.isClear(one, machineId)));
  return { later: !areGone.every(Boolean) };
}
