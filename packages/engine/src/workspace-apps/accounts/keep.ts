/** What becomes of App accounts while nobody uses them: a Vault item lost by a way that tells nobody, and a server that came back without its secret. */

import type { KeyWrapper } from "@agenteschat/adapters";
import { and, asc, type Database, eq, gt, inArray, isNull, or, schema } from "@agenteschat/db";
import { sweepAppSignIns } from "../sign-in/flow";
import { keptCertificate } from "./certificates";
import { readValue } from "./service";
import { breakAccount, mendAccount, settleCertificates, settlePointers } from "./state";

const { vaultItems, workspaceAppAccountFields: fields, workspaceAppAccounts: accounts } = schema;

/**
 * Every minute: the accounts whose Vault item whoever pointed at it may no longer use, for a role changed say, and those
 * whose certificate or sign-in is over.
 */
export async function sweepAppAccounts({ db }: { db: Database }): Promise<void> {
  await db.transaction((tx) => settlePointers(tx));
  await db.transaction((tx) => settleCertificates(tx));
  await sweepAppSignIns(db);
}

const AT_A_TIME = 500;

/**
 * As the server starts: whether what the accounts hold still opens, typed or an item's. A backup restored on a server with another `AGENTES_SECRET`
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
    const page = await db
      .select()
      .from(accounts)
      .where(and(gt(accounts.id, after), or(isNull(accounts.broken), eq(accounts.broken, "unreadable"))))
      .orderBy(asc(accounts.id))
      .limit(AT_A_TIME);
    const ids = page.map(({ id }) => id);
    const held = await db
      .select({ field: fields, item: vaultItems })
      .from(fields)
      .leftJoin(vaultItems, eq(vaultItems.id, fields.vaultItemId))
      .where(inArray(fields.accountId, ids));
    for (const account of page) {
      const its = held.filter(({ field }) => field.accountId === account.id);
      // An item that is gone, or holds nothing, is another reason (`settlePointers`).
      const there = its.filter(({ field, item }) => !field.vaultPart || item?.secretCiphertext);
      const values = await Promise.all(
        there.map(({ field, item }) =>
          field.certificate ? keptCertificate(keyWrappers, field) : readValue(keyWrappers, field, item),
        ),
      );
      const opens = !values.includes(null);
      if (opens === (account.broken === null)) continue;
      const app = { id: account.appId, orgId: account.orgId };
      await db.transaction(async (tx) => {
        if (opens) await mendAccount(tx, app, account);
        else await breakAccount(tx, app, account, "unreadable");
      });
    }
    const last = page.at(-1);
    if (!last || page.length < AT_A_TIME) return;
    after = last.id;
  }
}
