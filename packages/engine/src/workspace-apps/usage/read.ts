/**
 * What apps used, read (ADR 0413 §3, §9): the one module that reads the counts, for an app's owner, for whoever manages a
 * workspace's apps and for the server's operator. Numbers and words of lists in the code, never content.
 */
import { and, type Database, desc, type Executor, eq, gte, lte, notInArray, schema, sql } from "@agenteschat/db";
import { ForbiddenError } from "../../errors";
import { can, requireActiveMembership } from "../../organizations";
import { type Asking, managedApp } from "../requests";
import { isThereSql } from "../seen";
import { type AppMeasure, dayAfter, dayOf } from "./store";
import { computedMs, countedApps } from "./sums";

const { organizations, workspaceApps, workspaceAppUsageDays: days } = schema;

/** The days a screen shows, today among them. */
export const APP_USAGE_SHOWN_DAYS = 30;

export interface AppCount {
  measure: AppMeasure;
  /** Which, where the measure has several: a way in, a reason. */
  word: string;
  today: number;
  /** Of all the days asked for, today among them. */
  total: number;
}
export interface AppUsage {
  /** Seconds of computing of each of the days, the oldest first and today last. */
  computing: { day: string; seconds: number }[];
  /** What isn't zero of the rest, and of the computing in milliseconds. */
  counts: AppCount[];
  /** What it kept as it was last read, within the hour. */
  bytes: { database: number; files: number; source: number };
}

export interface UsageSpan {
  orgId: string;
  /** Left out: all of the workspace's, the ones that are gone among them. */
  appId?: string;
  from: string;
  to: string;
}
const within = ({ orgId, appId, from, to }: UsageSpan) =>
  and(eq(days.orgId, orgId), appId ? eq(days.appId, appId) : undefined, gte(days.day, from), lte(days.day, to));

const secondsOf = (ms: number | string) => Math.round(Number(ms) / 100) / 10;

/** The last days up to `today`, with zeros where nothing was used. */
const shownDays = (today: string) =>
  Array.from({ length: APP_USAGE_SHOWN_DAYS }, (_, n) => dayAfter(today, n + 1 - APP_USAGE_SHOWN_DAYS));

async function computingByDay(db: Executor, span: UsageSpan, today: string) {
  const rows = await db
    .select({ day: days.day, ms: sql<string>`sum(${days.amount})` })
    .from(days)
    .where(and(within(span), eq(days.measure, "cpu_ms")))
    .groupBy(days.day);
  const byDay = new Map(rows.map(({ day, ms }) => [day, secondsOf(ms)]));
  return shownDays(today).map((day) => ({ day, seconds: byDay.get(day) ?? 0 }));
}

/** What isn't added up from day to day: what an app kept, and the most memory a process of it held. */
const NO_SUMS: readonly AppMeasure[] = ["bytes", "memory"];

/** Each count of a span added up, with what of it is of its last day. */
export async function countsOf(db: Executor, span: UsageSpan): Promise<AppCount[]> {
  const rows = await db
    .select({
      measure: days.measure,
      word: days.word,
      today: sql<string>`coalesce(sum(${days.amount}) filter (where ${days.day} = ${span.to}::date), 0)`,
      total: sql<string>`sum(${days.amount})`,
    })
    .from(days)
    .where(and(within(span), notInArray(days.measure, [...NO_SUMS])))
    .groupBy(days.measure, days.word)
    .orderBy(days.measure, desc(sql`sum(${days.amount})`), days.word);
  return rows.map(({ today, total, ...one }) => ({ ...one, today: Number(today), total: Number(total) }));
}

/** The most memory, in bytes, that one process of an app held in a span's days. Zero: none of it ran. */
export async function mostMemoryOf(db: Executor, span: UsageSpan): Promise<number> {
  const most = sql<number>`coalesce(max(${days.amount}), 0)`.mapWith(Number);
  const [found] = await db
    .select({ most })
    .from(days)
    .where(and(within(span), eq(days.measure, "memory")));
  return found?.most ?? 0;
}

/** An app's counts, for its owner and whoever manages the workspace's apps. */
export async function appUsage(db: Database, asking: Asking, now = new Date()): Promise<AppUsage> {
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const { id: appId, orgId } = await managedApp(db, asking, membership);
  const today = dayOf(now);
  const span = { orgId, appId, from: dayAfter(today, 1 - APP_USAGE_SHOWN_DAYS), to: today };
  const [computing, counts, kept] = await Promise.all([
    computingByDay(db, span, today),
    countsOf(db, span),
    db
      .selectDistinctOn([days.word], { word: days.word, bytes: days.amount })
      .from(days)
      .where(and(within(span), eq(days.measure, "bytes")))
      .orderBy(days.word, desc(days.day)),
  ]);
  const bytes = { database: 0, files: 0, source: 0 };
  for (const one of kept) if (one.word in bytes) bytes[one.word as keyof typeof bytes] = one.bytes;
  return { computing, counts, bytes };
}

export interface AppsUsage {
  /** Drafts and Paused ones among them, Archived ones not. */
  apps: { count: number; limit: number | null };
  computing: {
    /** Seconds used today, of `limit` where the workspace has one. */
    today: number;
    limit: number | null;
    /** Until when all of its apps are paused, for it is used up. */
    pausedUntil: Date | null;
    days: { day: string; seconds: number }[];
  };
  /** The apps that computed most today, the most first. */
  most: { id: string; handle: string; name: string; seconds: number }[];
}
const MOST_SHOWN = 5;

/** How many apps a workspace has and what they compute, with its limits, for whoever manages its apps. */
export async function workspaceAppsUsage(
  db: Database,
  { orgId, userId }: { orgId: string; userId: string },
  now = new Date(),
): Promise<AppsUsage> {
  const membership = await requireActiveMembership(db, userId, orgId);
  if (!can(membership, "manage_apps")) throw new ForbiddenError("Whoever manages the workspace's apps reads this");
  const today = dayOf(now);
  const span = { orgId, from: dayAfter(today, 1 - APP_USAGE_SHOWN_DAYS), to: today };
  const [[org], apps, ms, byDay, most] = await Promise.all([
    db
      .select({
        apps: organizations.limitApps,
        seconds: organizations.limitAppSecondsPerDay,
        until: organizations.appsPausedUntil,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId)),
    countedApps(db, orgId),
    computedMs(db, orgId, today),
    computingByDay(db, span, today),
    db
      .select({
        id: workspaceApps.id,
        handle: workspaceApps.handle,
        name: workspaceApps.name,
        ms: days.amount,
      })
      .from(days)
      .innerJoin(workspaceApps, eq(workspaceApps.id, days.appId))
      .where(and(eq(days.orgId, orgId), eq(days.day, today), eq(days.measure, "cpu_ms"), isThereSql))
      .orderBy(desc(days.amount), workspaceApps.name)
      .limit(MOST_SHOWN),
  ]);
  const until = org?.until && org.until > now ? org.until : null;
  return {
    apps: { count: apps, limit: org?.apps ?? null },
    computing: { today: secondsOf(ms), limit: org?.seconds ?? null, pausedUntil: until, days: byDay },
    most: most.map(({ ms, ...app }) => ({ ...app, seconds: secondsOf(ms) })),
  };
}
