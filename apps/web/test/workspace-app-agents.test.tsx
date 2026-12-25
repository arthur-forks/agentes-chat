import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { AgentAppWork, WorkspaceAppReachRequest } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, ATLAS_ID, createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { notification } from "./fakes/notifications";
import {
  fakeAgentPiece,
  fakeAgentWork,
  fakeAppOfAgent,
  fakeAppWork,
  fakeGivenAgent,
} from "./fakes/workspace-app-agents";
import { fakeExecution, fakeStep } from "./fakes/workspace-app-executions";
import { type FakeAppAccess, fakeAppAccess, fakeAppTools, fakeReachRequest } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(cleanup);

/* An app gives an agent work (ADR 0409 §12, §13): who lets it, how far, and where people see it. */

async function open(path: string, more: Partial<FakeState>) {
  const state = seedState({ appTools: [fakeAppTools()], ...more });
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(1));
  return { state, router, calls, at: () => router.state.location.pathname + router.state.location.searchStr };
}
const press = async (name: string | RegExp, role = "button", at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole(role, { name })));
  await settle(6);
};
const pick = async (from: string | RegExp, name: string | RegExp) => {
  const list = screen().getByRole("combobox", { name: from });
  await act(async () => fireEvent.click(list));
  await settle(3);
  if (!screen().queryByRole("option", { name })) {
    await act(async () => fireEvent.keyDown(list, { key: "Enter" }));
    await settle(3);
  }
  await act(async () => fireEvent.click(screen().getByRole("option", { name })));
  await settle(3);
};
const region = (name: string) => within(screen().getByRole("region", { name }));

describe("what whoever manages apps approves", () => {
  const inbox = (asks: Partial<WorkspaceAppReachRequest>) => {
    const ask = notification({
      id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001",
      kind: "workspace_app_request",
      waiting: true,
      source: { requestId: "ask-1", label: "Orders" },
    });
    return open(`/notifications?item=${ask.id}`, {
      appAccesses: [fakeAppAccess({ request: fakeReachRequest(asks) })],
      notifications: [ask],
    });
  };

  test("no agent is given until one is picked, and it only looks unless told that it may act", async () => {
    const { calls } = await inbox({
      pieces: [fakeAgentPiece("reader"), fakeAgentPiece("writer", { label: "Replies" })],
    });
    const box = (name: RegExp) => screen().getByRole("checkbox", { name }) as HTMLButtonElement;
    expect([box(/people order/).disabled, box(/Replies/).disabled]).toEqual([true, true]);
    await pick("Escolha um agente: Reading what people order", /Atlas/);
    await pick("Escolha um agente: Replies", /Ada/);
    expect(screen().queryByText(/ainda pedem a uma pessoa/)).toBeNull();
    await pick("O que o agente pode fazer: Replies", "Pode agir");
    expect(screen().getByText(/ainda pedem a uma pessoa/)).toBeTruthy();
    await press("Aprovar 2");
    expect(calls("decideRequest")).toEqual([
      [
        "ask-1",
        [
          { id: "agent:reader", agent: { id: ATLAS_ID, level: "look" } },
          { id: "agent:writer", agent: { id: ADA_ID, level: "act" } },
        ],
      ],
    ]);
  });
});

describe("the agents an app was given, on its Reach tab", () => {
  const manage = (access: Partial<FakeAppAccess>) =>
    open("/app-manage/orders", { appAccesses: [fakeAppAccess(access)] });
  const given = fakeGivenAgent("reader", { agent: { id: ADA_ID, name: "Ada", manages: true } });

  test("one that waits for its manager says so and leads them there", async () => {
    const { at } = await manage({ agents: [given] });
    expect(region("Agentes").getByText(/Espera quem gerencia o agente ligar/)).toBeTruthy();
    await press("Abrir agente: Ada");
    expect(at()).toBe(`/org/${ORG_ID}/agents/${ADA_ID}?tab=settings&sec=brakes`);
  });

  test("one is taken back after a warning, and asked for again", async () => {
    const { calls } = await manage({ agents: [{ ...given, isOn: true }] });
    await press(/Ada/, "button", region("Agentes"));
    await press("Retirar", "button", within(screen().getByRole("dialog")));
    expect(calls("changeAccess")).toEqual([["app-orders", { agentsOut: ["reader"] }]]);
    expect(region("Agentes").getByText("A Versão no ar precisa disso e ninguém deixou.")).toBeTruthy();
    await press(/^Pedir/, "button", region("Agentes"));
    expect(calls("changeAccess").at(-1)).toEqual(["app-orders", { agentsAgain: ["reader"] }]);
  });
});

describe("the apps that give an agent work, in its settings", () => {
  const settings = (work: AgentAppWork, more: Partial<FakeState> = {}) =>
    open(`/agents/${ADA_ID}?tab=settings&sec=brakes`, { agentAppWork: { [ADA_ID]: work }, ...more });
  const card = () => region("Apps do workspace");
  const toggle = () => card().getByRole("switch", { name: "Orders" }) as HTMLButtonElement;

  test("an app arrives off and waits, and its manager switches it on, sets the share and what the agent may do", async () => {
    const { calls } = await settings(fakeAppWork([fakeAppOfAgent({ approved: "act" })]));
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(card().getByText("Espera quem gerencia o agente ligar")).toBeTruthy();
    expect(card().queryByRole("combobox")).toBeNull();
    await act(async () => fireEvent.click(toggle()));
    await settle(6);
    expect(card().queryByText("Espera quem gerencia o agente ligar")).toBeNull();
    await pick("Parte do orçamento mensal: Orders", "100%");
    await pick("O que o agente pode fazer: Orders", "Pode agir");
    expect(calls("changeAgentWork")).toEqual([
      [ADA_ID, "app-orders", { isOn: true }],
      [ADA_ID, "app-orders", { share: 100 }],
      [ADA_ID, "app-orders", { level: "act" }],
    ]);
  });

  test("what it spent of its share, and no more than was approved", async () => {
    await settings(
      fakeAppWork([
        fakeAppOfAgent({ isOn: true, used: 42, cost: { spentNanoUsd: 1_680_000_000, limitNanoUsd: 4_000_000_000 } }),
      ]),
    );
    expect(card().getByRole("meter").getAttribute("aria-valuenow")).toBe("42");
    expect(card().getByText(/42% dessa parte/).textContent).toMatch(/1,68.*4/);
    expect(card().queryByRole("combobox", { name: /pode fazer/ })).toBeNull();
    expect(card().getByText("Só olhar e contar")).toBeTruthy();
  });

  test("whoever doesn't manage the agent reads it, and one that thinks on a plan has no share spent", async () => {
    await settings(fakeAppWork([fakeAppOfAgent({ isOn: true })], { manages: false, onPlan: true }));
    expect(toggle().disabled).toBe(true);
    expect((card().getByRole("combobox") as HTMLButtonElement).disabled).toBe(true);
    expect(card().queryByRole("meter")).toBeNull();
    expect(card().getByText(/valem os limites do próprio plano/)).toBeTruthy();
  });

  test("that they couldn't be read is said, with a way to try again, and not that there are none", async () => {
    const api = createFakeApi(seedState({ agentAppWork: { [ADA_ID]: fakeAppWork([fakeAppOfAgent()]) } }));
    const { agentWork } = api.workspaceApps;
    api.workspaceApps.agentWork = async () => Promise.reject(new TypeError("Failed to fetch"));
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=settings&sec=brakes`, { api });
    await settle(8);
    api.workspaceApps.agentWork = agentWork;
    await press("Tentar de novo", "button", card());
    expect(card().getAllByRole("switch")).toHaveLength(1);
  });

  test("an agent no app may give work to has no such card", async () => {
    await settings(fakeAppWork([]));
    expect(screen().queryByRole("region", { name: "Apps do workspace" })).toBeNull();
  });
});

describe("the work, from the Step that gave it", () => {
  test("its Step says how each stands and leads to the task, for whoever sees that", async () => {
    const steps = [
      fakeStep("ask", {
        work: [
          fakeAgentWork({ task: "r-1" }),
          fakeAgentWork({ id: "work-2", need: "writer", agent: null, state: "failed", why: "answer_does_not_fit" }),
        ],
      }),
      fakeStep("", { kind: "wait", name: null, state: "waiting", forAgent: true }),
    ];
    const { at } = await open("/app-manage/orders/executions/1", {
      appAccesses: [fakeAppAccess()],
      appActivity: { executions: [fakeExecution("1", { state: "waiting", steps })] },
    });
    expect(screen().getByRole("link", { name: /A resposta de um agente/ })).toBeTruthy();
    await press(/^ask/, "link");
    const work = region("Agentes");
    expect(work.getByText("writer")).toBeTruthy();
    expect(work.getByText(/não coube no que o app pediu/)).toBeTruthy();
    expect(work.getAllByRole("link")).toHaveLength(1);
    await press(/gerenciador/i, "link", work);
    expect(at()).toBe(`/org/${ORG_ID}/task-manager?task=r-1`);
  });
});
