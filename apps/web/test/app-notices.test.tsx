import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { AppNotification } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, type FakeState, ORG_ID, seedState } from "./fake-api";
import { notification } from "./fakes/notifications";
import { fakeAppEntry, fakeWorkspaceApp } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

/** What a Workspace app tells people itself (ADR 0409 §11): its one row in the inbox, its two counts, its mute. */

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const APP = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f00aa";
const ORDERS = { ...fakeAppEntry("orders", { name: "Pedidos", draft: false }), id: APP };
let minute = 0;
const told = (
  id: string,
  title: string,
  over: Partial<AppNotification> = {},
  route: string | null = `/orders/${id}`,
): AppNotification =>
  notification({
    id,
    kind: "workspace_app_notice",
    source: { workspaceAppId: APP, label: "Pedidos", ...(route ? { appHandle: "orders", appRoute: route } : {}) },
    latest: { title },
    updatedAt: new Date(Date.now() - ++minute * 1000).toISOString(),
    ...over,
  });

const go = async (path: string, over: Partial<FakeState>) => {
  const state = seedState({
    proposals: [],
    workspaceAppList: { on: true, ask: null, apps: [ORDERS] },
    openedApps: [fakeWorkspaceApp({ app: { id: APP, handle: "orders", name: "Pedidos", draft: false } })],
    ...over,
  });
  const app = await renderApp(`/org/${ORG_ID}/${path}`, { api: createFakeApi(state) });
  await settle(10);
  const calls = (method: string) =>
    state.calls.filter((call) => call.method === method).map(({ args: [, ...args] }) => args);
  return { ...app, state, calls };
};
const inbox = (notifications: AppNotification[]) => go("notifications", { notifications });
const press = async (name: string | RegExp, part: HTMLElement = document.body) => {
  await act(async () => fireEvent.click(within(part).getByRole("button", { name })));
  await settle(8);
};
const row = (id: string) => document.querySelector<HTMLElement>(`.ib-list [data-n="${id}"]`);
const rows = () => [...document.querySelectorAll<HTMLElement>(".ib-list [data-n]")];
const open = async (id: string) => {
  await act(async () => fireEvent.click(row(id) as HTMLElement));
  await settle(8);
  return document.querySelector("section.ib-read") as HTMLElement;
};

describe("in the inbox", () => {
  test("one row holds all an app has open; each opens its own page of the app, and is done by itself", async () => {
    const { router, calls } = await inbox([
      told("a", "Pedido 12 espera por você", { waiting: true }),
      told("b", "Pedido 13 chegou"),
      told("c", "Pedido 14 chegou"),
    ]);
    expect(rows()).toHaveLength(1);
    expect(row("a")?.textContent).toContain("Pedido 12 espera por você");
    expect(row("a")?.textContent).toContain("mais 2");
    const read = await open("a");
    await press("Feito: Pedido 14 chegou", read);
    expect(calls("notifications.done")).toEqual([["c", true]]);
    expect(within(read).queryByRole("button", { name: "Pedido 14 chegou" })).toBeNull();
    await press("Pedido 13 chegou", read);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/apps/orders/orders/b`);
  });

  test("done with several puts them all away, what waits too, and Desfazer brings the same ones back", async () => {
    const { state } = await inbox([
      told("a", "Pedido 12 espera por você", { waiting: true }),
      told("b", "Pedido 13 chegou"),
    ]);
    await open("a");
    await act(async () => fireEvent.keyDown(document.body, { key: "e" }));
    await settle(8);
    expect(state.notifications?.map(({ doneAt }) => Boolean(doneAt))).toEqual([true, true]);
    expect(rows()).toHaveLength(0);
    await press("Desfazer");
    expect(state.notifications?.map(({ doneAt }) => Boolean(doneAt))).toEqual([false, false]);
  });

  test("one alone opens on its page, and one of an app that isn't open to me only says its words", async () => {
    const { router } = await inbox([told("a", "Pedido 12 espera por você", { waiting: true })]);
    await press("Abrir", await open("a"));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/apps/orders/orders/a`);
    cleanup();
    await inbox([told("a", "Sua compra saiu para entrega", {}, null)]);
    const read = await open("a");
    expect(read.textContent).toContain("Sua compra saiu para entrega");
    expect(within(read).queryByRole("button", { name: "Abrir" })).toBeNull();
  });

  test("a webhook of an app paused by itself is named, apart from the app it is of", async () => {
    const paused = told("p", "", {
      kind: "workspace_app_paused",
      source: { workspaceAppId: APP, label: "Pedidos" },
      latest: { reason: "webhook", webhook: "payments" },
    });
    await inbox([paused]);
    expect(row("p")?.textContent).toContain(
      "O webhook payments de Pedidos foi pausado porque as chamadas falhavam toda vez",
    );
  });

  test("so is a schedule of one", async () => {
    const paused = told("p", "", {
      kind: "workspace_app_paused",
      source: { workspaceAppId: APP, label: "Pedidos" },
      latest: { reason: "schedule", schedule: "morning" },
    });
    await inbox([paused]);
    expect(row("p")?.textContent).toContain("O agendamento morning de Pedidos foi pausado porque falhava toda vez");
  });

  test("a Halted Listener is named, and opens where a person starts it", async () => {
    const halted = told("p", "", {
      kind: "workspace_app_halted",
      source: { workspaceAppId: APP, label: "Pedidos" },
      latest: { reason: "endings", listener: "whatsapp", halted: 1 },
    });
    const { router } = await inbox([halted]);
    expect(row("p")?.textContent).toContain("whatsapp de Pedidos está parado: encerrou 5 vezes seguidas");
    await press("Abrir", await open("p"));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/app-manage/${APP}`);
    expect(router.state.location.search).toEqual({ tab: "activity" });
  });

  test("an app that couldn't be built again says what broke, and its builder is asked from there", async () => {
    const failed = told("u", "", {
      kind: "workspace_app_update",
      waiting: true,
      source: { workspaceAppId: APP, label: "Pedidos" },
      latest: { statusTo: "failed", text: "page.tsx, line 12: no such prop", until: "2099-12-20T12:00:00.000Z" },
    });
    const app = { id: APP, handle: "orders", name: "Pedidos", draft: false };
    const talk = { builder: { id: ADA_ID, name: "Ada", handle: "ada" } };
    const { router, calls } = await go("notifications", {
      notifications: [failed],
      openedApps: [fakeWorkspaceApp({ app, talk })],
    });
    expect(row("u")?.textContent).toContain("Pedidos precisa de um conserto antes de ser atualizado.");
    const read = await open("u");
    expect(read.textContent).toContain("A Versão no ar funciona até 20 de dezembro de 2099.");
    expect(read.textContent).toContain("page.tsx, line 12: no such prop");
    await press("Pedir a Ada para corrigir", read);
    expect(calls("workspaceApps.askToFix")).toEqual([[APP, { rebuild: true }]]);
    expect(router.state.location.pathname).toStartWith(`/org/${ORG_ID}/apps/`);
  });

  test("one built again opens the app's Versions, where a person makes it live", async () => {
    const ready = told("u", "", {
      kind: "workspace_app_update",
      waiting: true,
      source: { workspaceAppId: APP, label: "Pedidos" },
      latest: { statusTo: "ready", version: 9 },
    });
    const { router } = await inbox([ready]);
    const read = await open("u");
    expect(read.textContent).toContain("Pedidos tem uma atualização pronta para entrar no ar");
    expect(within(read).queryByRole("button", { name: /para corrigir/ })).toBeNull();
    await press("Abrir", read);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/app-versions/${APP}`);
  });

  test("an app's words are text, whatever they look like", async () => {
    await inbox([told("a", '<img src=x onerror="alert(1)"> **oi** https://example.com')]);
    const read = await open("a");
    expect(read.textContent).toContain('<img src=x onerror="alert(1)"> **oi** https://example.com');
    expect(document.querySelector('img[src="x"], a[href="https://example.com"]')).toBeNull();
  });

  test("past a day's limit one row says how many more came", async () => {
    await inbox([
      told("a", "", { count: 34, latest: { more: true, day: new Date().toISOString().slice(0, 10) } }, "/"),
    ]);
    expect(row("a")?.textContent).toContain("34");
    expect(row("a")?.textContent).toContain("Pedidos");
  });
});

describe("in the sidebar", () => {
  const link = () =>
    within(document.querySelector('.sidebar__block[data-section="apps"]') as HTMLElement).getByRole("link", {
      name: /Pedidos/,
    });
  const says = async (counts: object) => {
    const app = await go(`c/${ENG_ID}`, {});
    const socket = app.sockets.last();
    await act(async () => socket.open());
    await act(async () =>
      socket.push({
        type: "event",
        scope: "user",
        event: { type: "notification.counts", unread: 0, waiting: 0, apps: { [APP]: counts } },
      }),
    );
    await settle(6);
    return app;
  };

  test("what waits is the red count, over what only informs; the quiet one shows alone", async () => {
    await says({ waiting: 2, unread: 5, muted: false });
    expect(link().querySelector(".ac-count")?.textContent).toBe("2");
    cleanup();
    await says({ waiting: 0, unread: 5, muted: false });
    expect(link().getAttribute("aria-label") ?? link().textContent).toContain("5");
  });

  test("its menu mutes it: the quiet count goes, the red one stays", async () => {
    const { calls } = await says({ waiting: 0, unread: 5, muted: false });
    await act(async () => fireEvent.contextMenu(link()));
    await settle(3);
    await act(async () => fireEvent.click(screen().getByRole("menuitem", { name: "Silenciar" })));
    await settle(6);
    expect(calls("workspaceApps.mute")).toEqual([[APP, true]]);
    expect(link().textContent).not.toContain("5");
    cleanup();
    await says({ waiting: 2, unread: 0, muted: true });
    expect(link().querySelector(".ac-count")?.textContent).toBe("2");
  });
});

describe("in the app", () => {
  const seen = async (entry: object) =>
    (
      await go("apps/orders/orders/12", { workspaceAppList: { on: true, ask: null, apps: [{ ...ORDERS, ...entry }] } })
    ).calls("workspaceApps.opened");

  test("the page on screen reads what informed of it, a muted app's too; with nothing unread nobody is asked", async () => {
    expect(await seen({ unread: 1 })).toEqual([["orders", "/orders/12"]]);
    cleanup();
    expect(await seen({ unread: 0, muted: true })).toEqual([["orders", "/orders/12"]]);
    cleanup();
    expect(await seen({ unread: 0 })).toEqual([]);
  });
});
