/**
 * A collection of App accounts filled by people on a real PostgreSQL (ADR 0408 §7), where only a lock decides who was
 * first: two who connect the same key at once, and a file gone through while another person adds by hand. Run by
 * `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMemoryPubSub, createMemoryRateLimiter } from "@agenteschat/adapters";
import { and, createDatabase, type DatabaseHandle, eq, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import {
  type AppAccountDeps,
  appAccess,
  beginSeveral,
  connectAppAccount,
  createAppAccounts,
  createLocalKeyWrapper,
  decideReachRequest,
  listAccountKeys,
  listAppAccounts,
  type SeveralLine,
  setAppsOn,
  submitAppVersion,
} from "../../src/index";
import { carry, SECRET } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "filled_apps";
const ROWS = 200;
const { workspaceAppAccounts: accounts, workspaceAppAccountChanges: changes, workspaceApps } = schema;

const PORTALS = {
  "index.ts": `import { account, defineApp, plain, secret, secrets } from "@agenteschat/app";
export default defineApp({ name: "Portals", description: "Clients", language: "en", tools: {}, accounts: {
  portal: account({ scope: "app", many: true, hosts: ["portal.example.com"],
    auth: secrets({ user: plain({ label: "User" }), password: secret({ label: "Password" }) }),
    check: async (ctx, key) => ({ as: "Client " + (await ctx.accounts.portal.get(key)).user }),
    onChange: () => {} }),
} });
`,
};

let admin: DatabaseHandle;
let handle: DatabaseHandle;
let server: Awaited<ReturnType<typeof carry>>;
let deps: AppAccountDeps;
let asking: { orgId: string; userId: string; app: string };

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handle = createDatabase({ url: at.href, poolMax: 12 });
  await handle.migrate();
  const { db } = handle;
  const [org] = await db.insert(schema.organizations).values({ name: "Acme" }).returning();
  const orgId = org?.id as string;
  const userId = crypto.randomUUID();
  await db.insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await db.insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  server = await carry(handle, at.href);
  const [made] = await db
    .insert(workspaceApps)
    .values({ orgId, handle: "portals", name: "Portals", ownerUserId: userId })
    .returning();
  const { blobs, databases: appDatabases, sandbox: appSandbox } = server;
  const kept = await submitAppVersion(
    { db, blobs, appDatabases, appSandbox, rateLimiter: createMemoryRateLimiter() },
    { orgId, appId: made?.id as string, base: null, files: source(PORTALS), message: "First", by: { userId } },
  );
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  asking = { orgId, userId, app: made?.id as string };
  const keyWrapper = createLocalKeyWrapper(SECRET);
  deps = {
    ...{ db, blobs, appDatabases, appSandbox, keyWrapper, keyWrappers: [keyWrapper], pubsub: createMemoryPubSub() },
    accounts: createAppAccounts({ db, keyWrappers: [keyWrapper] }),
  };
  const { request } = await appAccess(db, asking);
  if (!request) throw new Error("nothing is asked");
  await decideReachRequest(
    { ...deps, blobs, appDatabases, appSandbox, rateLimiter: createMemoryRateLimiter() },
    { ...asking, request: request.id },
    request.pieces,
  );
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  await server?.close();
  await handle?.close();
  await admin?.close();
});

const byHand = (key: string) =>
  connectAppAccount(deps, asking, "portal", {
    ...{ key, over: null },
    fields: { user: { value: key }, password: { value: `pass of ${key}` } },
  });

describe.skipIf(!SERVER)("a collection that people fill", () => {
  test("keeps the first of two who connect one key at once, and tells the other", async () => {
    const tries = await Promise.allSettled(Array.from({ length: 6 }, () => byHand("north")));
    expect(tries.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    for (const one of tries)
      if (one.status === "rejected") expect(one.reason).toMatchObject({ code: "workspace_app.account_key_taken" });
  });

  test("takes a file while somebody adds by hand: each key once, each told once", async () => {
    const lines = Array.from({ length: ROWS }, (_, i) => `client-${i},user${i},pass ${i}`);
    const csv = new TextEncoder().encode(["key,User,Password", ...lines].join("\n"));
    const adding = await beginSeveral(deps, asking, "portal");
    const said: SeveralLine[] = [];
    const hands = Promise.allSettled(Array.from({ length: 20 }, (_, i) => byHand(`client-${i * 9}`)));
    for await (const line of adding.connect({ csv, certificates: [] })) said.push(line);
    adding.end();
    const made = (await hands).filter(({ status }) => status === "fulfilled").length;
    const of = (kind: SeveralLine["kind"]) => said.filter((line) => line.kind === kind).length;
    expect({ had: of("had"), all: of("had") + of("connected"), end: said.at(-1) }).toEqual({
      ...{ had: made, all: ROWS, end: { kind: "over", stopped: null } },
    });
    const { db } = handle;
    const its = and(eq(accounts.appId, asking.app), eq(accounts.account, "portal"));
    expect(await db.$count(accounts, its)).toBe(ROWS + 1);
    expect(await db.$count(changes, and(eq(changes.appId, asking.app), eq(changes.state, "connected")))).toBe(ROWS + 1);

    expect((await listAppAccounts(db, asking)).at(0)?.many).toMatchObject({ total: ROWS + 1, broken: 0 });
    expect((await listAccountKeys(db, asking, "portal", { search: "client-199" })).keys).toHaveLength(1);
  }, 300_000);
});
