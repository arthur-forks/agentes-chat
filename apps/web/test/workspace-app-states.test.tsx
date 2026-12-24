import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { connectionLine } from "./catalog";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { ARCHIVED, type FakeAppTools, fakeAppTools, fakePause } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const LIST = `/org/${ORG_ID}/settings/connectors`;
const EVERYONE = { everyone: true, roles: 0, people: 0 };
const made = (id: string, name: string, listed: FakeAppTools["listed"] = {}): FakeAppTools =>
  fakeAppTools({ app: { id, handle: id, name }, listed });

async function open(apps: FakeAppTools[], path = LIST, more: Partial<FakeState> = {}) {
  const state = { ...seedState(), appTools: apps, ...more };
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(6);
  const asked = () =>
    state.calls.filter(({ method }) => method === "workspaceApps.changeState").map(({ args }) => args.slice(1));
  return { state, asked, router };
}
const press = async (name: string, at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
const section = () => document.querySelector<HTMLElement>('[aria-labelledby="sec-made"]') as HTMLElement;
const names = () => [...section().querySelectorAll(".store-item b")].map((one) => one.textContent);

describe("every app in one list, for whoever looks after them (ADR 0401 §7)", () => {
  test("says whose each is, who can use it and how it stands, with the Archived ones under the rest", async () => {
    await open([
      made("orders", "Orders", { audience: EVERYONE, standing: fakePause(["person"]) }),
      made("travel", "Travel", { owner: null, draft: true, version: null }),
      made("fleet", "Fleet", { standing: ARCHIVED }),
    ]);
    const orders = connectionLine("Orders").textContent;
    for (const words of ["Pausado", "Walter Neto", "Todos do workspace"]) expect(orders).toContain(words);
    const travel = connectionLine("Travel").textContent;
    for (const words of ["Rascunho", "Sem dono", "Nada no ar ainda"]) expect(travel).toContain(words);
    const under = within(section()).getByRole("heading", { name: "Arquivado" });
    const fleet = connectionLine("Fleet");
    expect(under.compareDocumentPosition(fleet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(under.compareDocumentPosition(connectionLine("Travel")) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  test("a long list shows its first ones, finds one by its name and opens whole on a press", async () => {
    await open(Array.from({ length: 200 }, (_, n) => made(`app-${n}`, `Agência ${n}`)));
    expect(names()).toHaveLength(10);
    const search = within(section()).getByRole("searchbox");
    await act(async () => fireEvent.change(search, { target: { value: "agencia 150" } }));
    expect(names()).toEqual(["Agência 150"]);
    await act(async () => fireEvent.change(search, { target: { value: "nada disso" } }));
    expect(names()).toEqual([]);
    expect(section().textContent).toContain("nada disso");
    await act(async () => fireEvent.change(search, { target: { value: "" } }));
    await press("Ver todas as 200", within(section()));
    expect(names()).toHaveLength(200);
  });
});

describe("one of them, on its page", () => {
  const at = `${LIST}?service=app:orders`;

  test("is paused and resumed on the spot", async () => {
    const { asked } = await open([made("orders", "Orders")], at);
    expect(screen().getByText("Funciona para quem pode usar.")).toBeTruthy();
    await press("Pausar");
    expect(screen().getByText(/^Pausado por Walter/)).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Pausar" })).toBeNull();
    await press("Retomar");
    expect(screen().getByRole("button", { name: "Pausar" })).toBeTruthy();
    expect(asked()).toEqual([
      ["orders", "pause"],
      ["orders", "resume"],
    ]);
  });

  test("is archived only after a yes, and restored", async () => {
    const { asked } = await open([made("orders", "Orders")], at);
    await press("Arquivar");
    expect(asked()).toEqual([]);
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.getByText(/Os dados ficam guardados/)).toBeTruthy();
    await press("Arquivar", dialog);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(screen().getByText(/^Arquivado por Walter/)).toBeTruthy();
    // Who can use it and what agents are offered wait for it to be back.
    expect(screen().queryByRole("heading", { name: "Ferramentas para agentes" })).toBeNull();
    await press("Restaurar");
    expect(screen().getByRole("heading", { name: "Ferramentas para agentes" })).toBeTruthy();
    expect(asked().at(-1)).toEqual(["orders", "restore"]);
  });

  test("a restore its owner's Drafts leave no room for says so and leaves it Archived", async () => {
    const full = new ApiError(409, "workspace_app.drafts_limit", "", { max: 5 });
    const owner = { id: "u-ana", name: "Ana Souza" };
    await open([made("orders", "Orders", { standing: ARCHIVED, owner })], at, { workspaceAppRefusal: full });
    await press("Restaurar");
    expect(screen().getByText(/^Ana Souza tem 5 rascunhos/i)).toBeTruthy();
    expect(screen().getByRole("button", { name: "Restaurar" })).toBeTruthy();
  });

  test("a page that isn't open to who only manages it isn't offered", async () => {
    await open([made("orders", "Orders", { level: null })], at);
    expect(screen().getByRole("button", { name: "Pausar" })).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Abrir o app" })).toBeNull();
    cleanup();
    const { router } = await open([made("orders", "Orders")], at);
    await press("Abrir o app");
    expect(router.history.location.pathname).toStartWith(`/org/${ORG_ID}/apps/orders`);
  });
});
