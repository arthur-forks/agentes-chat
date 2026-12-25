import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { meWithRole } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";
import { takenTask } from "../chat/taken-task";
import { dialogOpen, openMenu, press } from "../plays";

const meta = {
  title: "Web/Work/Task page",
  parameters: {
    covers: { route: "/org/$orgId/issues/$number" },
  },
} satisfies Meta;
export default meta;

const task = (n: number) => `/org/${ORG_ID}/issues/${n}`;

/** To do, with a description, criteria, a due date and a person on it. */
export const Planned: StoryObj = screen(task(131));

/** Add: the fields a task has that nobody filled yet. */
export const AddField: StoryObj = screen(task(131), {
  play: async () => {
    await openMenu("Add");
  },
});

/** An agent is working on it now: the work box shows its steps. */
export const AgentWorking: StoryObj = screen(task(129));

/** Its work goes on in a thread of #eng: the page opens on that conversation, with how the work stands above it. */
export const WorkInAThread: StoryObj = {
  ...screen(task(129), {
    ...takenTask(),
    play: async () => {
      await expect(
        await within(document.body).findByText(
          "Good catch. Please test it without a coupon too.",
          {},
          { timeout: 5000 },
        ),
      ).toBeVisible();
    },
  }),
  tags: ["long-text", "phone-widths"],
};

/** In review, with a pull request attached. */
export const InReview: StoryObj = screen(task(128));

export const Done: StoryObj = screen(task(126));

/** A task that a Workspace app made, by its name, with what the app did to it since. */
const byApp = {
  type: "app",
  id: "app-gone",
  name: "Quarterly reconciliation with the bank and the suppliers of the south region",
} as const;
export const MadeByApp: StoryObj = {
  ...screen(task(131), {
    prepare: (api) => {
      const { get } = api.issues;
      api.issues.get = async (...asked) => ({
        ...(await get(...asked)),
        createdBy: byApp,
        source: { type: "app", appId: byApp.id },
      });
      const did = { kind: "event", author: byApp } as const;
      api.issues.activity = async () => [
        { ...did, id: "made", text: "created the issue", event: "created", createdAt: "2026-09-01T09:00:00.000Z" },
        { ...did, id: "named", text: "renamed the issue", event: "renamed", createdAt: "2026-09-02T09:00:00.000Z" },
      ];
    },
    play: async () => {
      // In German too, for the length of its words.
      await press(/^(History|Verlauf)$/, "tab");
    },
  }),
  tags: ["long-text"],
};

export const NotFound: StoryObj = screen(task(9999));

/** A member whose roles give no extra rights: no way to delete the task. */
export const MemberWithoutExtraRights: StoryObj = screen(task(131), {
  state: (s) => {
    meWithRole(s, []);
    return s;
  },
});

const dialogs = {
  layout: "fullscreen",
  covers: { route: "/org/$orgId/issues/$number", files: ["pages/IssueDelete.tsx", "pages/IssueAssignees.tsx"] },
};

/** Delete task, from the page's ⋯: what goes with it. */
export const DeleteAsks: StoryObj = {
  ...screen(task(129), {
    play: async () => {
      await openMenu("More options");
      await press("Delete task", "menuitem");
      await dialogOpen(/^Delete task #129/);
    },
  }),
  parameters: dialogs,
};

/** Assignee: the people and agents of the workspace, the ones on it ticked on top. */
export const Assignees: StoryObj = {
  ...screen(task(131), {
    play: async () => {
      await press(/^Assignee/);
      await dialogOpen("Assignee");
    },
  }),
  parameters: dialogs,
};
