import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import {
  ARCHIVED,
  type FakeAppTools,
  fakeAppTool,
  fakeAppTools,
  fakePause,
} from "../../../web/test/fakes/workspace-apps";
import { ADA_ID, asked, controls, type FakeState, phone, press, seedState, show, words } from "../render";

const { AppManageScreen, AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { ConnectorsScreen } = await import("../../src/features/connectors/ConnectorsScreen");

async function open(app: FakeAppTools, more: Partial<FakeState> = {}) {
  const state = seedState({ appTools: [app], ...more });
  await show(<AppManageTabScreen app="app-orders" tab="tools" />, { state });
  return state;
}

describe("the tools of an app made here, on the phone (ADR 0409)", () => {
  test("are reached from Settings › Apps", async () => {
    await show(<ConnectorsScreen />, { state: seedState({ appTools: [fakeAppTools()] }) });
    expect(words()).toContain("Made in this workspace");
    await press(/^Orders/);
    expect(phone.opened).toEqual(["/app-manage/orders"]);
  });

  test("a Connector that somebody else made and I may use says what it is, and opens nothing", async () => {
    const tools = [fakeAppTool({ offered: true, agents: { count: 1, ids: [ADA_ID] } }), fakeAppTool({ tool: "b" })];
    const listed = { description: "Finds and answers the shop's tickets.", owner: { id: "u-bia", name: "Bia Lima" } };
    const help = fakeAppTools({
      app: { id: "app-help", handle: "help", name: "Helpdesk" },
      others: true,
      listed,
      tools,
    });
    await show(<ConnectorsScreen />, { state: seedState({ appTools: [help] }) });
    expect(words()).toContain("Finds and answers the shop's tickets.");
    expect(words()).toContain("Bia Lima · Offered to agents: 1 of 2 · 1 agent");
    expect(controls().filter((name) => name.startsWith("Helpdesk"))).toEqual([expect.stringMatching(/\(off\)$/)]);
  });

  test("where the workspace's agents never ask, a tool set to ask every time says that it asks nobody", async () => {
    const pay = fakeAppTool({ tool: "orders.pay", title: "Send a payment", kind: "external", choice: "ask" });
    await open(fakeAppTools({ tools: [pay] }), { approvalsLevel: "never" });
    expect(words()).not.toContain("Agents act without asking you first");
    await press(/^Send a payment/);
    await press("Ask every time");
    expect(words()).toContain("Agents act without asking you first");
  });

  test("the list says how each app stands, and a long one is searched by name", async () => {
    const made = (id: string, name: string, listed: FakeAppTools["listed"] = {}) =>
      fakeAppTools({ app: { id, handle: id, name }, listed });
    const some = [
      made("stock", "Stock", { standing: fakePause(["killed"]), owner: null }),
      made("fleet", "Fleet", { standing: ARCHIVED }),
    ];
    await show(<ConnectorsScreen />, { state: seedState({ appTools: some }) });
    expect(words()).toMatch(/Stock\s*Paused · No owner · .*Archived\s*F?\s*Fleet/s);
    const many = Array.from({ length: 40 }, (_, n) => made(`app-${n}`, `Shop ${n}`));
    await show(<ConnectorsScreen />, { state: seedState({ appTools: many }) });
    expect(controls().filter((name) => name.startsWith("Shop"))).toHaveLength(10);
    await press("See all 40");
    expect(controls().filter((name) => name.startsWith("Shop"))).toHaveLength(40);
  });

  test("an app is paused on the spot, and archived only after a yes", async () => {
    const state = seedState({ appTools: [fakeAppTools()] });
    await show(<AppManageScreen app="orders" />, { state });
    const did = () => asked(state, "workspaceApps.changeState").map((args) => args.slice(1));
    await press("Pause");
    expect(words()).toContain("Paused by Walter");
    expect(did()).toEqual([["app-orders", "pause"]]);
    await press("Archive");
    expect(words()).toContain("Its data is kept, and you can restore it");
    expect(did()).toHaveLength(1);
    await press("Archive");
    expect(words()).toContain("Archived by Walter");
    await press("Restore");
    expect(controls()).toContain("Archive");
  });

  test("an app is deleted only after a yes to what goes and what stays, and its screen goes with it", async () => {
    const app = fakeAppTools({ listed: { signIns: ["login.example.com"] }, notLoggedOut: ["mail.example.com"] });
    const state = seedState({ appTools: [app] });
    await show(<AppManageScreen app="orders" />, { state });
    await press("Delete");
    for (const said of ["for good", "Its posts stay", "login.example.com may stay listed", "backups"])
      expect(words()).toContain(said);
    expect(asked(state, "workspaceApps.remove")).toEqual([]);
    await press("Delete");
    expect(asked(state, "workspaceApps.remove").map((args) => args[1])).toEqual(["app-orders"]);
    expect(words()).toContain("It could not log out of mail.example.com.");
  });

  test("one is offered with how it asks, and taken back, from its row", async () => {
    const state = await open(fakeAppTools());
    expect(words()).toContain("Acts outside the workspace");
    await press(/^Send a payment/);
    await press("Ask every time");
    await press(/^Send a payment/);
    await press("Not offered");
    expect(asked(state, "workspaceApps.decideTool").map((args) => args.slice(2))).toEqual([
      ["orders.pay", { kind: "external", offered: true, approval: "ask" }],
      ["orders.pay", { kind: "external", offered: false }],
    ]);
  });

  test("names the agents that have one, and counts those I can't see", async () => {
    await open(fakeAppTools({ tools: [fakeAppTool({ offered: true, agents: { count: 3, ids: [ADA_ID] } })] }));
    expect(words()).toContain("3 agents have it");
    expect(words()).toContain("Ada, 2 more that aren't shown to you");
  });

  test("the app's owner may only take one back, and is told whom to ask to offer one", async () => {
    const state = await open(fakeAppTools({ manages: false }));
    expect(words()).toContain("ask someone who manages apps");
    expect(controls().filter((name) => name.startsWith("Send a payment"))).toEqual([expect.stringMatching(/\(off\)$/)]);
    await press(/^List the orders/);
    await press("Not offered");
    expect(asked(state, "workspaceApps.decideTool").map((args) => args.slice(2))).toEqual([
      ["orders.list", { kind: "read", offered: false }],
    ]);
  });

  test("of an Archived one a tool is only taken back", async () => {
    await open(fakeAppTools({ listed: { standing: ARCHIVED } }));
    expect(controls().filter((name) => name.startsWith("Send a payment"))).toEqual([expect.stringMatching(/\(off\)$/)]);
    await press(/^List the orders/);
    expect(controls()).toContain("Not offered");
    expect(controls()).not.toContain("Ask every time");
  });

  test("a tool a new Version changed meanwhile stays as it was, and says why", async () => {
    await open(fakeAppTools(), {
      workspaceAppRefusal: new ApiError(409, "workspace_app.tool_changed", "The app has a new Version"),
    });
    await press(/^Send a payment/);
    await press("Never ask");
    expect(words()).toContain("this tool changed");
    expect(words()).toContain("Not offered");
  });
});
