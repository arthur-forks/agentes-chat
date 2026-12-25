import { expect, test } from "bun:test";
import {
  type FakeAppAccess,
  fakeAccountOfKey,
  fakeAppAccess,
  fakeAppTools,
  fakeFilledAccounts,
} from "../../../web/test/fakes/workspace-apps";
import { asked, controls, type FakeState, phone, press, pressAction, seedState, show, type, words } from "../render";

const { AccountKeysScreen } = await import("../../src/features/workspace-apps/AccountKeys");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { ConnectAccountScreen } = await import("../../src/features/workspace-apps/ConnectAccount");

/* Many accounts of one kind that people fill in (ADR 0408 §7), on the phone: one more, and one of them anew. */

const withAccess = (access: Partial<FakeAppAccess>) =>
  seedState({ appAccesses: [fakeAppAccess(access)], appTools: [fakeAppTools()] });
const sent = (state: FakeState) => asked(state, "workspaceApps.connectAccount").map((args) => args.slice(2));
const row = (name: string) => controls().find((one) => one.startsWith(name)) ?? "";
const NORTH = fakeAccountOfKey("north", { connectedAs: "Client of the north" });

test("one more is asked for its name in the app before its fields, and several at once are left to the web", async () => {
  const state = withAccess(fakeFilledAccounts([]));
  await show(<AppManageTabScreen app="app-orders" tab="reach" />, { state });
  await pressAction(row("portal"), "Add accounts: portal");
  expect(phone.opened.at(-1)).toBe("/app-manage/app-orders/accounts/portal");
  await show(<AccountKeysScreen app="app-orders" account="portal" />, { state });
  expect(words()).toContain("Several at once are added on the web.");
  await press("Add one");
  expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=portal");
  await show(<ConnectAccountScreen app="app-orders" account="portal" />, { state });
  await type("User", "ana");
  await type("Password", "s3cret-of-ana");
  expect(words()).toContain("2 of 3 filled in");
  await type("Name in the app", "south");
  await press("Connect");
  expect(sent(state)).toEqual([
    ["portal", { key: "south", over: null, fields: { user: { value: "ana" }, password: { value: "s3cret-of-ana" } } }],
  ]);
  expect(words()).toContain("Connected as Client south");
});

test("one that stopped is filled in anew by its name, and one that works can be replaced", async () => {
  const broken = fakeAccountOfKey("south", { why: "app", said: "The password expired", connectedAs: null });
  const state = withAccess(fakeFilledAccounts([broken, NORTH]));
  await show(<AccountKeysScreen app="app-orders" account="portal" />, { state });
  expect(words()).toContain("1 connected · 1 needs reconnecting");
  await pressAction(row("Client of the north"), "Replace");
  expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=portal&of=north");
  await pressAction(row("south"), "Reconnect: south");
  expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=portal&of=south");
  await show(<ConnectAccountScreen app="app-orders" account="portal" of="south" />, { state });
  expect(words()).toContain("The password expired");
  await pressAction(row("Password"), "Change: Password");
  await type("Password", "another");
  await press("Reconnect");
  expect(sent(state)).toEqual([
    ["portal", { key: "south", over: "over south", fields: { user: { keep: true }, password: { value: "another" } } }],
  ]);
});
