/**
 * Work an app gives an agent (ADR 0409 §12) on a real PostgreSQL, where only a lock decides: calls of several Assignments
 * at once under one share, one line brought on by two servers, and a Step whose try is asked twice. Run by
 * `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  APP_ASSIGNMENTS_AT_ONCE,
  createMemoryBlobStore,
  noPlatformCredentials,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createDatabase, type DatabaseHandle, eq, schema, sql } from "@agenteschat/db";
import { createFakeProvider } from "@agenteschat/providers/testing";
import {
  createAgent,
  createCredential,
  createLocalKeyWrapper,
  createModelGateway,
  createOrganization,
  ShareExceededError,
  setAppsOn,
} from "../../src/index";
import { giveWork } from "../../src/workspace-apps/assignments/give";
import { type AssignmentDeps, moveAssignments } from "../../src/workspace-apps/assignments/line";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "apps_assignments";
const DOLLAR = 1_000_000_000;
const {
  agentRuns,
  workspaceAppAgentSpends: spends,
  workspaceAppAssignments: assignments,
  workspaceAppExecutions: executions,
  workspaceAppExecutionSteps: steps,
  workspaceAppExecutionWork: work,
} = schema;

const keyWrapper = createLocalKeyWrapper("the secret of a test's server, thirty-two or more");
const blobs = singleStoreResolver(createMemoryBlobStore());
let admin: DatabaseHandle;
let handles: DatabaseHandle[] = [];
let orgId: string;
let userId: string;
let credentialId: string;
const db = () => (handles[0] as DatabaseHandle).db;

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handles = [1, 2].map(() => createDatabase({ url: at.href, poolMax: 12 }));
  await handles[0]?.migrate();
  userId = crypto.randomUUID();
  await db().insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  orgId = (await createOrganization(db(), userId, { name: "Acme" })).organization.id;
  const credential = { provider: "anthropic", label: "main", apiKey: "sk-ant-test-key-1234" } as const;
  credentialId = (await createCredential(db(), keyWrapper, userId, orgId, credential)).id;
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  for (const handle of handles) await handle.close();
  await admin?.close();
});

let made = 0;
/** An agent with a month's budget that takes an app's work, and one of the app's executions, in a Step. */
async function taking({ budget = 100 * DOLLAR, share = 10 } = {}) {
  const handle = `takes-${++made}`;
  const agent = await createAgent(
    db(),
    userId,
    orgId,
    { ...{ name: handle, handle, role: "Reads" }, instructions: "Read.", credentialId, monthlyBudgetNanoUsd: budget },
    { model: "claude-sonnet-5-5" },
  );
  const [row] = await db()
    .insert(schema.workspaceApps)
    .values({ orgId, handle, name: handle, ownerUserId: userId })
    .returning();
  const app = { id: row?.id as string, orgId };
  const by = { approvedByUserId: userId, level: "look" as const };
  await db()
    .insert(schema.workspaceAppAgents)
    .values({ orgId, appId: app.id, need: "reader", agentId: agent.id, ...by });
  await db()
    .insert(schema.workspaceAppAgentShares)
    .values({ orgId, appId: app.id, agentId: agent.id, isOn: true, share, level: "look" });
  const built = { protocol: 1, appPackage: "0", compatibilityDate: "2026-01-01", compatibilityFlags: [] };
  const [version] = await db()
    .insert(schema.workspaceAppVersions)
    .values({ orgId, appId: app.id, number: 1, message: "First", declaration: {}, pieces: [], ...built })
    .returning();
  const [execution] = await db()
    .insert(executions)
    .values({
      ...{ orgId, appId: app.id, versionId: version?.id as string, name: "ask", input: "null" },
      ...{ state: "running" as const, startedBy: { via: "page" } },
    })
    .returning();
  const executionId = execution?.id as string;
  /** A Step of it that a worker tries now. */
  const step = async (nth: number) => {
    const [made] = await db().insert(steps).values({ orgId, executionId, kind: "do", name: "give", nth }).returning();
    const [id, claim] = [made?.id as string, crypto.randomUUID()];
    await db().insert(work).values({ id, orgId, appId: app.id, executionId, stepId: id, claim });
    return { step: id, claim, what: crypto.randomUUID() };
  };
  const asked = { need: "reader", brief: "Read it.", files: [], answerSchema: null, capNanoUsd: null };
  const give = async (once: Awaited<ReturnType<typeof step>>, on = 0) =>
    giveWork({ db: (handles[on] as DatabaseHandle).db, blobs }, app, asked, { once, executionId, personId: null });
  return { app, agent, step, give };
}
const bringOn = (on: number, app: { id: string; orgId: string }) =>
  moveAssignments({ db: (handles[on] as DatabaseHandle).db, blobs } as AssignmentDeps, app);

describe.skipIf(!SERVER)("work for an agent, on a real PostgreSQL", () => {
  test("a Step tried twice at once gives its work once", async () => {
    const { app, step, give } = await taking();
    const once = await step(1);
    // One of them keeps it, and whoever comes at the same moment fails, or hears of the same.
    const ends = await Promise.allSettled([0, 1, 0, 1].map((on) => give(once, on)));
    const ids = ends.flatMap((end) => (end.status === "fulfilled" ? [end.value] : []));
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set([...ids, await give(once, 1)]).size).toBe(1);
    expect(await db().$count(assignments, eq(assignments.appId, app.id))).toBe(1);
  });

  test("two servers bring one line on: as many begin as may at once, each with one run", async () => {
    const { app, agent, step, give } = await taking();
    for (let nth = 1; nth <= 8; nth++) await give(await step(nth));
    await Promise.all([0, 1, 0, 1, 0, 1].map((on) => bringOn(on, app)));
    const rows = await db().select().from(assignments).where(eq(assignments.appId, app.id));
    const running = rows.filter(({ state }) => state === "running");
    expect(running).toHaveLength(APP_ASSIGNMENTS_AT_ONCE);
    expect(running.map(({ begun }) => begun)).toEqual(running.map(() => 1));
    expect(await db().$count(agentRuns, eq(agentRuns.agentId, agent.id))).toBe(APP_ASSIGNMENTS_AT_ONCE);
  });

  test("the calls of all an app's work at once, on two servers, never pass its share together", async () => {
    // Ten cents: a call of these costs about two of them.
    const { app, agent, step, give } = await taking({ budget: DOLLAR, share: 10 });
    for (let nth = 1; nth <= APP_ASSIGNMENTS_AT_ONCE; nth++) await give(await step(nth));
    await bringOn(0, app);
    const runs = await db().select({ id: agentRuns.id }).from(agentRuns).where(eq(agentRuns.agentId, agent.id));
    // Each call is held open a while, so that all of them stand reserved together.
    const provider = createFakeProvider(({ maxTokens }) => ({
      ...{ chunks: ["ok"], usage: { inputTokens: 1, outputTokens: maxTokens } },
      hold: Bun.sleep(100),
    }));
    const gateways = handles.map(({ db }) =>
      createModelGateway({
        ...{ db, keyWrappers: [keyWrapper], providers: { anthropic: provider } },
        platformCredentials: noPlatformCredentials,
      }),
    );
    const call = (i: number) =>
      (gateways[i % 2] as (typeof gateways)[number]).stream({
        ...{ orgId, agentId: agent.id, runId: runs[i % runs.length]?.id, system: "s", maxTokens: 1300 },
        ...{ messages: [{ role: "user", content: "hi" }], onDelta: () => {} },
      });
    const ends = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => call(i)));
    const refused = ends.flatMap((end) => (end.status === "rejected" ? [end.reason] : []));
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.length).toBeLessThan(30);
    for (const reason of refused) expect(reason).toBeInstanceOf(ShareExceededError);
    const [spent] = await db().select().from(spends).where(eq(spends.appId, app.id));
    expect(spent?.spentNanoUsd).toBeGreaterThan(DOLLAR / 20);
    expect(spent?.spentNanoUsd).toBeLessThanOrEqual(DOLLAR / 10);
    // The agent's own month goes on: a call of its own, of no app's.
    await gateways[0]?.stream({
      ...{ orgId, agentId: agent.id, system: "s", maxTokens: 1300 },
      ...{ messages: [{ role: "user", content: "hi" }], onDelta: () => {} },
    });
  });
});
