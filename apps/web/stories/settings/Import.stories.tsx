import type { WorkspaceAppData, WorkspaceAppDownload } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { NOW, ORG_ID } from "../app";
import { edited } from "../shell/shell";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Import",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

/** Settings › Import, as the workspace's owner sees it. */
export const Import: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/import`), tags: ["long-text"] };

const day = 86_400_000;
const [asked, goes] = [NOW.toISOString(), new Date(NOW.getTime() + day).toISOString()];
type Zip = WorkspaceAppDownload | null;
const zip = (state: WorkspaceAppDownload["state"], size: number | null = null): Zip => ({
  ...{ state, size, folder: null, leftOut: 0 },
  ...{ createdAt: asked, expiresAt: goes },
});
/** `files` left out: it keeps none. */
const app = (id: string, name: string, tables: Zip, files?: Zip): WorkspaceAppData => ({
  ...{ id, name, handle: id, mine: true },
  tables: { bytes: 40_000, download: tables },
  files: files === undefined ? null : { count: 312, bytes: 840_000_000, download: files },
});

/** The data of the workspace's apps, here while they are turned off: never asked for, being prepared, ready, and one that couldn't be. */
export const AppsData: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings/import`, {
    state: edited((s) => {
      s.workspaceAppList = { on: false, ask: null, apps: [] };
      s.workspaceAppData = [
        app("orders", "Orders", null, zip("ready", 812_000_000)),
        app("crm", "Contacts and follow-ups", zip("making")),
        app("stock", "Stock", zip("ready", 3_400_000), null),
        app("long", "Requests from the field teams of every region, with their approvals and receipts", zip("failed")),
      ];
    }),
  }),
  tags: ["long-text"],
};
