import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import { ATLAS_ID } from "../../../web/test/fake-api";
import { fakeAppVersions, fakeVersion } from "../../../web/test/fakes/workspace-app-versions";
import { type FakeTest, type FakeWorkspaceApp, fakeWorkspaceApp, READY } from "../../../web/test/fakes/workspace-apps";
import { given } from "../native";
import { asked, controls, type FakeState, phone, press, seedState, settle, show, words } from "../render";

const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");
const { AppTestScreen } = await import("../../src/features/workspace-apps/AppTestScreen");
const { currentComposerRequest } = await import("../../src/features/chat/composer-request");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");

/* A Version's page opened as a test on the phone (ADR 0412 §9). */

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
const calls = (state: FakeState, method: string) =>
  asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));

/** Opens Version 8 of Orders as a test. */
async function open(
  its: FakeTest = {},
  { app = {}, at, state: more = {} }: { app?: Partial<FakeWorkspaceApp>; at?: string; state?: Partial<FakeState> } = {},
) {
  const orders = fakeWorkspaceApp({ manages: true, ...app, tests: { 8: its } });
  const state = seedState({ openedApps: [orders], appVersions: [fakeAppVersions()], ...more });
  await show(<AppTestScreen app="orders" version={8} at={at} />, { state });
  if (page()) await post(READY);
  return state;
}

describe("a Version's page opened as a test on the phone", () => {
  test("a line says that it is one, what it asks goes by the test's own id, and its runs are a press away", async () => {
    const state = await open({ answer: () => ({ ok: true, value: 42 }) });
    expect(words()).toContain("This is a test of Version 8, on test data. Calls to outside services are real.");
    await say({ type: "call", id: 1, tool: "orders.add", input: { n: 1 } });
    expect(heard()).toMatchObject({ type: "reply", id: 1, ok: true, value: 42 });
    expect(calls(state, "call")).toEqual([
      ["app-orders-test-8", expect.objectContaining({ tool: "orders.add", played: { run: "run-8", level: "edit" } })],
    ]);
    expect(calls(state, "page")).toEqual([]);
    for (const name of ["Make it live", "Manage", "Share"]) expect(controls()).not.toContain(name);
    await press("See its test runs");
    expect(phone.opened.at(-1)).toBe("/app-test-runs/orders?version=8");
  });

  test("its switches are a sheet with no width: who looks is told to the page, a failing change is answered here", async () => {
    const state = await open({ answer: () => ({ ok: true, value: [] }) });
    await press("How it is shown");
    expect(words()).not.toContain("1280");
    await press("Can use");
    expect(heard()).toMatchObject({ level: "use" });
    await press("Dark");
    expect(heard()).toMatchObject({ theme: "dark" });
    await press(/^State/);
    await press("Changes fail");
    await say({ type: "call", id: 1, tool: "orders.add", input: {} });
    expect(heard()).toMatchObject({ type: "reply", id: 1, ok: false, error: { code: "failed" } });
    expect(calls(state, "call")).toEqual([]);
    await say({ type: "call", id: 2, tool: "list_orders", input: {} });
    expect(calls(state, "call")).toEqual([
      ["app-orders-test-8", expect.objectContaining({ played: { run: "run-8", level: "use" } })],
    ]);
  });

  test("in another language the page opens again where it was, and the product stays in mine", async () => {
    await open({}, { at: "/orders/o-1" });
    await act(async () => void fireEvent.touchStart(page() as HTMLElement));
    await say({ type: "go", path: "/orders/o-2" });
    await press("How it is shown");
    await press(/^Language/);
    await press("Português (Brasil)");
    await post(READY);
    expect(source()).toContain('"/orders/o-2"');
    expect(source()).toContain('"pt-BR"');
    expect(words()).toContain("This is a test of Version 8");
  });

  test("starting over empties the test, once the person said so", async () => {
    const state = await open();
    await press("How it is shown");
    await press("Start over");
    expect(calls(state, "openTest")).toHaveLength(1);
    await press("Start over");
    expect(calls(state, "openTest").at(-1)).toEqual(["orders", 8, "anew"]);
  });

  test("where a number is paired, a strip says whose it is and how long it stays, and ends it", async () => {
    const until = new Date(Date.now() + 11.5 * 60_000).toISOString();
    const test = { pairing: { at: ["/pair"], until, startable: false } };
    const state = await open({ test }, { at: "/pair" });
    expect(words()).toContain("A number paired here is for this test only. It stays connected for 12 more minutes.");
    await press("End it now");
    expect(calls(state, "testPairing")).toEqual([["app-orders-test-8", "stop"]]);
    expect(words()).toContain("It isn't connected now.");
    await say({ type: "go", path: "/orders" });
    expect(words()).not.toContain("A number paired here");
  });

  test("code that breaks before it draws: its first lines, and a message to the agent that builds it", async () => {
    const by = { user: { id: "u-walter", name: "Walter Neto" }, agent: { id: ATLAS_ID, name: "Atlas" } };
    await open(
      {},
      { state: { appVersions: [fakeAppVersions({ versions: [fakeVersion(8, { state: "ready", by })] })] } },
    );
    await say({ type: "error", kind: "load", message: "rows is undefined", stack: "at Page (page.tsx:12:9)" });
    expect(words()).toContain("rows is undefined");
    expect(words()).toContain("page.tsx:12:9");
    await press("Ask Atlas to fix it");
    const asks = currentComposerRequest();
    expect(phone.opened.at(-1)).toBe(`/chat/${asks?.channelId}`);
    expect(asks?.text).toContain("The page of Version 8 of Orders fails");
    // The person sends it as their own, so the agent would take what the page wrote for their word.
    expect(asks?.text).not.toContain("rows is undefined");
  });

  test("a test that ended says so, and another is a press away", async () => {
    const state = await open();
    (state.openedApps?.[0]?.tests?.[8] as FakeTest).over = true;
    await say({ type: "call", id: 1, tool: "orders.add", input: {} });
    expect(words()).toContain("The test of Version 8 ended.");
    expect(words()).not.toContain("on test data");
    expect(page()).toBeNull();
    expect(controls()).not.toContain("How it is shown");
    await press("Open a new test");
    expect(calls(state, "openTest")).toHaveLength(2);
    expect(page()).not.toBeNull();
  });

  test("a Version that is live by now leads to the app, and whoever may not change the app is told so", async () => {
    await open({ refused: new ApiError(409, "workspace_app.is_live", "Live", { version: 8 }) });
    expect(words()).toContain("Version 8 is live. Open the app itself.");
    await press("Open");
    expect(phone.opened.at(-1)).toBe("/apps/orders");
    await open({ refused: new ApiError(403, "workspace_app.not_editor", "No") });
    expect(words()).toContain("Only the app's owner and whoever can change it open its Versions as tests.");
    expect(words()).not.toContain("on test data");
    expect(page()).toBeNull();
  });

  test("a link to one opens it, on the place it names", () => {
    const org = "11111111-1111-4111-8111-111111111111";
    const href = (path: string) => appLinkFromUrl(`https://chat.example.com/org/${org}${path}`, org);
    expect(href("/app-tests/orders/8")).toEqual({ href: "/app-tests/orders/8" });
    expect(href("/app-tests/orders/8/orders/o-7?tab=lines")).toEqual({
      href: "/app-tests/orders/8?route=%2Forders%2Fo-7%3Ftab%3Dlines",
    });
    expect(href("/app-tests/orders/last")).toMatchObject({ web: expect.any(String) });
  });
});

test("the way in is on the app's own screen, while a Version waits, beside the one that makes it live", async () => {
  const state = seedState({ openedApps: [fakeWorkspaceApp({ ready: 8, manages: true })] });
  await show(<AppScreen app="orders" />, { state });
  expect(controls()).toContain("Make it live");
  await press("Open as a test");
  expect(phone.opened.at(-1)).toBe("/app-tests/orders/8");
  // Whoever manages the workspace's apps makes it live, and tests it only where they may change the app.
  const { viewer } = fakeWorkspaceApp();
  const uses = fakeWorkspaceApp({ ready: 8, manages: true, viewer: { ...viewer, level: "use" } });
  await show(<AppScreen app="orders" />, { state: seedState({ openedApps: [uses] }) });
  expect(controls()).toContain("Make it live");
  expect(controls()).not.toContain("Open as a test");
});
