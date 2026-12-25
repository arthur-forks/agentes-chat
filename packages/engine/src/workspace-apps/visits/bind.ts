/**
 * Which connected computer an app's browser runs on (ADR 0411 §2): whoever manages the workspace's apps picks one as they
 * approve it, among those whose owner lets apps. One computer for an app: another one picked is where all of its go from
 * then on.
 */
import { VISIT_CERTIFICATES_PROTOCOL, VISITS_PROTOCOL } from "@agenteschat/adapters";
import {
  and,
  asc,
  type Database,
  type Executor,
  eq,
  inArray,
  isNull,
  ne,
  type SQL,
  schema,
  sql,
} from "@agenteschat/db";
import { UUID } from "../../authority";
import { ForbiddenError, ValidationError } from "../../errors";
import { requireMachineManager, shownOnline } from "../../machines";
import { can, requireActiveMembership } from "../../organizations";
import type { AppRef } from "../database";
import { isThereSql } from "../seen";
import type { BrowserToApprove } from "./approved";
import { oweRemoval, withTests } from "./profiles";
import { browsers, endVisits, visits, visitsOf } from "./state";

const { machines, workspaceApps } = schema;
type Machine = typeof machines.$inferSelect;

/**
 * Why a computer opens no browser for apps. `old_runner`: its agentes.chat has to be updated first. `switched_off`: its
 * owner lets no app. The workspace's own has no owner to ask, and so no switch. `no_certificates`, asked `toShow` one: it
 * isn't in system mode, so any program of its owner's could read the key (ADR 0411 §9).
 */
export type NoAppsWhy = "old_runner" | "switched_off" | "no_certificates";
export function whyNoApps(
  { kind, protocol, access, executors }: Machine,
  { toShow = false }: { toShow?: boolean } = {},
): NoAppsWhy | null {
  if (protocol < VISITS_PROTOCOL) return "old_runner";
  if (kind !== "managed" && access?.tools.apps !== true) return "switched_off";
  if (!toShow) return null;
  if (executors.mode !== "system") return "no_certificates";
  return protocol < VISIT_CERTIFICATES_PROTOCOL ? "old_runner" : null;
}
/** The same of a row `m` of `machines`, for its switch alone. */
export const switchedOffSql = sql`(m.kind is distinct from 'managed' and m.access is not null
  and coalesce((m.access->'tools'->>'apps')::boolean, false) = false)`;

/** A computer to pick, with why it can't be. One that is away can, though nothing opens there until it is back. */
export interface BrowserComputer {
  id: string;
  name: string;
  online: boolean;
  why: NoAppsWhy | null;
  /** The same for a browser that shows a certificate. */
  whyNoCertificate: NoAppsWhy | null;
}

const its = (orgId: string) => and(eq(machines.orgId, orgId), isNull(machines.deletedAt));

/** Every computer of the workspace, for whoever picks one: the ones that can be first. */
export async function browserComputers(
  db: Database,
  { orgId, userId }: { orgId: string; userId: string },
): Promise<BrowserComputer[]> {
  const membership = await requireActiveMembership(db, userId, orgId);
  if (!can(membership, "manage_apps"))
    throw new ForbiddenError("Your roles don't let you manage Workspace apps", "workspace_app.not_manager");
  const rows = await db.select().from(machines).where(its(orgId)).orderBy(asc(machines.name), asc(machines.id));
  return rows
    .map((row) => ({
      ...{ id: row.id, name: row.name, online: shownOnline(row) },
      ...{ why: whyNoApps(row), whyNoCertificate: whyNoApps(row, { toShow: true }) },
    }))
    .sort((a, b) => Number(a.why !== null) - Number(b.why !== null));
}

/** Binds a Need, in a transaction that holds the app's row. Left out, the choice is the computer the app has. */
export async function bindBrowser(
  tx: Executor,
  app: AppRef,
  { need, sites, certificates = [] }: BrowserToApprove,
  computer: string | undefined,
  by: string,
): Promise<{ id: string; name: string }> {
  const has = await tx.select().from(browsers).where(eq(browsers.appId, app.id)).orderBy(asc(browsers.need));
  const id = computer ?? has[0]?.machineId;
  const [machine] =
    id && UUID.test(id)
      ? await tx
          .select()
          .from(machines)
          .where(and(its(app.orgId), eq(machines.id, id)))
          .for("share")
      : [];
  if (!machine || whyNoApps(machine) !== null)
    throw new ValidationError("Choose a computer that opens browsers for apps", "workspace_app.no_such_computer");
  // All of an app's are on one computer: one that shows a certificate keeps the others where it may.
  const canShow = whyNoApps(machine, { toShow: true }) === null;
  if (!canShow && (certificates.length > 0 || has.some((one) => one.need !== need && one.certificates.length > 0)))
    throw new ValidationError(
      "Choose a computer that serves the whole workspace: a certificate's key goes to no other",
      "workspace_app.computer_no_certificates",
    );
  const left = has.map(({ machineId }) => machineId).filter((one) => one !== machine.id);
  for (const one of left.length > 0 ? await withTests(tx, app) : []) await oweRemoval(tx, one, left);
  await tx.update(browsers).set({ machineId: machine.id }).where(eq(browsers.appId, app.id));
  // What was approved before goes on: a Version from then may still be gone back to.
  const before = has.find((one) => one.need === need);
  const set = {
    machineId: machine.id,
    sites: [...new Set([...(before?.sites ?? []), ...sites])],
    certificates: canShow ? [...new Set([...(before?.certificates ?? []), ...certificates])] : [],
    approvedByUserId: by,
    approvedAt: new Date(),
  };
  await tx
    .insert(browsers)
    .values({ orgId: app.orgId, appId: app.id, need, ...set })
    .onConflictDoUpdate({ target: [browsers.appId, browsers.need], set });
  await endVisits(tx, and(eq(visits.appId, app.id), ne(visits.machineId, machine.id)), "taken_back", new Date());
  return { id: machine.id, name: machine.name };
}

/** Takes these Needs' browsers back, whatever Version runs, and answers with them: a Visit that is open ends. */
export async function takeBrowsersBack(tx: Executor, app: AppRef, needs: readonly string[]) {
  if (needs.length === 0) return [];
  const gone = await tx
    .delete(browsers)
    .where(and(eq(browsers.appId, app.id), inArray(browsers.need, [...needs])))
    .returning();
  if (gone.length === 0) return [];
  // Its last one: what it kept on the computer goes too, the sign-ins of its clients with it.
  const has = await tx.$count(browsers, eq(browsers.appId, app.id));
  if (has === 0)
    for (const one of await withTests(tx, app))
      await oweRemoval(
        tx,
        one,
        gone.map(({ machineId }) => machineId),
      );
  await endVisits(
    tx,
    visitsOf(
      app,
      gone.map(({ need }) => need),
    ),
    "taken_back",
    new Date(),
  );
  return withComputers(tx, gone);
}

async function withComputers<T extends { machineId: string }>(db: Executor, rows: T[]) {
  const ids = [...new Set(rows.map(({ machineId }) => machineId))];
  const names = ids.length
    ? await db.select({ id: machines.id, name: machines.name }).from(machines).where(inArray(machines.id, ids))
    : [];
  return rows.map((one) => ({ ...one, computer: names.find(({ id }) => id === one.machineId)?.name }));
}

/** An app's browsers for whoever looks after it, with how the computer stands. */
export async function browsersOfApp(db: Executor, appId: string) {
  const rows = await db
    .select({ browser: browsers, machine: machines })
    .from(browsers)
    .innerJoin(machines, and(eq(machines.id, browsers.machineId), isNull(machines.deletedAt)))
    .where(eq(browsers.appId, appId))
    .orderBy(asc(browsers.need));
  return rows.map(({ browser: { need, sites, certificates, approvedAt, openedAt }, machine }) => ({
    ...{ need, sites, certificates, approvedAt, openedAt },
    computer: {
      ...{ id: machine.id, name: machine.name, online: shownOnline(machine) },
      why: whyNoApps(machine, { toShow: certificates.length > 0 }),
    },
  }));
}

/** The apps that open their browsers on a computer, for whoever paired it and whoever looks after the workspace's. */
export interface AppOnComputer {
  app: { id: string; handle: string; name: string };
  /** When it last opened one. Null: it hasn't yet. */
  openedAt: Date | null;
}
export async function appsOnComputer(
  db: Database,
  { orgId, userId }: { orgId: string; userId: string },
  machineId: string,
): Promise<AppOnComputer[]> {
  await requireMachineManager(db, userId, orgId, machineId);
  const openedAt = sql`max(${browsers.openedAt})` as SQL<string | Date | null>;
  const rows = await db
    .select({
      app: { id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name },
      openedAt,
    })
    .from(browsers)
    .innerJoin(workspaceApps, eq(workspaceApps.id, browsers.appId))
    .where(and(eq(browsers.orgId, orgId), eq(browsers.machineId, machineId), isThereSql))
    .groupBy(workspaceApps.id)
    .orderBy(asc(workspaceApps.name), asc(workspaceApps.id));
  return rows.map(({ app, openedAt }) => ({ app, openedAt: openedAt === null ? null : new Date(openedAt) }));
}
