import type { AppNotification } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { notification } from "../../test/fakes/notifications";
import { fakeWorkspaceApp } from "../../test/fakes/workspace-apps";
import { ADA_ID, ATLAS_ID, ENG_ID, NOW, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/Inbox",
  parameters: {
    covers: {
      route: "/org/$orgId/notifications",
      files: [
        "pages/NotificationsPage.tsx",
        "pages/InboxSummary.tsx",
        "pages/ApprovalsPage.tsx",
        "pages/InboxImprovements.tsx",
        "components/workspace-app/AppNotices.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/notifications`;
const page = () => within(document.body);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const items = () => [
  notification({
    id: "n-ap",
    kind: "approval",
    waiting: true,
    actors: [{ type: "agent", id: ATLAS_ID }],
    source: { approvalId: "ap-deploy", channelId: ENG_ID },
    latest: { title: "Run deploy workflow", text: "The 500 errors came back after release 2.14." },
    createdAt: ago(5),
    updatedAt: ago(5),
  }),
  notification({
    id: "n-thread",
    kind: "thread_reply",
    actors: [
      { type: "user", id: "u-joao" },
      { type: "agent", id: ADA_ID },
    ],
    count: 2,
    source: { channelId: ENG_ID, threadId: "m-1", label: "Login 401" },
    latest: { text: "Can we ship it today?" },
    updatedAt: ago(9),
    createdAt: ago(9),
  }),
  notification({
    id: "n-rx",
    kind: "reaction",
    actors: [{ type: "user", id: "u-joao" }],
    source: { channelId: ENG_ID, messageId: "m-1" },
    latest: { emojis: ["🎉"], quote: "Release 2.4.0 is live." },
    readAt: ago(100),
    updatedAt: ago(118),
    createdAt: ago(118),
  }),
  notification({
    id: "n-routine",
    kind: "routine_failed",
    actors: [{ type: "agent", id: ATLAS_ID }],
    source: { routineId: "r-1", label: "Daily sales summary" },
    latest: { reason: "budget_exceeded", steps: { done: 3, total: 5, failedAt: 4 } },
    readAt: ago(60 * 20),
    updatedAt: ago(60 * 24),
    createdAt: ago(60 * 24),
  }),
  notification({
    id: "n-routine-ai",
    kind: "routine_stalled",
    actors: [{ type: "agent", id: ATLAS_ID }],
    source: { routineId: "r-2", machineId: "mac-1", label: "Weekly summary" },
    latest: { title: "Weekly summary", text: "Studio Mac", reason: "waiting_ai" },
    readAt: ago(60 * 20),
    updatedAt: ago(60 * 25),
    createdAt: ago(60 * 25),
  }),
];

export const Everything: StoryObj = screen(path, { state: { notifications: items() } });

export const Today: StoryObj = screen(path, {
  state: {
    notifications: [
      notification({
        id: "n-question",
        kind: "agent_question",
        waiting: true,
        actors: [{ type: "agent", id: ADA_ID }],
        source: { channelId: ENG_ID, questionId: "q-1" },
        latest: { text: "Who should receive the launch invitation?", suggestions: ["Waitlist", "Everyone"] },
        createdAt: ago(2),
        updatedAt: ago(2),
      }),
      notification({
        id: "n-join",
        kind: "join_request",
        waiting: true,
        source: { label: "Acme" },
        latest: { title: "Marina Luz", names: ["Marina Luz"] },
        createdAt: ago(4),
        updatedAt: ago(4),
      }),
      ...items(),
    ],
  },
  play: async () => {
    const summary = await page().findByRole("button", { name: /Today.s summary/ }, { timeout: 5000 });
    if (!summary.hasAttribute("aria-current")) await userEvent.click(summary);
    await expect(await page().findByRole("button", { name: "Review" })).toBeVisible();
  },
});

/** A plan almost at its weekly limit, named by its account's email, and one at a single model's. */
export const PlanNearLimit: StoryObj = {
  ...screen(path, {
    state: {
      notifications: [
        notification({
          id: "n-near",
          kind: "plan_near_limit",
          source: { accountId: "acct-ana", machineId: "mac-1" },
          latest: {
            plan: "ana@example.com · Max",
            provider: "claude_code",
            percent: 90,
            window: "seven_day",
            resetsAt: ago(-3 * 24 * 60),
          },
          createdAt: ago(4),
          updatedAt: ago(4),
        }),
        notification({
          id: "n-near-model",
          kind: "plan_near_limit",
          source: { accountId: "acct-max", machineId: "mac-1" },
          latest: {
            plan: "Research · Max",
            provider: "claude_code",
            percent: 93,
            window: "seven_day_opus",
            resetsAt: ago(-24 * 60),
          },
          createdAt: ago(6),
          updatedAt: ago(6),
        }),
        ...items(),
      ],
    },
  }),
  tags: ["narrow", "long-text"],
};

/** Cards agents posted that wait for an answer in their conversation: a team, an app to connect, a skill to install. */
export const CardsWaiting: StoryObj = {
  ...screen(path, {
    state: {
      notifications: [
        ...(
          [
            ["n-team", ADA_ID, "team_proposal", undefined, "Four agents for customer support."],
            ["n-app", ADA_ID, "connect_app", "Notion", "To read the product specs."],
            ["n-skill", ATLAS_ID, "install_skill", "release-notes", "Writes the notes of each release for you."],
          ] as const
        ).map(([id, agentId, action, label, text], i) =>
          notification({
            id,
            kind: "change_request",
            waiting: true,
            actors: [{ type: "agent", id: agentId }],
            source: { channelId: ENG_ID, messageId: "m-1", agentId, action, label },
            latest: { text, ...(label ? {} : { agents: 4 }) },
            createdAt: ago(4 + i),
            updatedAt: ago(4 + i),
          }),
        ),
        ...items(),
      ],
    },
  }),
  tags: ["narrow", "long-text"],
};

export const Waiting: StoryObj = screen(`${path}?filter=waiting`, { state: { notifications: items() } });

const APP = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f00aa";
/** What a Workspace app tells by itself, by the words it chose. */
const told = (id: string, title: string, minutes: number, over: Partial<AppNotification> = {}) =>
  notification({
    id,
    kind: "workspace_app_notice",
    source: { workspaceAppId: APP, label: "Supplier contracts", appHandle: "contracts", appRoute: "/" },
    latest: { title },
    createdAt: ago(minutes),
    updatedAt: ago(minutes),
    ...over,
  });
const EIGHTY = "Quarterly renewal of the packaging supplier waits for your approval since Monday";
const LINE = `${"The price went up and the term got shorter, so the old conditions end this week. ".repeat(2)}Read both before you sign.`;

/** All one app has open, under its one row: what waits first, each done by itself. */
export const FromAnApp: StoryObj = {
  ...screen(`${path}?item=n-app-1&app=${APP}`, {
    state: {
      notifications: [
        told("n-app-1", EIGHTY, 3, { waiting: true, latest: { title: EIGHTY, text: LINE } }),
        told("n-app-2", "Renew", 12, { waiting: true }),
        told("n-app-3", "عقد المورد الجديد جاهز للمراجعة", 20, {
          latest: { title: "عقد المورد الجديد جاهز للمراجعة", text: "取引先ごとの契約更新と価格改定の一覧" },
        }),
        told("n-app-4", "Contractrenewalsandpricechangesforeverysupplierwehavesincethebeginningoftheyear", 60 * 26, {
          readAt: ago(60),
        }),
        told("n-app-5", "", 30, { count: 1234, latest: { more: true, day: ago(0).slice(0, 10) } }),
        ...items(),
      ],
    },
  }),
  tags: ["narrow", "long-text"],
};

/** One by itself, of an app that isn't open to me: its words, and nothing to open. */
export const FromAnAppNotOpenToMe: StoryObj = {
  ...screen(`${path}?item=n-app-1`, {
    state: {
      notifications: [
        told("n-app-1", "Your order left the warehouse", 3, {
          source: { workspaceAppId: APP, label: "Supplier contracts" },
          latest: { title: "Your order left the warehouse", text: LINE },
        }),
        ...items(),
      ],
    },
  }),
  tags: ["narrow"],
};

/** It told somebody more than a day takes: whoever looks after it hears so. */
export const AppToldTooMuch: StoryObj = {
  ...screen(`${path}?item=n-app-1`, {
    state: {
      notifications: [
        told("n-app-1", "", 3, {
          kind: "workspace_app_noisy",
          source: { workspaceAppId: APP, label: "Quarterly supplier contracts and price changes", userId: "u-joao" },
          latest: { names: ["Maximiliana Vasconcellos de Albuquerque"], limit: 200 },
        }),
        ...items(),
      ],
    },
  }),
  tags: ["narrow", "long-text"],
};

/** Limits of apps: one that an app met, for its owner, and the day's computing nearly used up, for who manages them. */
export const AppLimits: StoryObj = {
  ...screen(`${path}?item=n-app-1`, {
    state: {
      notifications: [
        told("n-app-1", "", 3, {
          kind: "workspace_app_limit",
          source: { workspaceAppId: APP, label: "Quarterly supplier contracts and price changes" },
          latest: { reason: "limit_reached.requests_open" },
        }),
        told("n-app-2", "", 8, {
          kind: "workspace_app_computing",
          source: {},
          latest: {
            percent: 80,
            names: ["Quarterly supplier contracts and price changes", "Orders", "Shifts of every shop of the south"],
          },
        }),
        told("n-app-3", "", 60, { kind: "workspace_app_computing", source: {}, latest: { percent: 80, names: [] } }),
        ...items(),
      ],
    },
  }),
  tags: ["narrow", "long-text"],
};

/** Executions of an app that Halted on the same Step wait on one notice, as those do that wait for a computer that is off, and others were cancelled after 30 days. */
export const AppHaltedWork: StoryObj = {
  ...screen(`${path}?item=n-app-1`, {
    state: {
      notifications: [
        told("n-app-1", "", 3, {
          kind: "workspace_app_halted",
          waiting: true,
          source: { workspaceAppId: APP, label: "Supplier contracts" },
          latest: { function: "renew", reason: "step_failed", step: "ask the supplier's portal", halted: 40 },
        }),
        told("n-app-2", "", 8, {
          kind: "workspace_app_halted",
          waiting: true,
          source: { workspaceAppId: APP, label: "Quarterly supplier contracts and price changes" },
          latest: { function: "renew", reason: "another_path", step: "a", halted: 1 },
        }),
        told("n-app-4", "", 12, {
          kind: "workspace_app_halted",
          waiting: true,
          source: { workspaceAppId: APP, label: "Quarterly supplier contracts and price changes" },
          latest: { computer: "The computer of the accounting department of the whole south region", halted: 12_840 },
        }),
        told("n-app-3", "", 60, {
          kind: "workspace_app_halted_over",
          source: { workspaceAppId: APP, label: "Supplier contracts" },
          latest: { function: "renew", halted: 12 },
        }),
        ...items(),
      ],
    },
  }),
  tags: ["narrow", "long-text"],
};

/** Apps built again for a newer App kit: one that couldn't be, with what broke, and one ready to make live. */
export const AppUpdates: StoryObj = {
  ...screen(`${path}?item=n-app-1`, {
    state: {
      openedApps: [
        fakeWorkspaceApp({
          app: { id: APP, handle: "contracts", name: "Quarterly supplier contracts and price changes", draft: false },
          talk: { builder: { id: ATLAS_ID, name: "Atlas", handle: "atlas" } },
        }),
      ],
      notifications: [
        told("n-app-1", "", 3, {
          kind: "workspace_app_update",
          waiting: true,
          source: { workspaceAppId: APP, label: "Quarterly supplier contracts and price changes" },
          latest: {
            statusTo: "failed",
            text: "lib/reports/quarterly-totals-of-every-shop.tsx, line 112: Type '{ columns: Column<Order>[]; dense: true; }' is not assignable to type 'TableProps<Order>'.",
            until: "2027-12-20T12:00:00.000Z",
          },
        }),
        told("n-app-2", "", 8, {
          kind: "workspace_app_update",
          waiting: true,
          source: { workspaceAppId: APP, label: "Orders" },
          latest: { statusTo: "ready", version: 9, until: "2027-12-20T12:00:00.000Z" },
        }),
        ...items(),
      ],
    },
  }),
  tags: ["narrow", "long-text"],
};

export const Empty: StoryObj = screen(path, { state: { notifications: [] } });

/** An approval request open beside the list (`?approval=`): decide, refuse, hold to approve. */
export const ApprovalOpen: StoryObj = screen(`${path}?approval=ap-deploy`, { state: { notifications: items() } });

/** Already decided: the card shows the outcome. */
export const ApprovalDecided: StoryObj = screen(`${path}?approval=ap-old`, { state: { notifications: items() } });

/** Both outcomes of the agent's review, even on a day with no inbox notifications. */
function improvements(state: FakeState): FakeState {
  state.notifications = [];
  state.proposals = state.proposals.map((p) => {
    const applied = p.agentId === ADA_ID;
    return {
      ...p,
      status: applied ? "accepted" : "refused",
      canDecide: false,
      why: applied ? p.why : "Atlas suggested saving the deployment window for the whole team.",
      evidence: applied
        ? p.evidence
        : [{ where: "#eng", what: "This week, deploy Monday through Thursday after 6 PM." }],
      reviewed: true,
      decidedAt: ago(applied ? 55 : 25 * 60),
      decidedByAgent: applied ? { agentId: ADA_ID, name: "Ada" } : { agentId: ATLAS_ID, name: "Atlas" },
      review: applied
        ? "The team has asked for smaller changes several times."
        : "The team only mentioned this schedule once.",
      reviewLocale: "en",
      undoable: applied,
      applicable: !applied,
    };
  });
  return state;
}

export const AgentImprovements: StoryObj = {
  ...screen(`${path}?filter=proposals`, { state: improvements }),
  tags: ["narrow", "mid-width", "long-text"],
};

export const NoImprovements: StoryObj = screen(`${path}?filter=proposals`, { state: { proposals: [] } });

export const ImprovementsFailed: StoryObj = screen(`${path}?filter=proposals`, {
  prepare: (api) => {
    api.proposals.list = async () => {
      throw new Error("offline");
    };
  },
});

/** An old link picks the matching agent's change even when it isn't first, with its action on a narrow screen. */
export const FromOldImprovementsAddress: StoryObj = {
  ...screen(`/org/${ORG_ID}/proposals?agent=${ATLAS_ID}`, { state: improvements }),
  parameters: { layout: "fullscreen", covers: { route: "/org/$orgId/proposals" } },
  tags: ["narrow", "long-text"],
};

/**
 * An agent that always asks, moving two files and a folder to the Drive's trash: the title says what goes, nothing
 * warns it can't be undone (the trash keeps them 30 days), one click approves, and the details name the files.
 */
export const ApprovalDriveTrash: StoryObj = screen(`${path}?approval=ap-trash`, {
  state: (s) => {
    const deploy = s.approvals.find((a) => a.id === "ap-deploy");
    if (!deploy) return s;
    s.approvals.push({
      ...deploy,
      id: "ap-trash",
      agentId: ADA_ID,
      tool: "delete_files",
      scope: "drive:write",
      connector: null,
      connectorAccount: null,
      title: "Move 2 files and the folder Old drafts to the Drive's trash",
      detail: "Q3 draft, Kickoff notes",
      params: {
        artifact_ids: ["0c7d9f4e-1111-4a5b-9c3d-000000000001", "0c7d9f4e-1111-4a5b-9c3d-000000000002"],
        folders: ["Old drafts"],
      },
      why: "João asked to clear out the old drafts.",
    });
    s.notifications = [
      notification({
        id: "n-trash",
        kind: "approval",
        waiting: true,
        actors: [{ type: "agent", id: ADA_ID }],
        source: { approvalId: "ap-trash", channelId: ENG_ID },
        latest: { title: "Move 2 files and the folder Old drafts to the Drive's trash" },
        createdAt: ago(3),
        updatedAt: ago(3),
      }),
      ...items(),
    ];
    return s;
  },
  play: async () => {
    await userEvent.click(await page().findByRole("button", { name: "See details" }, { timeout: 5000 }));
    await expect(await page().findByText("Q3 draft, Kickoff notes", undefined, { timeout: 5000 })).toBeVisible();
  },
});

export const FilterMenuOpen: StoryObj = screen(path, {
  state: { notifications: items() },
  play: async () => {
    const [filter] = await page().findAllByRole("button", { name: "Filter notifications" }, { timeout: 5000 });
    await userEvent.click(filter as HTMLElement);
    await expect(await page().findByRole("menu", {}, { timeout: 5000 })).toBeVisible();
  },
});

/** The old approvals address redirects into the inbox. */
export const FromOldApprovalsAddress: StoryObj = {
  ...screen(`/org/${ORG_ID}/approvals?open=ap-merge`, { state: { notifications: items() } }),
  parameters: { layout: "fullscreen", covers: { route: "/org/$orgId/approvals" } },
};

/** The old address of what waits on me opens the inbox on its Waiting filter. */
export const FromOldWaitingAddress: StoryObj = {
  ...screen(`/org/${ORG_ID}/waiting`, { state: { notifications: items() } }),
  parameters: { layout: "fullscreen", covers: { route: "/org/$orgId/waiting" } },
};
