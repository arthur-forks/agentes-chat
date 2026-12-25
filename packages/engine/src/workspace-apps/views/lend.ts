/**
 * A person lends an app what they see (ADR 0409 §7, §8), at a level and from a day of their choosing, lends it otherwise
 * and takes it back. Whether an app may use one now is asked anew at each read (`places/view.ts`).
 */
import { APP_VIEWS } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { ConflictError, NotFoundError } from "../../errors";
import { holdAppsOf } from "../account-changes/state";
import { type AccountAsking, reading } from "../accounts/connect";
import { answeredOf, levelWord, noteLent, VIEW } from "../accounts/own";
import { enqueueAppChanged } from "../database/changes";
import type { AppRef } from "../database/records";
import { losePlaces, lostView } from "../messages/state";
import { appArchived, type ReachDeps, reachChanged, versionToAsk } from "../requests";
import { appLevelSql, isThereSql } from "../seen";
import { appRefusal } from "../standing";
import { declaredView, isViewApproved } from "./approved";

const { workspaceAppViews: views, workspaceApps } = schema;

/** How a person lends what they see. */
export interface ViewLends {
  /** Also while they are away, and not only while they use the app. */
  away: boolean;
  /** What was there before too, and not only what comes from now on. */
  history: boolean;
}
/** A person's view of the workspace, as one app has it. */
export interface AppViewState {
  /** What the app says it is for. Null: it can't be lent now, for the live Version asks for none or nobody approved it. */
  label: string | null;
  lent: (ViewLends & { readsFrom: Date; lentAt: Date }) | null;
  /** When they took it back, while they lend none. */
  takenBackAt: Date | null;
}

export async function appView(db: Database, asking: AccountAsking): Promise<AppViewState> {
  const { app, level } = await reading(db, asking);
  const [version, isApproved, [row], answered] = await Promise.all([
    versionToAsk(db, app),
    isViewApproved(db, app.id),
    db
      .select()
      .from(views)
      .where(and(eq(views.appId, app.id), eq(views.userId, asking.userId))),
    answeredOf(db, app.id, asking.userId),
  ]);
  const asks = version && isApproved && level !== null && !app.archivedAt ? declaredView(version.declaration) : null;
  return {
    label: asks?.label ?? null,
    lent: row
      ? { away: row.away, history: row.withHistory, readsFrom: row.readsFrom, lentAt: row.lentAt }
      : null,
    takenBackAt: (!row && answered.get(VIEW)?.takenBackAt) || null,
  };
}

const noView = () =>
  new ConflictError("The app asks for no such thing now: open it again", "workspace_app.view_not_asked");

/** A person lends their view, or lends it otherwise. Under a hold it may be lent for less, and nothing more. */
export async function lendView(deps: ReachDeps, asking: AccountAsking, lends: ViewLends): Promise<void> {
  const { orgId, userId } = asking;
  const appId = await deps.db.transaction(async (tx) => {
    const { app, level } = await reading(tx, asking);
    // Two who lend it at once wait for each other: an app holds so many and no more.
    await tx.select({ id: workspaceApps.id }).from(workspaceApps).where(eq(workspaceApps.id, app.id)).for("update");
    const version = await versionToAsk(tx, app);
    if (level === null || !version || !declaredView(version.declaration) || !(await isViewApproved(tx, app.id)))
      throw noView();
    if (app.archivedAt) throw appArchived();
    const [row] = await tx
      .select()
      .from(views)
      .where(and(eq(views.appId, app.id), eq(views.userId, userId)))
      .for("update");
    const adds = !row || (lends.away && !row.away) || (lends.history && !row.withHistory);
    const refusal = adds ? await appRefusal(tx, app) : null;
    if (refusal) throw refusal;
    if (!row && (await tx.$count(views, eq(views.appId, app.id))) >= APP_VIEWS)
      throw new ConflictError(
        `The app reads in the name of ${APP_VIEWS} people, as many as it may`,
        "workspace_app.views_full",
        { max: APP_VIEWS },
      );
    if (!row) {
      await tx
        .insert(views)
        .values({ orgId, appId: app.id, userId, away: lends.away, withHistory: lends.history });
      await auditView(tx, app, userId, "lent", saidOf(lends));
    } else if (row.away !== lends.away || row.withHistory !== lends.history) {
      await tx
        .update(views)
        .set({
          away: lends.away,
          withHistory: lends.history,
          // Without its history any more, what was there until today is out of reach again.
          ...(row.withHistory && !lends.history ? { readsFrom: sql`now()` as unknown as Date } : {}),
        })
        .where(eq(views.id, row.id));
      const from = saidOf({ away: row.away, history: row.withHistory });
      await auditView(tx, app, userId, "level_changed", { ...saidOf(lends), from });
    }
    await noteLent(tx, app, userId, VIEW, null);
    await enqueueAppChanged(tx, app, { state: true });
    return app.id;
  });
  await reachChanged(deps, orgId, appId);
}

/** A person takes their view back: the app reads nothing more in their name from now on. */
export async function takeBackView(deps: ReachDeps, asking: AccountAsking): Promise<void> {
  const { orgId, userId } = asking;
  const appId = await deps.db.transaction(async (tx) => {
    const { app } = await reading(tx, asking);
    const its = and(eq(views.appId, app.id), eq(views.userId, userId));
    if ((await dropViews(tx, its, userId)) === 0)
      throw new NotFoundError("You lend this app nothing of the workspace", "workspace_app.no_view");
    await noteLent(tx, app, userId, VIEW, new Date());
    return app.id;
  });
  await reachChanged(deps, orgId, appId);
}

/* The audit log (ADR 0414 §12): the app and the level, never what was read. */

const saidOf = ({ away, history }: ViewLends) => ({ level: levelWord(away), history });
const auditView = (
  tx: Executor,
  app: Pick<typeof workspaceApps.$inferSelect, "id" | "orgId" | "name" | "handle">,
  by: string | null,
  what: "lent" | "level_changed" | "taken_back",
  details: Record<string, unknown>,
) =>
  recordAudit(tx, {
    orgId: app.orgId,
    actor: by ? { type: "person", id: by } : { type: "system", id: null },
    action: `workspace_app.own_view_${what}`,
    target: { type: "workspace_app", id: app.id },
    details: { app: app.name, handle: app.handle, ...details },
  });

/* Ending. */

/**
 * Ends the views `which` picks, and has each app's code told whose they were. `why`: beside the person's own word, that
 * they left, that the app closed to them, or that it may ask nobody any more. Of how many.
 */
export async function dropViews(
  tx: Executor,
  which: SQL | undefined,
  by: string | null,
  why?: "left" | "closed" | "reach",
): Promise<number> {
  const from = await tx.selectDistinct({ appId: views.appId }).from(views).where(which);
  await holdAppsOf(
    tx,
    from.map(({ appId }) => appId),
  );
  const gone = await tx.delete(views).where(which).returning();
  if (gone.length === 0) return 0;
  const apps = await tx
    .select()
    .from(workspaceApps)
    .where(inArray(workspaceApps.id, [...new Set(gone.map(({ appId }) => appId))]))
    .orderBy(workspaceApps.id);
  for (const app of apps) {
    const its = gone.filter(({ appId }) => appId === app.id);
    for (const { userId, away, withHistory } of its)
      await auditView(tx, app, by, "taken_back", {
        ...saidOf({ away, history: withHistory }),
        ...(userId === by ? {} : { person: userId }),
        ...(why ? { why } : {}),
      });
    await losePlaces(
      tx,
      app,
      its.map(({ userId }) => lostView(userId)),
    );
    await enqueueAppChanged(tx, app, { state: true });
  }
  return gone.length;
}

/** A person leaves the workspace: no app reads in their name any more (ADR 0401 §9). Before their membership ends. */
export const dropViewsOfMember = (tx: Executor, orgId: string, userId: string, by: string | null) =>
  dropViews(tx, and(eq(views.orgId, orgId), eq(views.userId, userId)), by, "left");

/** Whom an app isn't open to any more lends it nothing: before what they answered is forgotten (`settleOwn`). */
export async function settleViews(db: Database, { id }: AppRef): Promise<void> {
  const isClosed = sql`exists (select 1 from workspace_apps where workspace_apps.id = ${id} and ${isThereSql}
    and (${appLevelSql(sql`workspace_app_views.user_id`)}) is null)`;
  await db.transaction((tx) => dropViews(tx, and(eq(views.appId, id), isClosed), null, "closed"));
}
