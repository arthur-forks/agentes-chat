/** Where what apps use is added up: a row for each app, UTC day and count (ADR 0413 §3). */
import { APP_SANDBOX_BATCH_DAYS, APP_USAGE_DAYS_KEPT } from "@agenteschat/adapters";
import { and, type Database, type Executor, inArray, isNotNull, lt, schema, sql } from "@agenteschat/db";
import { enqueue } from "../../outbox";
import { feedLimitMet } from "../operator-feed";
import { isLimitWord } from "./words";

const { appSandboxBatches, organizations, workspaceApps, workspaceAppUsageDays: days } = schema;

export type AppMeasure = schema.WorkspaceAppMeasure;
export interface AppUse {
  orgId: string;
  appId: string;
  /** The UTC day it is of. */
  day: string;
  measure: AppMeasure;
  word?: string;
  amount: number;
}

export const DAY_MS = 86_400_000;
export const dayOf = (at: Date): string => at.toISOString().slice(0, 10);
export const dayAfter = (day: string, days = 1): string => dayOf(new Date(Date.parse(day) + days * DAY_MS));

/** An app met a limit for the first time in a day: `told.ts` tells whoever looks after it. */
export const APP_LIMIT_JOB = "workspace_app.limit_met";

const ROWS_AT_ONCE = 1000;
const nameOf = (use: AppUse) => [use.appId, use.day, use.measure, use.word ?? "", use.orgId].join(" ");

/**
 * What a test uses is its app's use (ADR 0412 §5), and what a test is refused is nobody's: whoever tries it reads that, and
 * the app's owner is told of the limits that the app itself meets.
 */
async function ofTheirApps(tx: Executor, byName: Map<string, AppUse>): Promise<void> {
  const ids = [...new Set([...byName.values()].map(({ appId }) => appId))];
  if (ids.length === 0) return;
  const tests = await tx
    .select({ id: workspaceApps.id, of: workspaceApps.testOf })
    .from(workspaceApps)
    .where(and(isNotNull(workspaceApps.testOf), inArray(workspaceApps.id, ids)));
  for (const { id, of } of tests)
    for (const [name, use] of [...byName]) {
      if (use.appId !== id || !of) continue;
      byName.delete(name);
      if (use.measure === "refusals") continue;
      const its = { ...use, appId: of };
      const has = byName.get(nameOf(its))?.amount ?? 0;
      byName.set(nameOf(its), { ...its, amount: summed(use.measure, has, use.amount) });
    }
}
/** Of `memory` a day keeps the most, not the sum. */
const summed = (measure: AppMeasure, a: number, b: number) => (measure === "memory" ? Math.max(a, b) : a + b);

/**
 * Adds uses to their days, in whichever transaction they are part of. Of an app that is gone too, for its workspace's day
 * still holds them, but of no workspace that is. In one order whoever adds, so that two who do never wait for each other.
 */
export async function addUse(tx: Executor, uses: readonly AppUse[]): Promise<void> {
  const byName = new Map<string, AppUse>();
  for (const use of uses) {
    if (!(use.amount > 0) || !Number.isSafeInteger(use.amount)) continue;
    const name = nameOf(use);
    const before = byName.get(name)?.amount ?? 0;
    byName.set(name, { ...use, amount: summed(use.measure, before, use.amount) });
  }
  await ofTheirApps(tx, byName);
  if (byName.size === 0) return;
  const its = [...new Set([...byName.values()].map(({ orgId }) => orgId))].sort();
  const orgs = await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(inArray(organizations.id, its))
    .orderBy(organizations.id)
    .for("key share");
  const there = new Set(orgs.map(({ id }) => id));
  const rows = [...byName].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([, use]) => (there.has(use.orgId) ? use : []));
  for (let i = 0; i < rows.length; i += ROWS_AT_ONCE) {
    const kept = await tx
      .insert(days)
      .values(rows.slice(i, i + ROWS_AT_ONCE))
      .onConflictDoUpdate({
        target: [days.appId, days.day, days.measure, days.word],
        set: {
          amount: sql`case when ${days.measure} = 'memory' then greatest(${days.amount}, excluded.amount)
            else ${days.amount} + excluded.amount end`,
        },
      })
      .returning({
        ...{ orgId: days.orgId, appId: days.appId, day: days.day, measure: days.measure, word: days.word },
        isFirst: sql<boolean>`xmax = 0`,
      });
    for (const { orgId, appId, day, measure, word, isFirst } of kept)
      if (isFirst && measure === "refusals" && isLimitWord(word)) {
        await feedLimitMet(tx, { id: appId, orgId }, word);
        await enqueue(tx, {
          orgId,
          kind: APP_LIMIT_JOB,
          payload: { appId, word, day },
          dedupeKey: `${APP_LIMIT_JOB}:${appId}:${word}:${day}`,
        });
      }
  }
}

/** Every hour: what each app keeps now, as its day's. The day's last look is the one that stays. */
export async function readAppBytes(db: Database, now = new Date()): Promise<void> {
  const day = dayOf(now);
  await db.execute(sql`
    insert into workspace_app_usage_days as d (org_id, app_id, day, measure, word, amount)
    select kept.org_id, kept.app_id, ${day}::date, 'bytes', kept.word, kept.amount
    -- With what the app's tests keep.
    from (select each.org_id, coalesce(a.test_of, each.app_id) as app_id, each.word, sum(each.amount)::bigint as amount
    from (
      select org_id, app_id, 'database' as word, bytes::bigint as amount from workspace_app_databases
      union all
      select org_id, app_id, 'files', platform_bytes + own_bytes from workspace_app_stored_totals
      union all
      select org_id, app_id, 'source', sum(size)::bigint from workspace_app_files group by org_id, app_id
    ) each left join workspace_apps a on a.id = each.app_id group by 1, 2, 3) kept
    where kept.amount > 0 or exists (
      select 1 from workspace_app_usage_days was where was.app_id = kept.app_id and was.day = ${day}::date
        and was.measure = 'bytes' and was.word = kept.word)
    order by kept.app_id, kept.word
    on conflict (app_id, day, measure, word) do update set amount = excluded.amount`);
}

/** Every hour: days older than what is kept, and the batches of App sandboxes that ended long ago. */
export async function forgetAppUsage(db: Database, now = new Date()): Promise<void> {
  await db.delete(days).where(lt(days.day, dayAfter(dayOf(now), -APP_USAGE_DAYS_KEPT)));
  const before = new Date(now.getTime() - APP_SANDBOX_BATCH_DAYS * DAY_MS);
  await db.delete(appSandboxBatches).where(lt(appSandboxBatches.keptAt, before));
}
