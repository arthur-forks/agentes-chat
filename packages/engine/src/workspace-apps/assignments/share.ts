/**
 * What an app may spend of an agent's month (ADR 0409 §12), as the Model Gateway asks before each call of a run that works on
 * an Assignment. The caller holds the row of the agent's month (`agent_budget_periods`), which every call that is reserved or
 * settled takes, so that two Assignments at once can't pass the share together.
 */
import { and, type Database, type Executor, eq, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { TtlCache } from "../../cache";
import { areAppsOn } from "../on";
import { assignments } from "./state";

const { budgetReservations, workspaceAppAgentShares, workspaceAppAgentSpends } = schema;

/** The Assignment a run works on. A run never comes to work on another one. */
const ofRuns = new TtlCache<string | null>(3_600_000);
export async function assignmentIdOf(db: Database, runId: string | null | undefined): Promise<string | null> {
  if (!runId || !areAppsOn()) return null;
  const known = ofRuns.get(runId);
  if (known !== undefined) return known;
  const [row] = await db.select({ id: assignments.id }).from(assignments).where(eq(assignments.runId, runId));
  ofRuns.set(runId, row?.id ?? null);
  return row?.id ?? null;
}

export interface ShareLeft {
  /** What it may cost still, with what other calls hold now taken off. */
  left: number;
  /** The same without that: there is room again once they are done. */
  room: number;
  spent: number;
  most: number;
}

/** The tighter of the app's share of the agent's month and the Assignment's own cap. */
export async function shareLeft(
  tx: Executor,
  assignmentId: string,
  { budget, period, now }: { budget: number; period: string; now: Date },
): Promise<ShareLeft> {
  const [row] = rowsOf<Record<"share" | "spent" | "held" | "own_held" | "own_spent" | "cap", string | null>>(
    await tx.execute(sql`
      select s.share, coalesce(m.spent_nano_usd, 0) as spent, a.spent_nano_usd as own_spent, a.cap_nano_usd as cap,
        coalesce(sum(r.amount_nano_usd), 0) as held,
        coalesce(sum(r.amount_nano_usd) filter (where r.assignment_id = a.id), 0) as own_held
      from ${assignments} a
      left join ${workspaceAppAgentShares} s on s.app_id = a.app_id and s.agent_id = a.agent_id and s.is_on
      left join ${workspaceAppAgentSpends} m
        on m.app_id = a.app_id and m.agent_id = a.agent_id and m.period_start = ${period}::date
      left join lateral (
        select b.amount_nano_usd, b.assignment_id from ${budgetReservations} b
        join ${assignments} o on o.id = b.assignment_id and o.app_id = a.app_id
        where b.agent_id = a.agent_id and b.period_start = ${period}::date
          and b.expires_at >= ${now.toISOString()}::timestamptz
      ) r on true
      where a.id = ${assignmentId}::uuid group by s.share, m.spent_nano_usd, a.id`),
  );
  const [spent, held, ownSpent, ownHeld] = [row?.spent, row?.held, row?.own_spent, row?.own_held].map(Number);
  // Switched off since, it may cost nothing more.
  const most = Math.floor((budget * Number(row?.share ?? 0)) / 100);
  const ofShare = { spent: spent as number, held: held as number, most };
  const ofOwn = { spent: ownSpent as number, held: ownHeld as number, most: row?.cap ? Number(row.cap) : null };
  const leftOf = (one: { spent: number; held: number; most: number }): ShareLeft => ({
    left: one.most - one.spent - one.held,
    room: one.most - one.spent,
    spent: one.spent,
    most: one.most,
  });
  const share = leftOf(ofShare);
  if (ofOwn.most === null) return share;
  const own = leftOf({ ...ofOwn, most: ofOwn.most });
  return own.left < share.left ? own : share;
}

/** Counts what a call cost, as one of a statement's `with` (`settleCall`). */
export const spendWith = (assignmentId: string, period: string, cost: number): SQL => sql`, app_month as (
    insert into ${workspaceAppAgentSpends} (app_id, agent_id, org_id, period_start, spent_nano_usd)
    select a.app_id, a.agent_id, a.org_id, ${period}::date, ${cost}::bigint from ${assignments} a
      where a.id = ${assignmentId}::uuid and a.agent_id is not null
    on conflict (app_id, agent_id, period_start) do update
      set spent_nano_usd = ${workspaceAppAgentSpends}.spent_nano_usd + excluded.spent_nano_usd
  ), app_work as (
    update ${assignments} set spent_nano_usd = spent_nano_usd + ${cost}::bigint where id = ${assignmentId}::uuid
  )`;
/** The same by itself, in a transaction that settles one. */
export const addSpend = (tx: Executor, assignmentId: string, period: string, cost: number) =>
  tx.execute(sql`with one as (select 1)${spendWith(assignmentId, period, cost)} select 1`);

/** What each of these apps spent of the agent's month. */
export const spentOf = (db: Executor, orgId: string, agentId: string, period: string) =>
  db
    .select({ appId: workspaceAppAgentSpends.appId, spent: workspaceAppAgentSpends.spentNanoUsd })
    .from(workspaceAppAgentSpends)
    .where(
      and(
        eq(workspaceAppAgentSpends.orgId, orgId),
        eq(workspaceAppAgentSpends.agentId, agentId),
        eq(workspaceAppAgentSpends.periodStart, period),
      ),
    );
