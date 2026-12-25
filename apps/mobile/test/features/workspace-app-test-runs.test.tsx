import { describe, expect, test } from "bun:test";
import type { WorkspaceAppNotReached } from "@agenteschat/client";
import {
  type FakeAppActivity,
  fakeExecution,
  fakeFailure,
  fakeTestRun,
} from "../../../web/test/fakes/workspace-app-executions";
import { fakeAppVersions } from "../../../web/test/fakes/workspace-app-versions";
import { fakeAppAccess, fakeAppTools, fakeWorkspaceApp } from "../../../web/test/fakes/workspace-apps";
import { controls, type FakeState, phone, press, seedState, show, words } from "../render";

const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppExecutionScreen } = await import("../../src/features/workspace-apps/AppExecution");
const { TestRunScreen, TestRunsScreen } = await import("../../src/features/workspace-apps/AppTestRuns");
const { AppVersionRoute } = await import("../../src/features/workspace-apps/AppVersion");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");

/* What the tests of an app's Versions did (ADR 0412 §10), on screens of their own on the phone. */

const stateOf = (appActivity: FakeAppActivity, more: Partial<FakeState> = {}) =>
  seedState({
    appTools: [fakeAppTools()],
    appAccesses: [fakeAppAccess()],
    appVersions: [fakeAppVersions()],
    appActivity,
    ...more,
  });
const kept = (what: WorkspaceAppNotReached["what"], over: Partial<WorkspaceAppNotReached> = {}) => ({
  ...{ what, at: "2026-12-23T12:00:00.000Z", kind: null, place: null, to: null, people: [], said: null },
  ...over,
});
const named = (name: string) => controls().filter((one) => one.startsWith(name));

describe("the runs of tests, on the phone", () => {
  test("the Activity screen keeps what tests did apart from what the app did", async () => {
    const state = stateOf({
      executions: [fakeExecution("live-one"), fakeExecution("tried-one", { isTest: true, version: 8 })],
      testRuns: [fakeTestRun("run-1", { notReached: [kept("post")] })],
    });
    await show(<AppManageTabScreen app="orders" tab="activity" />, { state });
    expect(words()).toContain("Order live-one");
    expect(words()).not.toContain("Order tried-one");
    expect(words()).not.toContain("Called orders.add");
    await press("Test runs");
    expect(words()).toContain("Order tried-one");
    expect(words()).not.toContain("Order live-one");
    expect(named("Called orders.add")[0]).toContain("Version 8");
    expect(named("Called orders.add")[0]).toContain("1 not delivered");
    await press(/^Called orders.add/);
    expect(phone.opened.at(-1)).toBe("/app-test-runs/orders/run-1");
  });

  test("one Version's are read by who may only change the app, who has no screen to look after it on", async () => {
    const state = stateOf(
      { testRuns: [fakeTestRun("run-1"), fakeTestRun("run-2", { version: 7, name: "orders.old" })] },
      { appTools: [], openedApps: [fakeWorkspaceApp()] },
    );
    await show(<TestRunsScreen app="orders" version={8} />, { state });
    expect(words()).toContain("Test runs of Version 8");
    expect(named("Called orders.add")).toHaveLength(1);
    expect(words()).not.toContain("Called orders.old");
  });

  test("with what went on by itself after them", async () => {
    const listens = fakeTestRun("l-1", { does: "listener", name: "phone", ms: null, notReached: [kept("post")] });
    const state = stateOf(
      {
        ...{ testRuns: [fakeTestRun("run-1")], testListeners: [listens] },
        executions: [
          fakeExecution("e-8", { isTest: true, version: 8 }),
          fakeExecution("e-7", { isTest: true, version: 7 }),
        ],
      },
      { appTools: [], openedApps: [fakeWorkspaceApp()] },
    );
    await show(<TestRunsScreen app="orders" version={8} />, { state });
    expect(named("Used the Listener phone")[0]).toContain("1 not delivered");
    expect(words()).toContain("Order e-8");
    expect(words()).not.toContain("Order e-7");
  });

  test("one run says first what nobody got, as it would have looked, and then what really happened", async () => {
    const notReached = [
      kept("post", { place: "Vendas", said: { text: "Order **o-7** is in", link: "/orders/o-7" } }),
      kept("notice", { people: ["Ana", "Rui"], said: { title: "Approve the order", waits: true } }),
      kept("hand_off", { people: ["Ana"], said: { text: "Solve the captcha of the statement" } }),
    ];
    const at = "2026-12-23T12:00:00.000Z";
    const calls = [{ host: "api.example.com", method: "POST", status: 201, error: null, at }];
    const state = stateOf({ testRuns: [fakeTestRun("run-1", { notReached, calls, answered: '{"id":"o-7"}' })] });
    await show(<TestRunScreen app="orders" id="run-1" />, { state });
    const said = words();
    expect(said.indexOf("Not delivered")).toBeLessThan(said.indexOf("What really happened"));
    expect(said).toContain("Message in Vendas");
    // As the channel would have drawn it, and not its Markdown.
    expect(said).toContain("Order o-7 is in");
    expect(said).toContain("To Ana and Rui");
    expect(said).toContain("Approve the order");
    expect(said).toContain("Waits for them");
    expect(said).toContain("Browser that needs a person");
    expect(said).toContain("Solve the captcha of the statement");
    expect(said).toContain("api.example.com");
    // Where the post would have led is on the test's own page.
    await press("Open in Orders");
    expect(phone.opened.at(-1)).toBe("/app-tests/orders/8?route=%2Forders%2Fo-7");
  });

  test("what it did in a browser really happened too", async () => {
    const at = "2026-12-23T12:00:00.000Z";
    const visits = [{ at, ms: 420, verb: "goto", target: "shop.example.com", error: null }];
    await show(<TestRunScreen app="orders" id="run-1" />, {
      state: stateOf({ testRuns: [fakeTestRun("run-1", { visits })] }),
    });
    expect(words().indexOf("What really happened")).toBeLessThan(words().indexOf("goto shop.example.com"));
  });

  test("one that failed says why, and one that is gone says that", async () => {
    const failure = fakeFailure("There is no table called lines");
    await show(<TestRunScreen app="orders" id="run-1" />, {
      state: stateOf({ testRuns: [fakeTestRun("run-1", { failure })] }),
    });
    expect(words()).toContain("There is no table called lines");
    await show(<TestRunScreen app="orders" id="run-9" />, { state: stateOf({}) });
    expect(words()).toContain("This app has no such test run.");
  });

  test("a test's own execution says of which test it is and what nobody got of it", async () => {
    const execution = fakeExecution("e-1", {
      ...{ isTest: true, version: 8, link: "/orders/o-7" },
      notReached: [kept("make", { kind: "tasks", said: { title: "Count the stock" } })],
    });
    await show(<AppExecutionScreen app="orders" id="e-1" />, { state: stateOf({ executions: [execution] }) });
    expect(words()).toContain("Test of Version 8");
    expect(words()).toContain("Count the stock");
    await press(/orders\/o-7/);
    expect(phone.opened.at(-1)).toBe("/app-tests/orders/8?route=%2Forders%2Fo-7");
  });

  test("a Version that can be tried is opened as a test from its own screen", async () => {
    const versions = fakeAppVersions();
    versions.versions = versions.versions.map((one) => ({ ...one, tries: one.number === 8 }));
    await show(<AppVersionRoute at={{ app: "orders", number: 8 }} />, {
      state: stateOf({}, { appVersions: [versions] }),
    });
    await press("Open as a test");
    expect(phone.opened.at(-1)).toBe("/app-tests/orders/8");
    await show(<AppVersionRoute at={{ app: "orders", number: 7 }} />, {
      state: stateOf({}, { appVersions: [versions] }),
    });
    expect(controls()).not.toContain("Open as a test");
  });

  test("their addresses on the web open them in the app", () => {
    const org = "11111111-1111-4111-8111-111111111111";
    const run = "22222222-2222-4222-8222-222222222222";
    const href = (path: string) => appLinkFromUrl(`https://chat.example.com/org/${org}${path}`, org);
    expect(href("/app-test-runs/orders?version=8")).toEqual({ href: "/app-test-runs/orders?version=8" });
    expect(href(`/app-test-runs/orders/${run}`)).toEqual({ href: `/app-test-runs/orders/${run}` });
    expect(href("/app-manage/orders?tab=activity&of=tests")).toEqual({
      href: "/app-manage/orders/activity?of=tests",
    });
  });
});
