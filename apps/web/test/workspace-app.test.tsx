import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, type FakeState, ORG_ID, seedState } from "./fake-api";
import { ARCHIVED, type FakeWorkspaceApp, fakePause, fakeWorkspaceApp, READY } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "userActivation");
});

const APPS = `/org/${ORG_ID}/apps`;
/** Whether the browser counts a press as the person's, here or in the frame. */
const touches = (isActive: boolean) =>
  Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });
/**
 * The focus goes into the frame: by the person's own press there, or because the page took it, maybe right after a press
 * somewhere else, which the browser counts for the frame too.
 */
async function enter(by: "press" | "page" | "page after a press") {
  const at = frame() as HTMLIFrameElement;
  touches(by !== "page");
  if (by === "press") fireEvent.pointerOver(at);
  at.focus();
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
    await Bun.sleep(1);
  });
}
const frame = () => document.querySelector<HTMLIFrameElement>(".app-page__frame > iframe");
const dimmed = () => document.querySelector(".app-page__scrim");

/** Opens an app and stands in for its page: `say` is what the page posts, `heard` what the host posts to it. */
async function open(path: string, app: FakeWorkspaceApp | null, more: Partial<FakeState> = {}) {
  const state = seedState({ openedApps: app ? [app] : [], ...more });
  const { router, sockets } = await renderApp(`${APPS}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const heard: Record<string, unknown>[] = [];
  /** The first is what the page is drawn from, not text. */
  const window_ = { postMessage: (said: unknown) => typeof said === "string" && heard.push(JSON.parse(said)) };
  const stand = () => {
    const at = frame();
    if (at && at.contentWindow !== (window_ as never))
      Object.defineProperty(at, "contentWindow", { value: window_, configurable: true });
  };
  const post = async (data: unknown, source: unknown = window_) => {
    stand();
    await act(async () => window.dispatchEvent(new MessageEvent("message", { data, source: source as never })));
    await settle(3);
  };
  const say = (message: object) => post(JSON.stringify({ agentes: 1, ...message }));
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args);
  const at = () => router.history.location.href.slice(APPS.length);
  /**
   * The server says so of what `watch` holds: the page's own state is 0, its Watches are above. What was said of it so
   * far is read once the connection's half second is over.
   */
  const stale = async (which: "page" | "watches") => {
    await act(async () => void (await Bun.sleep(550)));
    const [socket] = sockets.sockets.filter(({ url }) => url.includes("/api/ws"));
    const held = socket?.sent.filter(
      (f): f is { type: string; page: string; watches: [number, string][] } =>
        typeof f === "object" && (f as { type?: string } | null)?.type === "app.watch",
    );
    const last = held?.findLast(({ watches: [first] }) => (first?.[0] === 0) === (which === "page"));
    const watches = last?.watches.map(([id]) => id);
    await act(async () => socket?.push({ type: "app.stale", page: last?.page, watches }));
    await settle(6);
  };
  const connect = () => act(async () => void sockets.sockets.find(({ url }) => url.includes("/api/ws"))?.open());
  return { state, router, sockets, heard, post, say, calls, at, stale, connect };
}
const opened = async (path = "/orders", app = fakeWorkspaceApp(), more: Partial<FakeState> = {}) => {
  const page = await open(path, app, more);
  await page.post(READY);
  return page;
};

describe("an app's page", () => {
  test("opens in the sealed frame, under the app's name", async () => {
    await opened();
    expect(screen().getByRole("heading", { name: "Orders" })).toBeTruthy();
    expect(within(screen().getByRole("main")).getByText("Rascunho")).toBeTruthy();
    // Never with the app's own origin, its windows or its top: each word here is a door.
    expect(frame()?.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    // Its answer is what keeps it off the network (`app-kit.ts`): never a document this window made.
    expect(frame()?.getAttribute("src")).toBe("/api/app-kit/frame");
    expect(frame()?.hasAttribute("allow")).toBe(false);
  });

  test("a press in it runs the app's tool as the person, and the answer goes back", async () => {
    const { say, heard, calls } = await opened(
      "/orders",
      fakeWorkspaceApp({ answer: ({ input }) => ({ ok: true, value: { doubled: (input as { n: number }).n * 2 } }) }),
    );
    await say({ type: "call", id: 1, tool: "double", input: { n: 21 } });
    expect(calls("call")).toEqual([[ORG_ID, "app-orders", { tool: "double", input: { n: 21 }, watch: false }]]);
    expect(heard).toEqual([{ agentes: 1, type: "reply", id: 1, ok: true, value: { doubled: 42 } }]);
  });

  test("a message from any other window is nothing", async () => {
    const { post, calls } = await opened();
    const call = JSON.stringify({ agentes: 1, type: "call", id: 1, tool: "wipe", input: {} });
    await post(call, window);
    await post(call, { postMessage: () => {} });
    await post(call, null);
    expect(calls("call")).toEqual([]);
  });
});

describe("while it is open", () => {
  /** An app that counts its orders, and is told of each new one by someone else. */
  const counting = () => {
    let orders = 1;
    const app = fakeWorkspaceApp({
      answer: ({ watch }) => ({ ok: true, value: orders, ...(watch && { seen: `v1.${orders}` }) }),
    });
    return { app, order: () => void orders++ };
  };
  const shown = (visibilityState: string) =>
    act(async () => {
      Object.defineProperty(document, "visibilityState", { value: visibilityState, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
  afterEach(() => void Reflect.deleteProperty(document, "visibilityState"));

  test("what someone else changed reaches it, and a hidden tab asks only once it is looked at", async () => {
    const { app, order } = counting();
    const { connect, say, heard, stale, calls } = await opened("/orders", app);
    await connect();
    await say({ type: "watch", id: 1, tool: "list_orders", input: {} });
    order();
    await stale("watches");
    await act(async () => void (await Bun.sleep(500)));
    expect(heard.filter(({ type }) => type === "data").map(({ value }) => value)).toEqual([1, 2]);
    await shown("hidden");
    order();
    await stale("watches");
    await act(async () => void (await Bun.sleep(500)));
    expect(calls("call")).toHaveLength(2);
    await shown("visible");
    await settle(4);
    expect(heard.at(-1)).toMatchObject({ type: "data", value: 3 });
  });

  test("a new Version leaves the page as it is, and opens on the same route once asked", async () => {
    const app = fakeWorkspaceApp();
    const { connect, stale, state, post, heard, calls } = await opened("/orders/orders/12", app);
    await connect();
    const before = frame();
    const page = app.page as NonNullable<FakeWorkspaceApp["page"]>;
    state.openedApps = [{ ...app, seen: "v1.next", page: { ...page, version: 2, script: "/* new */" } }];
    await stale("page");
    expect(frame() === before).toBe(true);
    expect(calls("page")).toHaveLength(1);
    await act(async () => void fireEvent.click(screen().getByRole("button", { name: "Abrir Versão nova" })));
    await settle(6);
    expect(frame() === before).toBe(false);
    expect(screen().queryByRole("button", { name: "Abrir Versão nova" })).toBeNull();
    await act(async () => void fireEvent.load(frame() as HTMLIFrameElement));
    await post(READY);
    expect(frame()?.parentElement?.hasAttribute("data-ready")).toBe(true);
    expect(heard.filter(({ type }) => type === "route")).toEqual([]);
  });

  test("an app that closed to the person closes under them, and says why", async () => {
    const { connect, stale, state } = await opened();
    await connect();
    state.workspaceAppRefusal = new ApiError(403, "workspace_app.not_open", "", { app: "Orders", owner: "Ana Souza" });
    await stale("page");
    expect(frame()).toBeNull();
    expect(screen().getByText("Orders não está aberto para você")).toBeTruthy();
  });

  test("the person may do less with it, or manage it: the page stays, and both are told", async () => {
    const app = fakeWorkspaceApp({ app: { id: "app-orders", handle: "orders", name: "Orders", draft: false } });
    const { connect, stale, state, heard, calls } = await opened("/orders", app);
    await connect();
    const before = frame();
    const share = () => screen().queryByRole("button", { name: "Compartilhar" });
    expect(share()).toBeNull();
    state.openedApps = [{ ...app, viewer: { ...app.viewer, level: "use" }, manages: true, seen: "v1.level" }];
    await stale("page");
    expect(heard.at(-1)).toEqual({ agentes: 1, type: "level", level: "use" });
    expect(share()).toBeTruthy();
    expect(frame() === before).toBe(true);
    expect(calls("page")).toHaveLength(1);
  });

  test("a workspace put on hold pauses it where it is", async () => {
    const app = fakeWorkspaceApp();
    const { connect, stale, state, heard } = await opened("/orders", app);
    await connect();
    const before = frame();
    state.openedApps = [{ ...app, standing: fakePause(["workspace_hold"]), seen: "v1.held" }];
    await stale("page");
    expect(heard.at(-1)).toMatchObject({ type: "standing", state: "paused", reason: "workspace_hold" });
    expect(screen().getByText(/está em espera, então todos os apps estão pausados/)).toBeTruthy();
    expect(frame() === before).toBe(true);
  });

  test("an app that is opened to the person opens where they were told it isn't", async () => {
    const refused = new ApiError(403, "workspace_app.not_open", "", { app: "Orders", owner: "Ana Souza" });
    const { state, connect, sockets } = await open("/orders", fakeWorkspaceApp(), { workspaceAppRefusal: refused });
    await connect();
    expect(frame()).toBeNull();
    state.workspaceAppRefusal = undefined;
    const event = { type: "event", scope: "org", event: { type: "workspace_apps.changed" } };
    await act(async () => sockets.last().push(event));
    await settle(10);
    expect(frame()).toBeTruthy();
  });

  test("an app that had nothing to open opens as soon as it has", async () => {
    const { connect, stale, state } = await open("/orders", fakeWorkspaceApp({ page: null, without: "nothing_live" }));
    await connect();
    state.openedApps = [fakeWorkspaceApp({ seen: "v1.live" })];
    await stale("page");
    expect(frame()).toBeTruthy();
  });
});

describe("the address", () => {
  test("a link opens straight on a route, and a step back lands on the fallback inside the app", async () => {
    const { say, heard, at } = await opened("/orders/orders/12?tab=lines");
    expect(at()).toBe("/orders/orders/12?tab=lines");
    await say({ type: "back", fallback: "/orders" });
    expect(at()).toBe("/orders/orders");
    expect(heard.at(-1)).toEqual({ agentes: 1, type: "route", path: "/orders" });
  });

  test("the product's back button goes back inside the app first, and leaves it after", async () => {
    const page = await open("/orders", fakeWorkspaceApp());
    const { router, say, heard, at } = page;
    await page.post(READY);
    await say({ type: "go", path: "/orders/12" });
    await say({ type: "go", path: "/orders/12/lines" });
    expect(at()).toBe("/orders/orders/12/lines");
    await act(async () => router.history.back());
    await settle(3);
    expect(at()).toBe("/orders/orders/12");
    await act(async () => router.history.back());
    await settle(3);
    expect(at()).toBe("/orders");
    expect(heard.map((m) => m.path)).toEqual(["/orders/12", "/orders/12/lines", "/orders/12", "/"]);
    expect(frame()).toBeTruthy();
  });

  test("two steps back asked at once are one: a page can't walk the person out of the app", async () => {
    const { router, say, at } = await opened();
    await say({ type: "go", path: "/a" });
    // As a browser does it: the address moves later than it is asked to.
    const { back } = router.history;
    const asked: number[] = [];
    router.history.back = () => void asked.push(1);
    await say({ type: "back", fallback: "/" });
    await say({ type: "back", fallback: "/" });
    expect(asked).toHaveLength(1);
    router.history.back = back;
    expect(at()).toBe("/orders/a");
  });

  test("a page that moves without end leaves one screen of history to go back through", async () => {
    const { router, say, at } = await opened();
    const before = router.history.length;
    for (let i = 0; i < 25; i++) await say({ type: "go", path: `/${i}` });
    expect(at()).toBe("/orders/24");
    expect(router.history.length - before).toBeLessThanOrEqual(20);
  });

  test("a route is kept as the page wrote it, and an outside one moves nothing", async () => {
    const { say, heard, at } = await opened();
    await say({ type: "go", path: "/clients/Ana Souza?v=1.0" });
    expect(at()).toBe("/orders/clients/Ana%20Souza?v=1.0");
    expect(heard.at(-1)?.path).toBe("/clients/Ana Souza?v=1.0");
    const asked = heard.length;
    for (const path of ["https://example.com", "//example.com", "/../../settings", "javascript:alert(1)"])
      await say({ type: "go", path });
    expect(at()).toBe("/orders/clients/Ana%20Souza?v=1.0");
    expect(heard).toHaveLength(asked);
  });

  test("opened by its id, the address people share names it by its handle", async () => {
    const { at, calls } = await opened("/app-orders/orders/12");
    expect(at()).toBe("/orders/orders/12");
    expect(calls("reportError")).toEqual([]);
  });
});

describe("what a page may do of the product", () => {
  test("a dialog dims the rest of the window until the person clears it, and can't dim it again by itself", async () => {
    const { say, heard } = await opened();
    await say({ type: "dim", on: true });
    await act(async () => void fireEvent.pointerDown(dimmed() as Element));
    expect(dimmed() === null).toBe(true);
    expect(heard.at(-1)).toEqual({ agentes: 1, type: "undim" });
    await say({ type: "dim", on: false });
    await say({ type: "dim", on: true });
    expect(dimmed() === null).toBe(true);
    await enter("page");
    await say({ type: "dim", on: true });
    expect(dimmed() === null).toBe(true);
    // The person is back in the page.
    await enter("press");
    await say({ type: "dim", on: true });
    expect(dimmed()).toBeTruthy();
    await act(async () => void fireEvent.keyDown(window, { key: "Escape" }));
    expect(dimmed() === null).toBe(true);
  });

  test("it can't take what the person types elsewhere", async () => {
    await opened();
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    await enter("page");
    expect(document.activeElement === field).toBe(true);
    await enter("press");
    expect(document.activeElement === frame()).toBe(true);
    field.focus();
    fireEvent.pointerDown(field);
    await enter("page after a press");
    expect(document.activeElement === field).toBe(true);
    field.remove();
  });

  test("one that keeps taking the keyboard from a field is closed, and its builder told", async () => {
    const { calls } = await opened();
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    // Once can be an honest page's own focus as it opens something, and a press in it starts the count again.
    await enter("page");
    await enter("press");
    field.focus();
    await enter("page");
    expect(frame()).not.toBeNull();
    await enter("page");
    await settle(2);
    expect(frame()).toBeNull();
    expect(document.activeElement === field).toBe(true);
    expect(calls("reportError")).toHaveLength(1);
    field.remove();
  });

  test("it opens a channel in the product, once the person pressed in it", async () => {
    const { router, say, at } = await opened();
    const ask = { type: "open", kind: "channel", id: "00000000-0000-4000-8000-0000000000c1" };
    touches(false);
    await say(ask);
    touches(true);
    // A press somewhere else is not one in the page.
    fireEvent.pointerDown(document.body);
    await say(ask);
    await settle(6);
    expect(at()).toBe("/orders");
    const page = frame() as HTMLIFrameElement;
    fireEvent.pointerOver(page);
    // Just after the page appears, Chrome hands the press on it to the frame's element out here.
    fireEvent.pointerDown(page);
    await say(ask);
    await settle(6);
    expect(router.history.location.pathname).toBe(`/org/${ORG_ID}/c/00000000-0000-4000-8000-0000000000c1`);
  });
});

describe("what it shows by its id", () => {
  test("a message opens at its place in the conversation", async () => {
    const id = "00000000-0000-4000-8000-0000000000f1";
    const message = {
      id: "m-1",
      channelId: ENG_ID,
      threadId: null,
      kind: "channel" as const,
      name: "eng",
      author: "João",
    };
    const { router, say } = await opened("/orders", fakeWorkspaceApp(), {
      idRefs: { [id]: { kind: "message", message } },
    });
    // The highlight lasts a couple of seconds.
    let shown = false;
    const watch = new MutationObserver(() => {
      shown ||= document.querySelector('[data-message-id="m-1"][data-message-focus]') !== null;
    });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
    touches(true);
    fireEvent.pointerOver(frame() as HTMLIFrameElement);
    await say({ type: "open", kind: "message", id });
    await settle(12);
    watch.disconnect();
    expect(router.history.location.href).toBe(`/org/${ORG_ID}/c/${ENG_ID}?m=m-1`);
    expect(shown).toBe(true);
  });

  test("a message that the person may not see opens nothing", async () => {
    const { say, at } = await opened();
    touches(true);
    fireEvent.pointerOver(frame() as HTMLIFrameElement);
    await say({ type: "open", kind: "message", id: "00000000-0000-4000-8000-0000000000f2" });
    await settle(6);
    expect(at()).toBe("/orders");
  });

  test("the page is told the names that the server gives for the app, and who can be picked, with no press", async () => {
    const names = { "person u1": { name: "Bia Lima", picture: "UklG" }, "channel c1": { name: "orders" } };
    const { say, heard } = await opened("/orders", fakeWorkspaceApp({ names }));
    touches(false);
    const things = [
      { kind: "channel", id: "c1" },
      { kind: "channel", id: "c2" },
      { kind: "person", id: "u1" },
    ];
    await say({ type: "lookup", id: 1, things });
    await say({ type: "lookup", id: 2, people: "bia" });
    expect(heard).toEqual([
      {
        ...{ agentes: 1, type: "reply", id: 1, ok: true },
        value: [{ name: "orders" }, null, { name: "Bia Lima", picture: "UklG" }],
      },
      {
        ...{ agentes: 1, type: "reply", id: 2, ok: true },
        value: { people: [{ id: "u1", name: "Bia Lima", picture: "UklG" }], more: false },
      },
    ]);
  });
});

describe("a page that breaks", () => {
  test("while it runs, is written down for its builder, with the route it was on", async () => {
    const { say, calls } = await opened("/orders/orders/12");
    await say({ type: "error", kind: "draw", message: "Cannot read total", stack: "at Total (page.js:3:1)" });
    expect(calls("reportError")).toEqual([
      [
        ORG_ID,
        "app-orders",
        {
          kind: "draw",
          message: "Cannot read total",
          stack: "at Total (page.js:3:1)",
          version: 1,
          route: "/orders/12",
        },
      ],
    ]);
    expect(frame()).toBeTruthy();
  });

  test("on a very long route, is written down all the same", async () => {
    const { say, calls } = await opened(`/orders/${"a".repeat(1500)}`);
    await say({ type: "error", kind: "code", message: "x is not defined" });
    const [, , error] = calls("reportError")[0] as [string, string, { route: string }];
    // The most the server takes.
    expect(error.route).toBe(`/${"a".repeat(999)}`);
  });

  test("before it draws, says it didn't open and opens again when asked", async () => {
    const { say, post, calls, heard } = await open("/orders", fakeWorkspaceApp());
    await act(async () => void fireEvent.load(frame() as HTMLIFrameElement));
    await say({ type: "error", kind: "load", message: "x is not defined" });
    expect(screen().getByText("Orders não abriu")).toBeTruthy();
    expect(frame()).toBeNull();
    expect(calls("reportError")).toHaveLength(1);
    await act(async () => void fireEvent.click(screen().getByRole("button", { name: "Tentar de novo" })));
    await settle(3);
    await act(async () => void fireEvent.load(frame() as HTMLIFrameElement));
    await post(READY);
    expect(frame()?.parentElement?.hasAttribute("data-ready")).toBe(true);
    await say({ type: "call", id: 1, tool: "list_orders", input: {} });
    expect(heard.at(-1)).toMatchObject({ type: "reply", id: 1, ok: true });
  });

  test("a frame that went to another document is taken down, and answers nothing more", async () => {
    const { say, calls } = await opened();
    const at = frame() as HTMLIFrameElement;
    await act(async () => void fireEvent.load(at));
    expect(frame()).toBe(at);
    await act(async () => void fireEvent.load(at));
    await settle(2);
    expect(frame()).toBeNull();
    expect(calls("reportError")).toHaveLength(1);
    await say({ type: "call", id: 1, tool: "wipe", input: {} });
    expect(calls("call")).toEqual([]);
  });
});

describe("in place of the page", () => {
  test("someone it isn't open to reads its name and who to ask, and nothing of it loads", async () => {
    const refused = new ApiError(403, "workspace_app.not_open", "Not open", { app: "Orders", owner: "Ana Souza" });
    const { calls } = await open("/orders", fakeWorkspaceApp(), { workspaceAppRefusal: refused });
    expect(screen().getByText("Orders não está aberto para você")).toBeTruthy();
    expect(screen().getByText("Peça a Ana Souza para compartilhar com você.")).toBeTruthy();
    expect(frame()).toBeNull();
    expect(calls("kitFile")).toEqual([]);
  });

  test("an app that isn't there, and apps that are off, each say so", async () => {
    await open("/nothing", null);
    expect(screen().getByText("Este app não está aqui")).toBeTruthy();
    cleanup();
    await open("/orders", null, { workspaceAppRefusal: new ApiError(404, "workspace_app.off", "Off") });
    expect(screen().getByText("Os apps do workspace estão desligados")).toBeTruthy();
  });

  test("an app with nothing to open says which it is", async () => {
    const said = {
      nothing_live: "Orders ainda não tem nada para abrir",
      no_page: "Orders não tem página",
      needs_update: "Orders precisa de uma atualização",
    };
    for (const [without, words] of Object.entries(said)) {
      await open("/orders", fakeWorkspaceApp({ page: null, without: without as never }));
      expect(screen().getByText(words)).toBeTruthy();
      cleanup();
    }
  });

  test("one whose files the storage lost says why once", async () => {
    await open("/orders", fakeWorkspaceApp({ page: null, without: "files_lost", standing: fakePause(["files"]) }));
    expect(screen().getByText("Não dá para abrir Orders agora")).toBeTruthy();
    expect(screen().getAllByText(/Faltam arquivos dele no armazenamento/)).toHaveLength(1);
  });

  test("a Paused one is still read, says who paused it, and is resumed there by who looks after it", async () => {
    const paused = fakeWorkspaceApp({ manages: true, standing: fakePause(["person"]) });
    const { calls, heard } = await opened("/orders", paused);
    expect(screen().getByText(/^Pausado por Ana Souza/)).toBeTruthy();
    const before = frame();
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Retomar" })));
    await settle(6);
    expect(calls("changeState").map((args) => args.slice(1))).toEqual([["app-orders", "resume"]]);
    expect(screen().queryByText(/^Pausado por/)).toBeNull();
    // What the person was doing in the page is still there.
    expect(frame() === before).toBe(true);
    expect(heard.at(-1)).toEqual({ agentes: 1, type: "standing", state: "live" });
  });

  test("its page is never told who paused it", async () => {
    const { connect, stale, state, heard } = await opened("/orders", fakeWorkspaceApp());
    await connect();
    state.openedApps = [fakeWorkspaceApp({ standing: fakePause(["person"]), seen: "v1.paused" })];
    await stale("page");
    expect(screen().getByText(/^Pausado por Ana Souza/)).toBeTruthy();
    expect(JSON.stringify(heard)).not.toContain("Ana Souza");
  });

  test("a pause a person can't end offers nothing to press, nor does any to who only uses the app", async () => {
    const resume = () => screen().queryByRole("button", { name: "Retomar" });
    await opened("/orders", fakeWorkspaceApp({ manages: true, standing: fakePause(["computing"]) }));
    expect(screen().getByText(/limite de processamento/)).toBeTruthy();
    expect(resume()).toBeNull();
    cleanup();
    await opened("/orders", fakeWorkspaceApp({ standing: fakePause(["person"]) }));
    expect(resume()).toBeNull();
  });

  test("an Archived one says so by its link, and who looks after it restores it there", async () => {
    const ARCHIVE = { app: { id: "app-orders", handle: "orders", name: "Orders", draft: false }, standing: ARCHIVED };
    await open("/orders", fakeWorkspaceApp(ARCHIVE));
    expect(screen().getByText("Orders está arquivado")).toBeTruthy();
    expect(screen().getByText(/^Arquivado por Ana Souza/)).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Restaurar" })).toBeNull();
    cleanup();
    const { calls } = await open("/orders", fakeWorkspaceApp({ ...ARCHIVE, manages: true }));
    expect(screen().queryByRole("button", { name: "Compartilhar" })).toBeNull();
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Restaurar" })));
    await settle(8);
    expect(calls("changeState").map((args) => args.slice(1))).toEqual([["app-orders", "restore"]]);
    expect(frame()).toBeTruthy();
  });

  test("one archived while it is open gives way to what was done to it", async () => {
    const { connect, stale, state } = await opened("/orders", fakeWorkspaceApp());
    await connect();
    state.openedApps = [fakeWorkspaceApp({ standing: ARCHIVED, seen: "v1.archived" })];
    await stale("page");
    expect(screen().getByText("Orders está arquivado")).toBeTruthy();
    expect(frame()).toBeNull();
  });

  test("one that agentes.chat paused shows nothing but that, and offers nothing that would add to it", async () => {
    const app = { id: "app-orders", handle: "orders", name: "Orders", draft: false };
    const told = fakePause(["app_hold", "person"], { resumable: true, ownerTold: true });
    const { calls } = await open("/orders", fakeWorkspaceApp({ app, manages: true, asks: true, standing: told }));
    expect(
      screen()
        .getAllByText(/agentes\.chat/)
        .map((one) => one.textContent),
    ).toEqual(["Pausado pelo agentes.chat. O dono dele, Walter Neto, foi avisado."]);
    expect(frame()).toBeNull();
    expect(screen().getByRole("link", { name: "Gerenciar" })).toBeTruthy();
    for (const name of ["Retomar", "Compartilhar", "Tentar de novo"])
      expect(screen().queryByRole("button", { name })).toBeNull();
    expect(calls("pageOpened")).toEqual([]);
    cleanup();
    // Silent, it says no more, to its owner too.
    await open("/orders", fakeWorkspaceApp({ manages: true, standing: fakePause(["app_hold"]) }));
    expect(screen().getByText("Pausado pelo agentes.chat.")).toBeTruthy();
  });

  test("one paused so while it is open is taken down at once, and opens again once it is let go", async () => {
    const { connect, stale, state } = await opened("/orders", fakeWorkspaceApp());
    await connect();
    // Whoever may only have it changed reads its source until then.
    expect(screen().getByRole("link", { name: "Versões" })).toBeTruthy();
    state.openedApps = [fakeWorkspaceApp({ standing: fakePause(["app_hold"]), seen: "v1.held" })];
    await stale("page");
    expect(screen().getByText("Pausado pelo agentes.chat.")).toBeTruthy();
    expect(screen().queryByRole("link", { name: "Versões" })).toBeNull();
    expect(frame()).toBeNull();
    state.openedApps = [fakeWorkspaceApp({ seen: "v1.again" })];
    await stale("page");
    expect(screen().queryByText(/Pausado pelo/)).toBeNull();
    expect(frame()).toBeTruthy();
  });

  test("a workspace on hold says why nothing can be changed, over a page that still opens", async () => {
    await opened("/orders", fakeWorkspaceApp({ standing: fakePause(["workspace_hold"]) }));
    expect(screen().getByText(/está em espera, então todos os apps estão pausados/)).toBeTruthy();
    expect(frame()).toBeTruthy();
  });
});
