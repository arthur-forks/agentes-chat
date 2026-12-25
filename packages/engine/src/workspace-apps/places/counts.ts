/** How often an app reads (ADR 0409 §14, ADR 0413): held to its limits, and counted by place and day, never what. */
import {
  APP_READ_DAYS_KEPT,
  APP_READS_A_DAY,
  APP_READS_A_MINUTE,
  type RateLimiter,
  retryInSeconds,
} from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, gte, lt, ne, rowsOf, schema, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";

const { workspaceAppReadDays: days } = schema;
/**
 * In the place of a Need, and the name of none: the reads through people's Lent views, which count toward the app's limits
 * and are shown to nobody here. What was read in a person's name is theirs alone to read (`views/reads.ts`).
 */
export const IN_A_NAME = "*";
const DAY_MS = 86_400_000;
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/** Counts one read before it is made, or refuses it. `need`: the place, or empty where it is of no one place. */
export async function countRead(
  { db, rateLimiter, now = () => new Date() }: { db: Database; rateLimiter: RateLimiter; now?: () => Date },
  app: AppRef,
  need: string,
): Promise<void> {
  const rule = { limit: APP_READS_A_MINUTE, windowMs: 60_000 };
  const { allowed, resetAt } = await rateLimiter.consume(`workspace-app-reads:${app.id}`, rule);
  if (!allowed) throw refusal("rate_limited", { retryable: true, seconds: retryInSeconds(resetAt) });
  const at = now();
  const day = dayOf(at);
  const [counted] = rowsOf(
    await db.execute(sql`insert into ${days} as d (org_id, app_id, need, day, reads)
      select ${app.orgId}::uuid, ${app.id}::uuid, ${need}, ${day}::date, 1
      where (select coalesce(sum(b.reads), 0) from ${days} b where b.app_id = ${app.id}::uuid and b.day = ${day}::date)
        < ${APP_READS_A_DAY}
      on conflict (app_id, day, need) do update set reads = d.reads + 1 returning 1`),
  );
  if (counted) return;
  const tomorrow = Date.parse(day) + DAY_MS;
  const seconds = Math.ceil((tomorrow - at.getTime()) / 1000);
  throw refusal("rate_limited", { retryable: true, seconds, what: "reads_a_day" });
}

export interface ReadsOfPlace {
  /** Empty: of no one place, as a search is. */
  need: string;
  /** Of the last fourteen days (UTC), today last. */
  days: number[];
}
export const READS_SHOWN_DAYS = APP_READ_DAYS_KEPT - 1;
export async function readsOf(db: Executor, app: Pick<AppRef, "id">, now = new Date()): Promise<ReadsOfPlace[]> {
  const first = Date.parse(dayOf(now)) - (READS_SHOWN_DAYS - 1) * DAY_MS;
  const rows = await db
    .select({ need: days.need, day: days.day, reads: days.reads })
    .from(days)
    .where(and(eq(days.appId, app.id), gte(days.day, dayOf(new Date(first))), ne(days.need, IN_A_NAME)));
  const byNeed = new Map<string, number[]>();
  for (const { need, day, reads } of rows) {
    const its = byNeed.get(need) ?? new Array<number>(READS_SHOWN_DAYS).fill(0);
    const at = (Date.parse(day) - first) / DAY_MS;
    if (at < READS_SHOWN_DAYS) its[at] = reads;
    byNeed.set(need, its);
  }
  return [...byNeed].map(([need, its]) => ({ need, days: its }));
}
export const forgetReads = (db: Database, now = new Date()) =>
  db.delete(days).where(lt(days.day, dayOf(new Date(now.getTime() - APP_READ_DAYS_KEPT * DAY_MS))));
