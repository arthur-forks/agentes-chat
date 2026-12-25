import { describe, expect, test } from "bun:test";
import type { Message, WorkspaceAppHandOffPage } from "@agenteschat/client";
import { fakeExecution } from "../../../web/test/fakes/workspace-app-executions";
import {
  type FakeHandOffs,
  fakeAskedPerson,
  fakeHandOff,
  fakeOpenBrowser,
  fakePersonPiece,
} from "../../../web/test/fakes/workspace-app-hand-offs";
import { fakeAppAccess, fakeAppTools, fakeReachRequest } from "../../../web/test/fakes/workspace-apps";
import { asked, controls, ENG_ID, type FakeState, phone, press, pressAction, seedState, show, words } from "../render";

const { MessageRow } = await import("../../src/features/chat/MessageRow");
const { AppHandOffScreen, AppWatchScreen } = await import("../../src/features/workspace-apps/HandOff");
const { AppExecutionScreen } = await import("../../src/features/workspace-apps/AppExecution");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppRequestScreen } = await import("../../src/features/workspace-apps/AppRequest");

/* A page of an app's browser that needs a person (ADR 0411 §10), on the phone. */

const DOING = "Solve the captcha of the tax portal";
const TAKE = "Take control";
const page = (over: Partial<WorkspaceAppHandOffPage> = {}) => ({ ...fakeHandOff(), mine: false, ...over });
const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`);
const shown = () => words();

/** `permissions`: of a member who has these and no more. */
const withRights = (state: FakeState, permissions: string[] | undefined) => {
  const org = state.me?.organizations[0];
  if (org && permissions) Object.assign(org, { role: "member", permissions });
  return state;
};
const card = async (
  over: Partial<WorkspaceAppHandOffPage>,
  { permissions, ...hands }: FakeHandOffs & { permissions?: string[] } = {},
) => {
  const one = page(over);
  const { mine: _, ...handOff } = one;
  const state = withRights(seedState({ appHandOffs: { pages: [one], ...hands } }), permissions);
  const message: Message = {
    ...{ id: "m-hand", channelId: ENG_ID, threadId: null, author: { type: "app", id: "app-orders" }, body: DOING },
    ...{ mentionedAgentIds: [], agentRunId: null, createdAt: new Date().toISOString() },
    meta: { app: { workspace: true, id: "app-orders", handle: "orders", name: "Orders" }, handOff },
  };
  await show(<MessageRow message={message} grouped={false} meId="u-walter" />, { state });
  return state;
};

describe("the card in its channel", () => {
  test("says once what it waits for, on which computer and until when, and taking it opens the page", async () => {
    const state = await card({});
    expect(shown().split(DOING)).toHaveLength(2);
    expect(shown()).toMatch(/Office Mac · .+\d/);
    await press(TAKE);
    expect(sent(state, "takeHandOff")).toEqual([["hand-1"]]);
    expect(phone.opened).toEqual(["/app-hand-off/hand-1"]);
  });

  test("offers nothing once it is over, and says how it ended", async () => {
    await card({ state: "out_of_time", endedAt: new Date().toISOString() });
    expect(shown()).toContain("Nobody did it in time.");
    expect(controls()).not.toContain(TAKE);
  });

  test("watching it and its execution are for whoever may", async () => {
    await card({}, { permissions: [] });
    for (const name of ["Watch", "Execution"]) expect(controls()).not.toContain(name);
    await card({}, { permissions: ["manage_apps", "control_browsers"] });
    await press("Watch");
    await press("Execution");
    expect(phone.opened).toEqual(["/app-watch/orders/e-1/visit-1", "/app-manage/orders/executions/e-1"]);
  });
});

describe("the page itself", () => {
  const at = async (over: Partial<WorkspaceAppHandOffPage>, hands: FakeHandOffs = {}) => {
    const state = seedState({ appHandOffs: { pages: [page(over)], ...hands } });
    await show(<AppHandOffScreen id="hand-1" />, { state });
    return state;
  };

  test("is seen only by whoever took it, who types there and says it is done", async () => {
    const state = await at({});
    expect(shown()).not.toContain("portal.example.com");
    await press(TAKE);
    expect(shown()).toContain("portal.example.com");
    await press("Go back");
    expect(sent(state, "pressOnHandOff")).toEqual([["hand-1", { events: [], back: true }]]);
    await press("Done");
    expect(sent(state, "endHandOff")).toEqual([["hand-1", "done"]]);
    expect(shown()).not.toContain("portal.example.com");
  });

  test("going away leaves it for somebody else", async () => {
    const state = await at({ state: "held", mine: true, controller: { id: "u-walter", name: "Walter" } });
    await press("Leave");
    expect(sent(state, "leaveHandOff")).toEqual([["hand-1"]]);
    expect(controls()).toContain(TAKE);
  });

  test("one that somebody else has says who, and offers no control", async () => {
    await at({ state: "held", controller: { id: "u-ana", name: "Ana Souza" }, takenAt: new Date().toISOString() });
    expect(shown()).toContain("Ana Souza");
    expect(shown()).not.toContain("portal.example.com");
    expect(controls()).not.toContain(TAKE);
  });

  test("one that isn't there for me says so", async () => {
    await show(<AppHandOffScreen id="nothing" />, { state: seedState({}) });
    expect(controls()).not.toContain(TAKE);
    expect(shown()).toContain("isn't here anymore");
  });
});

describe("watching it", () => {
  test("from its execution, view only", async () => {
    const browsers = [fakeOpenBrowser({ held: "waiting", heldAt: new Date().toISOString() })];
    const state = seedState({
      appAccesses: [fakeAppAccess()],
      appTools: [fakeAppTools()],
      appActivity: { executions: [fakeExecution("1", { browsers, watch: true })] },
    });
    await show(<AppExecutionScreen app="orders" id="1" />, { state });
    const row = controls().find((name) => name.startsWith("Office Mac")) ?? "";
    await pressAction(row, "Watch: Office Mac");
    expect(phone.opened).toEqual(["/app-watch/orders/1/visit-1"]);
    await show(<AppWatchScreen app="orders" execution="1" visit="visit-1" />, { state });
    expect(shown()).toContain("portal.example.com");
    expect(sent(state, "pressOnHandOff")).toEqual([]);
  });

  test("shows nothing of it while a person has control", async () => {
    await show(<AppWatchScreen app="orders" execution="1" visit="visit-1" />, {
      state: seedState({ appHandOffs: { shows: "hidden" } }),
    });
    expect(shown()).not.toContain("portal.example.com");
  });
});

describe("whom an app may ask", () => {
  test("is picked by whoever approves it", async () => {
    const request = fakeReachRequest({ pieces: [fakePersonPiece("helper")] });
    const state = seedState({ appAccesses: [fakeAppAccess({ request })], appTools: [fakeAppTools()] });
    await show(<AppRequestScreen id="ask-1" />, { state });
    expect(controls()).toContain("Approve (off)");
    const row = controls().find((name) => name.includes("Solving a captcha")) ?? "";
    await pressAction(row, "Pick a person: Solving a captcha");
    await press(/^João/);
    await press("Approve");
    expect(sent(state, "decideRequest").map((args) => args.slice(1))).toEqual([
      ["ask-1", [{ id: "person:helper", person: "u-joao" }]],
    ]);
  });

  test("is taken back once a person says so, and asked for again", async () => {
    const state = seedState({
      appAccesses: [fakeAppAccess({ people: [fakeAskedPerson("helper")] })],
      appTools: [fakeAppTools()],
    });
    await show(<AppManageTabScreen app="orders" tab="reach" />, { state });
    await pressAction(controls().find((name) => name.startsWith("Ana Souza")) ?? "", "Take back Ana Souza");
    expect(sent(state, "changeAccess")).toEqual([]);
    await press("Take back");
    const again = controls().find((name) => name.includes("Solving a captcha")) ?? "";
    await pressAction(again, "Ask for approval: Person: Solving a captcha");
    expect(sent(state, "changeAccess").map((args) => args.at(-1))).toEqual([
      { peopleOut: ["helper"] },
      { peopleAgain: ["helper"] },
    ]);
  });
});
