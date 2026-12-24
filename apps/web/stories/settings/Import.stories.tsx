import type { WorkspaceAppData } from "@agenteschat/client";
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
const app = (id: string, name: string, download: WorkspaceAppData["download"]): WorkspaceAppData => ({
  id,
  name,
  handle: id,
  mine: true,
  bytes: 40_000,
  download,
});

/** The data of the workspace's apps, here while they are turned off: never asked for, being prepared, ready, and one that couldn't be. */
export const AppsData: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings/import`, {
    state: edited((s) => {
      s.workspaceAppList = { on: false, ask: null, apps: [] };
      s.workspaceAppData = [
        app("orders", "Orders", null),
        app("crm", "Contacts and follow-ups", { state: "making", size: null, createdAt: asked, expiresAt: goes }),
        app("stock", "Stock", { state: "ready", size: 3_400_000, createdAt: asked, expiresAt: goes }),
        app("long", "Requests from the field teams of every region, with their approvals and receipts", {
          state: "failed",
          size: null,
          createdAt: asked,
          expiresAt: goes,
        }),
      ];
    }),
  }),
  tags: ["long-text"],
};
