import { describe, expect, test } from "bun:test";
import {
  type FakeListener,
  fakeEnding,
  fakeListener,
  fakeListenerPiece,
} from "../../../web/test/fakes/workspace-app-listeners";
import {
  ARCHIVED,
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppTools,
  fakeReachRequest,
} from "../../../web/test/fakes/workspace-apps";
import { asked, controls, phone, press, pressAction, seedState, show, words } from "../render";

const { AppListenerScreen } = await import("../../src/features/workspace-apps/AppListener");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppRequestScreen } = await import("../../src/features/workspace-apps/AppRequest");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");
const { notificationHref } = await import("../../src/features/links/logic");

/* Code of an app's own that keeps running (ADR 0407 §10), as on the web. */

const AT = "2026-12-23T12:00:00.000Z";
const NUMBER = "+55 11 5550-0101";
const stateOf = (runs: FakeListener[], over: Partial<FakeAppAccess> = {}) =>
  seedState({ appTools: [fakeAppTools()], appAccesses: [fakeAppAccess({ runs, ...over })] });
async function open(over: Partial<FakeListener> = {}) {
  const state = stateOf([fakeListener("l1", { key: NUMBER, ...over })]);
  await show(<AppListenerScreen app="orders" id="l1" />, { state });
  return () => asked(state, "workspaceApps.changeListener").map((args) => args.at(3));
}

test("on the Activity screen each is a row that says how it stands, and a Halted one waits for a person", async () => {
  const state = stateOf([
    fakeListener("l1", { key: NUMBER, state: "halted", haltedFor: "endings", restarts: 5 }),
    fakeListener("l2", { key: "+55 11 5550-0102", status: "Connected" }),
  ]);
  await show(<AppManageTabScreen app="orders" tab="activity" />, { state });
  expect(words()).toContain("Ended 5 times in a row");
  await press(/^whatsapp.*Ended 5 times/s);
  expect(phone.opened.at(-1)).toBe("/app-manage/orders/listeners/l1");
  await press(/5550-0102.*Connected/s);
  expect(phone.opened.at(-1)).toBe("/app-manage/orders/listeners/l2");
});

describe("a Listener's screen", () => {
  test("a person stops it, starts it and starts it anew from there", async () => {
    const changes = await open({ status: "Connected" });
    expect(words()).toContain("Connected");
    await press("Restart");
    await press("Stop");
    expect(words()).toContain("The app can't start it, only a person can");
    await press("Start");
    expect(changes()).toEqual(["restart", "stop", "start"]);
  });

  test("a Halted one says why, what it failed with and what it logged", async () => {
    const log = [{ level: "error", text: "Could not dial", at: AT }];
    await open({ state: "halted", haltedFor: "endings", endings: [fakeEnding()], log });
    expect(words()).toContain("Ended 5 times in a row.");
    expect(words()).toContain("The connection dropped");
    expect(words()).toContain("Could not dial");
  });

  test("outside the app's audience only the facts are read, with the way in", async () => {
    await open({ readsAll: false, status: "Joana's number", endings: [fakeEnding()], log: [] });
    expect(words()).not.toContain("Joana");
    expect(words()).not.toContain("The connection dropped");
    expect(words()).toContain("Its code failed");
    expect(controls()).toContain("Add me to its audience");
  });

  test("nothing is decided on one of an Archived app", async () => {
    await open({ state: "paused", standing: ARCHIVED });
    expect(words()).toContain("Orders is archived");
    for (const act of ["Start", "Stop", "Restart"]) expect(controls()).not.toContain(act);
  });
});

describe("among what an app reaches", () => {
  test("one is taken back once a person says so, and asked for again", async () => {
    const state = stateOf([], { listeners: [{ listener: "whatsapp", approvedAt: AT, used: true, keys: 3 }] });
    await show(<AppManageTabScreen app="orders" tab="reach" />, { state });
    expect(words()).toContain("The app started 3");
    const row = () => controls().find((name) => name.startsWith("whatsapp")) ?? "";
    await pressAction(row(), "Take back whatsapp");
    expect(asked(state, "workspaceApps.changeAccess")).toEqual([]);
    await press("Take back");
    expect(words()).toContain("The live Version still has it, and it doesn't run");
    await pressAction(row(), "Ask for approval: whatsapp");
    expect(asked(state, "workspaceApps.changeAccess").at(-1)?.at(2)).toEqual({ listenersAgain: ["whatsapp"] });
  });

  test("a request says that it always runs and where it may hold a connection open", async () => {
    const request = fakeReachRequest({ pieces: [fakeListenerPiece("whatsapp", { hosts: ["*.example.com"] })] });
    await show(<AppRequestScreen id={request.id} />, { state: stateOf([], { request }) });
    expect(words()).toContain("keep the Listener whatsapp running all the time");
    expect(words()).toContain("hold a connection open to *.example.com");
  });
});

test("its address on the web opens its screen, and a notice about Halted ones what the app does", () => {
  const [org, app] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  expect(appLinkFromUrl(`https://chat.example.com/org/${org}/app-manage/orders/listeners/l1`, org)).toEqual({
    href: "/app-manage/orders/listeners/l1",
  });
  const latest = { listener: "whatsapp", reason: "endings", halted: 1 } as const;
  expect(notificationHref({ kind: "workspace_app_halted", source: { workspaceAppId: app }, latest })).toBe(
    `/app-manage/${app}/activity`,
  );
});
