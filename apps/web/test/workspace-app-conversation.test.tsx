import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();
setDefaultTimeout(60_000);

import type { Actor } from "@agenteschat/client";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { appSocket } from "./fakes/app-socket";
import { notification } from "./fakes/notifications";
import { type FakeAppComment, type FakeAppTalk, fakeAppMessages } from "./fakes/workspace-app-conversation";
import { fakeExecution, fakeFailedStep } from "./fakes/workspace-app-executions";
import { fakeAppVersions, fakeVersion } from "./fakes/workspace-app-versions";
import { type FakeWorkspaceApp, fakeAppAccess, fakeAppTools, fakeWorkspaceApp, READY } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "matchMedia");
});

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

const APP = { id: "app-orders", name: "Orders" };
const ada: Actor = { type: "agent", id: ADA_ID };
const BUILDER = { id: ADA_ID, name: "Ada", handle: "ada" };
const frame = () => document.querySelector<HTMLIFrameElement>(".app-page__frame > iframe");
const main = () => within(screen().getByRole("main"));
const panel = () => {
  const its = screen().queryByRole("complementary", { name: "Conversa do app" });
  return its && within(its);
};
const pins = () => [...document.querySelectorAll<HTMLElement>(".app-pins .mf-pin:not(.mf-pin--draft)")];
const pinNames = () => pins().map((pin) => pin.getAttribute("aria-label"));
const about = (id: string, path: string, number: number, over: Partial<FakeAppComment> = {}): FakeAppComment => ({
  id,
  body: `Comment ${number}`,
  about: { route: "/", version: 1, mark: { path, number, words: `Row ${number}` } },
  ...over,
});

/** Opens Orders, and stands in for its page: `say` posts as it, `heard` is what the host told it. */
async function open({
  path = "/apps/orders",
  width = 1440,
  comments,
  talk = { builder: BUILDER },
  app = {},
  state: more = {},
}: {
  path?: string;
  width?: number;
  /** Left out: nobody has opened the conversation yet. */
  comments?: FakeAppComment[];
  talk?: FakeAppTalk;
  app?: Partial<FakeWorkspaceApp>;
  state?: Partial<FakeState>;
} = {}) {
  wide(width);
  const state = seedState({ openedApps: [fakeWorkspaceApp({ manages: true, ...app, talk })], ...more });
  if (comments) state.messages.push(...fakeAppMessages(APP, comments));
  const { router, sockets } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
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
  const press = async (name: string | RegExp, role = "button") => {
    await act(async () => void fireEvent.click(screen().getByRole(role, { name })));
    await settle(8);
  };
  return {
    state,
    router,
    heard,
    say,
    press,
    /** The elements the page was last told to follow, and whether a press there marks one. */
    marks: () => heard.findLast((one) => one.type === "mark" && "track" in one),
    calls: (method: string) => state.calls.filter((c) => c.method === method).map((c) => c.args),
    at: () => router.history.location.href,
    ...appSocket(sockets),
  };
}
/** Writes in the open conversation and sends it. */
async function write(words: string) {
  const composer = await waitFor(() => {
    const field = panel()?.queryByRole("combobox");
    if (!field) throw new Error("no composer yet");
    return field;
  });
  await act(async () => fireEvent.change(composer, { target: { value: words } }));
  await act(async () => fireEvent.keyDown(composer, { key: "Enter" }));
  await settle(8);
}

describe("the app's own conversation", () => {
  test("opens beside the app from its header, which counts it, and says who reads it and who answers", async () => {
    const { press, calls } = await open({
      comments: [{ id: "m-1", body: "Can it sort by date?" }],
      talk: { builder: BUILDER, readerIds: ["u-walter", "u-joao"] },
    });
    const button = main().getByRole("button", { name: /^Conversa/ });
    expect(button.textContent).toContain("1");
    expect(panel()).toBeNull();
    await press(/^Conversa/);
    expect(panel()?.getByText("Can it sort by date?")).toBeTruthy();
    expect(panel()?.getByText(/Ada/)).toBeTruthy();
    // Its first message stands for the app: nobody wrote it.
    expect(panel()?.queryByText("Orders")).toBeNull();
    expect(panel()?.getByText(/^Lida por João/)).toBeTruthy();
    expect(frame()).not.toBeNull();
    // It was there already: nothing makes it again.
    expect(calls("workspaceApps.openConversation")).toEqual([]);
    await press(/^Conversa/);
    expect(panel()).toBeNull();
  });

  test("of an archived app only what was written is there to read", async () => {
    const archived = { page: null, without: "archived" } as const;
    await open({ app: archived });
    expect(main().queryByRole("button", { name: /^Conversa/ })).toBeNull();
    cleanup();
    const { press } = await open({ app: archived, comments: [{ id: "m-1", body: "Can it sort by date?" }] });
    await press(/^Conversa/);
    expect(panel()?.getByText("Can it sort by date?")).toBeTruthy();
    expect(panel()?.queryByRole("textbox")).toBeNull();
    expect(panel()?.getByText(/^Este app está arquivado/)).toBeTruthy();
  });

  test("whoever may only use the app is offered none of it", async () => {
    const { calls } = await open({
      comments: [],
      app: { viewer: { id: "u-walter", name: "Walter", level: "use" }, manages: false },
    });
    expect(main().queryByRole("button", { name: /^Conversa/ })).toBeNull();
    expect(main().queryByRole("button", { name: "Pedir uma mudança" })).toBeNull();
    expect(calls("workspaceApps.openConversation")).toEqual([]);
  });

  test("losing the level closes it at once", async () => {
    const { state, press, connect, stale } = await open({ comments: [{ id: "m-1", body: "Can it sort by date?" }] });
    await connect();
    await press(/^Conversa/);
    expect(panel()).not.toBeNull();
    const its = state.openedApps?.[0] as FakeWorkspaceApp;
    its.viewer = { ...its.viewer, level: "use" };
    await stale("page");
    await waitFor(() => expect(panel()).toBeNull());
    expect(main().queryByRole("button", { name: /^Conversa/ })).toBeNull();
  });
});

describe("asking for a change", () => {
  test("the page and its Version go with the message, each dropped with its ×, and once only", async () => {
    const { press, calls } = await open({ path: "/apps/orders/late?by=date" });
    await press("Pedir uma mudança");
    expect(calls("workspaceApps.openConversation")).toEqual([[ORG_ID, "app-orders"]]);
    const asked = () => within(document.querySelector(".app-asked") as HTMLElement);
    expect(asked().getByText("/late?by=date")).toBeTruthy();
    expect(asked().getByText("Versão 1")).toBeTruthy();
    await press("Não enviar a Versão");
    await write("Show the customer's name");
    const posted = calls("chat.post").at(-1)?.[2] as { body: string; appRef: object };
    expect(posted.body).toBe("Show the customer's name");
    expect(posted.appRef).toEqual({ route: "/late?by=date" });
    expect(document.querySelector(".app-asked li")).toBeNull();
    await write("And the phone");
    expect(calls("chat.post").at(-1)?.[2]).not.toHaveProperty("appRef");
  });

  test("a marked element goes with it, its words as text and its number on its pin", async () => {
    const { press, say, marks, calls } = await open({ comments: [about("m-1", "p-1", 1)] });
    await press("Pedir uma mudança");
    await press("Marcar um elemento");
    expect(marks()).toMatchObject({ on: true, track: ["p-1"] });
    await say({ type: "marked", path: "main>p:2", words: "<b>Total</b>" });
    expect(document.querySelector(".app-asked")?.textContent).toContain("Elemento 2");
    expect(document.querySelector(".app-asked")?.textContent).toContain("<b>Total</b>");
    expect(marks()).toMatchObject({ on: false, track: ["main>p:2", "p-1"] });
    await say({ type: "rects", places: { "main>p:2": [40, 60, 200, 24], "p-1": [40, 100, 200, 24] } });
    expect(document.querySelector(".mf-pin--draft")?.textContent).toContain("2");
    expect(pinNames()).toEqual(["Comentário 1 de João"]);
    await write("In bold");
    expect(calls("chat.post").at(-1)?.[2]).toMatchObject({
      appRef: { route: "/", version: 1, mark: { path: "main>p:2", words: "<b>Total</b>" } },
    });
    expect(document.querySelector(".mf-pin--draft")).toBeNull();
  });

  test("a page marks nothing by itself: neither unasked nor with no press of the person's in it", async () => {
    const { press, say } = await open({ comments: [] });
    await press("Pedir uma mudança");
    await say({ type: "marked", path: "p-1", words: "Total" });
    await press("Marcar um elemento");
    fireEvent.pointerDown(document.body);
    await say({ type: "marked", path: "p-1", words: "Total" });
    expect(document.querySelector(".app-asked")?.textContent).not.toContain("Elemento");
    expect(main().getByText("Clique no elemento que você quer mudar")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await settle(4);
    expect(main().queryByText("Clique no elemento que você quer mudar")).toBeNull();
    expect(panel()).not.toBeNull();
  });

  test("on a phone the conversation gets out of the way of the page, and comes back with the element", async () => {
    const { press, say } = await open({ comments: [], width: 390 });
    await press("Pedir uma mudança");
    await press("Marcar um elemento");
    expect(panel()).toBeNull();
    await say({ type: "marked", path: "p-1", words: "Total" });
    expect(panel()).not.toBeNull();
    expect(document.querySelector(".app-asked")?.textContent).toContain("Elemento 1");
  });
});

describe("the comments on the page", () => {
  const PLACES = { "p-1": [40, 40, 200, 24], "p-2": [40, 400, 200, 24] };

  test("an element with many has one pin, one that is resolved or on another page none, and one out of sight is counted", async () => {
    const forty = Array.from({ length: 40 }, (_, i) => about(`m-${i + 1}`, "p-1", i + 1));
    const { press, say, marks } = await open({
      comments: [
        ...forty,
        about("m-41", "p-2", 41, { resolved: { by: ada, at: new Date().toISOString() } }),
        about("m-42", "p-3", 42),
        about("m-43", "p-4", 43, {
          about: { route: "/late", version: 1, mark: { path: "p-4", number: 43, words: "Late" } },
        }),
      ],
    });
    await press(/^Conversa/);
    expect(marks()).toMatchObject({ on: false, track: ["p-3", "p-1"] });
    await say({ type: "rects", places: PLACES });
    expect(pinNames()).toEqual(["Comentário 40, de João, e mais 39 no mesmo elemento"]);
    expect(main().getByText("1 comentário fora de vista")).toBeTruthy();
    await press(/resolvido/);
    await say({ type: "rects", places: PLACES });
    expect(pinNames()).toContain("Comentário 41 de João");
  });

  test("a pin opens its comment, and pressed again the one before it on the same element", async () => {
    const { press, say } = await open({ comments: [about("m-1", "p-1", 1), about("m-2", "p-1", 2)] });
    await press(/^Conversa/);
    await say({ type: "rects", places: PLACES });
    await act(async () => void fireEvent.click(pins()[0] as HTMLElement));
    await settle(6);
    await act(async () => void fireEvent.click(pins()[0] as HTMLElement));
    await settle(6);
    expect(pinNames()).toEqual(["Comentário 1, de João, e mais 1 no mesmo elemento"]);
  });

  test("a message's line takes the page to its element, wherever in the app that is", async () => {
    const { press, heard, at } = await open({
      comments: [about("m-1", "p-4", 1, { about: { route: "/late", version: 1, mark: { path: "p-4", number: 1 } } })],
    });
    await press(/^Conversa/);
    await press(/^Mostrar Elemento 1/);
    expect(at()).toBe(`/org/${ORG_ID}/apps/orders/late`);
    expect(heard).toContainEqual({ agentes: 1, type: "mark", reveal: "p-4" });
  });
});

describe("asking the builder to fix it", () => {
  const BROKE = { type: "error", kind: "load", message: "rows is undefined", stack: "at Page (page.tsx:12:9)" };

  test("a live page that broke: a press asks in the app's conversation, which opens at the message", async () => {
    const { say, press, calls } = await open({ path: "/apps/orders/late" });
    await say(BROKE);
    await press("Pedir a Ada para corrigir");
    expect(calls("workspaceApps.askToFix")).toEqual([
      [ORG_ID, "app-orders", { page: { route: "/late", version: 1, test: false } }],
    ]);
    expect(panel()?.getByText("The page failed. Please find out why and fix it.")).toBeTruthy();
    // What the app's code said is shown apart from the person's words.
    expect(panel()?.getByText("rows is undefined", { selector: "pre" })).toBeTruthy();
    const button = main().getByRole("button", { name: "Pedir a Ada para corrigir" }) as HTMLButtonElement;
    expect(button.disabled || button.getAttribute("aria-disabled") === "true").toBe(true);
  });

  test("a test's page that broke asks about that test's Version", async () => {
    const { say, press, calls } = await open({
      path: "/app-tests/orders/8",
      app: { tests: { 8: {} } },
      state: { appVersions: [fakeAppVersions({ versions: [fakeVersion(8, { state: "ready" })] })] },
    });
    await say(BROKE);
    await press("Pedir a Ada para corrigir");
    expect(calls("workspaceApps.askToFix")).toEqual([
      [ORG_ID, "app-orders", { page: { route: "/", version: 8, test: true } }],
    ]);
    expect(panel()?.getByText("rows is undefined", { selector: "pre" })).toBeTruthy();
  });

  test("a Halted execution's page asks, and goes to the message", async () => {
    const halted = fakeExecution("1", {
      state: "halted",
      steps: [fakeFailedStep("charge", "The card was refused")],
    });
    const { press, calls, at } = await open({
      path: "/app-manage/orders/executions/1",
      state: {
        appTools: [fakeAppTools()],
        appAccesses: [fakeAppAccess()],
        appActivity: { executions: [halted] },
      },
    });
    await press("Pedir a Ada para corrigir");
    expect(calls("workspaceApps.askToFix")).toEqual([[ORG_ID, "app-orders", { execution: "1" }]]);
    expect(at()).toStartWith(`/org/${ORG_ID}/apps/`);
    expect(panel()?.getByText("The page failed. Please find out why and fix it.")).toBeTruthy();
  });

  test("with no agent to ask, a page that broke is only opened again", async () => {
    const { say } = await open({ talk: {} });
    await say(BROKE);
    expect(main().queryByRole("button", { name: /para corrigir/ })).toBeNull();
    expect(main().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });
});

describe("what leads to it", () => {
  test("its address opens the app with it, once", async () => {
    const { at, press } = await open({
      path: "/app-conversation/app-orders?m=m-1",
      comments: [{ id: "m-1", body: "Can it sort by date?" }],
    });
    expect(at()).toStartWith(`/org/${ORG_ID}/apps/`);
    expect(panel()?.getByText("Can it sort by date?")).toBeTruthy();
    await press(/^Conversa/);
    expect(panel()).toBeNull();
  });

  test("a notice of a message there opens it at the message", async () => {
    await open({
      path: "/notifications",
      comments: [{ id: "m-1", by: ada, body: "Done, it sorts by date." }],
      state: {
        notifications: [
          notification({
            id: "n1",
            kind: "thread_reply",
            source: {
              channelId: "app-conversation-app-orders",
              threadId: "app-root-app-orders",
              messageId: "m-1",
              workspaceAppId: "app-orders",
              label: "Orders",
            },
          }),
        ],
      },
    });
    await act(async () => fireEvent.click(document.querySelector('.ib-list [data-n="n1"]') as HTMLElement));
    await settle(8);
    await act(async () =>
      fireEvent.click(
        within(document.querySelector("section.ib-read") as HTMLElement).getByRole("button", { name: "Abrir" }),
      ),
    );
    await settle(10);
    expect(panel()?.getByText("Done, it sorts by date.")).toBeTruthy();
  });

  test("a link to its thread opens the app too", async () => {
    const { at } = await open({
      path: "/threads/app-root-app-orders",
      comments: [{ id: "m-1", body: "Can it sort by date?" }],
    });
    expect(at()).toStartWith(`/org/${ORG_ID}/apps/`);
    expect(panel()?.getByText("Can it sort by date?")).toBeTruthy();
  });
});
