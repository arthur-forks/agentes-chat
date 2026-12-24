import { describe, expect, test } from "bun:test";
import {
  type FakeWebhook,
  fakeHaltedCalls,
  fakeWebhook,
  fakeWebhookCall,
  fakeWebhooks,
} from "../../../web/test/fakes/workspace-app-webhooks";
import { type FakeAppAccess, fakeAppAccess, fakeAppTools } from "../../../web/test/fakes/workspace-apps";
import { asked, controls, type FakeState, phone, press, pressAction, seedState, show, words } from "../render";

const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppWebhookScreen } = await import("../../src/features/workspace-apps/AppWebhook");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");
const { hrefForPush, notificationHref } = await import("../../src/features/links/logic");

/* The addresses outside services call an app at (ADR 0406 §9, §10): the web's page, but for making another address. */

const stateOf = (hooks: FakeWebhook[], access: Partial<FakeAppAccess> = {}) =>
  seedState({ appTools: [fakeAppTools()], appAccesses: [fakeAppAccess({ ...fakeWebhooks(...hooks), ...access })] });
async function open(hook: Partial<FakeWebhook> = {}) {
  const state = stateOf([fakeWebhook("orders", hook)]);
  await show(<AppWebhookScreen app="orders" webhook="orders" />, { state });
  return state;
}
const calls = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`);
const row = (start: string) => controls().find((name) => name.startsWith(start)) ?? "";

test("among what an app reaches, a webhook's row says how it stands and opens its screen", async () => {
  const hook = fakeWebhook("orders", { halted: { count: 5, groups: [] } });
  await show(<AppManageTabScreen app="orders" tab="reach" />, { state: stateOf([hook]) });
  expect(words()).toContain("5 halted calls wait for a decision.");
  await press(/^orders/);
  expect(phone.opened).toEqual(["/app-manage/orders/webhooks/orders"]);
});

describe("a webhook's screen", () => {
  test("its address waits for a tap, and no other one is made here", async () => {
    const state = await open();
    expect(calls(state, "webhookAddress")).toEqual([]);
    expect(words()).not.toContain("api/app-hooks");
    await press("Show the address");
    expect(words()).toContain("https://chat.example.com/api/app-hooks/orders-1");
    expect(controls()).not.toContain("Make a new address");
  });

  test("Halted calls are tried again by group, and all dropped once a person says so", async () => {
    const groups = [fakeHaltedCalls(3), fakeHaltedCalls(2, { what: "gone", why: "not_declared", failure: null })];
    const state = await open({ halted: { count: 9, groups } });
    await pressAction(row("The order 3"), "Try again: The order 3 has no customer");
    expect(calls(state, "decideCalls").at(-1)?.at(3)).toEqual({ act: "retry", what: "failed 3" });
    await press("Discard all");
    expect(calls(state, "decideCalls")).toHaveLength(1);
    await press("Discard");
    expect(calls(state, "decideCalls").at(-1)?.at(3)).toEqual({ act: "discard", what: undefined });
  });

  test("whoever manages it outside the app's audience is told what is left out, and lets themselves in", async () => {
    const groups = [fakeHaltedCalls(3, { failure: { cause: "threw", error: null } })];
    const state = await open({ readsAll: false, halted: { count: 1, groups } });
    await press("Add me to its audience");
    expect(calls(state, "joinAudience")).toHaveLength(1);
  });

  test("one paused for its failures goes on from a tap", async () => {
    const state = await open({ pausedAt: "2026-12-23T12:00:00.000Z" });
    expect(words()).toContain("its calls kept failing");
    await press("Resume");
    expect(calls(state, "resumeWebhook")).toHaveLength(1);
    expect(words()).not.toContain("its calls kept failing");
  });

  test("the secret agentes.chat makes is shown once, and another takes a yes", async () => {
    const state = await open();
    await press("Replace the secret");
    expect(calls(state, "makeWebhookSecret")).toEqual([]);
    await press("Replace the secret");
    expect(calls(state, "makeWebhookSecret")).toHaveLength(1);
    expect(words()).toContain("whsec_made-up-for-a-test");
  });

  test("the record says what became of a call and why", async () => {
    await open({ calls: [fakeWebhookCall({ state: "refused", why: "signature", status: 401 })] });
    expect(words()).toContain("Turned away");
    expect(words()).toContain("The signature is missing or wrong");
  });

  test("taken back once a person says so, and asked for again while the live Version has it", async () => {
    const state = await open();
    await press("Take back");
    expect(calls(state, "changeAccess")).toEqual([]);
    await press("Take back");
    expect(calls(state, "changeAccess").at(-1)?.at(2)).toEqual({ webhooksOut: ["orders"] });
    expect(words()).toContain("Taken back. It answers nobody.");
    await press("Ask for approval");
    expect(calls(state, "changeAccess").at(-1)?.at(2)).toEqual({ webhooksAgain: ["orders"] });
    expect(phone.opened.at(-1)).toBe("/app-request/ask-1");
  });
});

test("its address on the web, a notice and a push about it open its screen", () => {
  const [org, app] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  expect(appLinkFromUrl(`https://chat.example.com/org/${org}/app-manage/orders/webhooks/payments`, org)).toEqual({
    href: "/app-manage/orders/webhooks/payments",
  });
  const at = `/app-manage/${app}/webhooks/payments` as const;
  const kind = "workspace_app_halted" as const;
  expect(notificationHref({ kind, source: { workspaceAppId: app }, latest: { webhook: "payments" } })).toBe(at);
  expect(hrefForPush({ orgId: org, kind, workspaceAppId: app, webhook: "payments" })).toBe(at);
});
