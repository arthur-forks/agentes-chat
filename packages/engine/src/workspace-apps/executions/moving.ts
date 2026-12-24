/** What becomes of the executions in flight as another Version goes live (ADR 0405 §8). */
import { and, type Executor, eq, inArray, isNotNull, isNull, ne, or, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import type { AppVersion } from "../versions";
import { executions, goesOn, lockStarts } from "./state";

/** By Durable function: whether its executions in flight move to the Version. One left out does what the Version declares. */
export type AppMoving = Record<string, boolean>;

/** The functions whose executions move to it. Of one it hasn't none can. */
const movingTo = ({ declaration }: Pick<AppVersion, "declaration">, chosen: AppMoving | null) =>
  Object.entries(declaration.durable).flatMap(([name, { moves }]) => ((chosen?.[name] ?? moves) ? [name] : []));

/**
 * Has them move with their next pass. The rest go on with the Version they are on, whatever they were to move to before,
 * and so does what is Halted, on which a person decides. The caller holds the app.
 */
export async function moveExecutions(tx: Transaction, version: AppVersion, chosen: AppMoving | null): Promise<void> {
  const names = movingTo(version, chosen);
  // After every start under way: the next one is on this Version.
  await lockStarts(tx, version.appId);
  await tx
    .update(executions)
    .set({
      movesToId: sql`case when ${inArray(executions.name, names)} then nullif(${version.id}::uuid, ${executions.versionId}) end`,
    })
    .where(
      and(
        eq(executions.appId, version.appId),
        or(inArray(executions.name, names), isNotNull(executions.movesToId)),
        goesOn,
      ),
    );
}

/** What one Durable function has in flight on other Versions, as whoever makes this one live reads it. */
export interface AppInFlight {
  name: string;
  /** Those that go on by themselves. */
  count: number;
  /** Those that wait for a person, and stay as they are whatever goes live. */
  halted: number;
  /** Whether they move unless somebody chooses. Null: they can't, for the Version has no such function. */
  moves: boolean | null;
}
export async function executionsElsewhere(
  db: Executor,
  app: AppRef,
  { id, declaration }: Pick<AppVersion, "id" | "declaration">,
): Promise<AppInFlight[]> {
  const rows = await db
    .select({
      name: executions.name,
      count: sql<number>`(count(*) filter (where ${executions.state} <> 'halted'))::int`,
      halted: sql<number>`(count(*) filter (where ${executions.state} = 'halted'))::int`,
    })
    .from(executions)
    .where(
      and(
        eq(executions.appId, app.id),
        eq(executions.orgId, app.orgId),
        isNull(executions.endedAt),
        ne(executions.state, "cancelled"),
        ne(executions.versionId, id),
      ),
    )
    .groupBy(executions.name)
    .orderBy(executions.name);
  return rows.map((row) => ({ ...row, moves: declaration.durable[row.name]?.moves ?? null }));
}
