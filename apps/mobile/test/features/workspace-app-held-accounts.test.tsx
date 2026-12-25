import { describe, expect, test } from "bun:test";
import type { WorkspaceAppAccount } from "@agenteschat/client";
import { fakeFailure } from "../../../web/test/fakes/workspace-app-executions";
import {
  type FakeAppAccess,
  fakeAccountOfKey,
  fakeAccounts,
  fakeAppAccess,
  fakeAppEntry,
  fakeAppTools,
  fakeHeldAccount,
  fakeManyAccounts,
} from "../../../web/test/fakes/workspace-apps";
import {
  actionsOf,
  asked,
  controls,
  type FakeState,
  phone,
  press,
  pressAction,
  seedState,
  show,
  words,
} from "../render";

const { AccountKeysScreen } = await import("../../src/features/workspace-apps/AccountKeys");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { ConnectAccountScreen } = await import("../../src/features/workspace-apps/ConnectAccount");
const { LendingScreen } = await import("../../src/features/workspace-apps/Lending");

/* An account an app signs in to by itself (ADR 0408 §8), on the phone. */

const HELD = "This app holds its own sign-in to phones.example.com, and its code can read it.";
const PAGE = "/apps/orders?route=%2Fphones";
const withAccess = (access: Partial<FakeAppAccess>, more: Partial<FakeState> = {}) =>
  seedState({
    appAccesses: [fakeAppAccess(access)],
    appTools: [fakeAppTools()],
    workspaceAppList: { on: true, ask: null, apps: [fakeAppEntry("orders")] },
    ...more,
  });
const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(2));
const row = (name: string) => controls().find((one) => one.startsWith(name)) ?? "";
const own = (over: Partial<WorkspaceAppAccount> = {}) =>
  fakeHeldAccount({
    own: { away: false, newHosts: [], takenBackAt: null },
    form: { over: null, fields: [] },
    ...over,
  });

test("its screen says that the app's code can read the sign-in, and leads to the app's page", async () => {
  await show(<ConnectAccountScreen app="app-orders" account="phone" />, { state: withAccess(fakeAccounts(own())) });
  // Of one's own the app asks first whether it may hold it.
  expect(controls()).toContain("Allow");
  await show(<ConnectAccountScreen app="app-orders" account="phone" />, {
    state: withAccess(fakeAccounts(fakeHeldAccount())),
  });
  expect(words()).toContain(HELD);
  await press("Open the app's page");
  expect(phone.opened.at(-1)).toBe(PAGE);
});

test("one of my own is let, and then the app's page opens where I sign in", async () => {
  const state = withAccess(fakeAccounts(own()));
  await show(<LendingScreen app="app-orders" />, { state });
  expect(words()).toContain(HELD);
  await press("Allow");
  expect(sent(state, "connectAccount")).toEqual([
    ["phone", { over: null, lends: { away: false, hosts: ["phones.example.com"] } }],
  ]);
  expect(phone.opened.at(-1)).toBe(PAGE);
});

describe("many of a kind", () => {
  const team = [
    fakeAccountOfKey("sales", { connectedAs: "+55 11 5555 0101", why: "app", said: "The phone was removed" }),
    fakeAccountOfKey("support", { connectedAs: "+55 11 5555 0102" }),
  ];

  test("open in a list from the manage page, each disconnected alone after what that does", async () => {
    const state = withAccess(fakeManyAccounts(team));
    await show(<AppManageTabScreen app="app-orders" tab="reach" />, { state });
    expect(words()).toContain("1 connected · 1 needs reconnecting");
    await pressAction(row("phone"), "See them: phone");
    expect(phone.opened.at(-1)).toBe("/app-manage/app-orders/accounts/phone");
    await show(<AccountKeysScreen app="app-orders" account="phone" />, { state });
    expect(words()).toContain("The phone was removed");
    await pressAction(row("+55 11 5555 0101"), "Reconnect: +55 11 5555 0101");
    expect(phone.opened.at(-1)).toBe(PAGE);
    expect(actionsOf(row("+55 11 5555 0102"))).not.toContain("Reconnect: +55 11 5555 0102");
    await pressAction(row("+55 11 5555 0102"), "Disconnect");
    expect(sent(state, "disconnectAccount")).toEqual([]);
    await press("Disconnect");
    expect(sent(state, "disconnectAccount")).toEqual([["phone", "support"]]);
    expect(words()).not.toContain("+55 11 5555 0102");
  });
});

test("a change its code never took is told again, or let go of after what that leaves", async () => {
  const changes = {
    ...{ account: "phone", count: 1, since: "2026-12-23T12:00:00.000Z" },
    failure: fakeFailure("The service answered 503"),
  };
  const state = withAccess({}, { appActivity: { changes } });
  await show(<AppManageTabScreen app="app-orders" tab="activity" />, { state });
  expect(words()).toContain("The app couldn't handle 1 change to this account");
  expect(words()).toContain("The service answered 503");
  await pressAction(row("phone"), "Discard");
  expect(sent(state, "decideAccountChanges")).toEqual([]);
  await press("Discard");
  expect(sent(state, "decideAccountChanges")).toEqual([["phone", "discard"]]);
});
