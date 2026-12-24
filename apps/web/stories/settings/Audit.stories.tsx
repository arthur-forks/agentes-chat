import type { AuditRow } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { NOW, ORG_ID } from "../app";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Audit",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

/** Settings › Audit, as the workspace's owner sees it. */
export const Audit: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/audit`), tags: ["long-text"] };

const APP = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f00aa";
const told = (id: string, name: string, over: Partial<AuditRow> = {}): AuditRow => ({
  id,
  at: NOW.toISOString(),
  actor: { type: "app", id: APP, name },
  action: "workspace_app.notified",
  target: { type: "workspace_app", id: APP },
  details: { app: name, handle: "contracts", people: 1, waits: true },
  runId: null,
  channelId: null,
  channel: null,
  onBehalfOf: null,
  outcome: null,
  approval: null,
  secret: null,
  ...over,
});

/** What a Workspace app did by itself: whom it notified, and who was using it then. */
export const ByAnApp: StoryObj = settingsScreen(`/org/${ORG_ID}/settings/audit`, {
  state: {
    audit: [
      told("a-1", "Contracts"),
      told("a-2", "Quarterly supplier contracts and price changes", {
        details: { app: "", people: 1284, waits: false, behind: "person" },
        onBehalfOf: { id: "u-joao", name: "Maximiliana Vasconcellos de Albuquerque" },
      }),
    ],
  },
});
