/**
 * A workspace's apps while it is on hold and in the days before its purge (ADR 0414 §1, §4), and what of them follows a
 * person who is blocked or waits for their account's deletion (§5).
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  callFromPage,
  changeAppState,
  ForbiddenError,
  managedApps,
  openAppPage,
  restoreAccount,
  restoreWorkspace,
  scheduleAccountDeletion,
  scheduleDeletion,
  setOrgStanding,
  setUserBlocked,
} from "../src/index";
import { executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { declares, type WebhooksApp, webhooksApp } from "./webhooks-app";

const FUNCTIONS = `{
  works: durable({ input: any }, async (step) => {
    await step.do("long", async (ctx) => {
      await note(ctx, "long began");
      await new Promise((done) => setTimeout(done, 700));
      await note(ctx, "long ended");
    });
    await step.do("next", (ctx) => note(ctx, "next"));
  }),
  hears: durable({ input: any }, async (step) => { await step.waitFor("go"); await step.do("heard", (ctx) => note(ctx, "heard")); }),
  sleeps: durable({ input: any }, async (step) => { await step.sleep("a while", "1 minute"); await step.do("woke", (ctx) => note(ctx, "woke")); }),
}`;
const WEBHOOKS = `{ plain: webhook({ methods: ["POST"], signature: none(), handle: work }) }`;

const sandbox = executionsSandbox();
let a: WebhooksApp;
beforeEach(async () => {
  a = await webhooksApp(sandbox, declares(WEBHOOKS, "", FUNCTIONS));
});
afterEach(() => a.close());
afterAll(() => sandbox.close());

const deps = () => ({ db: a.f.db, pubsub: a.f.pubsub });
const stands = (state: "active" | "hold") =>
  setOrgStanding(deps(), a.f.org.id, { state, reason: null, notice: "silent" });
/** What stops its apps, and what has them go on. */
const STOPS = {
  workspace_hold: { stop: () => stands("hold"), lift: () => stands("active") },
  deleting: {
    stop: () => scheduleDeletion(deps(), a.f.owner.id, a.f.org.id, "owner"),
    lift: () => restoreWorkspace(deps(), a.f.owner.id, a.f.org.id),
  },
};
const isRunning = async () => {
  for (let i = 0; i < 500; i++) {
    if ((await a.notes()).includes("long began")) return;
    await Bun.sleep(10);
  }
  throw new Error("the Step never began");
};
const standing = async () => (await managedApps(a.f.db, { orgId: a.f.org.id, userId: a.f.owner.id }))[0]?.standing;
const revision = async () =>
  (
    await a.f.db
      .select({ revision: schema.workspaceAppRevisions.everything })
      .from(schema.workspaceAppRevisions)
      .where(eq(schema.workspaceAppRevisions.appId, a.app.id))
  )[0]?.revision ?? 0;

describe.each(Object.keys(STOPS) as (keyof typeof STOPS)[])("the workspace's apps are Paused: %s", (reason) => {
  const { stop, lift } = STOPS[reason];

  test("a Step that runs ends, none starts, and everything goes on by itself as that is over", async () => {
    const ids = [await a.start("works"), await a.start("hears"), await a.start("sleeps")];
    const working = a.settle();
    await isRunning();
    await stop();
    await working;
    a.later(MINUTE);
    await a.settle();
    await a.executions.sweep();
    await a.settle();
    expect(await a.notes()).toEqual(["long began", "long ended"]);
    expect(await a.states(ids)).toEqual(["running", "waiting", "sleeping"]);
    await lift();
    // Its jobs alone, with nobody looking for what came due.
    while ((await a.jobs()) > 0);
    expect(await a.notes()).toEqual(["long began", "long ended", "next"]);
    await a.settle();
    expect(await a.states(ids)).toEqual(["done", "waiting", "done"]);
  });

  test("people read on, and nobody changes anything", async () => {
    await a.call("note", { what: "before" });
    await stop();
    expect(await a.notes()).toEqual(["before"]);
    const answer = await callFromPage(a.pages, a.asking, { tool: "note", input: { what: "after" }, watch: false });
    expect(answer).toMatchObject({ ok: false, error: { code: "paused", reason } });
    expect(await openAppPage(a.pages, a.asking)).toMatchObject({ standing: { state: "paused", reason } });
    await lift();
    await a.call("note", { what: "after" });
    expect(await a.notes()).toEqual(["before", "after"]);
  });

  test("the pages that are open hear of it as it begins and as it is over", async () => {
    // Past what the database's own clock says of a job.
    const settled = async () => {
      a.later(MINUTE);
      await a.settle();
    };
    await settled();
    const before = await revision();
    await stop();
    await settled();
    const meanwhile = await revision();
    expect(meanwhile).toBeGreaterThan(before);
    await lift();
    await settled();
    expect(await revision()).toBeGreaterThan(meanwhile);
  });

  test("an app that a person had paused stays Paused as it is over", async () => {
    await changeAppState(deps(), a.asking, "pause");
    await stop();
    expect(await standing()).toMatchObject({ reasons: [reason, "person"] });
    await lift();
    expect(await standing()).toMatchObject({ state: "paused", reasons: ["person"] });
  });
});

test("in the days before a purge a webhook's address answers nobody, and it does again once the workspace is restored", async () => {
  const address = await a.addressed("plain");
  await STOPS.deleting.stop();
  expect((await a.at(address, { body: "lost" })).status).toBe(404);
  expect(await a.rows()).toEqual([]);
  await STOPS.deleting.lift();
  expect((await a.at(address, { body: "heard" })).status).toBe(200);
  await a.settle();
  expect(await a.notes()).toEqual(["heard"]);
});

/** What takes a person out of every workspace for a while, and what brings them back (§5). */
const AWAY = {
  "their account is blocked": (userId: string) => ({
    leave: () => setUserBlocked(deps(), userId, { blocked: true, reason: null }),
    back: () => setUserBlocked(deps(), userId, { blocked: false, reason: null }),
  }),
  "they are deleting their account": (userId: string) => ({
    leave: () => scheduleAccountDeletion(deps(), userId),
    back: () => restoreAccount(deps(), userId),
  }),
};
describe.each(Object.entries(AWAY))("while %s", (_, awayOf) => {
  const openTo = (userId: string) =>
    a.f.db.insert(schema.workspaceAppAudience).values({ orgId: a.f.org.id, appId: a.app.id, userId, level: "use" });
  const owns = (ownerUserId: string) =>
    a.f.db.update(schema.workspaceApps).set({ ownerUserId }).where(eq(schema.workspaceApps.id, a.app.id));

  test("the app isn't open to them, and is again once they are back, with nobody opening it to them anew", async () => {
    const bia = (await addMember(a.f.db, a.f.org.id, "member")).id;
    await openTo(bia);
    const { leave, back } = awayOf(bia);
    const asking = { ...a.asking, userId: bia };
    const reads = () => callFromPage(a.pages, asking, { tool: "notes", input: {}, watch: false });
    expect(await reads()).toMatchObject({ ok: true });
    await leave();
    await expect(reads()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(openAppPage(a.pages, asking)).rejects.toBeInstanceOf(ForbiddenError);
    await back();
    expect(await reads()).toMatchObject({ ok: true });
  });

  test("an app of theirs that others use goes on, and one only they use waits for them and then goes on by itself", async () => {
    const bia = (await addMember(a.f.db, a.f.org.id, "member")).id;
    await owns(bia);
    const { leave, back } = awayOf(bia);
    const address = await a.addressed("plain");
    const calls = async () => (await a.rows()).map(({ state }) => state);
    await leave();
    expect((await a.at(address, { body: "kept" })).status).toBe(200);
    await a.settle();
    expect(await calls()).toEqual(["kept"]);
    await back();
    a.later(MINUTE);
    while ((await a.jobs()) > 0);
    expect(await calls()).toEqual(["handled"]);
    await openTo(a.f.owner.id);
    await leave();
    expect((await a.at(address, { body: "heard" })).status).toBe(200);
    await a.settle();
    expect(await calls()).toEqual(["handled", "handled"]);
  });
});
