/**
 * What apps used of the App sandbox itself: its processes' computing, their starts and their kills (ADR 0413 §3). It hands
 * them over in numbered batches, and each is added here in the transaction that writes down its number. So however many
 * servers ask, and wherever one of them ends, each second is counted once. An App sandbox that ends takes what no server
 * had asked for: the last seconds. The day of a second is the one it is read in.
 */
import { APP_KILL_REASONS, type AppSandbox, type UsedBatch, type UsedKept } from "@agenteschat/adapters";
import { type Database, schema, sql } from "@agenteschat/db";
import { type AppUse, addUse, dayOf } from "./store";

const { appSandboxBatches: batches } = schema;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/** It runs what apps wrote, so what it says is weighed: a row that is none can't hold up the others. */
function usesOf({ apps }: UsedBatch, day: string): AppUse[] {
  return apps.flatMap(({ appId, orgId, cpuMs, starts, kills, memoryBytes }) => {
    if (!UUID.test(appId) || !UUID.test(orgId)) return [];
    const one = { orgId, appId, day };
    return [
      { ...one, measure: "cpu_ms" as const, amount: cpuMs },
      { ...one, measure: "starts" as const, amount: starts },
      { ...one, measure: "memory" as const, amount: memoryBytes },
      ...APP_KILL_REASONS.map((word) => ({ ...one, measure: "kills" as const, word, amount: kills[word] ?? 0 })),
    ];
  });
}

/** Adds a batch, once whoever brings it and however often. The workspaces whose apps computed, where this added it. */
async function keep(db: Database, batch: UsedBatch, now: Date): Promise<string[]> {
  const uses = usesOf(batch, dayOf(now));
  return db.transaction(async (tx) => {
    const [isNew] = await tx
      .insert(batches)
      .values({ boot: batch.boot, batch: batch.batch, keptAt: now })
      .onConflictDoUpdate({
        target: batches.boot,
        set: { batch: sql`excluded.batch`, keptAt: now },
        setWhere: sql`${batches.batch} < excluded.batch`,
      })
      .returning({ boot: batches.boot });
    if (!isNew) return [];
    await addUse(tx, uses);
    return [
      ...new Set(uses.flatMap(({ measure, amount, orgId }) => (measure === "cpu_ms" && amount > 0 ? orgId : []))),
    ];
  });
}

/** Asks one App sandbox what was used since it last did, and gives the workspaces whose apps computed. */
export function createUsedReader({
  db,
  appSandbox,
  now = () => new Date(),
}: {
  db: Database;
  appSandbox: Pick<AppSandbox, "used">;
  now?: () => Date;
}): () => Promise<string[]> {
  /** As far as this server knows: another one's is as good, for the App sandbox takes either. */
  let kept: UsedKept | null = null;
  return async () => {
    const batch = await appSandbox.used(kept);
    if (!batch || batch.apps.length === 0) return [];
    const orgIds = await keep(db, batch, now());
    kept = { boot: batch.boot, batch: batch.batch };
    return orgIds;
  };
}
