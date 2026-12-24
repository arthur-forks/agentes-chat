/** What becomes of App accounts while nobody uses them: a Vault item lost by a way that tells nobody, and a server that came back without its secret. */

import type { KeyWrapper } from "@agenteschat/adapters";
import { and, type Database, eq, gt, isNotNull, isNull, or, schema } from "@agenteschat/db";
import { openField } from "./service";
import { breakAccount, mendAccount, settlePointers } from "./state";

const { workspaceAppAccountFields: fields, workspaceAppAccounts: accounts } = schema;

/** Every minute: the accounts whose Vault item whoever pointed at it may no longer use, for a role changed say. */
export const sweepAppAccounts = ({ db }: { db: Database }): Promise<void> => db.transaction((tx) => settlePointers(tx));

const AT_A_TIME = 500;

/**
 * As the server starts: whether what people typed still opens. A backup restored on a server with another `AGENTES_SECRET`
 * has values nothing opens, and whoever connected them hears it now and not once the app is needed. The right secret put
 * back mends them.
 */
export async function checkAppAccounts({
  db,
  keyWrappers,
}: {
  db: Database;
  keyWrappers: KeyWrapper[];
}): Promise<void> {
  for (let after = "00000000-0000-0000-0000-000000000000"; ; ) {
    // Every value of an account was sealed on one server: one of them tells of all.
    const page = await db
      .selectDistinctOn([fields.accountId], { account: accounts, field: fields })
      .from(fields)
      .innerJoin(accounts, eq(accounts.id, fields.accountId))
      .where(
        and(
          gt(fields.accountId, after),
          isNotNull(fields.secretCiphertext),
          or(isNull(accounts.broken), eq(accounts.broken, "unreadable")),
        ),
      )
      .orderBy(fields.accountId, fields.field)
      .limit(AT_A_TIME);
    for (const { account, field } of page) {
      const opens = (await openField(keyWrappers, field)) !== null;
      if (opens === (account.broken === null)) continue;
      const app = { id: account.appId, orgId: account.orgId };
      await db.transaction(async (tx) => {
        if (opens) await mendAccount(tx, app, account);
        else await breakAccount(tx, app, account, "unreadable");
      });
    }
    const last = page.at(-1);
    if (!last || page.length < AT_A_TIME) return;
    after = last.account.id;
  }
}
