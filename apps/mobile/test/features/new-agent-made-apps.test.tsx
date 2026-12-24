import { describe, expect, test } from "bun:test";
import type { AccessInput } from "@agenteschat/client";
import { fakeAppTool, fakeAppTools } from "../../../web/test/fakes/workspace-apps";
import { ADA_ID, asked, press, seedState, show, words } from "../render";

const { NewAgentCardScreen, NewAgentSetupScreen } = await import("../../src/features/agents/NewAgentScreen");
const { endNewAgent, pickNewAgent, startNewAgent } = await import("../../src/features/agents/new-agent-flow");
const { SetupStepScreen } = await import("../../src/features/agents/setup/SetupStepScreen");

const pay = fakeAppTool({
  tool: "orders.pay",
  title: "Send a payment",
  kind: "external",
  choice: "ask",
  offered: true,
});
const appTools = [fakeAppTools({ tools: [fakeAppTool({ offered: true }), pay] })];

describe("an app made here, where an agent is given its apps on the phone (ADR 0408 §11)", () => {
  test("a new agent's card gives none by itself, and gives one the person picks at the level they chose", async () => {
    const state = seedState({ appTools });
    const start = { what: "Answers the shop", from: null, channelId: null, accountId: null, levels: {}, mail: {} };
    const { id, look } = startNewAgent({ ...start, suggested: "Nina" });
    pickNewAgent("zero", { name: "Nina", what: "Answers the shop", instructions: "", look });
    await show(<NewAgentSetupScreen />, { state });
    expect(words()).not.toContain("Orders");
    await press(/^(Choose apps|Another app)$/);
    await press(/^Orders/);
    await press(/^Orders, Reads/);
    await press("Read and write");
    await show(<NewAgentCardScreen />, { state });
    await press("Create Nina");
    const input = asked(state, "access.set").at(-1)?.[2] as AccessInput;
    expect(input.connectors["app-orders"]).toBe(true);
    endNewAgent(id);
  });

  test("its setup lists it with the connectors, at no access", async () => {
    const state = seedState({ appTools });
    const ada = state.agents.find((a) => a.id === ADA_ID);
    if (ada) ada.setup = { role: "dev", done: [] };
    await show(<SetupStepScreen agentId={ADA_ID} step="apps" />, { state });
    await press(/^Orders/);
    await press("Read and write");
    await press(/^Allow/);
    const input = asked(state, "access.set").at(-1)?.[2] as AccessInput;
    expect(input.connectors["app-orders"]).toBe(true);
  });
});
