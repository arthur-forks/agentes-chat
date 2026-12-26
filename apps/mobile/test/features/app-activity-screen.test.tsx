import { describe, expect, test } from "bun:test";
import {
  type FakeAppActivity,
  fakeAppEntry,
  fakeExecution,
  fakeFailedStep,
  fakeFailure,
  fakeStep,
  fakeTry,
} from "../../../web/test/fakes/workspace-app-executions";
import { fakeWebhook, fakeWebhooks } from "../../../web/test/fakes/workspace-app-webhooks";
import { type FakeAppAccess, fakeAppAccess, fakeAppTools } from "../../../web/test/fakes/workspace-apps";
import {
  actionsOf,
  asked,
  controls,
  type FakeState,
  on,
  phone,
  press,
  pressAction,
  seedState,
  show,
  type,
  until,
  words,
} from "../render";

const { AppManageScreen, AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AuditRowScreen } = await import("../../src/features/settings/AuditScreen");
const { AppExecutionScreen, AppStepScreen } = await import("../../src/features/workspace-apps/AppExecution");
const { AppExecutionsScreen, EveryExecutionScreen, HaltedTogetherScreen } = await import(
  "../../src/features/workspace-apps/AppExecutions"
);
const { appLinkFromUrl } = await import("../../src/features/links/app-links");
const { hrefForPush, notificationHref } = await import("../../src/features/links/logic");

/* What an app does and did (ADR 0405 §11), the web's Activity tab, lists and page on screens of their own. */

const stateOf = (appActivity: FakeAppActivity, access: Partial<FakeAppAccess> = {}) =>
  seedState({
    appTools: [fakeAppTools(), fakeAppTools({ app: { id: "app-stock", handle: "stock", name: "Stock" }, tools: [] })],
    appAccesses: [fakeAppAccess(access)],
    appActivity,
  });
const calls = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`);
const failing = (id: string, over: Parameters<typeof fakeExecution>[1] = {}) =>
  fakeExecution(id, { state: "halted", steps: [fakeFailedStep("charge", "The card was refused")], ...over });
const paused = fakeWebhooks(fakeWebhook("paid", { pausedAt: "2026-12-23T12:00:00.000Z" }));

describe("the Activity screen", () => {
  test("how much waits for a person is on the row that opens it", async () => {
    await show(<AppManageScreen app="orders" />, { state: stateOf({ executions: [failing("1")] }, paused) });
    expect(controls().find((name) => name.startsWith("Activity"))).toContain("2");
    await press(/^Activity/);
    expect(phone.opened).toEqual(["/app-manage/orders/activity"]);
  });

  test("work that waits for a computer that is off is said on top of the app, of its activity and on the Step", async () => {
    const step = fakeStep("portal", { state: "browser", tries: 0, endedAt: null, calls: [], result: null });
    const executions = [fakeExecution("1", { state: "running", steps: [step] })];
    const away = { computer: "Studio", count: 12, since: "2026-12-23T10:00:00.000Z" };
    const said = "Waiting for its browser. Studio is offline right now.";
    await show(<AppManageScreen app="orders" />, { state: stateOf({ executions, away }) });
    expect(words()).toContain(said);
    await show(<AppManageTabScreen app="orders" tab="activity" />, { state: stateOf({ executions, away }) });
    expect(words()).toContain(said);
    await show(<AppExecutionScreen app="orders" id="1" />, { state: stateOf({ executions, away }) });
    expect(words()).toContain("Waiting for its browser");
  });

  test("what needs a person comes first, each with a screen of its own", async () => {
    const executions = [failing("1"), failing("2"), failing("3", { function: "refund" })];
    await show(<AppManageTabScreen app="orders" tab="activity" />, { state: stateOf({ executions }, paused) });
    expect(words().indexOf("Needs a person")).toBeLessThan(words().indexOf("Executions"));
    await press(/^fulfil/);
    await press(/^refund/);
    await press(/^paid, Paused, /);
    expect(phone.opened).toEqual([
      "/app-manage/orders/executions?function=fulfil&why=step_failed&step=charge",
      "/app-manage/orders/executions/3",
      "/app-manage/orders/webhooks/paid",
    ]);
  });

  test("one whose code kept failing on what it was told is told again on a press", async () => {
    const failure = fakeFailure("No order in it");
    const since = "2026-12-23T12:00:00.000Z";
    const lost = [{ need: "orders_room", since, failure }];
    const state = stateOf({ messages: { since, skipped: 5, failure }, lost });
    await show(<AppManageTabScreen app="orders" tab="activity" />, { state });
    expect(words()).toContain("No order in it");
    expect(actionsOf(controls().find((name) => name.startsWith("orders_room")) ?? "")).toEqual(["Try again"]);
    await pressAction(controls().find((name) => name.startsWith("Messages it hears")) ?? "", "Resume");
    expect(words()).not.toContain("Taken back, but");
    expect(calls(state, "resumeMessages")).toHaveLength(1);
    expect(words()).not.toContain("No order in it");
    const push = { orgId: "o", kind: "workspace_app_paused", workspaceAppId: "app-orders", messages: "true" };
    expect(hrefForPush(push)).toBe("/app-manage/app-orders/activity");
  });

  test("whoever manages it outside its audience reads facts alone, and lets themselves in", async () => {
    const state = stateOf({ executions: [failing("1", { title: "Order of Ana" })], outside: ["orders"] });
    await show(<AppManageTabScreen app="orders" tab="activity" />, { state });
    expect(words()).not.toContain("Order of Ana");
    await press("Add me to its audience");
    expect(calls(state, "joinAudience")).toHaveLength(1);
    expect(words()).toContain("Order of Ana");
    expect(controls()).not.toContain("Add me to its audience");
  });
});

describe("its entries of the audit log", () => {
  test("under what it does, each with a screen that says who asked, and further back on a press", async () => {
    const post = fakeAppEntry("post", {
      action: "workspace_app.posted",
      details: { app: "Orders", handle: "orders" },
      onBehalfOf: { id: "u-ana", name: "Ana Souza" },
    });
    const audit = [post, ...Array.from({ length: 24 }, (_, i) => fakeAppEntry(`e-${i}`))];
    const state = stateOf({ audit });
    await show(
      <>
        <AppManageTabScreen app="orders" tab="activity" />
        <AuditRowScreen id="post" />
      </>,
      { state },
    );
    const rows = () => controls().filter((name) => name.startsWith("Orders "));
    expect(rows()).toHaveLength(20);
    expect(rows()[0]).toContain("asked by Ana Souza");
    await press("Load more");
    expect(rows()).toHaveLength(25);
    expect(calls(state, "audit").at(-1)?.[2]).toBe("e-18");
    await press(/asked by Ana Souza/);
    expect(phone.opened).toEqual(["/settings/audit/post"]);
  });
});

describe("the lists of executions", () => {
  test("one app's, by state and by title", async () => {
    const executions = [failing("rio", { title: "Order for Rio" }), fakeExecution("2")];
    const state = stateOf({ executions });
    await show(<AppExecutionsScreen app="orders" />, { state });
    await press("Halted");
    expect(calls(state, "executions").at(-1)?.[1]).toMatchObject({ app: "orders", state: "halted" });
    expect(words()).not.toContain("Order 2");
    await press("Any state");
    await type("Search titles", "rio");
    await until(() => expect(calls(state, "executions").at(-1)?.[1]).toMatchObject({ title: "rio" }));
    await press(/^Order for Rio/);
    expect(phone.opened).toEqual(["/app-manage/orders/executions/rio"]);
  });

  test("those that Halted together are decided at once, and cancelling them takes a yes", async () => {
    const together = { function: "fulfil", why: "step_failed", step: "charge" } as const;
    const state = stateOf({ executions: [failing("1"), failing("2"), fakeExecution("3")] });
    await show(<HaltedTogetherScreen app="orders" on={together} />, { state });
    expect(words()).not.toContain("Order 3");
    await press("Cancel all");
    expect(calls(state, "decideExecutions")).toEqual([]);
    expect(on().getByRole("alertdialog", { name: "Cancel 2 executions?" })).toBeTruthy();
    await press("Cancel all");
    expect(calls(state, "decideExecutions")[0]?.[2]).toEqual({ act: "cancel", which: together });
  });

  test("every app's says whose each is and leads to it", async () => {
    const stock = { id: "app-stock", handle: "stock", name: "Stock" };
    const executions = [fakeExecution("1"), fakeExecution("2", { app: stock, title: "Count the shelves" })];
    const state = stateOf({ executions });
    await show(<EveryExecutionScreen />, { state });
    expect(calls(state, "executions")[0]?.[1]).not.toHaveProperty("app", expect.anything());
    await press(/Count the shelves/);
    expect(phone.opened).toEqual(["/app-manage/stock/executions/2"]);
  });
});

describe("an execution's screen", () => {
  test("a Halted one says why and what its code failed with, and is tried again", async () => {
    const acts = { cancel: true, retry: { same: 1, current: 4, before: null } };
    const state = stateOf({ executions: [failing("1", { acts })] });
    await show(<AppExecutionScreen app="orders" id="1" />, { state });
    expect(words()).toContain("The step “charge” failed");
    expect(words()).toContain("The card was refused");
    await press(/^charge/);
    expect(phone.opened).toEqual(["/app-manage/orders/executions/1/step-charge"]);
    await press("Try again on Version 4");
    expect(calls(state, "decideExecutions")[0]?.[2]).toEqual({ act: "retry", which: { id: "1" }, on: "current" });
    expect(words()).not.toContain("The card was refused");
    expect(controls()).not.toContain("Try again on Version 4");
  });

  test("a running one is only cancelled, once a person says so; one that ended has nothing to decide", async () => {
    const state = stateOf({ executions: [fakeExecution("1", { state: "running" })] });
    await show(<AppExecutionScreen app="orders" id="1" />, { state });
    expect(controls().some((name) => name.startsWith("Try again"))).toBe(false);
    await press("Cancel execution");
    expect(calls(state, "decideExecutions")).toEqual([]);
    await press("Cancel execution");
    expect(calls(state, "decideExecutions")[0]?.[2]).toEqual({ act: "cancel", which: { id: "1" } });
    expect(controls()).not.toContain("Cancel execution");
  });

  test("a Step's screen says what it answered, logged, changed and called", async () => {
    const at = "2026-12-23T12:00:00.500Z";
    const step = fakeStep("reserve", {
      result: { text: '{"kept":3}', cut: false },
      calls: [
        fakeTry({
          log: { lines: [{ level: "warn", text: "<b>low</b> stock", at }], cut: false },
          changes: { items: 3 },
        }),
      ],
      outside: {
        calls: [{ host: "api.example.com", method: "POST", status: 503, error: null, ms: 900, at }],
        more: false,
      },
    });
    const state = stateOf({ executions: [fakeExecution("1", { steps: [step] })] });
    await show(<AppStepScreen app="orders" execution="1" id="step-reserve" />, { state });
    for (const said of ['"kept": 3', "<b>low</b> stock", "items: 3 rows", "api.example.com", "POST · 503"])
      expect(words()).toContain(said);
  });

  test("one whose detail is gone says so, and an address of none that there is no such execution", async () => {
    await show(<AppExecutionScreen app="orders" id="1" />, {
      state: stateOf({ executions: [fakeExecution("1", { detailed: false })] }),
    });
    expect(words()).toContain("30 days");
    await show(<AppExecutionScreen app="orders" id="7" />, { state: stateOf({}) });
    expect(words()).toContain("This app has no such execution");
  });
});

test("its addresses on the web, a notice and a push about it open its screens", () => {
  const [org, app] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  const opens = (path: string) => appLinkFromUrl(`https://chat.example.com/org/${org}${path}`, org);
  expect(opens("/app-manage/orders/executions/e1?step=s1")).toEqual({ href: "/app-manage/orders/executions/e1/s1" });
  expect(opens("/app-manage/orders/executions?state=halted")).toEqual({
    href: "/app-manage/orders/executions?state=halted",
  });
  expect(opens("/app-executions")).toEqual({ href: "/app-executions" });
  const at = `/app-manage/${app}/executions/e1` as const;
  const kind = "workspace_app_halted" as const;
  expect(notificationHref({ kind, source: { workspaceAppId: app }, latest: { execution: "e1" } })).toBe(at);
  expect(hrefForPush({ orgId: org, kind, workspaceAppId: app, execution: "e1" })).toBe(at);
});
