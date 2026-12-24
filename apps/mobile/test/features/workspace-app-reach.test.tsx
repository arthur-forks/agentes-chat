import { describe, expect, test } from "bun:test";
import type { AppNotification, WorkspaceAppReachRequest } from "@agenteschat/client";
import {
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppHost,
  fakeAppTools,
  fakeReachRequest,
  fakeToolPiece,
  fakeWorkspaceApp,
} from "../../../web/test/fakes/workspace-apps";
import { message, openChat } from "../chat";
import {
  ADA_ID,
  asked,
  controls,
  type FakeState,
  phone,
  press,
  pressAction,
  seedState,
  show,
  type,
  words,
} from "../render";

const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");
const { AppRequestScreen } = await import("../../src/features/workspace-apps/AppRequest");
const { AppAccessScreen } = await import("../../src/features/workspace-apps/AppAccess");
const { AppManageScreen, AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");

const EVERYONE = {
  id: "audience:everyone",
  kind: "audience",
  who: { type: "everyone" },
  level: "use",
} as const satisfies WorkspaceAppReachRequest["pieces"][number];
const LIST = fakeToolPiece("orders.list");
const ANYWHERE = fakeToolPiece("orders.fetch", { title: "Read a site", does: "external", anywhere: true });
const HOLDER = { decides: false, decider: { id: "u-joao", name: "João Lima" } };

const withAccess = (access: Partial<FakeAppAccess>, more: Partial<FakeState> = {}) =>
  seedState({ appAccesses: [fakeAppAccess(access)], ...more });
const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));

describe("what a Workspace app asks to reach, on the phone (ADR 0401 §4)", () => {
  const open = async (asks: Partial<WorkspaceAppReachRequest>) => {
    const state = withAccess({ request: fakeReachRequest(asks) });
    await show(<AppRequestScreen id="ask-1" />, { state });
    return state;
  };

  test("where agents never ask, it says that a tool set to ask every time asks nobody", async () => {
    const pieces = [
      EVERYONE,
      fakeToolPiece("orders.pay", { title: "Send a payment", does: "external", choice: "ask" }),
    ];
    const state = withAccess({ request: fakeReachRequest({ pieces }) }, { approvalsLevel: "never" });
    await show(<AppRequestScreen id="ask-1" />, { state });
    expect(words()).toContain("Agents act without asking you first");
    await press(/^Agents can use/);
    expect(words()).not.toContain("Agents act without asking you first");
  });

  test("only the ticked things are approved, with what was chosen of a tool", async () => {
    const state = await open({ pieces: [EVERYONE, LIST] });
    const row = controls().find((name) => name.startsWith("Agents can use")) ?? "";
    await pressAction(row, "Before an agent uses List the orders");
    await press("Ask every time");
    await press(/^Everyone in the workspace can use it/);
    await press("Approve 1");
    expect(sent(state, "decideRequest")).toEqual([["ask-1", [{ id: "tool:orders.list", approval: "ask" }]]]);
    expect(words()).toContain("1 of 2 approved");
    expect(controls().filter((name) => /^Approve( |$)/.test(name))).toEqual([]);
  });

  test("what reaches anywhere starts unticked, and Tick all leaves it out", async () => {
    const tools = ["a", "b", "c", "d", "e"].map((name) => fakeToolPiece(name, { title: name }));
    const state = await open({ pieces: [EVERYONE, ...tools, ANYWHERE] });
    expect(words()).toContain("It can reach any address, so tick it only if you mean it.");
    await press("Untick all");
    await press("Tick all");
    await press("Approve 6");
    expect(JSON.stringify(sent(state, "decideRequest"))).not.toContain("orders.fetch");
  });

  test("its owner, who doesn't decide, sends it to the one person who does", async () => {
    const state = await open(HOLDER);
    expect(controls()).not.toContain("Approve");
    await press("Ask João Lima");
    expect(sent(state, "sendRequest")).toEqual([["ask-1"]]);
    expect(words()).toContain("Sent to João Lima");
  });

  test("one of an earlier Version says so and leads to the new one", async () => {
    await open({ status: "superseded", next: { id: "ask-2", version: 7 } });
    expect(words()).toContain("This request was for Version 6. Version 7 asks for something else.");
    await press("See the new request");
    expect(phone.opened.at(-1)).toBe("/app-request/ask-2");
  });

  test("is reached from the inbox, from the app in Settings and from the agent's reply", async () => {
    const id = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001";
    const at = new Date().toISOString();
    const item = {
      id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0002",
      kind: "workspace_app_request",
      waiting: true,
      count: 1,
      actors: [],
      source: { requestId: id, label: "Orders" },
      latest: { title: "Orders", text: "" },
      readAt: null,
      doneAt: null,
      createdAt: at,
      updatedAt: at,
    } as unknown as AppNotification;
    const request = fakeReachRequest({ id });
    const state = withAccess({ request }, { notifications: [item], appTools: [fakeAppTools()] });
    await show(<ActivityScreen />, { state });
    await press(/Orders asks for your approval/);
    expect(phone.opened.at(-1)).toBe(`/app-request/${id}`);

    await show(<AppManageScreen app="app-orders" />, { state });
    await press(/^See the request/);
    expect(phone.opened.at(-1)).toBe(`/app-request/${id}`);
    await show(<AppManageTabScreen app="app-orders" tab="reach" />, { state });
    await press("Share");
    expect(phone.opened.at(-1)).toBe("/app-access/app-orders");

    const made = { appId: "app-orders", name: "Orders", state: "live", version: 6, requestId: id };
    state.messages = [
      message({
        body: "I asked.",
        author: { type: "agent", id: ADA_ID },
        agentRunId: "r-app",
        meta: { workspaceApps: [{ ...made, forUserId: state.me?.user.id }] },
      }),
    ];
    await openChat({ state });
    await press("See the request");
    expect(phone.opened.at(-1)).toBe(`/app-request/${id}`);
  });
});

test("an outside host is asked for by its name and taken back from the app's screen, asked first", async () => {
  const pieces: WorkspaceAppReachRequest["pieces"] = [
    { id: "host:search.example.com", kind: "host", host: "search.example.com", postReads: true },
    { id: "web", kind: "web", anywhere: true },
  ];
  const state = withAccess(
    { request: fakeReachRequest({ pieces }), hosts: [fakeAppHost("api.example.com")] },
    { appTools: [fakeAppTools()] },
  );
  await show(<AppManageTabScreen app="app-orders" tab="reach" />, { state });
  await pressAction(controls().find((name) => name.startsWith("api.example.com")) ?? "", "Take back api.example.com");
  expect(sent(state, "changeAccess")).toEqual([]);
  await press("Take back");
  expect(sent(state, "changeAccess")).toEqual([["app-orders", { hostsOut: ["api.example.com"] }]]);

  await show(<AppRequestScreen id="ask-1" />, { state });
  expect(words()).toContain("It can send its data to any address on the internet.");
  // Any public site is ticked by a person alone.
  await press("Approve 1");
  expect(sent(state, "decideRequest")).toEqual([["ask-1", [{ id: "host:search.example.com" }]]]);
});

describe("who may use a Workspace app, on the phone (ADR 0401 §3)", () => {
  test("a Draft offers over its page to be shared, to its owner alone", async () => {
    const opened = fakeWorkspaceApp({ manages: true });
    await show(<AppScreen app="orders" />, { state: seedState({ openedApps: [opened] }) });
    await press("Share");
    expect(phone.opened.at(-1)).toBe("/app-access/app-orders");
    await show(<AppScreen app="orders" />, { state: seedState({ openedApps: [{ ...opened, manages: false }] }) });
    expect(controls()).not.toContain("Share");
  });

  test("whoever decides goes from what they added to its request", async () => {
    const state = withAccess({ tools: { count: 2, offered: 0 } });
    await show(<AppAccessScreen app="app-orders" />, { state });
    await press(/^Everyone in the workspace/);
    await press("Offer its 2 tools to agents");
    await press("Save");
    expect(sent(state, "changeAccess")).toEqual([
      ["app-orders", { changes: [{ who: { type: "everyone" }, level: "use" }], tools: true }],
    ]);
    expect(phone.opened.at(-1)).toBe("/app-request/ask-1");
  });

  test("its owner says why, and hears whom it was sent to", async () => {
    const state = withAccess({ ...HOLDER, app: { id: "app-orders", handle: "orders", name: "Orders", draft: false } });
    await show(<AppAccessScreen app="app-orders" />, { state });
    await press(/^João/);
    await press(/^João/);
    await type("Why they need it", "He packs them");
    await press("Save");
    expect(sent(state, "changeAccess")).toEqual([
      ["app-orders", { changes: [{ who: { type: "person", id: "u-joao" }, level: "edit" }], why: "He packs them" }],
    ]);
    expect(words()).toContain("Sent to João Lima");
  });
});
