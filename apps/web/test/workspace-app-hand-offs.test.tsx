import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type WorkspaceAppHandOffPage } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, type FakeState, ORG_ID, seedState } from "./fake-api";
import { notification } from "./fakes/notifications";
import { fakeExecution } from "./fakes/workspace-app-executions";
import {
  type FakeHandOffs,
  fakeAskedPerson,
  fakeHandOff,
  fakeOpenBrowser,
  fakePersonPiece,
} from "./fakes/workspace-app-hand-offs";
import { fakeAppAccess, fakeAppTools, fakeReachRequest } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(cleanup);

/* A page of an app's browser that needs a person (ADR 0411 §10): its card, taking it, and watching it. */

const DOING = "Solve the captcha of the tax portal";
const page = (over: Partial<WorkspaceAppHandOffPage> = {}) => ({ ...fakeHandOff(), mine: false, ...over });

async function open(path: string, more: Partial<FakeState>) {
  const state = seedState({ appTools: [fakeAppTools()], ...more });
  const me = state.me?.user;
  state.appHandOffs = { me: { id: me?.id ?? "", name: me?.name ?? "" }, ...state.appHandOffs };
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(0));
  return { calls, state, router };
}
const press = async (name: string | RegExp, role = "button", at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole(role, { name })));
  await settle(6);
};
const names = (role: string, at: ReturnType<typeof within> = screen()): (string | null)[] =>
  at.queryAllByRole(role).map((one: HTMLElement) => one.textContent);

describe("the card in its channel", () => {
  const channel = async (
    handOff: Partial<WorkspaceAppHandOffPage>,
    { permissions, ...hands }: FakeHandOffs & { permissions?: string[] } = {},
  ) => {
    const one = page(handOff);
    const state = seedState({ appTools: [fakeAppTools()], appHandOffs: { pages: [one], ...hands } });
    const org = state.me?.organizations[0];
    if (org && permissions) Object.assign(org, { role: "member", permissions });
    const { mine: _, ...card } = one;
    state.messages.push({
      ...{ id: "m-hand", channelId: ENG_ID, threadId: null, author: { type: "app", id: "app-orders" }, body: DOING },
      ...{ mentionedAgentIds: [], agentRunId: null, createdAt: new Date().toISOString() },
      meta: { app: { workspace: true, id: "app-orders", handle: "orders", name: "Orders" }, handOff: card },
    });
    const opened = await open(`/c/${ENG_ID}`, state);
    const card$ = within(screen().getByRole("group", { name: /Orders/ }));
    return { ...opened, card: card$ };
  };

  test("says what it waits for, on which computer and until when, and whoever takes it goes to the page", async () => {
    const { card, calls, router } = await channel({});
    expect(card.getByText(DOING)).toBeTruthy();
    expect(card.getByText(/Office Mac · .+\d\d:\d\d/)).toBeTruthy();
    await press("Assumir o controle", "button", card);
    expect(calls("takeHandOff")).toEqual([["hand-1"]]);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/app-hand-offs/hand-1`);
  });

  test("offers nothing to take once it is over, and says how it ended", async () => {
    const { card } = await channel({ state: "out_of_time", endedAt: new Date().toISOString() });
    expect(card.queryByRole("button")).toBeNull();
    expect(card.getByText(/Ninguém/)).toBeTruthy();
  });

  test("whoever only reads the channel may take it, and sees neither the browser nor the execution", async () => {
    const { card } = await channel({}, { permissions: [] });
    expect([names("button", card), names("link", card)]).toEqual([["Assumir o controle"], []]);
  });

  test("one who manages apps opens the execution, and watches with control of browsers too", async () => {
    const { card } = await channel({}, { permissions: ["manage_apps"] });
    expect(names("link", card)).toEqual(["Execução"]);
    cleanup();
    const both = await channel({}, { permissions: ["manage_apps", "control_browsers"] });
    expect(names("link", both.card)).toEqual(["Assistir", "Execução"]);
  });
});

describe("the page itself", () => {
  const at = (over: Partial<WorkspaceAppHandOffPage>, hands: FakeHandOffs = {}) =>
    open("/app-hand-offs/hand-1", { appHandOffs: { pages: [page(over)], ...hands } });

  test("is seen only by whoever took it, and what they press goes there until they say it is done", async () => {
    const { calls } = await at({});
    expect(screen().queryByRole("img", { name: /Orders/ })).toBeNull();
    await press("Assumir o controle");
    const shown = screen().getByRole("img", { name: /Orders/ });
    const stage = shown.parentElement as HTMLElement;
    await act(async () => fireEvent.keyDown(stage, { key: "a", code: "KeyA" }));
    await settle(3);
    expect(calls("pressOnHandOff")).toEqual([["hand-1", { events: [{ kind: "text", text: "a" }] }]]);
    await press("Pronto");
    expect(calls("endHandOff")).toEqual([["hand-1", "done"]]);
    expect(screen().queryByRole("img", { name: /Orders/ })).toBeNull();
    expect(names("button").filter((name) => name === "Assumir o controle")).toEqual([]);
  });

  test("going away leaves it for somebody else", async () => {
    const { calls } = await at({});
    await press("Assumir o controle");
    await press("Sair");
    expect(calls("leaveHandOff")).toEqual([["hand-1"]]);
    expect(screen().getByRole("button", { name: "Assumir o controle" })).toBeTruthy();
  });

  test("one that somebody else has offers no control", async () => {
    await at({ state: "held", controller: { id: "u-ana", name: "Ana Souza" }, takenAt: new Date().toISOString() });
    expect(screen().getByText(/Ana Souza/)).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Assumir o controle" })).toBeNull();
    expect(screen().queryByRole("img", { name: /Orders/ })).toBeNull();
  });

  test("one that isn't there for me says so", async () => {
    await open("/app-hand-offs/nothing", {});
    expect(screen().getByRole("heading", { name: "Navegador" })).toBeTruthy();
  });

  test("its notice opens it, and it waits in the inbox", async () => {
    const ask = notification({
      ...{ id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0009", kind: "workspace_app_hand_off", waiting: true },
      ...{ source: { handoffId: "hand-1", workspaceAppId: "app-orders", label: "Orders" }, latest: { text: DOING } },
    });
    await open("/notifications", { notifications: [ask], appHandOffs: { pages: [page()] } });
    const row = screen()
      .getAllByText(/Orders precisa/)[0]
      ?.closest("a, button, [role=option], li") as HTMLElement;
    expect(row.textContent).toContain(DOING);
  });
});

describe("the execution's browsers", () => {
  const at = (watch: boolean, hands: FakeHandOffs = {}, held = {}) =>
    open("/app-manage/orders/executions/e-1", {
      appActivity: {
        executions: [fakeExecution("e-1", { state: "sleeping", browsers: [fakeOpenBrowser(held)], watch })],
      },
      appHandOffs: hands,
    });

  test("one is watched view only, with who has it and since when", async () => {
    const held = { held: "agent", heldBy: "Ada", heldAt: new Date().toISOString() };
    const { calls, router } = await at(true, {}, held);
    await press(/^Assistir/);
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.getByText(/Ada/)).toBeTruthy();
    const shown = dialog.getByRole("img", { name: /Orders/ });
    await act(async () => fireEvent.keyDown(shown.parentElement as HTMLElement, { key: "a", code: "KeyA" }));
    await act(async () => fireEvent.pointerDown(shown, { button: 0 }));
    await settle(3);
    expect(calls("pressOnHandOff")).toEqual([]);
    expect(calls("lookAtVisit")).toEqual([["app-orders", "visit-1"]]);
    expect(router.state.location.search).toEqual({ watch: "visit-1" });
  });

  test("one that waits says whom for", async () => {
    await at(true, {}, { held: "waiting", waitsFor: "agent", heldAt: new Date().toISOString() });
    expect(await screen().findByText(/resposta de um agente/i)).toBeTruthy();
  });

  test("while a person has control nobody sees what they do", async () => {
    await at(true, { shows: "hidden" }, { held: "person", heldBy: "Ana Souza", heldAt: new Date().toISOString() });
    await press(/^Assistir/);
    expect(within(screen().getByRole("dialog")).queryByRole("img", { name: /Orders/ })).toBeNull();
  });

  test("whoever may not watch is offered nothing, whatever the address says", async () => {
    await at(false);
    expect(screen().queryByRole("button", { name: /^Assistir/ })).toBeNull();
    cleanup();
    await open("/app-manage/orders/executions/e-1?watch=visit-1", {
      appActivity: { executions: [fakeExecution("e-1", { browsers: [fakeOpenBrowser()], watch: false })] },
    });
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("one that closed says it is over", async () => {
    await at(true, { shows: new ApiError(404, "workspace_app.not_found", "gone") });
    await press(/^Assistir/);
    expect(within(screen().getByRole("dialog")).getByText(/terminou|encerr|fechou/i)).toBeTruthy();
  });
});

describe("whom an app may ask", () => {
  test("nothing is given until a person is picked", async () => {
    const ask = notification({
      ...{ id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001", kind: "workspace_app_request", waiting: true },
      ...{ source: { requestId: "ask-1", label: "Orders" } },
    });
    const { calls } = await open(`/notifications?item=${ask.id}`, {
      appAccesses: [fakeAppAccess({ request: fakeReachRequest({ pieces: [fakePersonPiece("helper")] }) })],
      notifications: [ask],
    });
    const approve = () => screen().getByRole("button", { name: /^Aprovar/ }) as HTMLButtonElement;
    expect(approve().disabled).toBe(true);
    await press(/Solving a captcha/, "combobox");
    await act(async () => fireEvent.click(screen().getByRole("option", { name: /João/ })));
    await settle(3);
    await act(async () => fireEvent.click(approve()));
    await settle(6);
    expect(calls("decideRequest").map(([, , given]) => given)).toEqual([
      [{ id: "person:helper", person: expect.any(String) }],
    ]);
  });

  test("a person is taken back after a warning, and asked for again", async () => {
    const { calls } = await open("/app-manage/orders", {
      appAccesses: [fakeAppAccess({ people: [fakeAskedPerson("helper")] })],
    });
    const section = () => within(screen().getByRole("region", { name: "Navegador" }));
    await press(/Ana Souza/, "button", section());
    await press("Retirar", "button", within(screen().getByRole("dialog")));
    expect(calls("changeAccess").at(-1)?.at(-1)).toEqual({ peopleOut: ["helper"] });
    await press(/^Pedir/, "button", section());
    expect(calls("changeAccess").at(-1)?.at(-1)).toEqual({ peopleAgain: ["helper"] });
  });
});
