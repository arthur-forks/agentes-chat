import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { AppNotification, WorkspaceAppReachRequest } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { DESKTOP_QUERY } from "@/components/NavDrawer";
import { createFakeApi, ENG_ID, type FakeState, GENERAL_ID, ORG_ID, seedState } from "./fake-api";
import { fakeAppHere, fakeMakes, fakePlacePiece, fakeReadPlace } from "./fakes/workspace-app-places";
import { type FakeAppAccess, fakeAppAccess, fakeAppTools, fakeReachRequest } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

let media: { mockRestore: () => void } | null = null;
afterEach(() => {
  cleanup();
  media?.mockRestore();
  media = null;
});

async function open(path: string, access: Partial<FakeAppAccess>, more: Partial<FakeState> = {}) {
  const state = seedState({ appAccesses: [fakeAppAccess(access)], ...more });
  const eng = state.channels.find(({ id }) => id === ENG_ID);
  if (eng) eng.visibility = "private";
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
/** Picks one option of a select or a search over a list. */
const pick = async (from: HTMLElement, name: string | RegExp) => {
  await act(async () => fireEvent.click(from));
  await settle(3);
  if (!screen().queryByRole("option", { name })) {
    await act(async () => fireEvent.keyDown(from, { key: "Enter" }));
    await settle(3);
  }
  await act(async () => fireEvent.click(screen().getByRole("option", { name })));
  await settle(3);
};
const box = (name: RegExp) => screen().getByRole("checkbox", { name }) as HTMLButtonElement;

describe("a place an app asks to read, in the inbox of who decides (ADR 0409 §6)", () => {
  const ask = {
    id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001",
    kind: "workspace_app_request",
    waiting: true,
    count: 1,
    actors: [],
    source: { requestId: "ask-1", label: "Orders" },
    latest: { title: "Orders", text: "" },
    readAt: null,
    doneAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as AppNotification;
  const inbox = (asks: Partial<WorkspaceAppReachRequest>) =>
    open(`/notifications?item=${ask.id}`, { request: fakeReachRequest(asks) }, { notifications: [ask] });
  const room = fakePlacePiece("room", { label: "Pedidos", history: true });
  const docs = fakePlacePiece("docs", { is: "folder", label: "Notas" });
  const wiki = fakePlacePiece("wiki", { is: "wiki", label: "Regras" });

  test("nothing is given until a place is picked, and a channel is read from now on unless its history is chosen", async () => {
    const { calls } = await inbox({ pieces: [room, docs, wiki] });
    expect([box(/Pedidos/).disabled, box(/Notas/).disabled, box(/Regras/).disabled]).toEqual([true, true, false]);
    await pick(screen().getByRole("combobox", { name: "Escolha um canal: Pedidos" }), "general");
    await pick(screen().getByRole("combobox", { name: "Escolha uma pasta: Notas" }), /todos/);
    expect(box(/Pedidos/).getAttribute("aria-checked")).toBe("true");
    await press("Aprovar 3");
    expect(calls("decideRequest")).toEqual([
      [
        "ask-1",
        [
          { id: "place:room", place: { channel: GENERAL_ID, history: false } },
          { id: "place:docs", place: { folder: "everyone" } },
          { id: "place:wiki" },
        ],
      ],
    ]);
  });

  test("a private channel says who may come to see it before it is given, and its history is asked for by itself", async () => {
    const { calls } = await inbox({ pieces: [room] });
    const approve = () => screen().getByRole("button", { name: "Aprovar" }) as HTMLButtonElement;
    expect(approve().disabled).toBe(true);
    const line = /Quem gerencia apps pode baixar/;
    expect(screen().queryByText(line)).toBeNull();
    await pick(screen().getByRole("combobox", { name: /^Escolha um canal/ }), "eng");
    expect(screen().getByText(line)).toBeTruthy();
    await pick(screen().getByRole("combobox", { name: /^Desde quando/ }), /histórico/);
    await press("Aprovar");
    expect(calls("decideRequest")).toEqual([
      ["ask-1", [{ id: "place:room", place: { channel: ENG_ID, history: true }, knowsPrivate: true }]],
    ]);
  });

  test("posting in the channel it reads already asks nothing of its history, until another channel is picked", async () => {
    await inbox({ pieces: [{ ...room, now: GENERAL_ID, adds: ["post"] } as typeof room] });
    const history = () => screen().queryByRole("combobox", { name: /^Desde quando/ });
    expect(history()).toBeNull();
    await pick(screen().getByRole("combobox", { name: /^Escolha um canal/ }), "eng");
    expect(history()).toBeTruthy();
  });

  test("the folders that didn't load are asked for again, and nothing is picked meanwhile", async () => {
    const state = seedState({
      appAccesses: [fakeAppAccess({ request: fakeReachRequest({ pieces: [docs] }) })],
      notifications: [ask],
    });
    const api = createFakeApi(state);
    const { folders } = api.artifacts;
    api.artifacts.folders = () => Promise.reject(new Error("no answer"));
    await renderApp(`/org/${ORG_ID}/notifications?item=${ask.id}`, { api });
    await settle(8);
    const picker = () => screen().queryByRole("combobox", { name: "Escolha uma pasta: Notas" });
    expect(picker()).toBeNull();
    api.artifacts.folders = folders;
    await press("Tentar de novo");
    expect(picker()).toBeTruthy();
  });

  test("opening it to more people names the private channels, and takes a yes of a member of them", async () => {
    const everyone = { id: "audience:everyone", kind: "audience", who: { type: "everyone" }, level: "use" } as const;
    const { calls } = await inbox({ pieces: [{ ...everyone, privately: { places: ["eng"], more: 4, member: true } }] });
    expect(screen().getByText(/#eng/).textContent).toContain("4");
    expect(screen().getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
    await act(async () => fireEvent.click(screen().getByRole("checkbox")));
    await press("Aprovar 1");
    expect(calls("decideRequest")).toEqual([["ask-1", [{ id: everyone.id, knowsPrivate: true }]]]);
    cleanup();
    await inbox({ pieces: [{ ...everyone, privately: { places: [null], more: 4, member: false } }] });
    expect((screen().getByRole("checkbox") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the places an app was given, on its manage page (ADR 0409 §14)", () => {
  const manage = (access: Partial<FakeAppAccess>) => open("/app-manage/orders", access, { appTools: [fakeAppTools()] });
  const section = () => within(screen().getByRole("region", { name: "Lugares no workspace" }));

  test("one is taken back after a warning, and asked for again", async () => {
    const { calls } = await manage({ places: [fakeReadPlace("room", { hears: true })] });
    expect(section().getByText(/Ouve cada mensagem nova/)).toBeTruthy();
    expect(section().getByText(/Leituras hoje: 17/)).toBeTruthy();
    await press(/#general/, section());
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.getByText(/Cópias/)).toBeTruthy();
    await press("Retirar", dialog);
    expect(calls("changeAccess")).toEqual(
      [["orders", { placesOut: ["room"] }]].map(([, what]) => ["app-orders", what]),
    );
    await press(/^Pedir aprovação/, section());
    expect(calls("changeAccess").at(-1)).toEqual(["app-orders", { placesAgain: ["room"] }]);
  });

  test("one it posts in says so, and what becomes of its posts before it is taken back", async () => {
    await manage({ places: [fakeReadPlace("room", { posts: true, messages: false, reads: Array(14).fill(0) })] });
    expect(section().getByText(/Posta e lê as respostas/)).toBeTruthy();
    expect(section().queryByText(/Ouve/)).toBeNull();
    expect(section().queryByText(/Leituras/)).toBeNull();
    await press(/#general/, section());
    expect(screen().getByRole("dialog").textContent).toContain("não pode mais editar nem excluir");
  });

  test("one whose channel turned private is the app's again only on a member's yes", async () => {
    const stopped = { private: true, stopped: "private" } as const;
    const { calls } = await manage({
      places: [
        fakeReadPlace("mine", { ...stopped, again: true }),
        fakeReadPlace("theirs", { ...stopped, place: null, member: false }),
      ],
    });
    expect(section().getAllByRole("button", { name: /^Deixar voltar/ })).toHaveLength(1);
    await press(/^Deixar voltar/, section());
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.getByText(/Quem gerencia apps pode baixar/).textContent).toContain("nesse meio-tempo");
    await press("Deixar voltar", dialog);
    expect(calls("changeAccess")).toEqual([["app-orders", { placesOn: ["mine"] }]]);
  });

  test("asking people to let it read in their name says how many do, and is taken back from all at once", async () => {
    const view = { label: "Orders", approvedAt: "2026-12-23T12:00:00.000Z", used: true, hears: true, lent: 7 };
    const { calls } = await manage({ places: [], view });
    expect(section().getByText(/Pessoas que permitem: 7/)).toBeTruthy();
    await press(/^Retirar/, section());
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.getByText("Parar de deixar Orders ler em nome das pessoas?")).toBeTruthy();
    await press("Retirar", dialog);
    await press(/^Pedir aprovação/, section());
    expect(calls("changeAccess")).toEqual([
      ["app-orders", { viewOut: true }],
      ["app-orders", { viewAgain: true }],
    ]);
  });

  test("what it makes in the workspace is a row for each kind, and what becomes of it is said before it is taken back", async () => {
    const { calls } = await manage({ places: [], makes: [fakeMakes("files"), fakeMakes("tasks")] });
    expect(section().getByText(/criar arquivos no Drive/)).toBeTruthy();
    await press(/^Retirar.*tarefas/, section());
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.getByText(/O que ele criou fica/)).toBeTruthy();
    await press("Retirar", dialog);
    await press(/^Pedir aprovação.*tarefas/, section());
    expect(calls("changeAccess")).toEqual([
      ["app-orders", { makesOut: ["tasks"] }],
      ["app-orders", { makesAgain: ["tasks"] }],
    ]);
  });
});

test("a channel's details list the apps that read it or post there, and one I may not use opens nothing", async () => {
  media = spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({
        matches: q === DESKTOP_QUERY,
        media: q,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  );
  const apps = [
    fakeAppHere(),
    fakeAppHere({ id: "app-pay", handle: "pay", name: "Payments", opens: false, history: true, posts: true }),
    fakeAppHere({ id: "app-news", handle: "news", name: "News", opens: false, messages: false, posts: true }),
    fakeAppHere({ id: "app-search", handle: "search", name: "Search", messages: false, lentBy: ["Ana Lima", "Bo"] }),
  ];
  await open(
    `/c/${GENERAL_ID}`,
    {},
    {
      workspaceAppList: { on: true, ask: null, apps: [] },
      appPlaces: { channels: { [GENERAL_ID]: apps } },
    },
  );
  const here = within(screen().getByRole("region", { name: "Apps aqui" }));
  expect(here.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    expect.stringContaining("mensagens novas"),
    expect.stringContaining("Lê todo o histórico · Posta"),
    expect.stringContaining("Posta e lê as respostas"),
    expect.stringMatching(/Em nome de Ana Lima e Bo$/),
  ]);
  expect(here.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    `/org/${ORG_ID}/apps/orders`,
    `/org/${ORG_ID}/apps/search`,
  ]);
});
