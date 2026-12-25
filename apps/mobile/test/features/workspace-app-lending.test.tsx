import { describe, expect, test } from "bun:test";
import type { AppNotification, WorkspaceAppAccount } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import {
  type FakeAppAccess,
  fakeAccountField,
  fakeAccounts,
  fakeAppAccess,
  fakeAppEntry,
  fakeAppView,
  fakeLentView,
  fakeOwnAccount,
  fakeViewRead,
  fakeWorkspaceApp,
  READY,
} from "../../../web/test/fakes/workspace-apps";
import { given } from "../native";
import {
  actionsOf,
  asked,
  controls,
  type FakeState,
  phone,
  press,
  pressAction,
  Stacked,
  seedState,
  settle,
  show,
  swipeBack,
  type,
  words,
} from "../render";

const AppAccountRoute = (await import("../../app/(app)/(main)/app-account/[app]")).default;
const AppLendRoute = (await import("../../app/(app)/(main)/app-lend/[app]")).default;
const LentAppRoute = (await import("../../app/(app)/(main)/lent-app/[app]")).default;
const LentAppsRoute = (await import("../../app/(app)/(main)/me/lent-apps")).default;
const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");
const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { MeScreen } = await import("../../src/features/me/MeScreen");
const { hrefForPush } = await import("../../src/features/links/logic");
const { readPushData } = await import("../../src/lib/push-payload");

/* What a person lends an app of their own, on the phone: the card, the strip and their settings (ADR 0409 §8). */

const SCREENS = {
  "/app-account/[app]": AppAccountRoute,
  "/app-lend/[app]": AppLendRoute,
  "/lent-app/[app]": LentAppRoute,
};
const lender = (held: WorkspaceAppAccount[], access: Partial<FakeAppAccess> = {}, more: Partial<FakeState> = {}) =>
  seedState({
    openedApps: [fakeWorkspaceApp()],
    appAccesses: [fakeAppAccess({ ...fakeAccounts(...held), ...access })],
    ...more,
  });
const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(2));
async function openApp(state: FakeState) {
  await show(<Stacked first={<AppScreen app="orders" />} screens={SCREENS} />, { state });
  return state;
}
async function openLent(state: FakeState, first = <LentAppsRoute />) {
  await show(<Stacked first={first} screens={SCREENS} />, { state });
  return state;
}
const page = () => document.querySelector<HTMLElement>("[data-web-view]");
const row = (start: string) => controls().find((name) => name.startsWith(start)) ?? "";
const fillIn = async () => {
  await type("User", "ana");
  await type("Password", "s3cret-of-ana");
  await press("Connect");
  await press("Done");
};

const CARD = "Let Orders use your account?";
const mail = (over: Parameters<typeof fakeOwnAccount>[1] = {}) => fakeOwnAccount("mail", over);
const connected = (over: Parameters<typeof fakeOwnAccount>[1] = {}) =>
  mail({
    state: "connected",
    form: {
      over: "c-1",
      fields: [fakeAccountField("password", { label: "Password", kept: { item: null, vault: false, by: null } })],
    },
    ...over,
  });

describe("before the app's page opens on the phone", () => {
  test("the card stands in its place; allowed, the account is connected for while they use it, and the page opens", async () => {
    const state = await openApp(lender([mail()]));
    expect(words()).toContain(CARD);
    expect(words()).toContain("Only in what you do with the app, on its page or through an agent.");
    expect(page()).toBeNull();
    expect(asked(state, "workspaceApps.opened")).toEqual([]);
    await press("Allow");
    await fillIn();
    expect(sent(state, "connectAccount")).toMatchObject([
      ["mail", { lends: { away: false, hosts: ["api.example.com"] } }],
    ]);
    expect(page()).toBeTruthy();
    expect(controls()).not.toContain("Review");
  });

  test("of several, each at its own level, one after another, and the one left out is a no", async () => {
    const state = await openApp(lender([mail(), fakeOwnAccount("shop"), fakeOwnAccount("books")]));
    await pressAction(row("books"), "When Orders may use books");
    await press("Also when I'm away");
    expect(words()).toContain("Also in work the app does while you aren't there");
    await press(row("shop"));
    await press("Allow");
    await fillIn();
    await fillIn();
    expect(sent(state, "connectAccount")).toMatchObject([
      ["mail", { lends: { away: false } }],
      ["books", { lends: { away: true } }],
    ]);
    expect(sent(state, "answerLending")).toEqual([[{ accounts: ["shop"], view: false }]]);
    expect(page()).toBeTruthy();
    expect(words()).toContain("Orders doesn't use your account shop.");
  });

  test("back from the account's screen, the card stands with what they had chosen", async () => {
    const state = await openApp(lender([mail()]));
    await pressAction(row("mail"), "When Orders may use mail");
    await press("Also when I'm away");
    await press("Allow");
    await swipeBack();
    expect(words()).toContain(CARD);
    expect(words()).toContain("Also in work the app does while you aren't there");
    expect(sent(state, "answerLending")).toEqual([]);
    expect(page()).toBeNull();
  });

  test("after Not now the page opens under a strip that leads back, and the card comes no more by itself", async () => {
    const state = await openApp(lender([mail()]));
    await press("Not now");
    expect(sent(state, "answerLending")).toEqual([[{ accounts: ["mail"], view: false }]]);
    expect(page()).toBeTruthy();
    // On the next visit too.
    await openApp(state);
    expect(words()).not.toContain(CARD);
    expect(page()).toBeTruthy();
    await press("Review");
    expect(words()).toContain(CARD);
    await press("Allow");
    await fillIn();
    expect(controls()).not.toContain("Review");
    expect(words()).not.toContain(CARD);
    expect(sent(state, "connectAccount")).toHaveLength(1);
  });
});

describe("over the app's page on the phone", () => {
  test("a new address is agreed to in place", async () => {
    const state = await openApp(lender([connected({ own: { newHosts: ["files.example.com"] } })]));
    await press("Review");
    expect(words()).toContain("It asks to use it at a new address too: files.example.com.");
    await press("Allow");
    expect(sent(state, "lendAccount")).toEqual([["mail", { away: false, over: "c-1" }]]);
    expect(controls()).not.toContain("Review");
    expect(controls()).not.toContain("Allow");
  });

  test("the page's own button asks for the account it names, once the person touched it", async () => {
    const both = [mail(), fakeOwnAccount("shop")];
    await openApp(lender(both, { answered: ["mail", "shop"] }));
    const at = page() as HTMLElement;
    const post = async (data: string) => {
      await act(async () => given.get(at)?.onMessage({ nativeEvent: { data } }));
      await settle();
    };
    await post(READY);
    const before = phone.opened.length;
    const says = (message: object) => post(JSON.stringify({ agentes: 1, ...message }));
    await says({ type: "review" });
    await says({ type: "connect", account: "mail" });
    expect(phone.opened).toHaveLength(before);
    await act(async () => void fireEvent.touchStart(at));
    await says({ type: "review", what: "shop" });
    expect(row("shop")).toBeTruthy();
    expect(row("mail")).toBe("");
    await press("Not now");
    await act(async () => void fireEvent.touchStart(at));
    await says({ type: "connect", account: "mail" });
    expect(words()).toContain(CARD);
    expect(row("mail")).toBeTruthy();
  });
});

describe("in the person's settings on the phone", () => {
  const several = () => ({
    workspaceAppList: {
      on: true,
      ask: null,
      apps: [
        fakeAppEntry("orders", { name: "Orders" }),
        fakeAppEntry("stock", { name: "Stock", muted: true }),
        fakeAppEntry("agenda", { name: "Agenda" }),
      ],
    },
  });
  const names = () => ["Orders", "Stock", "Agenda"].filter((name) => row(name));

  test("each app says what it holds, found by its name and by a filter, and opens its own page", async () => {
    await openLent(lender([connected({ state: "needs_reconnect" })], {}, several()));
    expect(words()).toContain("Uses your account mail");
    expect(words()).toContain("An account needs reconnecting");
    await press("Holding something");
    expect(names()).toEqual(["Orders"]);
    await press("Muted");
    expect(names()).toEqual(["Stock"]);
    await press("All");
    await type("Search apps", "agen");
    expect(names()).toEqual(["Agenda"]);
    await type("Search apps", "");
    await press(row("Orders"));
    expect(phone.opened.at(-1)).toBe("/lent-app/orders");
    expect(words()).toContain("What it holds of yours");
  });

  const openOne = async (held: WorkspaceAppAccount[]) => {
    const state = await openLent(lender(held));
    await press(row("Orders"));
    return state;
  };

  test("one is taken back once the person reads what stops, and it says so from then on", async () => {
    const state = await openOne([connected()]);
    await pressAction(row("mail"), "Take it back");
    expect(words()).toContain("Orders stops using it now");
    await press("Keep it");
    expect(sent(state, "takeBackAccount")).toEqual([]);
    await pressAction(row("mail"), "Take it back");
    await press("Take it back");
    expect(sent(state, "takeBackAccount")).toEqual([["mail"]]);
    expect(words()).toContain("You took it back");
    expect(actionsOf(row("mail"))).toEqual([]);
  });

  test("the level is changed on the same card, with today's choice set", async () => {
    const state = await openOne([connected({ own: { away: true } })]);
    await pressAction(row("mail"), "Change: mail");
    expect(words()).toContain("Also in work the app does while you aren't there");
    expect(controls()).toContain("Allow (off)");
    await pressAction(row("mail"), "When Orders may use mail");
    await press("While I use it");
    await press("Allow");
    expect(sent(state, "lendAccount")).toEqual([["mail", { away: false, over: "c-1" }]]);
    expect(controls()).not.toContain("Allow");
    expect(words()).toContain("While I use it");
  });

  test("one that stopped is connected again there, at the level it was lent at", async () => {
    const state = await openOne([connected({ state: "needs_reconnect", own: { away: true } })]);
    await pressAction(row("mail"), "Reconnect: mail");
    await press("Reconnect");
    expect(sent(state, "connectAccount")).toMatchObject([["mail", { over: "c-1", lends: { away: true } }]]);
  });

  test("the app is muted there", async () => {
    const state = await openOne([]);
    await press(/^Mute/);
    expect(asked(state, "workspaceApps.mute").map((args) => args.slice(1))).toEqual([["app-orders", true]]);
  });

  test("the app's own page and Você lead there, and there is no such row where the server runs no apps", async () => {
    await openApp(lender([connected()]));
    await press("What it holds of yours");
    expect(phone.opened.at(-1)).toBe("/lent-app/orders");
    await show(<MeScreen />, { state: lender([]) });
    await press("Workspace apps");
    expect(phone.opened.at(-1)).toBe("/me/lent-apps");
    const off = { workspaceAppList: { on: false, ask: null, apps: [] }, openedApps: [] };
    await show(<MeScreen />, { state: lender([], {}, off) });
    expect(controls()).not.toContain("Workspace apps");
  });
});

describe("what they can see of the workspace, on the phone", () => {
  const ASKS = "Let Orders read in your name?";
  const SEES = "What you can see";
  const FAR = `How far back it reads for ${SEES}`;

  test("the card says what others may come to see, and is let as chosen", async () => {
    const state = await openApp(lender([], { mine: fakeAppView() }));
    expect(words()).toContain(ASKS);
    expect(words()).toContain("Everyone who uses the app may see what it shows from there.");
    expect(words()).toContain("Whoever manages apps can download its data.");
    expect(page()).toBeNull();
    await pressAction(row(SEES), `When Orders may use ${SEES}`);
    await press("Also when I'm away");
    await pressAction(row(FAR), FAR);
    await press("With its history");
    await press("Allow");
    expect(sent(state, "lendView")).toEqual([[{ away: true, history: true }]]);
    expect(page()).toBeTruthy();
    expect(controls()).not.toContain("Review");
  });

  test("after Not now the strip leads back to it", async () => {
    const state = await openApp(lender([], { mine: fakeAppView() }));
    await press("Not now");
    expect(sent(state, "answerLending")).toEqual([[{ accounts: [], view: true }]]);
    expect(words()).toContain("Orders reads nothing of the workspace in your name.");
    await press("Review");
    await press("Allow");
    expect(sent(state, "lendView")).toEqual([[{ away: false, history: false }]]);
    expect(controls()).not.toContain("Review");
  });

  test("in their settings it is changed and taken back, with nothing read yet", async () => {
    const state = await openLent(lender([], { mine: fakeLentView() }));
    expect(words()).toContain("Reads in your name");
    await press(row("Orders"));
    expect(words()).toContain("It read nothing in your name in the last 90 days.");
    await pressAction(row(SEES), `Change: ${SEES}`);
    expect(words()).toContain(ASKS);
    await press("Not now");
    await pressAction(row(SEES), "Take it back");
    expect(words()).toContain("It stops reading at once.");
    await press("Take it back");
    expect(sent(state, "takeBackView")).toHaveLength(1);
    expect(words()).toContain("You took it back");
    expect(actionsOf(row(SEES))).toEqual([]);
  });

  test("what it read is listed, one while they were away opens its facts, and a kind is picked", async () => {
    const inMyName = [
      fakeViewRead({ away: { by: "schedule", name: "digest", ended: "failed" } }),
      fakeViewRead({ kind: "files", channel: null, items: 1200 }),
    ];
    const state = await openLent(lender([], { mine: fakeLentView(), inMyName }));
    await press(row("Orders"));
    expect(words()).toContain("Items: 1,200. Reads: 3.");
    await press("Tasks");
    expect(sent(state, "viewReads").at(-1)).toMatchObject([{ kind: "tasks" }]);
    expect(words()).toContain("It read nothing like this in your name.");
    await press("All");
    await press(row("#sales"));
    expect(words()).toContain("How it ended");
  });

  test("one that is closed to them since says so, with what it read, and opens nothing", async () => {
    await openLent(lender([], { closed: true, inMyName: [fakeViewRead()] }));
    await press(row("Orders"));
    expect(words()).toContain("This app isn't open to you any more.");
    expect(words()).toContain("What it read in your name");
    expect(controls()).not.toContain("Open app");
  });
});

test("a notice about an account of their own opens their settings, from the inbox and from its push", async () => {
  const at = new Date().toISOString();
  const id = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0003";
  const notice = {
    id,
    kind: "workspace_app_account",
    waiting: true,
    count: 1,
    actors: [],
    source: { workspaceAppId: id, label: "Orders", own: true },
    latest: { title: "mail", text: "", reason: "new_host" },
    readAt: null,
    doneAt: null,
    createdAt: at,
    updatedAt: at,
  } as unknown as AppNotification;
  await show(<ActivityScreen />, { state: seedState({ notifications: [notice] }) });
  await press(/Orders asks to use your account at a new address/);
  expect(phone.opened.at(-1)).toBe(`/lent-app/${id}`);
  const push = (data: object) =>
    hrefForPush(readPushData({ orgId: "o", kind: "workspace_app_account", workspaceAppId: id, ...data }));
  expect(push({ own: "true" })).toBe(`/lent-app/${id}`);
  expect(push({})).toBe(`/app-manage/${id}`);
  // Another one the app asks for: its page, whose card asks.
  expect(push({ appHandle: "orders" })).toBe("/apps/orders");
});
