import { describe, expect, test } from "bun:test";
import type { AppNotification } from "@agenteschat/client";
import { fakeAppEntry } from "../../../web/test/fakes/workspace-apps";
import {
  actionsOf,
  asked,
  controls,
  type FakeState,
  phone,
  press,
  pressAction,
  seedState,
  settle,
  show,
  words,
} from "../render";
import { notification } from "./fixtures";

const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { AppNoticesScreen } = await import("../../src/features/workspace-apps/AppNotices");
const { AppsScreen } = await import("../../src/features/workspace-apps/AppsScreen");
const { hrefForPush } = await import("../../src/features/links/logic");
const { readPushData } = await import("../../src/lib/push-payload");

const APP = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f00aa";
let minute = 0;
const told = (
  id: string,
  title: string,
  over: Partial<AppNotification> = {},
  route: string | null = `/orders/${id}`,
): AppNotification =>
  notification({
    id,
    kind: "workspace_app_notice",
    actors: [],
    source: { workspaceAppId: APP, label: "Orders", ...(route ? { appHandle: "orders", appRoute: route } : {}) },
    latest: { title },
    updatedAt: new Date(Date.now() - ++minute * 1000).toISOString(),
    ...over,
  });
const TWO = () => [told("a", "Order 12 waits for you", { waiting: true }), told("b", "Order 13 arrived")];
const sent = (state: FakeState, method: string) => asked(state, method).map((args) => args.slice(1));

describe("what a Workspace app tells people, on the phone (ADR 0409 §11)", () => {
  test("one row of Atividade holds all an app has open and leads to them, each opening its page of the app", async () => {
    const state = seedState({ notifications: TWO() });
    await show(<ActivityScreen />, { state });
    expect(words()).toContain("Order 12 waits for you");
    expect(words()).not.toContain("Order 13 arrived");
    await press(/^Order 12 waits for you/);
    expect(phone.opened.at(-1)).toBe(`/app-notices/${APP}`);
    await show(<AppNoticesScreen app={APP} />, { state });
    await press(/^Order 13 arrived/);
    expect(phone.opened.at(-1)).toBe("/apps/orders?route=%2Forders%2Fb");
  });

  test("done puts them all away, what waits too; inside the list, one alone", async () => {
    const state = seedState({ notifications: TWO() });
    await show(<ActivityScreen />, { state });
    const row = controls().find((name) => name.startsWith("Order 12")) ?? "";
    await pressAction(row, "Done");
    expect(sent(state, "notifications.doneAll")).toEqual([[undefined, APP]]);
    const again = seedState({ notifications: TWO() });
    await show(<AppNoticesScreen app={APP} />, { state: again });
    await pressAction(controls().find((name) => name.startsWith("Order 12")) ?? "", "Done");
    expect(sent(again, "notifications.done")).toEqual([["a", true]]);
  });

  test("one of an app that isn't open to me leads to nowhere but its own words", async () => {
    await show(<AppNoticesScreen app={APP} />, {
      state: seedState({ notifications: [told("a", "Your order left", {}, null)] }),
    });
    const before = phone.opened.length;
    await press(/^Your order left/);
    expect(phone.opened).toHaveLength(before);
  });

  test("its menu in the list of apps mutes it, and the app says so", async () => {
    const orders = { ...fakeAppEntry("orders", { draft: false, unread: 3 }), id: APP };
    const state = seedState({ workspaceAppList: { on: true, ask: null, apps: [orders] } });
    await show(<AppsScreen />, { state });
    await settle();
    const row = () => controls().find((name) => name.startsWith("Orders")) ?? "";
    await pressAction(row(), "Mute");
    await settle();
    expect(sent(state, "workspaceApps.mute")).toEqual([[APP, true]]);
    expect(row()).toContain("Muted");
    expect(actionsOf(row())).toContain("Unmute");
  });
});

test("Halted work of an app is one row that says how much and why, and opens where it is decided", async () => {
  const halted = notification({
    id: "h",
    kind: "workspace_app_halted",
    waiting: true,
    actors: [],
    source: { workspaceAppId: APP, label: "Orders" },
    latest: { function: "renew", reason: "step_failed", step: "ask the portal", halted: 40 },
  });
  await show(<ActivityScreen />, { state: seedState({ notifications: [halted] }) });
  const said = "40 halted executions of Orders wait for your decision: the step “ask the portal” failed";
  expect(words()).toContain(said);
  await press(new RegExp(`^${said}`));
  expect(phone.opened.at(-1)).toBe(
    `/app-manage/${APP}/executions?function=renew&why=step_failed&step=ask%20the%20portal`,
  );
  const push = readPushData({ orgId: "o", kind: "workspace_app_halted", workspaceAppId: APP });
  expect(hrefForPush(push)).toBe(`/app-manage/${APP}/activity`);
});

test("an app built again opens its Versions, from the inbox and from a push", async () => {
  const ready = notification({
    id: "u",
    kind: "workspace_app_update",
    waiting: true,
    actors: [],
    source: { workspaceAppId: APP, label: "Orders" },
    latest: { statusTo: "ready", version: 9, until: "2099-12-20T12:00:00.000Z" },
  });
  await show(<ActivityScreen />, { state: seedState({ notifications: [ready] }) });
  const said = "Orders has an update ready to go live. The live Version works until December 20, 2099.";
  expect(words()).toContain(said);
  await press(new RegExp(`^${said}`));
  expect(phone.opened.at(-1)).toBe(`/app-versions/${APP}`);
  const push = readPushData({ orgId: "o", kind: "workspace_app_update", workspaceAppId: APP });
  expect(hrefForPush(push)).toBe(`/app-versions/${APP}`);
});

test("a webhook paused by itself is named, apart from the app it is of", async () => {
  const paused = notification({
    id: "p",
    kind: "workspace_app_paused",
    actors: [],
    source: { workspaceAppId: APP, label: "Orders" },
    latest: { reason: "webhook", webhook: "payments" },
  });
  await show(<ActivityScreen />, { state: seedState({ notifications: [paused] }) });
  const said = "The webhook payments of Orders was paused because its calls kept failing";
  expect(words()).toContain(said);
  await press(new RegExp(`^${said}`));
  expect(phone.opened.at(-1)).toBe(`/app-manage/${APP}/webhooks/payments`);
});

test("so is a schedule of one", async () => {
  const paused = notification({
    id: "p",
    kind: "workspace_app_paused",
    actors: [],
    source: { workspaceAppId: APP, label: "Orders" },
    latest: { reason: "schedule", schedule: "morning" },
  });
  await show(<ActivityScreen />, { state: seedState({ notifications: [paused] }) });
  const said = "The schedule morning of Orders was paused because it kept failing";
  expect(words()).toContain(said);
  await press(new RegExp(`^${said}`));
  expect(phone.opened.at(-1)).toBe(`/app-manage/${APP}/schedules/morning`);
});

describe("its push", () => {
  const push = (data: object) =>
    hrefForPush(readPushData({ orgId: "o", kind: "workspace_app_notice", workspaceAppId: APP, ...data }));

  test("opens the page it names, on a route longer than an id too, and nothing outside the app", () => {
    const long = `/orders?note=${"a".repeat(600)}`;
    expect(push({ appHandle: "orders", appRoute: long })).toBe(`/apps/orders?route=${encodeURIComponent(long)}`);
    expect(push({ appHandle: "orders", appRoute: "//example.com" })).toBe("/apps/orders");
  });

  test("with several waiting, or an app that isn't open to me, opens what the app has for me", () => {
    expect(push({})).toBe(`/app-notices/${APP}`);
  });
});
