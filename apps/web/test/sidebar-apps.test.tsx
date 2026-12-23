import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { WorkspaceAppEntry, WorkspaceAppList } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, ATLAS_ID, createFakeApi, ENG_ID, type FakeState, ORG_ID, seedState } from "./fake-api";
import { fakeAppEntry } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

/**
 * My Workspace apps in the sidebar (ADR 0401 §8, ADR 0260's addendum of 2026-12-21): each in sight, in "More apps" or
 * hidden, in my order, and the page that lists them all.
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const ORDERS = fakeAppEntry("orders", { name: "Pedidos" });
const STOCK = fakeAppEntry("stock", { name: "Estoque", draft: false });
const VACATIONS = fakeAppEntry("vacations", { name: "Férias", place: "more" });
const OLD = fakeAppEntry("old", { name: "Antigo", place: "hidden" });

const list = (apps: WorkspaceAppEntry[], over: Partial<WorkspaceAppList> = {}): WorkspaceAppList => ({
  on: true,
  ask: null,
  apps,
  ...over,
});
const go = async (
  workspaceAppList: WorkspaceAppList,
  path = `c/${ENG_ID}`,
  change: (s: FakeState) => void = () => {},
) => {
  const state = seedState({ workspaceAppList });
  change(state);
  const api = createFakeApi(state);
  const app = await renderApp(`/org/${ORG_ID}/${path}`, { api });
  await settle(10);
  return { ...app, api, state };
};
const nav = () => document.getElementById("app-nav") as HTMLElement;
const section = () => nav().querySelector<HTMLElement>('.sidebar__block[data-section="apps"]');
const labels = (within: Element | null) =>
  [...(within?.querySelectorAll(".sidebar__item-label") ?? [])].map((label) => label.textContent);
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(4);
};
const press = async (el: Element, key: object) => {
  await act(async () => fireEvent.keyDown(el, key));
  await settle(4);
};
const rowOf = (name: string) => within(section() as HTMLElement).getByRole("link", { name: new RegExp(name) });
const openRowMenu = async (name: string) => {
  await act(async () => fireEvent.contextMenu(rowOf(name)));
  await settle(3);
  return within(screen().getByRole("menu"));
};
const arranged = (state: FakeState) =>
  state.calls.filter((c) => c.method === "workspaceApps.arrange").map((c) => c.args[1]);
const composer = (agent: string) =>
  (screen().getByRole("combobox", { name: `Mensagem para ${agent}` }) as HTMLTextAreaElement).value;

describe("the section", () => {
  test("right after the inbox: the apps in sight in my order, each Draft said, then More apps", async () => {
    await go(list([STOCK, ORDERS, VACATIONS, OLD]));
    const blocks = [...nav().querySelectorAll<HTMLElement>(".sidebar__block")].map((b) => b.dataset.section);
    expect(blocks.slice(0, 2)).toEqual(["tools", "apps"]);
    expect(within(section() as HTMLElement).getByRole("button", { name: "Apps do workspace" })).toBeTruthy();
    expect(labels(section())).toEqual(["Estoque", "Pedidos", "Mais apps"]);
    expect(within(rowOf("Pedidos")).getByText("Rascunho")).toBeTruthy();
    expect(within(rowOf("Estoque")).queryByText("Rascunho")).toBeNull();
  });

  test("More apps opens the rest, and the one opened from it stays in sight while it is open", async () => {
    const { router } = await go(list([ORDERS, VACATIONS, OLD]));
    await click(within(section() as HTMLElement).getByRole("button", { name: "Mais apps" }));
    const more = within(screen().getByRole("dialog", { name: "Mais apps" }));
    expect(more.queryByRole("link", { name: /Antigo/ })).toBeNull();
    await click(more.getByRole("link", { name: /Férias/ }));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/apps/vacations`);
    expect(labels(section())).toEqual(["Pedidos", "Mais apps", "Férias"]);
  });

  test("a row's menu moves the app to More apps, and Alt+Shift+↓ past the next one, kept for me", async () => {
    const { state } = await go(list([ORDERS, STOCK, VACATIONS]));
    await press(rowOf("Pedidos"), { key: "ArrowDown", altKey: true, shiftKey: true });
    expect(labels(section())).toEqual(["Estoque", "Pedidos", "Mais apps"]);
    await click((await openRowMenu("Estoque")).getByRole("menuitem", { name: "Mover para Mais apps" }));
    expect(labels(section())).toEqual(["Pedidos", "Mais apps"]);
    expect(arranged(state).at(-1)).toEqual([
      { id: STOCK.id, place: "more" },
      { id: ORDERS.id, place: "shown" },
      { id: VACATIONS.id, place: "more" },
    ]);
  });

  test("with every app hidden it still leads to the page that lists them", async () => {
    const { router } = await go(list([OLD]));
    await click(within(section() as HTMLElement).getByRole("link", { name: "Todos os apps" }));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/apps`);
  });

  test("a Paused app says so", async () => {
    await go(list([{ ...ORDERS, state: "paused" }]));
    expect(within(rowOf("Pedidos")).getByRole("img", { name: "Pausado" })).toBeTruthy();
  });

  test("an app made meanwhile shows without a reload", async () => {
    const { state, sockets } = await go(list([ORDERS]));
    const socket = sockets.last();
    await act(async () => socket.open());
    state.workspaceAppList = list([{ ...ORDERS, name: "Pedidos da loja" }, STOCK]);
    await act(async () => socket.push({ type: "event", scope: "org", event: { type: "workspace_apps.changed" } }));
    await settle(8);
    expect(labels(section())).toEqual(["Pedidos da loja", "Estoque"]);
  });

  // Its owner takes it back, or a role that opened it is taken from me.
  test.each([{ type: "workspace_apps.changed" }, { type: "org.members" }])(
    "an app closed to me meanwhile leaves every place that names it: %o",
    async (event) => {
      const { state, sockets } = await go(list([ORDERS, STOCK, VACATIONS]), "search");
      const socket = sockets.last();
      await act(async () => socket.open());
      const main = within(screen().getByRole("main"));
      const search = async (value: string) => {
        await act(async () => fireEvent.change(main.getByRole("combobox"), { target: { value } }));
        await act(() => Bun.sleep(300));
        await settle(6);
        return main.queryAllByRole("region", { name: "Apps do workspace" }).length;
      };
      expect(await search("pedidos")).toBe(1);
      state.workspaceAppList = list([STOCK]);
      await act(async () => socket.push({ type: "event", scope: "org", event }));
      await settle(8);
      // In sight, in More apps, in search and in Go to….
      expect(labels(section())).toEqual(["Estoque"]);
      for (const name of ["pedidos", "ferias"]) expect(await search(name)).toBe(0);
      await act(async () => fireEvent.keyDown(window, { key: "k", metaKey: true }));
      const input = screen().getByRole("combobox", { name: "Ir para, ou pedir a um agente" });
      for (const value of ["pedidos", "ferias"]) {
        await act(async () => fireEvent.change(input, { target: { value } }));
        expect(screen().queryAllByText("App do workspace")).toHaveLength(0);
      }
    },
  );

  test("a list read while a move is being saved doesn't put the app back", async () => {
    const { api, sockets } = await go(list([ORDERS, STOCK, VACATIONS]));
    const socket = sockets.last();
    await act(async () => socket.open());
    const { arrange } = api.workspaceApps;
    let save = () => {};
    const saving = new Promise<void>((done) => {
      save = done;
    });
    api.workspaceApps.arrange = async (...args) => {
      await saving;
      return arrange(...args);
    };
    await press(rowOf("Pedidos"), { key: "ArrowDown", altKey: true, shiftKey: true });
    await act(async () => socket.push({ type: "event", scope: "org", event: { type: "workspace_apps.changed" } }));
    await settle(8);
    expect(labels(section())).toEqual(["Estoque", "Pedidos", "Mais apps"]);
    await act(async () => save());
    await settle(8);
    expect(labels(section())).toEqual(["Estoque", "Pedidos", "Mais apps"]);
  });

  test("shrunk with no app in sight: nothing of them, not even a line", async () => {
    await go(list([VACATIONS, OLD]));
    await click(nav().querySelector("[data-sidebar-toggle]") as HTMLElement);
    const drawn = [...(nav().querySelector(".sidebar__col-list")?.children ?? [])];
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.filter((el, i) => el.tagName === "HR" && drawn[i + 1]?.tagName === "HR")).toEqual([]);
    await click(nav().querySelector("[data-sidebar-toggle]") as HTMLElement);
  });

  test("shrunk: only the apps in sight, by their marks", async () => {
    await go(list([ORDERS, STOCK, VACATIONS]));
    await click(nav().querySelector("[data-sidebar-toggle]") as HTMLElement);
    const marks = [...nav().querySelectorAll(".sidebar__col-list .sidebar__app .ac-appmark")];
    expect(marks.map((mark) => mark.textContent)).toEqual(["P", "E"]);
    expect(within(nav()).queryByRole("button", { name: "Mais apps" })).toBeNull();
    // Remembered over a page's life: back for the tests after this one.
    await click(nav().querySelector("[data-sidebar-toggle]") as HTMLElement);
  });

  test("in a personal workspace, after the group conversations", async () => {
    await go(list([ORDERS]), undefined, (state) => {
      const org = state.me?.organizations[0];
      if (org) org.mode = "personal";
    });
    const blocks = [...nav().querySelectorAll<HTMLElement>(".sidebar__block")].map((b) => b.dataset.section);
    expect(blocks[blocks.indexOf("channels") + 1]).toBe("apps");
    expect(labels(section())).toEqual(["Pedidos"]);
  });
});

describe("with no app", () => {
  test("the row asks the one agent that builds them, the request begun in its box", async () => {
    const { router } = await go(list([], { ask: { agentIds: [ADA_ID] } }));
    expect(labels(section())).toEqual(["Pedir um app a um agente"]);
    await click(within(section() as HTMLElement).getByRole("button", { name: "Pedir um app a um agente" }));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ADA_ID}`);
    expect(composer("Ada")).toBe("Quero um app. O que ele deve fazer: ");
  });

  test("with several that build them, I pick which", async () => {
    const { router } = await go(list([], { ask: { agentIds: [ADA_ID, ATLAS_ID] } }));
    await press(within(section() as HTMLElement).getByRole("button", { name: "Pedir um app a um agente" }), {
      key: "Enter",
    });
    await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: "Atlas" }));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ATLAS_ID}`);
  });

  test("with none that does, the page says what is missing", async () => {
    await go(list([], { ask: { agentIds: [] } }));
    await click(within(section() as HTMLElement).getByRole("button", { name: "Pedir um app a um agente" }));
    expect(screen().getByRole("main").textContent).toContain("Nenhum agente com quem você fala constrói apps ainda");
  });

  test("no section for who may not ask for one, nor where apps are off", async () => {
    await go(list([]));
    expect(section()).toBeNull();
    cleanup();
    await go({ on: false, ask: null, apps: [] });
    expect(section()).toBeNull();
  });
});

describe("the page with every app", () => {
  const groups = () =>
    [...screen().getByRole("main").querySelectorAll("section")].map((group) => [
      group.getAttribute("aria-label"),
      [...group.querySelectorAll("[data-app] a")].map((a) => a.textContent),
    ]);

  test("by where each one shows; a hidden one comes back in sight, the focus still on its menu", async () => {
    await go(list([ORDERS, VACATIONS, OLD]), "apps");
    expect(groups()).toEqual([
      ["Na barra lateral", ["Pedidos"]],
      ["Mais apps", ["Férias"]],
      ["Ocultos da barra lateral", ["Antigo"]],
    ]);
    const row = () => document.querySelector(`[data-app="${OLD.id}"]`) as HTMLElement;
    const trigger = within(row()).getByRole("button");
    trigger.focus();
    await press(trigger, { key: "Enter" });
    await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: "Mostrar na barra lateral" }));
    expect(groups()).toEqual([
      ["Na barra lateral", ["Pedidos", "Antigo"]],
      ["Mais apps", ["Férias"]],
    ]);
    expect(labels(section())).toEqual(["Pedidos", "Antigo", "Mais apps"]);
    expect(document.activeElement).toBe(within(row()).getByRole("button"));
  });
});

describe("found by name", () => {
  test("in Go to…, a hidden one too", async () => {
    const { router } = await go(list([ORDERS, OLD]));
    await act(async () => fireEvent.keyDown(window, { key: "k", metaKey: true }));
    const input = screen().getByRole("combobox", { name: "Ir para, ou pedir a um agente" });
    await act(async () => fireEvent.change(input, { target: { value: "antigo" } }));
    const [first] = within(screen().getByRole("listbox", { name: "Resultados" })).getAllByRole("option");
    expect(first?.textContent).toContain("App do workspace");
    await click(first as HTMLElement);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/apps/old`);
  });

  test("in search, whatever its accents, and no more with a kind of message picked", async () => {
    await go(list([ORDERS, VACATIONS]), "search");
    const main = within(screen().getByRole("main"));
    await act(async () => fireEvent.change(main.getByRole("combobox"), { target: { value: "ferias" } }));
    await act(() => Bun.sleep(300));
    await settle(6);
    const found = main.getByRole("region", { name: "Apps do workspace" });
    expect(
      within(found)
        .getByRole("link", { name: /Férias/ })
        .getAttribute("href"),
    ).toContain("/apps/vacations");
    await act(async () => fireEvent.mouseDown(main.getByRole("tab", { name: "Mensagens" })));
    await settle(6);
    expect(main.queryAllByRole("region", { name: "Apps do workspace" })).toHaveLength(0);
  });
});
