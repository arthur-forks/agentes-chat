/** Every tool an agent is listed that a test can build, for the lists that name each of them. */
import {
  createAgentStyleToolSource,
  createApprovalRequestToolSource,
  createCoAuthorToolSource,
  createFeedbackToolSource,
  createReleaseAsksToolSource,
  createSetStatusToolSource,
  createSetupToolSource,
  createTeamStatusToolSource,
  createUsageToolSource,
  createWebToolSource,
  createWithdrawRequestToolSource,
  createWorkspaceToolSource,
  type ToolSource,
} from "../src";

/** A tool nobody listed anywhere: what a tool added later looks like to a list by name. */
const brandNew: ToolSource = {
  name: "new",
  tools: async () => [
    {
      name: "brand_new_tool",
      description: "A tool added after the lock's list was written.",
      inputSchema: { type: "object" },
      scope: "",
      execute: async () => ({ content: "ran" }),
    },
  ],
};

/** Every tool source that needs nothing a test can't give, beside the ones the fixture's options add. */
export const extraSources = (): ToolSource[] => [
  createWebToolSource({ fetch: async () => new Response("page"), resolveHost: async () => ["93.184.216.34"] }),
  createSetStatusToolSource(),
  createWithdrawRequestToolSource(),
  createReleaseAsksToolSource(),
  createApprovalRequestToolSource(),
  createUsageToolSource(),
  createWorkspaceToolSource({}),
  createAgentStyleToolSource(),
  createCoAuthorToolSource(),
  createTeamStatusToolSource(),
  createSetupToolSource({}),
  createFeedbackToolSource({ to: "feedback@example.com" } as Parameters<typeof createFeedbackToolSource>[0]),
  brandNew,
];

export const EVERY_TOOL = {
  contextTools: true,
  permissionTools: true,
  mediaTools: true,
  artifactTools: true,
  blockTools: true,
  calendarTools: true,
  skillTools: true,
  wikiTools: true,
  machines: true,
  missionTools: true,
  workTools: true,
} as const;

export const EVERY_SCOPE = ["sandbox:run", "browser:use", "desktop:use", "issues:write", "setup:write"];
