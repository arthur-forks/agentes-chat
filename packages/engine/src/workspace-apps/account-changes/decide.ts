/** What a person decides on the changes of an account that its app's code never took: told again, or let go of. */
import { and, eq, isNotNull } from "@agenteschat/db";
import { tellOfHalted } from "../executions/halted";
import { auditManaged, onManagedApp } from "../managing";
import type { Asking } from "../requests";
import { feedChanges } from "./line";
import { type AppAccountChangeDeps, changes } from "./state";

export const ACCOUNT_CHANGE_ACTS = ["retry", "discard"] as const;
export type AccountChangeAct = (typeof ACCOUNT_CHANGE_ACTS)[number];

/** Decides on all that are Halted of one account, for whoever looks after the app. Answers how many there were. */
export async function decideAccountChanges(
  deps: AppAccountChangeDeps,
  asking: Asking,
  { account, act }: { account: string; act: AccountChangeAct },
): Promise<{ count: number }> {
  const now = deps.now?.() ?? new Date();
  const { app, count } = await onManagedApp(deps.db, asking, { adds: act === "retry" }, async (tx, app) => {
    const halted = and(eq(changes.appId, app.id), eq(changes.account, account), isNotNull(changes.haltedAt));
    const decided = await (act === "retry"
      ? tx
          .update(changes)
          .set({ attempts: 0, dueAt: now, error: null, haltedAt: null, remindedAt: null })
          .where(halted)
          .returning({ id: changes.id })
      : tx.delete(changes).where(halted).returning({ id: changes.id }));
    const count = decided.length;
    if (count > 0)
      await auditManaged(tx, asking, app, act === "retry" ? "account_changes_retried" : "account_changes_discarded", {
        account,
        count,
      });
    return { app, count };
  });
  if (count > 0) {
    await tellOfHalted(deps, app);
    await feedChanges(deps, app);
  }
  return { count };
}
