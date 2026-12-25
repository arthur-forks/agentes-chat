import { describe, expect, test } from "bun:test";
import type { WorkspaceAppReachRequest } from "@agenteschat/client";
import { ENG_ID, GENERAL_ID } from "../../../web/test/fake-api";
import { fakeAppHere, fakeMakes, fakePlacePiece, fakeReadPlace } from "../../../web/test/fakes/workspace-app-places";
import {
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppTools,
  fakeReachRequest,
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

const { AppRequestScreen } = await import("../../src/features/workspace-apps/AppRequest");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { ChannelMembersScreen } = await import("../../src/features/chat/ChannelMembers");

const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));
const named = (start: string) => controls().find((name) => name.startsWith(start)) ?? "";

/** Presses the button on the row that starts with these words. */
const on = (row: string, action: string) => pressAction(named(row), action);

/** #eng is private here. */
function seed(access: Partial<FakeAppAccess>, more: Partial<FakeState> = {}) {
  const state = seedState({ appAccesses: [fakeAppAccess(access)], appTools: [fakeAppTools()], ...more });
  const eng = state.channels.find(({ id }) => id === ENG_ID);
  if (eng) eng.visibility = "private";
  return state;
}

describe("a place an app asks to read, on the phone (ADR 0409 §6)", () => {
  const open = async (pieces: WorkspaceAppReachRequest["pieces"]) => {
    const state = seed({ request: fakeReachRequest({ pieces }) });
    await show(<AppRequestScreen id="ask-1" />, { state });
    return state;
  };
  const room = fakePlacePiece("room", { label: "Orders written there", history: true });

  test("a private channel is picked, says who may come to see it, and its history is asked for by itself", async () => {
    const state = await open([room]);
    expect(controls()).toContain("Approve (off)");
    const line = "Whoever manages apps can download its data.";
    expect(words()).not.toContain(line);
    await on("It can read a channel", "Pick a channel: Orders written there");
    await press(/^eng/);
    expect(words()).toContain(line);
    const far = "How far back it reads for “Orders written there”";
    await on(far, far);
    await press("With its history");
    await press("Approve");
    expect(sent(state, "decideRequest")).toEqual([
      ["ask-1", [{ id: "place:room", place: { channel: ENG_ID, history: true }, knowsPrivate: true }]],
    ]);
  });

  test("among others, picking a place ticks it, and a channel is read from now on", async () => {
    const state = await open([
      room,
      fakePlacePiece("docs", { is: "folder", label: "Notes" }),
      fakePlacePiece("wiki", { is: "wiki", label: "Rules" }),
    ]);
    await on("It can read a channel", "Pick a channel: Orders written there");
    await press(/^general/);
    // The wiki needs no pick, and the folder is left out.
    await press("Approve 2");
    expect(sent(state, "decideRequest")).toEqual([
      ["ask-1", [{ id: "place:room", place: { channel: GENERAL_ID, history: false } }, { id: "place:wiki" }]],
    ]);
  });

  test("opening it to everyone is not for somebody outside its private channels to allow", async () => {
    const privately = { places: [null], more: 0, member: false };
    const everyone = { id: "audience:everyone", kind: "audience", who: { type: "everyone" }, level: "use" } as const;
    await open([{ ...everyone, privately }]);
    expect(named("Everyone in the workspace")).toEndWith("(off)");
    expect(controls()).toContain("Approve 0 (off)");
  });
});

describe("the places an app was given, on the phone's Reach screen (ADR 0409 §14)", () => {
  const open = async (access: Partial<FakeAppAccess>) => {
    const state = seed(access);
    await show(<AppManageTabScreen app="orders" tab="reach" />, { state });
    return state;
  };

  test("one is taken back once a person says so, and asked for again", async () => {
    const state = await open({ places: [fakeReadPlace("room")] });
    expect(words()).toContain("17");
    await pressAction(named("#general"), "Take back #general");
    expect(sent(state, "changeAccess")).toEqual([]);
    await press("Take back");
    await on("Channel: ", "Ask for approval: Channel: The orders people write there");
    expect(sent(state, "changeAccess")).toEqual([
      ["app-orders", { placesOut: ["room"] }],
      ["app-orders", { placesAgain: ["room"] }],
    ]);
  });

  test("one it posts in says so, and what becomes of its posts before it is taken back", async () => {
    await open({ places: [fakeReadPlace("room", { posts: true, messages: false, reads: Array(14).fill(0) })] });
    expect(words()).toContain("Posts and reads the answers");
    expect(words()).not.toContain("Reads today");
    await pressAction(named("#general"), "Take back #general");
    expect(words()).toContain("Its earlier posts stay");
  });

  test("one whose channel turned private is the app's again only on a member's yes", async () => {
    const stopped = { private: true, stopped: "private" } as const;
    const state = await open({
      places: [
        fakeReadPlace("mine", { ...stopped, again: true }),
        fakeReadPlace("theirs", { ...stopped, place: null, member: false }),
      ],
    });
    expect(actionsOf(named("A private channel you aren't in"))).toEqual(["Take back A private channel you aren't in"]);
    await on("#general", "Let it back in: #general");
    expect(sent(state, "changeAccess")).toEqual([]);
    await press("Let it back in");
    expect(sent(state, "changeAccess")).toEqual([["app-orders", { placesOn: ["mine"] }]]);
  });

  test("asking people to let it read in their name says how many do, and is taken back from all at once", async () => {
    const view = { label: "Orders", approvedAt: "2026-12-23T12:00:00.000Z", used: true, hears: false, lent: 7 };
    const state = await open({ places: [], view });
    expect(words()).toContain("People who let it: 7");
    await on("Reads in people's names", "Take back Reads in people's names");
    expect(document.querySelector('[role="alertdialog"]')?.getAttribute("aria-label")).toBe(
      "Stop Orders reading in people's names?",
    );
    await press("Take back");
    await on("Reads in people's names", "Ask for approval: Reads in people's names");
    expect(sent(state, "changeAccess")).toEqual([
      ["app-orders", { viewOut: true }],
      ["app-orders", { viewAgain: true }],
    ]);
  });

  test("what it makes in the workspace is a row for each kind, and what becomes of it is said before it is taken back", async () => {
    const state = await open({ places: [], makes: [fakeMakes("files"), fakeMakes("tasks")] });
    expect(words()).toContain("It can create files in the Drive");
    await on("It can create tasks", "Take back It can create tasks");
    expect(words()).toContain("What it created stays");
    await press("Take back");
    await on("It can create tasks", "Ask for approval: It can create tasks");
    expect(sent(state, "changeAccess")).toEqual([
      ["app-orders", { makesOut: ["tasks"] }],
      ["app-orders", { makesAgain: ["tasks"] }],
    ]);
  });
});

test("a channel's people come after the apps that read it, and one I may not use opens nothing", async () => {
  const apps = [
    fakeAppHere(),
    fakeAppHere({ id: "app-pay", handle: "pay", name: "Payments", opens: false, history: true, posts: true }),
    fakeAppHere({ id: "app-search", handle: "search", name: "Search", messages: false, lentBy: ["Ana Lima"] }),
  ];
  const state = seed(
    {},
    { workspaceAppList: { on: true, ask: null, apps: [] }, appPlaces: { channels: { [GENERAL_ID]: apps } } },
  );
  await show(<ChannelMembersScreen channelId={GENERAL_ID} />, { state });
  expect(words()).toContain("Apps here · 3");
  expect(words()).toContain("Payments");
  expect(words()).toContain("Reads the whole history · Posts");
  expect(words()).toContain("In the name of Ana Lima");
  expect(named("Payments")).toEndWith("(off)");
  await press(/^Orders/);
  expect(phone.opened.at(-1)).toBe("/apps/orders");
});
