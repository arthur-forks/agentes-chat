import { describe, expect, test } from "bun:test";
import type { AgentAppWork } from "@agenteschat/client";
import {
  fakeAgentPiece,
  fakeAgentWork,
  fakeAppOfAgent,
  fakeAppWork,
  fakeGivenAgent,
} from "../../../web/test/fakes/workspace-app-agents";
import { fakeExecution, fakeStep } from "../../../web/test/fakes/workspace-app-executions";
import {
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppTools,
  fakeReachRequest,
} from "../../../web/test/fakes/workspace-apps";
import {
  ADA_ID,
  agentFor,
  asked,
  controls,
  type FakeState,
  phone,
  press,
  pressAction,
  pressable,
  seedState,
  show,
  words,
} from "../render";

const { AppRequestScreen } = await import("../../src/features/workspace-apps/AppRequest");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppStepScreen } = await import("../../src/features/workspace-apps/AppExecution");
const { AppWorkSection } = await import("../../src/features/agents/AppWorkSection");

/* An app gives an agent work (ADR 0409 §12, §13), on the phone. */

const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));
const named = (start: string) => controls().find((name) => name.startsWith(start)) ?? "";
const on = (row: string, action: string) => pressAction(named(row), action);

test("no agent is given until one is picked, and it only looks unless told that it may act", async () => {
  const request = fakeReachRequest({ pieces: [fakeAgentPiece("reader", { label: "Replies" })] });
  const state = seedState({ appAccesses: [fakeAppAccess({ request })], appTools: [fakeAppTools()] });
  await show(<AppRequestScreen id="ask-1" />, { state });
  expect(controls()).toContain("Approve (off)");
  await on("It can give work to an agent", "Pick an agent: Replies");
  await press(/^Ada/);
  await on("What the agent may do", "What the agent may do: Replies");
  await press("May act");
  expect(words()).toContain("still ask a person every time");
  await press("Approve");
  expect(sent(state, "decideRequest")).toEqual([
    ["ask-1", [{ id: "agent:reader", agent: { id: ADA_ID, level: "act" } }]],
  ]);
});

describe("the agents an app was given, on its Reach screen", () => {
  const open = async (access: Partial<FakeAppAccess>) => {
    const state = seedState({ appAccesses: [fakeAppAccess(access)], appTools: [fakeAppTools()] });
    await show(<AppManageTabScreen app="orders" tab="reach" />, { state });
    return state;
  };
  const given = fakeGivenAgent("reader", { agent: { id: ADA_ID, name: "Ada", manages: true } });

  test("one that waits leads its manager to where it is switched on", async () => {
    await open({ agents: [given] });
    expect(named("Ada")).toContain("Waits for whoever manages the agent to switch it on");
    await on("Ada", "Open agent: Ada");
    expect(phone.opened.at(-1)).toBe(`/agent-more/${ADA_ID}`);
  });

  test("one is taken back once a person says so, and asked for again", async () => {
    const state = await open({ agents: [{ ...given, isOn: true }] });
    await on("Ada", "Take back Ada");
    expect(sent(state, "changeAccess")).toEqual([]);
    await press("Take back");
    await on("Agent: ", "Ask for approval: Agent: Reading what people order");
    expect(sent(state, "changeAccess")).toEqual([
      ["app-orders", { agentsOut: ["reader"] }],
      ["app-orders", { agentsAgain: ["reader"] }],
    ]);
  });
});

describe("the apps that give an agent work, in its settings", () => {
  const open = async (work: AgentAppWork) => {
    const state = seedState({ agentAppWork: { [ADA_ID]: work } });
    await show(<AppWorkSection agent={await agentFor(state, ADA_ID)} />, { state });
    return state;
  };

  test("its manager switches an app on, sets the share and what the agent may do", async () => {
    const state = await open(fakeAppWork([fakeAppOfAgent({ approved: "act" })]));
    expect(named("Share of the monthly budget")).toBe("");
    await press(/^Orders/);
    await press(/^Share of the monthly budget/);
    await press("100%");
    await press(/^What the agent may do/);
    await press("May act");
    expect(sent(state, "changeAgentWork")).toEqual([
      [ADA_ID, "app-orders", { isOn: true }],
      [ADA_ID, "app-orders", { share: 100 }],
      [ADA_ID, "app-orders", { level: "act" }],
    ]);
  });

  test("whoever doesn't manage the agent only reads it", async () => {
    await open(fakeAppWork([fakeAppOfAgent({ isOn: true, used: 42 })], { manages: false }));
    expect(words()).toContain("42% of that share used this month");
    expect(controls().filter((name) => !name.endsWith("(off)"))).toEqual([expect.stringMatching(/^About/)]);
  });
});

test("a Step says how the work it gave stands, and leads to the task for whoever sees that", async () => {
  const steps = [
    fakeStep("ask", {
      work: [
        fakeAgentWork({ task: "r-1" }),
        fakeAgentWork({ id: "work-2", need: "writer", agent: null, state: "out_of_budget" }),
      ],
    }),
  ];
  const state = seedState({
    appAccesses: [fakeAppAccess()],
    appTools: [fakeAppTools()],
    appActivity: { executions: [fakeExecution("1", { state: "waiting", steps })] },
  });
  await show(<AppStepScreen app="orders" execution="1" id="step-ask" />, { state });
  expect(words()).toContain("The app's share of the agent's budget ran out");
  expect(pressable(/^writer/)).toBeNull();
  await press(/^Ada/);
  expect(phone.opened.at(-1)).toBe("/task-manager/r-1");
});
