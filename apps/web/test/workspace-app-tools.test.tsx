import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { connectionLine } from "./catalog";
import { ADA_ID, createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { ARCHIVED, type FakeAppTools, fakeAppTool, fakeAppTools } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const LIST = `/org/${ORG_ID}/settings/connectors`;
const TOOLS = `/org/${ORG_ID}/app-manage/orders?tab=tools`;
async function open(app: FakeAppTools | null, path = TOOLS, more: Partial<FakeState> = {}) {
  const state = { ...seedState(), appTools: app ? [app] : [], ...more };
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(6);
  return { state, router };
}
const row = (title: string) => {
  const found = [...document.querySelectorAll<HTMLElement>(".ac-setrow")].find(
    (one) => one.querySelector(".ac-setrow__title")?.textContent === title,
  );
  if (!found) throw new Error(`no row ${title}`);
  return found;
};
const asked = (state: FakeState) =>
  state.calls.filter(({ method }) => method === "workspaceApps.decideTool").map(({ args }) => args.slice(2));
const flip = async (title: string) => {
  await act(async () => fireEvent.click(within(row(title)).getByRole("switch")));
  await settle(3);
};

describe("the tools of an app made here (ADR 0409)", () => {
  test("are reached from Settings › Apps, where the workspace's own apps are listed apart", async () => {
    const { router } = await open(fakeAppTools(), LIST);
    expect(screen().getByRole("heading", { name: "Feitos neste workspace" })).toBeTruthy();
    const line = connectionLine("Orders");
    expect(line.textContent).toContain("Oferecidas a agentes: 1 de 3");
    await act(async () => fireEvent.click(within(line).getByRole("button")));
    await settle(6);
    expect(router.history.location.pathname).toBe(`/org/${ORG_ID}/app-manage/orders`);
  });

  test("a Connector that somebody else made and I may use says what it is, and opens nothing", async () => {
    const tools = [fakeAppTool({ offered: true, agents: { count: 1, ids: [ADA_ID] } }), fakeAppTool({ tool: "b" })];
    const listed = { description: "Finds and answers the shop's tickets.", owner: { id: "u-bia", name: "Bia Lima" } };
    await open(
      fakeAppTools({ app: { id: "app-help", handle: "help", name: "Helpdesk" }, others: true, listed, tools }),
      LIST,
    );
    const line = screen().getByText("Helpdesk").closest("li") as HTMLElement;
    expect(line.textContent).toContain("Finds and answers the shop's tickets.");
    expect(line.textContent).toContain("Bia Lima · Oferecidas a agentes: 1 de 2 · 1 agente");
    expect(within(line).queryByRole("button")).toBeNull();
  });

  test("where the workspace's agents never ask, a tool set to ask every time says that it asks nobody", async () => {
    const pay = fakeAppTool({ tool: "orders.pay", title: "Send a payment", kind: "external", choice: "ask" });
    const said = /Os agentes agem sem pedir sua aprovação/;
    await open(fakeAppTools({ tools: [pay] }), TOOLS, { approvalsLevel: "never" });
    // Not offered yet, it asks nothing of anybody.
    expect(screen().queryByText(said)).toBeNull();
    await flip("Send a payment");
    expect(screen().getByText(said)).toBeTruthy();
    cleanup();
    await open(fakeAppTools({ tools: [{ ...pay, offered: true }] }));
    expect(screen().queryByText(said)).toBeNull();
  });

  test("a workspace with no app says nothing of them", async () => {
    await open(null, LIST);
    expect(screen().queryByRole("heading", { name: "Feitos neste workspace" })).toBeNull();
  });

  test("each says what it may do, and one is offered, asks or not, and is taken back", async () => {
    const { state } = await open(fakeAppTools());
    expect(row("List the orders").textContent).toContain("Só lê");
    expect(row("Send a payment").textContent).toContain("Age fora do workspace");
    // Nothing to choose of one that no agent can have.
    expect(within(row("Send a payment")).queryByRole("combobox")).toBeNull();
    await flip("Send a payment");
    expect(within(row("Send a payment")).getByRole("combobox").textContent).toBe("Perguntar sempre");
    expect(asked(state)).toEqual([["orders.pay", { kind: "external", offered: true }]]);
    await flip("Send a payment");
    expect(within(row("Send a payment")).queryByRole("combobox")).toBeNull();
    // The ones its page keeps are listed with nothing to press.
    expect(within(row("Tidy the list")).queryByRole("switch")).toBeNull();
  });

  test("names the agents that have one, and counts those I can't see", async () => {
    const list = fakeAppTool({ offered: true, agents: { count: 3, ids: [ADA_ID] } });
    await open(fakeAppTools({ tools: [list] }));
    const text = row("List the orders").textContent;
    // Which tools an agent has is chosen on its own page.
    const ada = within(row("List the orders")).getByRole("link", { name: "Ada" });
    expect(ada.getAttribute("href")).toBe(`/org/${ORG_ID}/agents/${ADA_ID}?tab=access`);
    expect(text).toContain("3 agentes têm");
    expect(text).toContain("Ada");
    expect(text).toContain("Mais 2 que não aparecem para você");
  });

  test("the app's owner may only take one back, and is told whom to ask to offer one", async () => {
    const { state } = await open(fakeAppTools({ manages: false }));
    expect(within(row("Send a payment")).getByRole("switch").hasAttribute("disabled")).toBe(true);
    expect(within(row("List the orders")).getByRole("combobox").hasAttribute("disabled")).toBe(true);
    expect(screen().getByText(/peça a alguém que gerencia apps/)).toBeTruthy();
    await flip("List the orders");
    expect(asked(state)).toEqual([["orders.list", { kind: "read", offered: false }]]);
    expect(within(row("List the orders")).getByRole("switch").hasAttribute("disabled")).toBe(true);
  });

  test("a tool a new Version changed meanwhile goes back, and says why", async () => {
    await open(fakeAppTools(), undefined, {
      workspaceAppRefusal: new ApiError(409, "workspace_app.tool_changed", "The app has a new Version"),
    });
    await flip("Send a payment");
    expect(within(row("Send a payment")).getByRole("switch").getAttribute("aria-checked")).toBe("false");
    expect(screen().getByText(/esta ferramenta mudou/)).toBeTruthy();
  });

  // What breaks a row (break-ui): the geometry check lays these out at 1280, 390 and 320.
  test("a tool with a long title and one with no title but its name are laid out whole", async () => {
    const long = "Reconcile every invoice of the previous quarter with the bank's statement and tell the finance team";
    const name = "accounting.reconciliation.quarterly_statement_with_bank";
    await open(
      fakeAppTools({
        app: { id: "app-orders", handle: "orders", name: "Orders and invoices of the shops of the whole south region" },
        listed: { owner: { id: "u-walter", name: "Maria Fernanda Albuquerque de Vasconcelos" } },
        tools: [
          fakeAppTool({ title: long, kind: "internal", offered: true, choice: "app", decides: true }),
          fakeAppTool({
            tool: name,
            title: name,
            kind: "external",
            offered: true,
            choice: "ask",
            agents: { count: 41, ids: [ADA_ID] },
          }),
        ],
        pageOnly: [{ tool: name, title: name }],
      }),
    );
    expect(within(row(long)).getByRole("combobox").textContent).toBe("O app decide");
    expect(row(name).textContent).toContain("41 agentes têm");
  });

  test("of an Archived one a tool is only taken back", async () => {
    await open(fakeAppTools({ listed: { standing: ARCHIVED } }));
    expect(within(row("Send a payment")).getByRole("switch").hasAttribute("disabled")).toBe(true);
    expect(within(row("List the orders")).getByRole("switch").hasAttribute("disabled")).toBe(false);
  });

  test("an app that keeps every tool for its page has none for agents", async () => {
    await open(fakeAppTools({ tools: [] }));
    expect(screen().getByText("Ainda sem ferramentas para agentes")).toBeTruthy();
  });
});
