import { describe, expect, test } from "bun:test";
import type { WorkspaceAppList } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fakeAppEntry } from "../../../web/test/fakes/workspace-apps";
import {
  ADA_ID,
  actionsOf,
  controls,
  type FakeState,
  phone,
  press,
  pressAction,
  seedState,
  settle,
  show,
  words,
} from "../render";

const { AppsScreen } = await import("../../src/features/workspace-apps/AppsScreen");
const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { HomeLayoutPage } = await import("../../src/features/me/HomeLayoutPage");
const { SearchResults } = await import("../../src/features/search/SearchResults");
const { DEFAULT_LAYOUT } = await import("../../src/features/chats/home-layout");
const { getHomeLayout, setHomeLayout } = await import("../../src/features/chats/useHomeLayout");

const ORDERS = fakeAppEntry("orders", { draft: false });
const STOCK = fakeAppEntry("stock", { name: "Stock", draft: false });
const VACATIONS = fakeAppEntry("vacations", { name: "Férias", place: "more", state: "paused", draft: false });
const OLD = fakeAppEntry("old", { name: "Old one", place: "hidden" });
const APPS = [ORDERS, STOCK, VACATIONS, OLD];
const list = (apps: WorkspaceAppList["apps"], over: Partial<WorkspaceAppList> = {}): WorkspaceAppList => ({
  on: true,
  ask: null,
  apps,
  ...over,
});
const draw = async (
  ui: Parameters<typeof show>[0],
  workspaceAppList: WorkspaceAppList,
  over: Partial<FakeState> = {},
) => {
  const state = seedState({ workspaceAppList, ...over });
  await show(ui, { state });
  await settle();
  return state;
};
/** The conversation the app went to: it closes what stands over the tabs first, a moment before. */
const conversation = async () => {
  await act(() => Bun.sleep(80));
  return String(phone.opened.at(-1));
};
/** Where each of these stands in the words on screen, from the top. */
const inOrder = (...said: string[]) => {
  const at = said.map((one) => words().indexOf(one));
  expect(at).not.toContain(-1);
  expect(at).toEqual(at.toSorted((a, b) => a - b));
};

describe("the list of Workspace apps", () => {
  test("has every app I can use, the hidden ones last, and opens one", async () => {
    await draw(<AppsScreen />, list(APPS));
    inOrder("Orders", "Stock", "More apps", "Férias", "Paused", "Hidden", "Old one", "Draft");
    await press("Stock");
    expect(phone.opened.at(-1)).toBe("/apps/stock");
  });

  test("an app's menu moves it to another place, and up or down among those beside it", async () => {
    const state = await draw(<AppsScreen />, list(APPS));
    const places = () => state.workspaceAppList?.apps.map(({ handle, place }) => `${handle} ${place}`);
    expect(actionsOf("Orders")).not.toContain("Move up");
    await pressAction("Stock", "Move up");
    expect(places()).toEqual(["stock shown", "orders shown", "vacations more", "old hidden"]);
    await pressAction("Old one, Draft", "Show at the top");
    expect(places()?.at(-1)).toBe("old shown");
    expect(words()).not.toContain("Hidden");
  });

  test("with no app it says who can make the first, and offers to ask only where an agent builds them", async () => {
    await draw(<AppsScreen />, list([]));
    expect(controls()).not.toContain("Ask an agent for an app");
    await draw(<AppsScreen />, list([], { ask: { agentIds: [] } }));
    expect(controls()).not.toContain("Ask an agent for an app");
    await draw(<AppsScreen />, list([], { ask: { agentIds: [ADA_ID] } }));
    await press("Ask an agent for an app");
    expect(await conversation()).toMatch(/^\/chat\//);
  });

  test("where apps are off it says so", async () => {
    await draw(<AppsScreen />, list([], { on: false }));
    expect(controls()).not.toContain("Try again");
    expect(words()).toContain("Workspace apps are off");
  });
});

describe("the home's row of Workspace apps", () => {
  const home = (apps: WorkspaceAppList) => draw(<ChatsScreen />, apps);

  test("names the apps in sight and opens the list", async () => {
    await home(list(APPS));
    await press("Workspace apps, Orders, Stock");
    expect(phone.opened.at(-1)).toBe("/apps");
  });

  test("counts what waits on me, the hidden apps' left out", async () => {
    await home(
      list([
        { ...ORDERS, waiting: 2 },
        { ...VACATIONS, waiting: 1 },
        { ...OLD, waiting: 5 },
      ]),
    );
    expect(controls().filter((name) => name.startsWith("Workspace apps"))).toEqual([
      "Workspace apps, Orders, 3 things waiting for you",
    ]);
  });

  test("with no app it asks an agent for the first, and nobody else has a row", async () => {
    await home(list([], { ask: { agentIds: [ADA_ID] } }));
    await press("Ask an agent for an app");
    expect(await conversation()).toMatch(/^\/chat\//);
    await home(list([]));
    expect(controls().filter((name) => /Workspace apps|Ask an agent for/.test(name))).toEqual([]);
  });

  test("is hidden, and offered back, with the home's other parts", async () => {
    setHomeLayout(DEFAULT_LAYOUT);
    await draw(<HomeLayoutPage />, list(APPS));
    await press("Workspace apps");
    await home(list(APPS));
    expect(controls().join()).not.toContain("Workspace apps");
    setHomeLayout(DEFAULT_LAYOUT);
    await draw(<HomeLayoutPage />, list([]));
    expect(controls().join()).not.toContain("Workspace apps");
    expect(getHomeLayout()).toEqual(DEFAULT_LAYOUT);
  });
});

test("search finds an app by its name, whatever its accents, and nothing else says it found nothing", async () => {
  await draw(<SearchResults q="ferias" onClear={() => {}} />, list(APPS));
  expect(words()).not.toContain("Nothing");
  await press("Férias");
  expect(phone.opened.at(-1)).toBe("/apps/vacations");
});
