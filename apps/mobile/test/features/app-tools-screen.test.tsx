import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { type FakeAppTools, fakeAppTool, fakeAppTools } from "../../../web/test/fakes/workspace-apps";
import { ADA_ID, asked, controls, type FakeState, phone, press, seedState, show, words } from "../render";

const { AppToolsScreen } = await import("../../src/features/workspace-apps/AppTools");
const { ConnectorsScreen } = await import("../../src/features/connectors/ConnectorsScreen");

async function open(app: FakeAppTools, more: Partial<FakeState> = {}) {
  const state = seedState({ appTools: [app], ...more });
  await show(<AppToolsScreen app="app-orders" />, { state });
  return state;
}

describe("the tools of an app made here, on the phone (ADR 0409)", () => {
  test("are reached from Settings › Apps", async () => {
    await show(<ConnectorsScreen />, { state: seedState({ appTools: [fakeAppTools()] }) });
    expect(words()).toContain("Made in this workspace");
    await press(/^Orders/);
    expect(phone.opened).toEqual(["/connectors/made/app-orders"]);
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
