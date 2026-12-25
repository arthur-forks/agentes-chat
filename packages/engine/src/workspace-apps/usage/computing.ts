/**
 * A workspace's computing a day (ADR 0413 §2, §4): what its apps used of it, the pause of them all once it is used up, and
 * what whoever manages its apps is told at 80% of it and at the end. With no limit set nothing here says or does a thing.
 */
import { APP_COMPUTING_NEAR, type PubSub } from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  eq,
  isNotNull,
  isNull,
  like,
  ne,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { adminsOf } from "../../notification-producers";
import { notify, resolveNotifications } from "../../notifications";
import { feedOrgLimit } from "../operator-feed";
import { notePauses } from "../standing";
import { resolveOthers, untold } from "../telling";
import { dayAfter, dayOf } from "./store";
import { computedMs } from "./sums";

const { notifications, organizations, workspaceApps, workspaceAppUsageDays: days } = schema;

export interface ComputingDeps {
  db: Database;
  pubsub?: PubSub;
  now?: () => Date;
}

/**
 * Holds a workspace's apps to its computing for today, as limit and use stand now: whoever adds to the use, sets the limit
 * or sees the day turn calls it, as often as it likes.
 */
export async function settleComputing(deps: ComputingDeps, orgId: string): Promise<void> {
  const day = dayOf(deps.now?.() ?? new Date());
  let isNear = false;
  await pauseForComputing(deps, orgId, async (tx, limit) => {
    if (limit === null) return null;
    const used = (await computedMs(tx, orgId, day)) / 1000;
    isNear = used < limit && used >= limit * APP_COMPUTING_NEAR;
    return used >= limit ? new Date(dayAfter(day)) : null;
  });
  await tellNear(deps, orgId, day, isNear);
}

/**
 * Pauses all of a workspace's apps until the time that `until` works out from its limit in seconds, or lets them go on
 * (null). Read under the workspace's lock, so that the last to settle is right.
 */
export async function pauseForComputing(
  deps: ComputingDeps,
  orgId: string,
  until: (tx: Transaction, limit: number | null) => Promise<Date | null> | Date | null,
): Promise<void> {
  const done = await deps.db.transaction(async (tx) => {
    const [org] = await tx
      .select({ until: organizations.appsPausedUntil, limit: organizations.limitAppSecondsPerDay })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("no key update");
    if (!org) return null;
    const next = await until(tx, org.limit);
    if (org.until?.getTime() === next?.getTime()) return null;
    await tx.update(organizations).set({ appsPausedUntil: next }).where(eq(organizations.id, orgId));
    if (Boolean(org.until) !== Boolean(next))
      await recordAudit(tx, {
        orgId,
        actor: { type: "system", id: null },
        action: next ? "workspace_app.computing_reached" : "workspace_app.computing_over",
        target: { type: "organization", id: orgId },
      });
    if (next && !org.until) await feedOrgLimit(tx, orgId, "computing");
    await notePauses(tx, eq(workspaceApps.orgId, orgId));
    return { until: next };
  });
  if (done) await tellReached(deps, orgId, done.until);
}

const REACHED_GROUP = "apps-computing:";
/** To whoever manages the workspace's apps, once a day, and gone as the apps go on. */
async function tellReached(deps: ComputingDeps, orgId: string, until: Date | null) {
  if (!until) return void (await resolveNotifications(deps, orgId, { groupKeyPrefix: REACHED_GROUP }));
  const groupKey = `${REACHED_GROUP}${until.toISOString()}`;
  await notify(deps, {
    orgId,
    userIds: await untold(deps.db, orgId, groupKey, await adminsOf(deps, orgId, "manage_apps")),
    kind: "workspace_app_paused",
    groupKey,
    source: {},
    latest: { reason: "computing" },
  });
}

const NEAR_GROUP = "apps-computing-near:";
/** The apps the first notice names. */
const NAMED = 3;
/** To the same people once a day, also where the limit is raised and nearly used again. Gone once it isn't so any more. */
async function tellNear(deps: ComputingDeps, orgId: string, day: string, isNear: boolean) {
  const groupKey = `${NEAR_GROUP}${day}`;
  const people = isNear ? await adminsOf(deps, orgId, "manage_apps") : [];
  await resolveOthers(deps, orgId, "workspace_app_computing", NEAR_GROUP, [{ groupKey, people }]);
  if (people.length === 0) return;
  const told = await deps.db
    .select({ userId: notifications.userId })
    .from(notifications)
    .where(and(eq(notifications.orgId, orgId), eq(notifications.groupKey, groupKey)));
  const userIds = people.filter((id) => !told.some(({ userId }) => userId === id));
  if (userIds.length === 0) return;
  const most = await deps.db
    .select({ name: workspaceApps.name })
    .from(days)
    .innerJoin(workspaceApps, eq(workspaceApps.id, days.appId))
    .where(and(eq(days.orgId, orgId), eq(days.day, day), eq(days.measure, "cpu_ms")))
    .orderBy(desc(days.amount), workspaceApps.name)
    .limit(NAMED);
  await notify(deps, {
    orgId,
    userIds,
    kind: "workspace_app_computing",
    groupKey,
    source: {},
    latest: { percent: APP_COMPUTING_NEAR * 100, names: most.map(({ name }) => name) },
  });
}

/** Every minute: the workspaces whose day turned, and any that a server which ended left between a count and its limit. */
export async function sweepComputing(deps: ComputingDeps): Promise<void> {
  const day = dayOf(deps.now?.() ?? new Date());
  const { id, limitAppSecondsPerDay: limit } = organizations;
  const all = await Promise.all([
    deps.db.select({ id }).from(organizations).where(isNotNull(organizations.appsPausedUntil)),
    deps.db
      .select({ id })
      .from(days)
      .innerJoin(organizations, eq(id, days.orgId))
      .where(and(eq(days.day, day), eq(days.measure, "cpu_ms"), isNotNull(limit)))
      .groupBy(id)
      .having(sql`sum(${days.amount}) >= ${limit}::bigint * ${1000 * APP_COMPUTING_NEAR}::int`),
    deps.db
      .selectDistinct({ id: notifications.orgId })
      .from(notifications)
      .where(
        and(
          eq(notifications.kind, "workspace_app_computing"),
          like(notifications.groupKey, `${NEAR_GROUP}%`),
          ne(notifications.groupKey, `${NEAR_GROUP}${day}`),
          isNull(notifications.doneAt),
        ),
      ),
  ]);
  for (const orgId of new Set(all.flat().map(({ id }) => id))) await settleComputing(deps, orgId);
}
