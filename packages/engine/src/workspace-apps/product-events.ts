/**
 * What product analytics hears of Workspace apps (ADR 0414 §13, ADR 0274): ids, counts and choices, and never a name, a
 * host or anything an app's code or a person wrote. Queued within the change it tells of, and nothing without a collector.
 */
import { and, type Database, type Executor, eq, isNotNull, lt, ne, schema, sql } from "@agenteschat/db";
import { productEvent, productEventsOn, seenBefore } from "../product-events";
import type { AppRef } from "./database/records";
import { isDraftSql } from "./seen";
import { dayOf } from "./usage/store";

const { auditLog, workspaceApps, workspaceAppUsageDays: usageDays } = schema;

const none = (rows: unknown[]) => rows.length === 0;

/** By the audit log, whose entries outlive their app. */
const isFirstApp = (app: AppRef) => async (db: Executor) =>
  none(
    await db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, app.orgId), isNotNull(auditLog.appId), ne(auditLog.appId, app.id)))
      .limit(1),
  );
const isFirstShared = (app: AppRef) => async (db: Executor) =>
  none(
    await db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.orgId, app.orgId),
          isNotNull(auditLog.appId),
          eq(auditLog.action, "workspace_app.reach_approved"),
          sql`${auditLog.details}->>'kind' = 'audience'`,
          // Not what this very change wrote.
          sql`${auditLog.createdAt} < now()`,
        ),
      )
      .limit(1),
  );
/**
 * No day before this one counts a call from a page. A page that asks its app nothing leaves no such count: in a workspace
 * with only those it is said again once the first is forgotten (`DEDUPE_KEPT_DAYS`).
 */
const isFirstUsed = (app: AppRef, day: string) => async (db: Executor) =>
  none(
    await db
      .select({ day: usageDays.day })
      .from(usageDays)
      .where(
        and(
          eq(usageDays.orgId, app.orgId),
          lt(usageDays.day, day),
          eq(usageDays.measure, "calls"),
          eq(usageDays.word, "page"),
        ),
      )
      .limit(1),
  );

export const trackCreated = (tx: Executor, app: AppRef, userId: string, from: "agent" | "package") =>
  productEvent(tx, {
    orgId: app.orgId,
    userId,
    event: "app_created",
    props: { app: app.id, from },
    first: { event: "first_app_created", is: isFirstApp(app) },
  });

export const trackLive = (tx: Executor, app: AppRef, by: string | null, isFirst: boolean) =>
  productEvent(tx, { orgId: app.orgId, userId: by, event: "app_live", props: { app: app.id, first: isFirst } });

export const trackReachApproved = (tx: Executor, app: AppRef, by: string, kind: string) =>
  productEvent(tx, { orgId: app.orgId, userId: by, event: "app_reach_approved", props: { app: app.id, kind } });

export const trackArchived = (tx: Executor, app: AppRef, by: string) =>
  productEvent(tx, { orgId: app.orgId, userId: by, event: "app_archived", props: { app: app.id } });

export const trackDeleted = (tx: Executor, app: AppRef, by: string) =>
  productEvent(tx, { orgId: app.orgId, userId: by, event: "app_deleted", props: { app: app.id } });

/** Before the app is opened to somebody: whether that is what ends its being a Draft. Read only for the event. */
export async function endsDraft(tx: Executor, app: AppRef): Promise<boolean> {
  if (!productEventsOn()) return false;
  const [found] = await tx.select({ draft: isDraftSql }).from(workspaceApps).where(eq(workspaceApps.id, app.id));
  return found?.draft === true;
}
export const trackShared = (tx: Executor, app: AppRef, by: string) =>
  productEvent(tx, {
    orgId: app.orgId,
    userId: by,
    event: "app_shared",
    props: { app: app.id },
    first: { event: "first_app_shared", is: isFirstShared(app) },
  });

const usedSeen = new Set<string>();
/** Forgets who opened what (a test starts afresh). */
export const forgetAppsUsed = () => usedSeen.clear();

/**
 * A person was given an app's page: once for them, the app and the day (UTC), whichever screen came first. Whoever opens
 * the page waits for none of it, and all but the day's first opening on a server ask the database nothing.
 */
export function trackAppUsed(
  db: Database,
  app: AppRef,
  userId: string,
  surface: "web" | "phone",
  now = new Date(),
): void {
  const day = dayOf(now);
  const once = `${app.id}:${userId}:${day}`;
  if (!productEventsOn() || seenBefore(usedSeen, once)) return;
  void productEvent(db, {
    orgId: app.orgId,
    userId,
    event: "app_used",
    props: { app: app.id, surface },
    once,
    first: { event: "first_app_used", is: isFirstUsed(app, day) },
  });
}
