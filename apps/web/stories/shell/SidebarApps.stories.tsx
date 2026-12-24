import { ApiError, type WorkspaceAppEntry, type WorkspaceAppList } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { askSidebarRoom } from "@/components/sidebar-state";
import type { FakeState } from "../../test/fake-api";
import { fakeAppEntry } from "../../test/fakes/workspace-apps";
import { ADA_ID, ATLAS_ID, ORG_ID, screen, storyI18n } from "../app";
import { rightClick } from "../plays";
import { openNav, showMenuButtons } from "./shell";

const meta = {
  title: "Web/Shell/Workspace apps",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/apps/",
      files: ["components/workspace-app/SidebarApps.tsx", "components/workspace-app/AppsPage.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const home = `/org/${ORG_ID}/home`;
const all = `/org/${ORG_ID}/apps`;
const page = () => within(document.body);
const app = (name: string, over: Partial<WorkspaceAppEntry> = {}) =>
  fakeAppEntry(name.toLowerCase().replace(/\W+/g, "-"), { name, ...over });

const some = [
  app("Orders"),
  app("Vacations", { draft: false }),
  app("Supplier contracts"),
  app("Stock count", { draft: false, place: "more" }),
  app("Old invoices", { place: "hidden" }),
];
/** The longest name an app takes, the shortest, and scripts wider and taller than Latin. */
const NINETY = "Quarterly supplier contract renewals and the price changes agreed with every one of them 26";
const names = [
  app(NINETY),
  app("X", { draft: false }),
  fakeAppEntry("arabic", { name: "طلبات العملاء والموردين في كل الفروع" }),
  fakeAppEntry("japanese", { name: "取引先ごとの契約更新と価格改定の一覧" }),
  fakeAppEntry("unbroken", { name: "Contractrenewalsandpricechangesforeverysupplierwehave" }),
];
const forty = Array.from({ length: 40 }, (_, i) =>
  app(i % 7 === 3 ? `${NINETY.slice(0, 60)} ${i + 1}` : `App ${i + 1}`, {
    draft: i % 3 !== 0,
    place: i < 6 ? "shown" : "more",
  }),
);

const withApps =
  (apps: WorkspaceAppEntry[], over: Partial<WorkspaceAppList> = {}, personal = false) =>
  (state: FakeState) => {
    state.workspaceAppList = { on: true, ask: { agentIds: [ADA_ID] }, apps, ...over };
    const org = state.me?.organizations[0];
    if (org && personal) org.mode = "personal";
    return state;
  };
const sidebar = async () => {
  await showMenuButtons();
};
/** The sidebar at its smallest, as a person shrinks it. A phone has a drawer instead, so nothing is shrunk there. */
const shrunk = async () => {
  askSidebarRoom(true);
  await openNav();
};
const button = (name: string) => page().findByRole("button", { name }, { timeout: 5000 });

/** Three in sight, one in More apps, one hidden. Drafts say so. */
export const InTheSidebar: StoryObj = screen(home, { state: withApps(some), play: sidebar });

/** What waits for me in red, what is only unread quiet, a Paused app dimmed with its mark. */
export const CountsAndPaused: StoryObj = screen(home, {
  state: withApps([
    app("Orders", { draft: false, waiting: 3, unread: 12 }),
    app("Vacations", { draft: false, unread: 8 }),
    app("Supplier contracts", { waiting: 120 }),
    app(NINETY, { unread: 1 }),
    app("Night shifts", { draft: false, waiting: 1, muted: true }),
    app("Stock count", { draft: false, state: "paused" }),
    app("Expenses", { state: "paused", waiting: 2 }),
    app("Travel", { draft: false, state: "paused", unread: 4, place: "more" }),
  ]),
  play: sidebar,
});
CountsAndPaused.name = "Counts and a paused app";

/** Nobody made one yet, and I may ask for the first. */
export const None: StoryObj = screen(home, { state: withApps([]), play: sidebar });

/** Several agents build apps: the row asks which. */
export const NoneSeveralAgents: StoryObj = screen(home, {
  state: withApps([], { ask: { agentIds: [ADA_ID, ATLAS_ID] } }),
  play: async (context) => {
    const { t } = storyI18n(context);
    await sidebar();
    await userEvent.click(await button(t("workspaceApps.ask")));
    await waitFor(() => expect(page().getByRole("menuitem", { name: "Atlas" })).toBeVisible());
  },
});
NoneSeveralAgents.name = "None, several agents to ask";

/** Six in sight, the rest in More apps, open and scrolling. */
export const Forty: StoryObj = {
  ...screen(home, {
    state: withApps(forty),
    play: async (context) => {
      const { t } = storyI18n(context);
      await sidebar();
      await userEvent.click(await button(t("workspaceApps.more")));
      await waitFor(() => expect(page().getByRole("dialog", { name: t("workspaceApps.more") })).toBeVisible());
    },
  }),
  tags: ["narrow"],
};
Forty.name = "Forty, More apps open";

/** A 90-character name, one letter, Arabic, Japanese and a word with nowhere to break. */
export const WorstNames: StoryObj = screen(home, { state: withApps(names), play: sidebar });
WorstNames.name = "Worst names";

/** The menu on an app's row. */
export const RowMenu: StoryObj = screen(home, {
  state: withApps(some),
  play: async (context) => {
    const { t } = storyI18n(context);
    await sidebar();
    const row = await page().findByRole("link", { name: /^Vacations/ }, { timeout: 5000 });
    // A phone's drawer is still sliding in: the menu opens where the row ends up.
    await waitFor(() => expect(row.getBoundingClientRect().left).toBeGreaterThan(0));
    await rightClick(row);
    await expect(await page().findByRole("menuitem", { name: t("workspaceApps.places.toMore") })).toBeVisible();
  },
});
RowMenu.name = "Row menu";

/** The heading's own menu. */
export const SectionMenu: StoryObj = screen(home, {
  state: withApps(some),
  play: async (context) => {
    const { t } = storyI18n(context);
    await sidebar();
    await userEvent.click(await button(t("agentGroups.options", { name: t("settings.workspaceApps.title") })));
    await expect(await page().findByRole("menuitem", { name: t("workspaceApps.all") })).toBeVisible();
  },
});
SectionMenu.name = "Section menu";

/** Only the apps in sight, by their marks. */
export const Shrunk: StoryObj = screen(home, {
  state: withApps([
    app("Orders", { waiting: 3 }),
    app("Vacations", { state: "paused" }),
    ...names,
    app("In More apps", { place: "more" }),
  ]),
  play: shrunk,
});

/** After the group conversations, before More. */
export const PersonalWorkspace: StoryObj = screen(home, { state: withApps(some, {}, true), play: sidebar });
PersonalWorkspace.name = "Personal workspace";

export const PersonalWorkspaceNone: StoryObj = screen(home, { state: withApps([], {}, true), play: sidebar });
PersonalWorkspaceNone.name = "Personal workspace, none";

export const PersonalWorkspaceShrunk: StoryObj = screen(home, { state: withApps(some, {}, true), play: shrunk });
PersonalWorkspaceShrunk.name = "Personal workspace, shrunk";

/** Every app, by where it shows in the sidebar. */
export const AllApps: StoryObj = screen(all, { state: withApps([...some, app("Stock", { state: "paused" })]) });
AllApps.name = "All apps";

export const AllAppsWorstNames: StoryObj = screen(all, { state: withApps(names) });
AllAppsWorstNames.name = "All apps, worst names";

export const AllAppsForty: StoryObj = screen(all, { state: withApps(forty) });
AllAppsForty.name = "All apps, forty";

export const AllAppsLoading: StoryObj = screen(all, {
  prepare: (api) => {
    api.workspaceApps.list = () => new Promise(() => {});
  },
  reads: 1,
});
AllAppsLoading.name = "All apps, loading";

export const AllAppsError: StoryObj = screen(all, {
  prepare: (api) => {
    api.workspaceApps.list = async () => {
      throw new ApiError(500, "internal", "Server fallback");
    };
  },
});
AllAppsError.name = "All apps, couldn't load";

export const AllAppsNone: StoryObj = screen(all, { state: withApps([]) });
AllAppsNone.name = "All apps, none";

/** I may own an app, and no agent I can talk to builds them. */
export const AllAppsNoBuilder: StoryObj = screen(all, { state: withApps([], { ask: { agentIds: [] } }) });
AllAppsNoBuilder.name = "All apps, no agent builds them";

/** I may not ask for one. */
export const AllAppsNotMine: StoryObj = screen(all, { state: withApps([], { ask: null }) });
AllAppsNotMine.name = "All apps, none and no asking";

export const AllAppsOff: StoryObj = screen(all, { state: withApps([], { on: false, ask: null }) });
AllAppsOff.name = "All apps, off on this server";

/** Found by its name in Go to…, hidden from the sidebar or not. */
export const InGoTo: StoryObj = screen(home, {
  state: withApps(some),
  play: async (context) => {
    const { t } = storyI18n(context);
    window.dispatchEvent(new Event("agentes:palette"));
    const box = await page().findByPlaceholderText(t("palette.placeholder"), {}, { timeout: 5000 });
    fireEvent.change(box, { target: { value: "invo" } });
    await waitFor(() => expect(page().queryByRole("option", { name: /#eng/ })).toBeNull(), { timeout: 5000 });
    await expect(page().getByRole("option", { name: /Old invoices/ })).toBeVisible();
  },
});
InGoTo.name = "In Go to";

/** Found by name in the workspace's search, over what was said. */
export const InSearch: StoryObj = screen(`/org/${ORG_ID}/search`, {
  state: withApps([...some, ...names]),
  play: async (context) => {
    const { t } = storyI18n(context);
    // Typed again until the page, just drawn, takes it: the search starts a beat after the last key.
    await waitFor(
      async () => {
        const [box] = page().getAllByRole("combobox", { name: t("searchPage.label") });
        for (const value of ["", "contract"]) fireEvent.change(box as HTMLElement, { target: { value } });
        const found = await page().findByRole("region", { name: t("settings.workspaceApps.title") }, { timeout: 1500 });
        await expect(within(found).getByRole("link", { name: /^Supplier contracts/ })).toBeVisible();
      },
      { timeout: 10_000 },
    );
  },
});
InSearch.name = "In search";
