import { describe, expect, test } from "bun:test";
import {
  type FakeAppVersions,
  fakeAppVersions,
  fakeNotRebuilt,
  fakeRebuilt,
  fakeVersion,
} from "../../../web/test/fakes/workspace-app-versions";
import { fakeWorkspaceApp } from "../../../web/test/fakes/workspace-apps";
import { asked, controls, type FakeState, phone, press, seedState, show, type, words } from "../render";

const { AppVersionRoute } = await import("../../src/features/workspace-apps/AppVersion");
const { AppVersionsScreen } = await import("../../src/features/workspace-apps/AppVersions");
const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");

const withVersions = (over: Partial<FakeAppVersions> = {}, more: Partial<FakeState> = {}) =>
  seedState({ appVersions: [fakeAppVersions(over)], ...more });
const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));
const at = { app: "orders", number: 8 };

describe("making a Version live, on the phone (ADR 0403 §6)", () => {
  test("its screen says what changes, and the press names the Version it showed as live", async () => {
    const state = withVersions();
    await show(<AppVersionRoute at={at} part="live" />, { state });
    expect(words()).toContain("It takes the place of Version 7 for everyone who uses Orders.");
    expect(words()).toContain("Tool: Cancel an order");
    expect(words()).toContain("1 change to its tables runs first. Going back later doesn't undo it.");
    expect(words()).toContain("0002_cancelled.sql");
    await press("Read its source");
    expect(phone.opened.at(-1)).toBe("/app-versions/orders/8?part=source");
    await press("Make it live");
    expect(sent(state, "makeLive")).toEqual([["orders", 8, 7]]);
  });

  test("another went live meanwhile: it says so, and the next press names that one", async () => {
    const state = withVersions({ overtakenBy: 6 });
    await show(<AppVersionRoute at={at} part="live" />, { state });
    await press("Make it live");
    expect(words()).toContain("Version 6 went live since you opened this. Below is what changes now.");
    await press("Make it live");
    expect(sent(state, "makeLive")).toEqual([
      ["orders", 8, 7],
      ["orders", 8, 6],
    ]);
  });

  test("what is in flight moves or stays as the person chooses, and one press moves all that would stay", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const executions = [
      { name: "renew", count: 12, halted: 0, moves: true },
      { name: "remind", count: 1, halted: 2, moves: false },
    ];
    const state = withVersions({ versions: [fakeVersion(8, { ...ready, executions }), ...others] });
    await show(<AppVersionRoute at={at} part="live" />, { state });
    expect(words()).toContain("2 halted executions stay as they are until someone decides on them.");
    await press(/^renew: 12 executions/);
    expect(words()).toContain(
      "The tables change and 13 executions stay on older code. If a step no longer fits the tables, its execution halts.",
    );
    await press("Move them all");
    expect(controls()).not.toContain("Move them all");
    await press(/^remind: 1 execution/);
    await press("Make it live");
    expect(sent(state, "makeLive")).toEqual([["orders", 8, 7, { renew: true, remind: false }]]);
  });

  test("going back says that the data stays", async () => {
    await show(<AppVersionRoute at={{ app: "orders", number: 6 }} part="live" />, { state: withVersions() });
    expect(words()).toContain("Going back undoes nothing in the data. What people wrote since stays.");
    expect(controls()).toContain("Go back to it");
  });

  test("going back to one whose address was taken back asks for it, and leads to the request", async () => {
    const waits = {
      state: "waits",
      liveAt: "2026-12-20T12:00:00.000Z",
      waitsFor: [{ kind: "host", name: "api.example.com" }],
    } as const;
    const versions = (over: Partial<ReturnType<typeof fakeVersion>>) => [
      fakeVersion(7, { state: "live" }),
      fakeVersion(6, { ...waits, waitsFor: [...waits.waitsFor], ...over }),
    ];
    const old = { app: "orders", number: 6 };
    const state = withVersions({ versions: versions({ mayAsk: true }), went: { state: "asked", request: "ask-6" } });
    await show(<AppVersionRoute at={old} part="live" />, { state });
    expect(words()).toContain("Address: api.example.com");
    await press("Ask for approval");
    expect(sent(state, "makeLive")).toEqual([["orders", 6, 7]]);
    expect(phone.opened.at(-1)).toBe("/app-request/ask-6");
    // From then on its page leads there.
    await show(<AppVersionRoute at={old} />, { state: withVersions({ versions: versions({ request: "ask-6" }) }) });
    expect(controls()).not.toContain("Ask for approval");
    await press("See the request");
    expect(phone.opened.at(-1)).toBe("/app-request/ask-6");
  });
});

describe("reading a Version, on the phone (ADR 0403 §13)", () => {
  test("its parts are rows that open, and whoever only reads has no button to make it live", async () => {
    await show(<AppVersionRoute at={at} />, { state: withVersions() });
    expect(controls()).toContain("Make it live");
    await press(/^Source/);
    expect(phone.opened.at(-1)).toBe("/app-versions/orders/8?part=source");
    await show(<AppVersionRoute at={at} />, { state: withVersions({ manages: false }) });
    expect(words()).toContain("Tool: Cancel an order");
    expect(controls()).not.toContain("Make it live");
  });

  test("of hundreds of files the first show, and one is found by name and opened", async () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ path: `lib/part-${i}.ts`, size: 100, change: null }));
    const state = withVersions({ versions: [fakeVersion(8, { state: "ready", files }), fakeVersion(7)] });
    await show(<AppVersionRoute at={at} part="source" />, { state });
    const shown = () => controls().filter((name) => name.startsWith("part-"));
    expect(shown().length).toBeLessThan(30);
    expect(controls()).toContain("Show all 300");
    await type("Find a file", "part-299");
    expect(shown()).toHaveLength(1);
    await press(/^part-299/);
    expect(phone.opened.at(-1)).toBe("/app-versions/orders/8?file=lib%2Fpart-299.ts");
  });

  test("a file shows what changed, and as it is", async () => {
    const side = (version: number, text: string) => ({ version, size: 40, text, cut: false });
    const texts = { "index.ts": { now: side(8, "const a = 2;"), before: side(7, "const a = 1;") } };
    const state = withVersions({ versions: [fakeVersion(8, { state: "ready", texts }), fakeVersion(7)] });
    await show(<AppVersionRoute at={at} file="index.ts" />, { state });
    expect(words()).toContain("const a = 1;");
    await press("As it is");
    expect(words()).toContain("const a = 2;");
    expect(words()).not.toContain("const a = 1;");
  });

  test("the list says where each stands, and its owner has new ones go live by themselves", async () => {
    const state = withVersions();
    await show(<AppVersionsScreen app="orders" />, { state });
    expect(controls().filter((name) => name.startsWith("Version "))).toHaveLength(3);
    await press("New Versions go live by themselves");
    expect(state.appVersions?.[0]?.alone).toBe(true);
  });
});

describe("the live Version built again for a newer App kit, on the phone (ADR 0403 §10)", () => {
  const ORDERS = { id: "app-orders", handle: "orders", name: "Orders", draft: false };
  const talk = { builder: { id: "a-ada", name: "Ada", handle: "ada" } };
  const openedApps = [fakeWorkspaceApp({ app: ORDERS, manages: true, talk })];

  test("the one it made is offered, and opens before anything goes live", async () => {
    const state = withVersions(fakeRebuilt(), { openedApps });
    await show(<AppVersionsScreen app="orders" />, { state });
    expect(words()).toContain("Orders has an update ready to go live");
    expect(words()).toContain("The live Version works until December 20, 2027.");
    await press("See what changes");
    expect(phone.opened.at(-1)).toBe("/app-versions/orders/9");
    expect(sent(state, "makeLive")).toEqual([]);
  });

  test("one that couldn't be built says what broke, and a press asks the builder to fix it", async () => {
    const state = withVersions(fakeNotRebuilt(), { openedApps });
    await show(<AppVersionsScreen app="orders" />, { state });
    expect(words()).toContain("Orders needs a fix before it can be updated");
    expect(words()).toContain("line 12: Property 'tone' does not exist");
    await press("Ask Ada to fix it");
    expect(sent(state, "askToFix")).toEqual([["app-orders", { rebuild: true }]]);
  });

  test("an app paused for it leads whoever may read its source to its Versions", async () => {
    const outdated = { app: ORDERS, page: null, without: "needs_update", manages: true } as const;
    await show(<AppScreen app="orders" />, { state: seedState({ openedApps: [fakeWorkspaceApp(outdated)] }) });
    expect(words()).toContain("Orders needs an update");
    await press("Versions");
    expect(phone.opened.at(-1)).toBe("/app-versions/orders");
  });
});

test("over the app, a Version that waits leads its owner to make it live and anyone else to what changes", async () => {
  const opened = (manages: boolean) =>
    seedState({
      openedApps: [fakeWorkspaceApp({ app: { ...fakeWorkspaceApp().app, draft: false }, ready: 8, manages })],
    });
  await show(<AppScreen app="orders" />, { state: opened(true) });
  expect(words()).toContain("Version 8 is ready");
  await press("Make it live");
  expect(phone.opened.at(-1)).toBe("/app-versions/orders/8?part=live");
  await show(<AppScreen app="orders" />, { state: opened(false) });
  await press("See what changes");
  expect(phone.opened.at(-1)).toBe("/app-versions/orders/8");
});

test("a Version's address on the web opens it in the app", () => {
  const org = "11111111-1111-4111-8111-111111111111";
  const href = (path: string) => appLinkFromUrl(`https://chat.example.com/org/${org}${path}`, org);
  expect(href("/app-versions/orders/8")).toEqual({ href: "/app-versions/orders/8" });
  expect(href("/app-versions/orders/8?file=lib%2Fa.ts&against=6")).toEqual({
    href: "/app-versions/orders/8?file=lib%2Fa.ts&against=6",
  });
  expect(href("/app-versions/orders/last")).toEqual({
    web: `/org/${org}/app-versions/orders/last`,
  });
});
