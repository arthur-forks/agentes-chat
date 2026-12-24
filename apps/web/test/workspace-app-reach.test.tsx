import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type AppNotification, keys, type WorkspaceAppReachRequest } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import {
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppHost,
  fakeAppTools,
  fakeReachRequest,
  fakeToolPiece,
  fakeWorkspaceApp,
} from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const EVERYONE = {
  id: "audience:everyone",
  kind: "audience",
  who: { type: "everyone" },
  level: "use",
} as const satisfies WorkspaceAppReachRequest["pieces"][number];
const LIST = fakeToolPiece("orders.list");
const PAY = fakeToolPiece("orders.pay", { title: "Send a payment", does: "external", choice: "ask" });
const ANYWHERE = fakeToolPiece("orders.fetch", { title: "Read a site", does: "external", anywhere: true });

const request = (over: Partial<AppNotification> = {}): AppNotification =>
  ({
    id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001",
    kind: "workspace_app_request",
    waiting: true,
    count: 1,
    actors: [],
    source: { requestId: "ask-1", label: "Orders" },
    latest: { title: "Orders", text: "The shop sells more on Fridays." },
    readAt: null,
    doneAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...over,
  }) as AppNotification;

async function open(path: string, access: Partial<FakeAppAccess>, more: Partial<FakeState> = {}) {
  const state = seedState({ appAccesses: [fakeAppAccess(access)], ...more });
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(1));
  return { state, router, calls };
}
const press = async (name: string | RegExp, at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
/** Picks one option of a select or a combobox. */
const pick = async (from: HTMLElement, name: string | RegExp) => {
  await act(async () => fireEvent.keyDown(from, { key: "Enter" }));
  await settle(3);
  await act(async () => fireEvent.click(screen().getByRole("option", { name })));
  await settle(3);
};
const boxes = () => screen().getAllByRole("checkbox") as HTMLElement[];
const ticked = () => boxes().map((box) => box.getAttribute("aria-checked"));

describe("what a Workspace app asks to reach, in the inbox of who decides (ADR 0401 §4)", () => {
  const inbox = (asks: Partial<WorkspaceAppReachRequest>, more: Partial<FakeState> = {}) =>
    open(
      `/notifications?item=${request().id}`,
      { request: fakeReachRequest(asks) },
      { notifications: [request()], ...more },
    );

  test("only the ticked things are approved, with what was chosen of each tool", async () => {
    const { calls } = await inbox({ pieces: [EVERYONE, LIST, PAY] });
    expect(ticked()).toEqual(["true", "true", "true"]);
    await act(async () => fireEvent.click(boxes()[1] as HTMLElement));
    await press("Aprovar 2");
    expect(calls("decideRequest")).toEqual([
      ["ask-1", [{ id: EVERYONE.id }, { id: "tool:orders.pay", approval: "ask" }]],
    ]);
    expect(screen().getByText("2 de 3 aprovados")).toBeTruthy();
    expect(screen().queryByRole("button", { name: /^Aprovar/ })).toBeNull();
  });

  test("what reaches anywhere starts unticked, and neither Marcar todos nor the button takes it along", async () => {
    const tools = ["a", "b", "c", "d"].map((name) => fakeToolPiece(name, { title: name }));
    const { calls } = await inbox({ pieces: [EVERYONE, ...tools, ANYWHERE, PAY] });
    expect(screen().getByText("Alcança qualquer lugar")).toBeTruthy();
    const far = screen().getByRole("checkbox", { name: /Read a site/ });
    expect(far.getAttribute("aria-checked")).toBe("false");
    await press("Desmarcar todos");
    expect(ticked().filter((one) => one === "true")).toHaveLength(1);
    await press("Marcar todos");
    expect(far.getAttribute("aria-checked")).toBe("false");
    await press("Aprovar 6");
    expect(JSON.stringify(calls("decideRequest"))).not.toContain("orders.fetch");
  });

  test("asked alone, what reaches anywhere has its box, and nothing is approved until it is ticked", async () => {
    const { calls } = await inbox({ pieces: [ANYWHERE] });
    expect((screen().getByRole("button", { name: "Aprovar 0" }) as HTMLButtonElement).disabled).toBe(true);
    await press("Agora não");
    expect(calls("decideRequest")).toEqual([["ask-1", []]]);
  });

  test("someone decided it first: the card says so and shows what became of it", async () => {
    const { state } = await inbox({}, { workspaceAppRefusal: undefined });
    state.workspaceAppRefusal = new ApiError(409, "workspace_app.request_closed", "Closed", { status: "superseded" });
    const access = state.appAccesses?.[0] as FakeAppAccess;
    const next = fakeReachRequest({ id: "ask-2", version: 7, pieces: [LIST] });
    access.was = [fakeReachRequest({ status: "superseded", next: { id: "ask-2", version: 7 } })];
    access.request = next;
    await press("Aprovar");
    expect(screen().getByText("Este pedido não está mais aberto. Veja como ele terminou.")).toBeTruthy();
    expect(screen().getByText("Este pedido era da Versão 6. A Versão 7 pede outra coisa.")).toBeTruthy();
    await press("Ver o novo pedido");
    expect(screen().getByText(/Agentes podem usar “List the orders”/)).toBeTruthy();
    expect(screen().getByRole("button", { name: "Aprovar" })).toBeTruthy();
  });

  test("the item a push names is the one read, and a request that went says so", async () => {
    const other = request({
      id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0002",
      source: { requestId: "gone", label: "Holidays" },
    });
    await open(
      `/notifications?item=${other.id}`,
      { request: fakeReachRequest() },
      { notifications: [request(), other] },
    );
    expect(screen().getByRole("heading", { name: "Holidays pede sua aprovação" })).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Aprovar" })).toBeNull();
  });
});

describe("the app's owner, who doesn't decide", () => {
  const holder = { id: "u-bia", name: "Bia Lima" };
  const mine = { decides: false, decider: holder };
  const app = { openedApps: [fakeWorkspaceApp({ manages: true })] };

  test("sends the request to the one person who does, and takes it back", async () => {
    const { calls } = await open("/apps/orders", { ...mine, request: fakeReachRequest(mine) }, app);
    await press("Ver o pedido");
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.queryByRole("button", { name: "Aprovar" })).toBeNull();
    await press("Pedir a Bia Lima", dialog);
    expect(calls("sendRequest")).toEqual([["ask-1"]]);
    expect(dialog.getByText("Enviado a Bia Lima")).toBeTruthy();
    await press("Retirar o pedido", dialog);
    expect(calls("withdrawRequest")).toEqual([["ask-1"]]);
    expect(dialog.getByText("Retirado")).toBeTruthy();
  });

  test("shares the app from its page: who comes in and who goes out are one change, with why", async () => {
    const audience = [
      { who: { type: "everyone" as const }, level: "use" as const, approvedAt: "2026-12-01T00:00:00Z" },
    ];
    const { calls } = await open(
      "/apps/orders",
      { ...mine, app: { id: "app-orders", handle: "orders", name: "Orders", draft: false }, audience },
      app,
    );
    await press("Compartilhar");
    const dialog = within(screen().getByRole("dialog"));
    await pick(dialog.getByRole("combobox", { name: /Todos/ }), "Sem acesso");
    await pick(dialog.getByRole("combobox", { name: "Adicionar um cargo ou uma pessoa" }), /João/);
    await act(async () => fireEvent.change(dialog.getByRole("textbox"), { target: { value: "They sell it" } }));
    await press("Salvar", dialog);
    expect(calls("changeAccess")).toEqual([
      [
        "app-orders",
        {
          changes: [
            { who: { type: "everyone" }, level: null },
            { who: { type: "person", id: "u-joao" }, level: "use" },
          ],
          why: "They sell it",
        },
      ],
    ]);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(screen().getByText("Enviado a Bia Lima")).toBeTruthy();
  });
});

test("whoever decides shares a Draft and approves it on the spot, with its tools where they say so", async () => {
  const { calls } = await open(
    "/settings/connectors?service=app:app-orders",
    { tools: { count: 2, offered: 0 } },
    {
      appTools: [
        { app: { id: "app-orders", handle: "orders", name: "Orders" }, manages: true, tools: [], pageOnly: [] },
      ],
    },
  );
  expect(screen().getByText("Só você")).toBeTruthy();
  await press("Compartilhar");
  await pick(within(screen().getByRole("dialog")).getByRole("combobox", { name: /Todos/ }), "Pode usar");
  // Whom an app is open to and what agents get are two questions: the second is only asked by who turns it on.
  const offer = within(screen().getByRole("dialog")).getByRole("switch");
  expect(offer.getAttribute("aria-checked")).toBe("false");
  await act(async () => fireEvent.click(offer));
  await press("Salvar", within(screen().getByRole("dialog")));
  expect(calls("changeAccess")).toEqual([
    ["app-orders", { changes: [{ who: { type: "everyone" }, level: "use" }], tools: true }],
  ]);
  await press("Aprovar 2", within(screen().getByRole("dialog")));
  expect(calls("decideRequest")).toHaveLength(1);
});

test("the page of an app closes at once under whoever it is no longer open to", async () => {
  const opened = fakeWorkspaceApp();
  const state = seedState({ openedApps: [opened] });
  const { services } = await renderApp(`/org/${ORG_ID}/apps/orders`, { api: createFakeApi(state) });
  await settle(8);
  expect(screen().getByRole("heading", { name: "Orders" })).toBeTruthy();
  state.workspaceAppList = { on: true, ask: null, apps: [] };
  state.workspaceAppRefusal = new ApiError(403, "workspace_app.not_open", "No", { app: "Orders", owner: "Bia" });
  await act(async () => services.queryClient.invalidateQueries({ queryKey: keys.workspaceAppList(ORG_ID) }));
  await settle(8);
  expect(screen().getByText(/não está aberto para você/)).toBeTruthy();
  expect(document.querySelector("iframe")).toBeNull();
});

test("the outside hosts an app may call are on its page in Settings, each taken back once a person says so", async () => {
  const hosts = [fakeAppHost("api.example.com"), fakeAppHost("*", { used: false })];
  const { calls } = await open(
    "/settings/connectors?service=app:app-orders",
    { hosts },
    { appTools: [fakeAppTools()] },
  );
  expect(screen().getByRole("heading", { name: "Endereços externos" })).toBeTruthy();
  expect(screen().getByText("Qualquer site público")).toBeTruthy();
  await press("Retirar api.example.com");
  expect(calls("changeAccess")).toEqual([]);
  await press("Retirar", within(screen().getByRole("dialog")));
  expect(calls("changeAccess")).toEqual([["app-orders", { changes: [], hostsOut: ["api.example.com"] }]]);
  expect(screen().queryByRole("dialog")).toBeNull();
  expect(screen().queryByText("api.example.com")).toBeNull();
});
