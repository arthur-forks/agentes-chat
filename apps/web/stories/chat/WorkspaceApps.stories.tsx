import type { ChatStyle } from "@agenteschat/client/lib/chat-look";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { waitFor } from "storybook/test";
import { type FakeState, seedDm, withChatPrefs } from "../../test/fake-api";
import { fakeAccounts, fakeAppAccess, fakeAppAccount, fakeReachRequest } from "../../test/fakes/workspace-apps";
import { ADA_ID, ORG_ID, screen } from "../app";
import { said } from "./said";

const meta = {
  title: "Web/Chat/Workspace apps",
  tags: ["long-text"],
  parameters: {
    covers: { route: "/org/$orgId/dm/agent/$agentId", files: ["components/WorkspaceAppCards.tsx"] },
  },
} satisfies Meta;
export default meta;

const ada = { type: "agent", id: ADA_ID } as const;

type Reply = { asked: string; body: string; cards: Record<string, unknown>[] };

/** One conversation with Ada: what I ask for, and her replies with their apps' cards. */
const talk =
  (style: ChatStyle, replies: Reply[]) =>
  (s: FakeState): FakeState => {
    const dm = seedDm(s, ada, { ago: 40, body: "Hi Ada" });
    const me = s.me?.user.id ?? "";
    replies.forEach(({ asked, body, cards }, i) => {
      const run = { agentRunId: `r-app-${i}`, meta: { workspaceApps: cards.map((c) => ({ forUserId: me, ...c })) } };
      s.messages.push(
        said(`ask-${i}`, { type: "person", id: me }, asked, 30 - i * 5, {}, dm),
        said(`app-${i}`, ada, body, 29 - i * 5, run, dm),
      );
    });
    return withChatPrefs(s, { dmStyle: style, channelStyle: style });
  };

const arrived = (cards: number) => async () => {
  await waitFor(
    () => {
      if (document.querySelectorAll(".wa-card").length < cards) throw new Error("the apps' cards aren't in yet");
    },
    { timeout: 5000 },
  );
};
const story = (style: ChatStyle, replies: Reply[]) =>
  screen(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, {
    state: talk(style, replies),
    play: arrived(replies.flatMap(({ cards }) => cards).length),
  });

const orders = { appId: "app-orders", name: "Orders" };
const EVERY_END: Reply[] = [
  {
    asked: "Can you make an app for our orders?",
    body: "Done. It adds up an order's total. It can't keep orders yet.",
    cards: [{ ...orders, state: "live", version: 1, page: true }],
  },
  {
    asked: "Add a discount to it.",
    body: "The discount doesn't build yet: a type in the total is wrong. I'll mend it next.",
    cards: [{ ...orders, state: "failed", version: 1 }],
  },
  {
    asked: "Let it read our supplier's prices too.",
    body: "It is written. It asks to reach the supplier's site, so it waits.",
    cards: [{ ...orders, state: "waiting", version: 2 }],
  },
  {
    asked: "And a new one for the holidays.",
    body: "You are at the most Drafts one person can have.",
    cards: [{ appId: null, name: "Holidays", state: "refused", code: "workspace_app.drafts_limit", max: 5 }],
  },
];

/** How an app's last try ended, each under its reply: live and ready to open, didn't build, not live yet, and no app made. */
export const EveryEnd: StoryObj = story("bubbles", EVERY_END);

/** Others use the app: a Version ready to be made live, one kept to be tried, and one whose data didn't let it through. */
export const Versions: StoryObj = story("bubbles", [
  {
    asked: "Let us cancel an order.",
    body: "It is built.",
    cards: [{ ...orders, state: "ready", version: 8, shared: true }],
  },
  {
    asked: "Build it another way too, only to try.",
    body: "It is built, and nobody uses it yet.",
    cards: [{ ...orders, state: "held", version: 9, shared: true }],
  },
  {
    asked: "Make the first one live.",
    body: "The database was busy.",
    cards: [{ ...orders, state: "failed", code: "workspace_app.data_later", version: 7, kept: 8, shared: true }],
  },
]);

/** One with only tools has no page to open: its manage page is where its tools are, for whoever looks after it. */
export const OnlyTools: StoryObj = story("bubbles", [
  {
    asked: "Can you use our helpdesk?",
    body: "I made a connector for it. It finds, reads and answers tickets.",
    cards: [{ appId: "app-help", name: "Helpdesk", state: "live", version: 1 }],
  },
]);

/** The same without bubbles. */
export const InComfortable: StoryObj = story("comfortable", EVERY_END);

/** In Compacto, in the tight rhythm. */
export const InCompact: StoryObj = story("compact", EVERY_END);

/** It is ready and asks to be opened to others: what it asks stands under it, for its owner and whoever manages apps. */
export const WithItsRequest: StoryObj = screen(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, {
  state: (s) =>
    talk("bubbles", [
      {
        asked: "Share it with everyone.",
        body: "I prepared the request.",
        cards: [{ ...orders, state: "live", version: 6, page: true, requestId: "ask-1" }],
      },
    ])({ ...s, appAccesses: [fakeAppAccess({ request: fakeReachRequest({ decides: false }) })] }),
  play: async () => {
    await waitFor(() => {
      if (!document.querySelector(".wa-reach")) throw new Error("The request isn't drawn yet");
    });
  },
});

const LONG_ACCOUNT = "accounts_payable.reconciliation_with_the_bank_of_the_south_region";
const ANA = { id: "u-ana", name: "Maria Fernanda Albuquerque de Vasconcelos e Silva" };
/** It uses accounts nobody had connected: each as it stands now, to be connected here or asked of who may. */
export const ItsAccounts: StoryObj = screen(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, {
  state: (s) =>
    talk("bubbles", [
      {
        asked: "Read the orders of our shop.",
        body: "It is built. It needs your sign-in at the shop.",
        cards: [{ ...orders, state: "live", version: 1, page: true, accounts: ["shop", "bank", "mail", LONG_ACCOUNT] }],
      },
    ])({
      ...s,
      appAccesses: [
        fakeAppAccess(
          fakeAccounts(
            fakeAppAccount("shop"),
            fakeAppAccount("bank", { state: "connected", connectedAs: "Acme, main account" }),
            fakeAppAccount("mail", { state: "needs_reconnect", why: "app" }),
            fakeAppAccount(LONG_ACCOUNT, { mayConnect: false, form: null, ask: ANA }),
          ),
        ),
      ],
    }),
  play: async () => {
    await waitFor(() => {
      if (!document.querySelector(".wa-card__accounts")) throw new Error("The accounts aren't drawn yet");
    });
  },
});

/** Several apps in one reply, with someone else's among them, long names and a name with no space in it. */
export const WorstCase: StoryObj = story("bubbles", [
  {
    asked: "Bring all of our apps up to date.",
    body: "I went through them.",
    cards: [
      {
        appId: "app-a",
        name: "Quarterly warehouse reconciliation and supplier returns overview",
        state: "live",
        version: 1284,
        forUserId: "u-joao",
      },
      {
        appId: "app-b",
        name: "Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen",
        state: "live",
        version: 3,
        page: true,
      },
      { appId: "app-c", name: "Q", state: "failed", limit: "packed_bytes", version: 12 },
      { appId: "app-d", name: "注文の管理", state: "failed", code: "workspace_app.no_memory" },
    ],
  },
]);
