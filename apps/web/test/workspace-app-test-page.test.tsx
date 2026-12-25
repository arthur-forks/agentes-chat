import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ATLAS_ID, createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { appSocket } from "./fakes/app-socket";
import { fakeAppVersions, fakeVersion } from "./fakes/workspace-app-versions";
import { type FakeTest, type FakeWorkspaceApp, fakePause, fakeWorkspaceApp, READY } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "matchMedia");
});

const BASE = `/org/${ORG_ID}/app-tests/orders/8`;
const frame = () => document.querySelector<HTMLIFrameElement>(".app-page__frame > iframe");
const main = () => within(screen().getByRole("main"));

/** The window is `width` wide, by the words of a media query. */
const wide = (width: number) =>
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches:
        width >= Number(/min-width: (\d+)/.exec(query)?.[1] ?? 0) &&
        width <= Number(/max-width: (\d+)/.exec(query)?.[1] ?? Number.POSITIVE_INFINITY) &&
        !/prefers-|hover|pointer/.test(query),
      addEventListener() {},
      removeEventListener() {},
    }),
  });

/** Opens Version 8 of Orders as a test, and stands in for its page: `say` posts as it, `heard` is what it was told. */
async function open(
  its: FakeTest = {},
  {
    app = {},
    path = "",
    state: more = {},
  }: { app?: Partial<FakeWorkspaceApp>; path?: string; state?: Partial<FakeState> } = {},
) {
  const orders = fakeWorkspaceApp({ manages: true, ...app, tests: { 8: its } });
  const state = seedState({ openedApps: [orders], appVersions: [fakeAppVersions()], ...more });
  const { router, sockets } = await renderApp(`${BASE}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const heard: Record<string, unknown>[] = [];
  const page = { postMessage: (said: unknown) => typeof said === "string" && heard.push(JSON.parse(said)) };
  const post = async (data: unknown) => {
    const at = frame();
    if (at && at.contentWindow !== (page as never))
      Object.defineProperty(at, "contentWindow", { value: page, configurable: true });
    await act(async () => window.dispatchEvent(new MessageEvent("message", { data, source: page as never })));
    await settle(6);
  };
  const say = (message: object) => post(JSON.stringify({ agentes: 1, ...message }));
  if (frame()) await post(READY);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args);
  const press = async (name: string | RegExp, role = "button") => {
    await act(async () => void fireEvent.click(screen().getByRole(role, { name })));
    await settle(6);
  };
  return {
    state,
    router,
    heard,
    post,
    say,
    calls,
    press,
    at: () => router.history.location.href,
    ...appSocket(sockets),
  };
}

describe("a Version's page opened as a test", () => {
  test("a line says that it is one, whose runs are a press away", async () => {
    await open();
    expect(main().getByText(/teste da Versão 8, com dados de teste/)).toBeTruthy();
    const runs = main().getByRole("link", { name: "Ver o que ele fez" });
    expect(runs.getAttribute("href")).toBe(`/org/${ORG_ID}/app-test-runs/orders?version=8`);
    // Nothing here is the live app's to settle.
    expect(main().queryByRole("button", { name: "Colocar no ar" })).toBeNull();
    expect(main().queryByRole("link", { name: "Gerenciar" })).toBeNull();
  });

  test("everything the page asks goes by the test's own id, never the app's", async () => {
    const { say, heard, calls } = await open({ answer: () => ({ ok: true, value: 42 }) });
    await say({ type: "call", id: 1, tool: "orders.add", input: { n: 1 } });
    expect(heard).toContainEqual({ agentes: 1, type: "reply", id: 1, ok: true, value: 42 });
    expect(calls("call")).toEqual([
      [
        ORG_ID,
        "app-orders-test-8",
        expect.objectContaining({ tool: "orders.add", played: { run: "run-8", level: "edit" } }),
      ],
    ]);
    expect(calls("page")).toEqual([]);
  });

  test("where the app's page is, its address keeps", async () => {
    const { say, at } = await open({}, { path: "/orders/o-1?tab=lines" });
    expect(at()).toBe(`${BASE}/orders/o-1?tab=lines`);
    await say({ type: "go", path: "/orders/o-2" });
    expect(at()).toBe(`${BASE}/orders/o-2`);
  });
});

describe("the switches", () => {
  test("say who is looking to the page and to the app's code, and give the person nothing", async () => {
    wide(1280);
    const { say, press, calls, heard } = await open();
    await press("Pode usar", "radio");
    expect(heard.at(-1)).toMatchObject({ level: "use" });
    await say({ type: "call", id: 1, tool: "orders.add", input: {} });
    expect(calls("call").at(-1)?.[2]).toMatchObject({ played: { level: "use" } });
  });

  test("a failing change is answered here, and the server hears nothing of it", async () => {
    wide(1280);
    const { say, heard, calls } = await open({ answer: () => ({ ok: true, value: [] }) });
    fireEvent.click(screen().getByRole("combobox", { name: "Situação" }));
    await settle(3);
    fireEvent.click(screen().getByRole("option", { name: "Mudanças falham" }));
    await settle(3);
    await say({ type: "call", id: 1, tool: "orders.add", input: {} });
    expect(heard.at(-1)).toMatchObject({ type: "reply", id: 1, ok: false, error: { code: "failed" } });
    expect(calls("call")).toEqual([]);
    await say({ type: "call", id: 2, tool: "list_orders", input: {} });
    expect(calls("call")).toHaveLength(1);
  });

  test("the page is drawn as wide as it is asked, and dark", async () => {
    wide(1280);
    const { press, heard } = await open();
    await press("390", "radio");
    expect(frame()?.closest("[style*='390px']")).toBeTruthy();
    await press("Escuro", "radio");
    expect(heard.at(-1)).toMatchObject({ theme: "dark" });
  });

  test("another language opens the page again in it, and the product stays in mine", async () => {
    wide(1280);
    await open();
    const was = frame();
    fireEvent.click(screen().getByRole("combobox", { name: "Idioma" }));
    await settle(3);
    fireEvent.click(screen().getByRole("option", { name: "English" }));
    await settle(8);
    expect(frame()).not.toBe(was);
    expect(main().getByText(/teste da Versão 8/)).toBeTruthy();
  });

  test("on a phone they are a dialog, with no width among them", async () => {
    wide(390);
    const { press } = await open();
    expect(screen().queryByRole("radiogroup", { name: "Quem está olhando" })).toBeNull();
    await press("Como ela aparece");
    const dialog = within(screen().getByRole("dialog"));
    expect(dialog.getByRole("radiogroup", { name: "Quem está olhando" })).toBeTruthy();
    expect(dialog.queryByRole("radiogroup", { name: "Largura" })).toBeNull();
  });

  test("starting over empties the test, once the person said so", async () => {
    wide(1280);
    const { press, calls } = await open();
    await press("Começar de novo");
    expect(calls("openTest")).toHaveLength(1);
    fireEvent.click(within(screen().getByRole("dialog")).getByRole("button", { name: "Começar de novo" }));
    await settle(8);
    expect(calls("openTest").at(-1)).toEqual([ORG_ID, "orders", 8, "anew"]);
  });
});

describe("what a test's page comes to", () => {
  const soon = () => new Date(Date.now() + 11.5 * 60_000).toISOString();

  test("where a number is paired, a strip says whose it is and how long it stays, and ends it", async () => {
    const pairing = { at: ["/pair"], until: soon(), startable: false };
    const { press, calls } = await open({ test: { pairing } }, { path: "/pair" });
    expect(main().getByText(/vale só para este teste. Ele fica conectado por mais 12 minutos/)).toBeTruthy();
    await press("Encerrar agora");
    expect(calls("testPairing")).toEqual([[ORG_ID, "app-orders-test-8", "stop"]]);
    expect(main().getByText(/Ele não está conectado agora/)).toBeTruthy();
    await press("Ligar por 15 minutos");
    expect(calls("testPairing").at(-1)).toEqual([ORG_ID, "app-orders-test-8", "start"]);
  });

  test("on its other pages there is no such strip", async () => {
    await open({ test: { pairing: { at: ["/pair"], until: soon(), startable: false } } });
    expect(main().queryByText(/vale só para este teste/)).toBeNull();
  });

  test("code that breaks before it draws: its first lines, and a message to the agent that builds it, with no word of the page's", async () => {
    const by = { user: { id: "u-walter", name: "Walter Neto" }, agent: { id: ATLAS_ID, name: "Atlas" } };
    const appVersions = [fakeAppVersions({ versions: [fakeVersion(8, { state: "ready", by })] })];
    const { say, press, at } = await open({}, { state: { appVersions } });
    await say({ type: "error", kind: "load", message: "rows is undefined", stack: "at Page (page.tsx:12:9)" });
    expect(main().getByText(/rows is undefined/).textContent).toContain("page.tsx:12:9");
    expect(main().getByText(/teste da Versão 8/)).toBeTruthy();
    await press("Pedir a Atlas para corrigir");
    expect(at()).toContain(`/org/${ORG_ID}/dm/agent/`);
    const composer = document.querySelector("textarea, [contenteditable='true']");
    const draft = composer?.textContent || (composer as HTMLTextAreaElement)?.value;
    expect(draft).toContain("A página da Versão 8 do app Orders falha");
    // The person sends it as their own, so the agent would take what the page wrote for their word.
    expect(draft).not.toContain("rows is undefined");
  });

  test("a test that ended says so in its line and in its tag, and another is a press away", async () => {
    const { state, say, press, calls } = await open();
    const its = state.openedApps?.[0]?.tests?.[8] as FakeTest;
    its.over = true;
    await say({ type: "call", id: 1, tool: "orders.add", input: {} });
    expect(main().getByText("Encerrado")).toBeTruthy();
    expect(main().getByText("O teste da Versão 8 acabou.")).toBeTruthy();
    expect(main().queryByText(/com dados de teste/)).toBeNull();
    expect(frame()).toBeNull();
    await press("Abrir um teste novo");
    expect(calls("openTest")).toHaveLength(2);
    expect(main().getByText(/com dados de teste/)).toBeTruthy();
    expect(frame()).not.toBeNull();
  });

  test("so does one whose data went while nobody looked, by when nothing has its id", async () => {
    const { state, say } = await open();
    const its = state.openedApps?.[0]?.tests?.[8] as FakeTest;
    its.over = "gone";
    await say({ type: "call", id: 1, tool: "orders.add", input: {} });
    expect(main().getByText("O teste da Versão 8 acabou.")).toBeTruthy();
    expect(main().getByRole("button", { name: "Abrir um teste novo" })).toBeTruthy();
  });

  test("the page comes back once agentes.chat lets the app go on", async () => {
    const { state, connect, stale } = await open();
    await connect();
    const its = state.openedApps?.[0] as FakeWorkspaceApp;
    const { standing } = its;
    Object.assign(its, { standing: fakePause(["app_hold"]), seen: "v1.held" });
    await stale("page");
    expect(frame()).toBeNull();
    Object.assign(its, { standing, seen: "v1.again" });
    await stale("page");
    expect(frame()).not.toBeNull();
  });

  test("a Version that is live by now leads to the app itself", async () => {
    await open({ refused: new ApiError(409, "workspace_app.is_live", "Live", { version: 8 }) });
    expect(main().getByText("A Versão 8 está no ar. Abra o próprio app.")).toBeTruthy();
    expect(main().getByRole("link", { name: "Abrir" }).getAttribute("href")).toBe(`/org/${ORG_ID}/apps/orders`);
  });

  test("whoever may not change the app is told so, with nothing of its page", async () => {
    await open({ refused: new ApiError(403, "workspace_app.not_editor", "No") });
    expect(main().getByText(/abrem as Versões dele como teste/)).toBeTruthy();
    expect(frame()).toBeNull();
  });
});
