/**
 * What an app is told of its accounts on a real PostgreSQL (ADR 0408 §7), where only a lock decides: two servers that hand
 * out the same changes, and an account that breaks while a person disconnects it. Run by `scripts/app-database-test.sh`;
 * skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { createDatabase, type DatabaseHandle, eq, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import {
  ACCOUNT_CHANGE_JOB,
  appAccess,
  createAppAccountChanges,
  decideReachRequest,
  disconnectAppAccount,
  processOutbox,
  setAppsOn,
  submitAppVersion,
} from "../../src/index";
import { breakAccount, mendAccount } from "../../src/workspace-apps/accounts/state";
import { carry } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "told_apps";
const { workspaceAppAccounts: accounts, workspaceAppAccountChanges: changes, workspaceApps } = schema;

const TOLD = {
  "migrations/0001_told.sql":
    "create table told (id bigint generated always as identity primary key, key text not null, state text not null);",
  "index.ts": `import { account, defineApp, held } from "@agenteschat/app";
export default defineApp({ name: "Told", description: "Hears", language: "en", tools: {}, accounts: {
  phone: account({ scope: "app", many: true, hosts: ["phones.example.com"], auth: held(), reconnectAt: "/",
    onChange: async (ctx, { key, state }) => { await ctx.sql.exec("insert into told (key, state) values ($1, $2)", key, state); } }),
} });
`,
};

type Server = Awaited<ReturnType<typeof carry>> & { its: ReturnType<typeof createAppAccountChanges> };
let admin: DatabaseHandle;
let handles: DatabaseHandle[] = [];
const servers: Server[] = [];
let app: { id: string; orgId: string };
let userId: string;
const db = (on = 0) => (handles[on] as DatabaseHandle).db;

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handles = [1, 2].map(() => createDatabase({ url: at.href, poolMax: 12 }));
  await handles[0]?.migrate();
  const [org] = await db().insert(schema.organizations).values({ name: "Acme" }).returning();
  const orgId = org?.id as string;
  userId = crypto.randomUUID();
  await db().insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await db().insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  for (const handle of handles) {
    const carried = await carry(handle, at.href);
    const its = createAppAccountChanges({
      ...{ db: handle.db, blobs: carried.blobs, appSandbox: carried.sandbox, appDatabases: carried.databases },
      executions: carried.executions.deps,
    } as unknown as Parameters<typeof createAppAccountChanges>[0]);
    servers.push({ ...carried, its });
  }
  const [made] = await db()
    .insert(workspaceApps)
    .values({ orgId, handle: "told", name: "Told", ownerUserId: userId })
    .returning({ id: workspaceApps.id, orgId: workspaceApps.orgId });
  app = made as typeof app;
  const [{ blobs, databases, sandbox }] = servers as [Server];
  const deps = {
    ...{ db: db(), blobs, appDatabases: databases, appSandbox: sandbox },
    rateLimiter: createMemoryRateLimiter(),
  };
  const first = { base: null, files: source(TOLD), message: "First", by: { userId } };
  const kept = await submitAppVersion(deps, { orgId, appId: app.id, ...first });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  const asking = { orgId, userId, app: app.id };
  const { request } = await appAccess(db(), asking);
  if (!request) throw new Error("nothing is asked");
  await decideReachRequest(deps, { ...asking, request: request.id }, request.pieces);
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  for (const server of servers) await server.close();
  for (const handle of handles) await handle.close();
  await admin?.close();
});

/** One the app holds, as its code left it. */
async function connected(key: string) {
  const revision = crypto.randomUUID();
  const its = { orgId: app.orgId, appId: app.id, account: "phone", key, revision, connectedByUserId: userId };
  const [row] = await db().insert(accounts).values(its).returning();
  return row as { id: string; revision: string };
}
const disconnect = (key: string) =>
  disconnectAppAccount({ db: db() }, { orgId: app.orgId, userId, app: app.id }, "phone", key);

describe.skipIf(!SERVER)("what becomes of an app's accounts", () => {
  test("is told once each and in the order of its key, whichever of two servers hands it out", async () => {
    const keys = Array.from({ length: 12 }, (_, i) => `phone-${i}`);
    for (const key of keys) {
      const row = await connected(key);
      await breakAccount(db(), app, row, "app");
      await mendAccount(db(), app, row);
      await disconnect(key);
    }
    const isDone = async () => (await db().$count(changes)) === 0;
    await Promise.all(
      servers.map(async ({ its }, i) => {
        const handlers = { [ACCOUNT_CHANGE_JOB]: its.run };
        const until = Date.now() + 60_000;
        while (!(await isDone()) && Date.now() < until) {
          await its.tick();
          await processOutbox(db(i), handlers, { workerId: `server-${i}`, batchSize: 5 });
        }
      }),
    );
    const [answer] = JSON.parse(
      await (servers[0] as Server).databases.run(
        app,
        [{ text: "select key, state from told order by id", values: [] }],
        { readOnly: true },
      ),
    ) as { rows: [string, string][] }[];
    const told = answer?.rows ?? [];
    expect(told).toHaveLength(keys.length * 3);
    for (const key of keys)
      expect(told.filter(([of]) => of === key).map(([, state]) => state)).toEqual([
        "needs_reconnect",
        "connected",
        "removed",
      ]);
  }, 90_000);

  test("one that breaks as a person disconnects it waits for them, and neither fails", async () => {
    const row = await connected("busy");
    const breaking = Promise.withResolvers<boolean>();
    await db().transaction(async (tx) => {
      // As whoever disconnects one does: the app first, then the account.
      await tx.select().from(workspaceApps).where(eq(workspaceApps.id, app.id)).for("update");
      db(1)
        .transaction((other) => breakAccount(other, app, row, "app"))
        .then(breaking.resolve, breaking.reject);
      await Bun.sleep(300);
      await tx.delete(accounts).where(eq(accounts.id, row.id));
    });
    expect(await breaking.promise).toBe(false);
  });
});
