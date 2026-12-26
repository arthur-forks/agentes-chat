import type { ApiClient, Machine } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { TFunction } from "i18next";
import { userEvent, waitFor, within } from "storybook/test";
import { fakeDevicesOf, fakeMachinesOf, NOW } from "../../test/fake-api";
import { fakeWorkspaceApp } from "../../test/fakes/workspace-apps";
import { acmeDevices, acmeState, MAC, ORG_ID } from "../../test/fixtures/devices";
import { storyI18n } from "../app";
import { dialogOpen } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Machine access",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/devices/$deviceId",
      files: [
        "components/Machines.tsx",
        "components/workspace-app/MachineAppsCard.tsx",
        "components/workspace-app/AppProfiles.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const MAC_PAGE = `/org/${ORG_ID}/settings/devices/${MAC}`;
const SITE = "/Users/sam/Projects/acme-site";

/** The Devices fixture, with the MacBook as the machine it reports: two folders it lets agents into, its tools. */
const prepare = (
  api: ApiClient,
  tools: Partial<NonNullable<Machine["access"]>["tools"]> = {},
  more: Partial<Machine> = {},
) => {
  fakeDevicesOf.get(api)?.set(acmeDevices(NOW));
  fakeMachinesOf.get(api)?.pair({
    id: MAC,
    name: "Sam's MacBook Pro",
    os: "darwin",
    access: {
      folders: [
        { path: SITE, agents: [] },
        { path: "/Users/sam/Documents/Invoices", agents: [] },
      ],
      tools: { claude: true, codex: true, commands: true, browser: false, ...tools },
    },
    ...more,
  });
};

/** The folder's ⋯, brought into sight first: its card is below the window's fold, and the menu opens beside it. */
async function folderMenu() {
  const page = within(document.body);
  const more = await page.findByRole("button", { name: "acme-site actions" }, { timeout: 5000 });
  more.scrollIntoView({ block: "center" });
  await userEvent.click(more);
  await page.findByRole("menu", {}, { timeout: 5000 });
}

/** A folder's ⋯: take it away from every agent. */
export const FolderMenu: StoryObj = screen(MAC_PAGE, {
  state: () => acmeState(),
  prepare: (api) => prepare(api),
  play: async () => {
    await folderMenu();
  },
});

/** Taking a folder away: what the agents lose, asked before it goes. */
export const RemoveFolder: StoryObj = screen(MAC_PAGE, {
  state: () => acmeState(),
  prepare: (api) => prepare(api),
  play: async () => {
    await folderMenu();
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "Remove for everyone" }, { timeout: 5000 }),
    );
    await dialogOpen(/acme-site/);
  },
});

const ORDERS = { app: { id: "app-orders", handle: "orders", name: "Orders" }, openedAt: null };
const FILINGS = {
  app: {
    id: "app-filings",
    handle: "filings",
    name: "Filings and quarterly statements of the shops of the south region",
  },
  openedAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
};
type Play = (t: TFunction) => Promise<void>;
/** Workspace apps on this computer, by what its owner decided. `undefined`: its agentes.chat is of before it could. */
const appsOnIt = (apps: boolean | undefined, play?: Play, more: Partial<Machine> = {}): StoryObj =>
  screen(MAC_PAGE, {
    state: () => ({
      ...acmeState(),
      openedApps: [fakeWorkspaceApp()],
      appComputers: { apps: { [MAC]: [ORDERS, FILINGS] } },
    }),
    prepare: (api) => prepare(api, apps === undefined ? {} : { apps }, more),
    play: async (context) => {
      const card = await waitFor(() => {
        const one = document.querySelector<HTMLElement>('[aria-labelledby="sec-machine-apps"]');
        if (!one) throw new Error("No card yet");
        return one;
      });
      card.scrollIntoView({ block: "center" });
      await play?.(storyI18n(context).t);
    },
  });
export const AppsOff = appsOnIt(false);
export const AppsOn = appsOnIt(true);
export const AppsOnOldRunner = appsOnIt(undefined);
/** Where each app has a user of its own, what the switch lets: a certificate is there while its browser is open. */
export const AppsOfTheirOwnUsers = appsOnIt(
  true,
  async (t) => {
    const name = t("common.about", { label: t("settings.workspaceApps.title") });
    await userEvent.click(await within(document.body).findByRole("button", { name }));
  },
  { mode: "system" },
);
/** The browser profiles that apps keep on it (ADR 0110, its addendum), under the shared ones. */
const keptProfiles = (count: number | null, play?: Play): StoryObj =>
  screen(MAC_PAGE, {
    state: () => {
      const profiles =
        count === null
          ? null
          : Array.from({ length: count }, (_, i) => ({
              id: `profile-${i}`,
              usedAt: new Date(NOW.getTime() - (i + 1) * 7_000_000).toISOString(),
              bytes: 1_400_000 + i * 2_300_000,
            }));
      return {
        ...acmeState(),
        openedApps: [fakeWorkspaceApp()],
        appComputers: {
          profiles: {
            [MAC]: [
              {
                app: ORDERS.app,
                profiles: count === null ? null : [{ id: "one", usedAt: NOW.toISOString(), bytes: 900 }],
              },
              { app: FILINGS.app, profiles },
            ],
          },
        },
      };
    },
    prepare: (api) => prepare(api, { apps: true }),
    play: async (context) => {
      const row = await within(document.body).findByText(FILINGS.app.name, {}, { timeout: 5000 });
      row.scrollIntoView({ block: "center" });
      await play?.(storyI18n(context).t);
    },
  });
const seeProfiles: Play = async (t) => {
  const name = t("browser.profiles.keptBy", { name: FILINGS.app.name });
  await userEvent.click(await within(document.body).findByRole("button", { name }));
  await dialogOpen(/Filings/);
};
export const AppsProfiles = keptProfiles(500);
export const AppsProfilesOfOne = keptProfiles(500, seeProfiles);
export const DeleteAppsProfiles = keptProfiles(3, async (t) => {
  await seeProfiles(t);
  const all = t("browser.profiles.deleteAll");
  await userEvent.click(within(within(document.body).getByRole("dialog")).getByRole("button", { name: all }));
  await waitFor(() =>
    within(document.body).getByText(t("browser.profiles.deleteAllTitle", { name: FILINGS.app.name })),
  );
});
/** The computer says nothing: only all of an app's can be deleted, once it is back. */
export const AppsProfilesAway = keptProfiles(null);
/** Turning it off: what stops, asked first. */
export const TurnAppsOff = appsOnIt(true, async () => {
  const off = document.querySelector<HTMLElement>('[aria-labelledby="sec-machine-apps"] .ac-btn');
  if (off) await userEvent.click(off);
  await dialogOpen(/apps/);
});
