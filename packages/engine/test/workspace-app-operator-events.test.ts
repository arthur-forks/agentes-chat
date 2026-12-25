/** What the operator's events feed says of Workspace apps (ADR 0414 §9): ids, counts and words of lists in the code. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { asc, eq, schema } from "@agenteschat/db";
import {
  addUse,
  appAccess,
  changeAppAccess,
  changeAppState,
  createWorkspaceApp,
  decideReachRequest,
  enableOperatorEvents,
  notePauses,
  setOrgLimits,
  settleComputing,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE } from "./executions-app";

const { operatorEvents, workspaceAppDatabases, workspaceApps } = schema;
const code = (more = "") => `${PRELUDE}
export default defineApp({ name: "Long work", description: "Waits", language: "en", ${more}
  tools: { list: query({ description: "Lists", input: z.object({}) }, async () => []) } });`;

const sandbox = executionsSandbox();
let a: ExecutionsApp;
beforeAll(async () => {
  a = await executionsApp(sandbox, { "index.ts": code() });
});
afterAll(async () => {
  enableOperatorEvents(false);
  await a.close();
  await sandbox.close();
});
beforeEach(async () => {
  enableOperatorEvents();
  await a.f.db.delete(operatorEvents);
});

/** Each since the test began: its type, whose it is and what it says. */
const told = async () =>
  (await a.f.db.select().from(operatorEvents).orderBy(asc(operatorEvents.id))).map(({ type, orgId, userId, data }) => {
    expect(orgId).toBe(a.f.org.id);
    return [type, userId, data];
  });
const NONE = {
  ...{ members: null, membersMax: null, payerUserId: null, storageBytes: null, uploadBytesPerDay: null },
  platformUsdPerMonth: null,
};

test("an app made, and the workspace at its limit of them", async () => {
  const { f } = a;
  await setOrgLimits(f.db, f.org.id, { ...NONE, apps: 2 });
  const made = await createWorkspaceApp(f.db, {
    ...{ orgId: f.org.id, name: "Ana's cards", ownerUserId: f.owner.id, agentId: f.agent.id },
  });
  expect(await told()).toEqual([
    ["workspace_app.limit_reached", null, { appId: null, limit: "apps", which: null }],
    ["workspace_app.created", f.owner.id, { appId: made.id, agentId: f.agent.id }],
  ]);
  await f.db.delete(workspaceApps).where(eq(workspaceApps.id, made.id));
  await setOrgLimits(f.db, f.org.id, NONE);
});

test("a Version live, and what people let it reach and took back", async () => {
  const { f, app } = a;
  await a.submit({ "index.ts": code('hosts: ["api.example.com"],') }, 1);
  const by = { orgId: f.org.id, userId: f.owner.id, app: app.id };
  const { request } = await appAccess(f.db, by);
  const all = request?.pieces.map(({ id }) => ({ id })) ?? [];
  await decideReachRequest(a.deps, { ...by, request: request?.id as string }, all);
  await changeAppAccess(a.deps, by, { changes: [], hostsOut: ["api.example.com"] });
  const events = await told();
  expect(events).toContainEqual(["workspace_app.version_live", f.owner.id, { appId: app.id, version: 2, before: 1 }]);
  const reach = events.filter(([type]) => type === "workspace_app.reach_changed");
  expect(reach).toEqual([
    ["workspace_app.reach_changed", f.owner.id, { appId: app.id, change: "approved", kind: "host" }],
    ["workspace_app.reach_changed", f.owner.id, { appId: app.id, change: "taken_back", kind: "host" }],
  ]);
  expect(JSON.stringify(events)).not.toMatch(/example|Long/);
});

test("paused, by the platform and by a person: why, and once", async () => {
  const { f, app } = a;
  const its = eq(workspaceAppDatabases.appId, app.id);
  const broken = { broken: "a table more", brokenAt: new Date() };
  await f.db.insert(workspaceAppDatabases).values({ orgId: f.org.id, appId: app.id, ...broken });
  await notePauses(f.db, eq(workspaceApps.id, app.id));
  await notePauses(f.db, eq(workspaceApps.id, app.id));
  await f.db.update(workspaceAppDatabases).set({ broken: null, brokenAt: null }).where(its);
  await notePauses(f.db, eq(workspaceApps.id, app.id));
  const by = { orgId: f.org.id, userId: f.owner.id, app: app.id };
  for (const act of ["pause", "pause", "resume"] as const) await changeAppState({ db: f.db }, by, act);
  expect(await told()).toEqual([
    ["workspace_app.paused", null, { appId: app.id, reason: "database" }],
    ["workspace_app.paused", f.owner.id, { appId: app.id, reason: "person" }],
  ]);
});

test("a limit met: an app's once a day, and the day's computing of the whole workspace", async () => {
  const { f, app } = a;
  const day = new Date().toISOString().slice(0, 10);
  const its = { orgId: f.org.id, appId: app.id, day };
  for (const word of ["rate_limited", "rate_limited", "limit_reached.uploads_a_day", "host_not_approved"])
    await addUse(f.db, [{ ...its, measure: "refusals", word, amount: 1 }]);
  await addUse(f.db, [{ ...its, measure: "cpu_ms", amount: 9_000 }]);
  await setOrgLimits(f.db, f.org.id, { ...NONE, appSecondsPerDay: 5 });
  await settleComputing({ db: f.db }, f.org.id);
  await settleComputing({ db: f.db }, f.org.id);
  await setOrgLimits(f.db, f.org.id, NONE);
  await settleComputing({ db: f.db }, f.org.id);
  expect(await told()).toEqual([
    ["workspace_app.limit_reached", null, { appId: app.id, limit: "rate_limited", which: null }],
    ["workspace_app.limit_reached", null, { appId: app.id, limit: "limit_reached", which: "uploads_a_day" }],
    ["workspace_app.limit_reached", null, { appId: null, limit: "computing", which: null }],
  ]);
});

test("with the operator API off, nothing is written", async () => {
  enableOperatorEvents(false);
  const { f, app } = a;
  await changeAppState({ db: f.db }, { orgId: f.org.id, userId: f.owner.id, app: app.id }, "pause");
  expect(await told()).toEqual([]);
});
