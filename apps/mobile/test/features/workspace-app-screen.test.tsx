import { describe, expect, spyOn, test } from "bun:test";
import { APP_PAGE_PRESS_MS } from "@agenteschat/adapters/app-guards";
import { ApiError } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import {
  ARCHIVED,
  type FakeWorkspaceApp,
  fakePause,
  fakeWorkspaceApp,
  READY,
} from "../../../web/test/fakes/workspace-apps";
import { drag } from "../chat";
import { disk } from "../disk";
import { given, goTo, keys, styleOf } from "../native";
import { asked, controls, type FakeState, phone, press, seedState, settle, show, swipeBack, words } from "../render";

const { RealtimeContext } = await import("../../src/providers/realtime");
const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");

const page = () => document.querySelector<HTMLElement>("[data-web-view]");
const source = () => String(given.get(page() as HTMLElement)?.source.html);
/** What the page was told last. */
const heard = () => {
  const code = phone.ran.at(-1) ?? "";
  return JSON.parse(JSON.parse(code.slice(code.indexOf('("') + 1, code.lastIndexOf('")') + 1)));
};
const post = async (data: string) => {
  await act(async () => given.get(page() as HTMLElement)?.onMessage({ nativeEvent: { data } }));
  await settle();
};
const say = (message: object) => post(JSON.stringify({ agentes: 1, ...message }));
const touch = () => act(async () => void fireEvent.touchStart(page() as HTMLElement));

/** The strip along the iPhone's edge, and a finger dragged from it and lifted. */
const strip = () => document.querySelector("[data-gesture]");
const swipeStrip = async (x: number) => {
  const finger = await drag(strip() as Element, x);
  await finger?.lift();
  await settle();
};

async function open(app: FakeWorkspaceApp | null, at?: string, more: Partial<FakeState> = {}) {
  const state = seedState({ openedApps: app ? [app] : [], ...more });
  await show(<AppScreen app="orders" at={at} />, { state });
  if (page()) await post(READY);
  return state;
}

/** The person's connection as the page's host uses it: what it holds of an app, and who hears that it is old. */
function connection() {
  const lines: { held: Map<number, string>; tell: (ids: number[]) => void }[] = [];
  const appPages = {
    open: (_app: string, tell: (ids: number[]) => void) => {
      const held = new Map<number, string>();
      const line = { held, tell };
      lines.push(line);
      return {
        hold: (id: number, seen: string) => void held.set(id, seen),
        drop: (id: number) => void held.delete(id),
        close: () => void lines.splice(lines.indexOf(line), 1),
      };
    },
  };
  /** Something changed that whoever holds `seen` read. */
  const changed = async (seen: string) => {
    for (const { held, tell } of [...lines])
      for (const [id, one] of [...held]) if (one === seen && held.delete(id)) await act(async () => tell([id]));
    await settle();
  };
  return { value: { connection: { appPages } as never, orgId: "o1", status: "open" as const }, changed };
}

describe("a Workspace app that is open on the phone", () => {
  test("hears what someone else changed, and in the background only once it is back", async () => {
    let orders = 1;
    const { value, changed } = connection();
    const app = fakeWorkspaceApp({ answer: () => ({ ok: true, value: orders, seen: `orders ${orders}` }) });
    const state = seedState({ openedApps: [app] });
    await show(
      <RealtimeContext.Provider value={value}>
        <AppScreen app="orders" />
      </RealtimeContext.Provider>,
      { state },
    );
    await post(READY);
    await say({ type: "watch", id: 1, tool: "list_orders", input: {} });
    await act(async () => void (await Bun.sleep(1000)));
    orders = 2;
    await changed("orders 1");
    expect(heard()).toMatchObject({ type: "data", id: 1, value: 2 });
    await act(async () => goTo({ app: "background" }));
    orders = 3;
    await changed("orders 2");
    await act(async () => void (await Bun.sleep(1000)));
    expect(asked(state, "workspaceApps.call")).toHaveLength(2);
    await act(async () => goTo({ app: "active" }));
    await settle();
    expect(heard()).toMatchObject({ type: "data", id: 1, value: 3 });
  });

  test("a new Version waits until the person opens it", async () => {
    const { value, changed } = connection();
    const app = fakeWorkspaceApp({ seen: "first" });
    const state = seedState({ openedApps: [app] });
    await show(
      <RealtimeContext.Provider value={value}>
        <AppScreen app="orders" />
      </RealtimeContext.Provider>,
      { state },
    );
    await post(READY);
    const made = app.page as NonNullable<FakeWorkspaceApp["page"]>;
    state.openedApps = [{ ...app, seen: "second", page: { ...made, version: 2, script: "/* the second */" } }];
    await changed("first");
    expect(source()).not.toContain("the second");
    await press("Open new Version");
    expect(source()).toContain("the second");
    expect(controls()).not.toContain("Open new Version");
  });
});

describe("a Workspace app on the phone", () => {
  test("opens under its name, cut off from the network, and a press in it runs its tool", async () => {
    const answer = () => ({ ok: true as const, value: ["Tea"] });
    const state = await open(fakeWorkspaceApp({ answer }), "/orders/3?tab=a");
    expect(words()).toMatch(/^Orders.*Draft/s);
    expect(source().slice(0, 400)).toContain("default-src 'none'");
    expect(source()).toContain('"route":"/orders/3?tab=a"');
    const { originWhitelist, onShouldStartLoadWithRequest } = given.get(page() as HTMLElement) as {
      originWhitelist: string[];
      onShouldStartLoadWithRequest: (to: { url: string }) => boolean;
    };
    expect(originWhitelist).toEqual(["*"]);
    expect(onShouldStartLoadWithRequest({ url: "https://example.com/?secret" })).toBe(false);
    await say({ type: "call", id: 1, tool: "list_orders", input: {} });
    expect(asked(state, "workspaceApps.call")).toHaveLength(1);
    expect(heard()).toMatchObject({ type: "reply", id: 1, value: ["Tea"] });
  });

  test("back goes back inside the app first, and leaves it after", async () => {
    await open(fakeWorkspaceApp());
    await touch();
    await say({ type: "go", path: "/orders/1" });
    expect(heard()).toMatchObject({ type: "route", path: "/orders/1" });
    await swipeBack();
    expect(phone.back).toBe(0);
    expect(heard()).toMatchObject({ type: "route", path: "/" });
    await swipeBack();
    expect(phone.back).toBe(1);
  });

  test("while a route is under, the iPhone's edge goes back one route and not out of the app", async () => {
    await open(fakeWorkspaceApp());
    expect([strip(), phone.swipes]).toEqual([null, true]);
    await touch();
    await say({ type: "go", path: "/orders/1" });
    await say({ type: "go", path: "/orders/1/edit" });
    expect(phone.swipes).toBe(false);
    await swipeStrip(12);
    await swipeStrip(-120);
    expect(heard()).toMatchObject({ type: "route", path: "/orders/1/edit" });
    await swipeStrip(120);
    expect(heard()).toMatchObject({ type: "route", path: "/orders/1" });
    await swipeStrip(120);
    expect(heard()).toMatchObject({ type: "route", path: "/" });
    expect([strip(), phone.swipes, phone.back]).toEqual([null, true, 0]);
  });

  test("the edge closes what is open over the page before it goes back a route", async () => {
    await open(fakeWorkspaceApp());
    await touch();
    await say({ type: "go", path: "/orders/1" });
    await say({ type: "dim", on: true });
    await swipeStrip(120);
    expect(heard()).toMatchObject({ type: "undim" });
    await swipeStrip(120);
    expect(heard()).toMatchObject({ type: "route", path: "/" });
  });

  test("a finger on the edge is not a press in the page, which copies nothing after it", async () => {
    await open(fakeWorkspaceApp());
    await touch();
    await say({ type: "go", path: "/orders/1" });
    // Long after the press in the page.
    const later = performance.now() + APP_PAGE_PRESS_MS;
    const clock = spyOn(performance, "now").mockReturnValue(later);
    try {
      await act(async () => void fireEvent.touchStart(strip() as Element));
      await say({ type: "copy", text: "Order 3" });
    } finally {
      clock.mockRestore();
    }
    expect(phone.copied).toEqual([]);
  });

  test("a page that is gone holds nobody: the next step back leaves", async () => {
    await open(fakeWorkspaceApp());
    await touch();
    await say({ type: "go", path: "/orders/1" });
    await say({ type: "dim", on: true });
    await act(async () => (given.get(page() as HTMLElement) as { onLoadStart: () => void }).onLoadStart());
    await settle();
    expect(phone.swipes).toBe(true);
    await swipeBack();
    expect(phone.back).toBe(1);
  });

  test("an app that is taken away with something open over its page lets go of the screen", async () => {
    const refused = new ApiError(403, "workspace_app.not_open", "Not open", { app: "Orders", owner: "Ana" });
    const answer = () => {
      throw refused;
    };
    const state = await open(fakeWorkspaceApp({ manages: true, answer }));
    expect(controls()).toContain("Share");
    await touch();
    await say({ type: "dim", on: true });
    // What stands over the page is under the tone with the bar.
    expect(controls()).not.toContain("Share");
    state.workspaceAppRefusal = refused;
    await say({ type: "call", id: 1, tool: "list_orders", input: {} });
    await settle();
    expect(page() === null).toBe(true);
    expect(words()).toContain("Ana");
    expect([phone.swipes, controls().includes("Close")]).toEqual([true, false]);
    await swipeBack();
    expect(phone.back).toBe(1);
  });

  test("the keyboard takes its room from the page, whose bottom bar then stands on it", async () => {
    await show(<AppScreen app="orders" />, { state: seedState({ openedApps: [fakeWorkspaceApp()] }), bottom: 34 });
    expect(source().includes('"inset":34')).toBe(true);
    await post(READY);
    const room = () => styleOf(page()?.parentElement as HTMLElement).paddingBottom ?? 0;
    await act(async () => keys("onStart", 336, 1));
    expect([room(), heard()]).toMatchObject([336, { type: "inset", bottom: 0 }]);
    await act(async () => keys("onStart", 0, 0));
    expect([room(), heard()]).toMatchObject([0, { type: "inset", bottom: 34 }]);
  });

  test("the keyboard of a screen over it moves nothing in the page", async () => {
    await open(fakeWorkspaceApp());
    await act(async () => goTo({ focused: false }));
    const before = phone.ran.length;
    await act(async () => keys("onStart", 336, 1));
    expect(styleOf(page()?.parentElement as HTMLElement).paddingBottom ?? 0).toBe(0);
    expect(phone.ran).toHaveLength(before);
  });

  test("a page that moves on by itself each time the person goes back can't keep them in it", async () => {
    await open(fakeWorkspaceApp());
    await touch();
    await say({ type: "go", path: "/1" });
    await swipeBack();
    await say({ type: "go", path: "/2" });
    await swipeBack();
    expect(phone.back).toBe(1);
  });

  test("back closes what is open over the page before anything else, and the page can't dim again by itself", async () => {
    await open(fakeWorkspaceApp());
    await touch();
    await say({ type: "dim", on: true });
    expect(controls()).toContain("Close");
    await swipeBack();
    expect(phone.back).toBe(0);
    expect(heard()).toMatchObject({ type: "undim" });
    await say({ type: "dim", on: true });
    expect(controls()).not.toContain("Close");
  });

  test("once touched, it opens a task and copies through the phone", async () => {
    await open(fakeWorkspaceApp());
    await say({ type: "copy", text: "Not asked for" });
    await say({ type: "open", kind: "task", id: "11" });
    expect([phone.opened, phone.copied]).toEqual([[], []]);
    await touch();
    await say({ type: "open", kind: "task", id: "12" });
    expect(phone.opened.at(-1)).toBe("/issues/12");
    await say({ type: "copy", text: "Order 3" });
    expect(phone.copied).toEqual([{ secret: "Order 3" }]);
  });

  test("a message opens at its place in the conversation, once touched", async () => {
    const id = "00000000-0000-4000-8000-0000000000f1";
    const place = { kind: "channel" as const, name: "eng", author: "Bia Lima" };
    const about = (message: { id: string; channelId: string; threadId: string | null }) => ({
      idRefs: { [id]: { kind: "message" as const, message: { ...place, ...message } } },
    });
    await open(fakeWorkspaceApp(), undefined, about({ id: "m-9", channelId: "c-eng", threadId: null }));
    await say({ type: "open", kind: "message", id });
    expect(phone.opened).toEqual([]);
    await touch();
    await say({ type: "open", kind: "message", id });
    expect(phone.opened).toEqual(["/chat/c-eng?m=m-9"]);
    await touch();
    await say({ type: "open", kind: "message", id: "00000000-0000-4000-8000-0000000000f2" });
    expect(phone.opened).toHaveLength(1);
  });

  test("its page is told the names that the server gives for the app", async () => {
    await open(fakeWorkspaceApp({ names: { "channel c1": { name: "orders" }, "person u1": { name: "Bia Lima" } } }));
    const things = [
      { kind: "channel", id: "c1" },
      { kind: "channel", id: "c2" },
    ];
    await say({ type: "lookup", id: 1, things });
    expect(heard()).toMatchObject({ type: "reply", id: 1, value: [{ name: "orders" }, null] });
    await say({ type: "lookup", id: 2, people: "" });
    expect(heard()).toMatchObject({ type: "reply", id: 2, value: { people: [{ id: "u1", name: "Bia Lima" }] } });
  });

  test("once open its document is all it shows: it goes nowhere, and is closed if it does", async () => {
    const state = await open(fakeWorkspaceApp());
    const { onShouldStartLoadWithRequest, onLoadStart } = given.get(page() as HTMLElement) as {
      onShouldStartLoadWithRequest: (to: { url: string; isTopFrame: boolean }) => boolean;
      onLoadStart: () => void;
    };
    expect(onShouldStartLoadWithRequest({ url: "about:blank", isTopFrame: true })).toBe(false);
    await act(async () => onLoadStart());
    await settle();
    expect(page()).toBeNull();
    expect(words()).toContain("Orders didn't open");
    expect(asked(state, "workspaceApps.reportError")).toHaveLength(1);
  });

  test("a page that breaks before it draws is written down, says so and opens again", async () => {
    const state = await open(null);
    state.openedApps = [fakeWorkspaceApp()];
    await show(<AppScreen app="orders" />, { state });
    await say({ type: "error", kind: "load", message: "x is not defined" });
    expect(asked(state, "workspaceApps.reportError")).toHaveLength(1);
    expect(words()).toContain("Orders didn't open");
    await press("Try again");
    await post(READY);
    await say({ type: "call", id: 1, tool: "list_orders", input: {} });
    expect(asked(state, "workspaceApps.call")).toHaveLength(1);
  });

  test("someone it isn't open to reads whom to ask, and one that is gone says so", async () => {
    const refused = new ApiError(403, "workspace_app.not_open", "Not open", { app: "Orders", owner: "Ana" });
    await open(fakeWorkspaceApp(), undefined, { workspaceAppRefusal: refused });
    expect(words()).toContain("Ana");
    expect(page()).toBeNull();
    await open(null);
    expect(page()).toBeNull();
    expect(controls()).not.toContain("Try again");
  });

  test("a Paused one is still read, says who paused it, and is resumed there by who looks after it", async () => {
    const state = await open(fakeWorkspaceApp({ manages: true, standing: fakePause(["person"]) }));
    expect(words()).toContain("Paused by Ana Souza. People can read it.");
    expect(page()).not.toBeNull();
    await press("Resume");
    expect(asked(state, "workspaceApps.changeState").map((args) => args.slice(1))).toEqual([["app-orders", "resume"]]);
    expect(words()).not.toContain("Paused by");
    await open(fakeWorkspaceApp({ standing: fakePause(["person"]) }));
    expect(controls()).not.toContain("Resume");
  });

  test("an Archived one says so by its link, and who looks after it restores it there", async () => {
    await open(fakeWorkspaceApp({ standing: ARCHIVED }));
    expect(words()).toContain("Orders is archived");
    expect(controls()).not.toContain("Restore");
    const state = await open(fakeWorkspaceApp({ standing: ARCHIVED, manages: true }));
    expect(controls()).not.toContain("Share");
    await press("Restore");
    expect(asked(state, "workspaceApps.changeState").map((args) => args.slice(1))).toEqual([["app-orders", "restore"]]);
    expect(page()).not.toBeNull();
  });

  test("one that agentes.chat paused shows nothing but that, and offers nothing that would add to it", async () => {
    const told = fakePause(["app_hold", "person"], { resumable: true, ownerTold: true });
    const app = { id: "app-orders", handle: "orders", name: "Orders", draft: false };
    await open(fakeWorkspaceApp({ app, manages: true, asks: true, standing: told }));
    expect(words()).toContain("Paused by agentes.chat. Its owner, Walter Neto, was told.");
    expect(page()).toBeNull();
    expect(controls()).toContain("Manage");
    for (const name of ["Resume", "Share", "Try again"]) expect(controls()).not.toContain(name);
  });

  test("nor its Versions, to whoever may only have it changed", async () => {
    await open(fakeWorkspaceApp());
    expect(controls()).toContain("Versions");
    await open(fakeWorkspaceApp({ standing: fakePause(["app_hold"]) }));
    expect(controls()).not.toContain("Versions");
  });

  test("the kit is downloaded once and kept, the older one it replaces is not", async () => {
    const kit = (hash: string) =>
      fakeWorkspaceApp({
        page: {
          ...(fakeWorkspaceApp().page as NonNullable<FakeWorkspaceApp["page"]>),
          kit: { major: 1, frame: "", scripts: [`/api/app-kit/core.${hash}.js`], styles: [] },
        },
      });
    const kept = () =>
      [...disk.keys()].filter((uri) => uri.includes("/app-kit/") && uri.includes("/core.") && uri.endsWith(".js"));
    const first = await open(kit("aaaaaaaaaaaaaaaa"));
    expect(asked(first, "workspaceApps.kitFile")).toHaveLength(1);
    const second = await open(kit("aaaaaaaaaaaaaaaa"));
    expect(asked(second, "workspaceApps.kitFile")).toHaveLength(0);
    expect(source()).toContain("agentesKit = {");
    await open(kit("bbbbbbbbbbbbbbbb"));
    expect(kept().map((uri) => uri.slice(-19))).toEqual(["bbbbbbbbbbbbbbbb.js"]);
  });
});
