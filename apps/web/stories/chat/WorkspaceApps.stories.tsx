import type { ApiClient, ArtifactRef, Message } from "@agenteschat/client";
import type { ChatStyle } from "@agenteschat/client/lib/chat-look";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { waitFor } from "storybook/test";
import { ENG_ID, type FakeState, seedDm, withChatPrefs } from "../../test/fake-api";
import { fakeHandOff } from "../../test/fakes/workspace-app-hand-offs";
import {
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeAppEntry,
  fakeReachRequest,
} from "../../test/fakes/workspace-apps";
import { ADA_ID, NOW, ORG_ID, screen } from "../app";
import { said } from "./said";

const meta = {
  title: "Web/Chat/Workspace apps",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/dm/agent/$agentId",
      files: [
        "components/WorkspaceAppCards.tsx",
        "components/workspace-app/PostedApp.tsx",
        "components/workspace-app/hand-offs/HandOffCard.tsx",
      ],
    },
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
  {
    asked: "Then one for the whole team's shifts.",
    body: "The workspace has all the apps it may have.",
    cards: [{ appId: null, name: "Shifts", state: "refused", code: "workspace_app.apps_limit", max: 10, count: 10 }],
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

/* What an app posts in a channel by itself (ADR 0409 §10). */

const JOAO = { type: "person", id: "u-joao" } as const;
type Posting = { id: string; name: string; handle?: string; archived?: true; link?: string };
const ORDERS: Posting = { id: "app-orders", name: "Orders", handle: "orders" };
const DAILY: Posting = { id: "app-daily", name: "Daily summary", handle: "daily" };
const PDF = { version: 1, contentType: "application/pdf" };

const posted = (id: string, app: Posting, body: string, minutes: number, meta = {}, threadId: string | null = null) =>
  said(id, { type: "app", id: app.id }, body, minutes, {
    threadId,
    meta: { app: { ...app, workspace: true }, ...meta },
  });
/** Puts a message's files among the channel's, under the ids they got there. */
const withFiles = async (api: ApiClient, message: Message): Promise<Message> => {
  const refs = (message.meta?.artifacts ?? []) as ArtifactRef[];
  if (refs.length === 0) return message;
  const kept = refs.map(async (ref) => {
    const file = new File([new Uint8Array(1200)], ref.name ?? "", { type: ref.contentType });
    return { ...ref, id: (await api.artifacts.upload(ORG_ID, file, { channelId: ENG_ID })).id };
  });
  return { ...message, meta: { ...message.meta, artifacts: await Promise.all(kept) } };
};
const channel = (style: ChatStyle, messages: Message[], thread?: string): StoryObj => {
  let seeded: FakeState;
  return screen(`/org/${ORG_ID}/c/${ENG_ID}${thread ? `?thread=${thread}` : ""}`, {
    state: (s) => {
      seeded = withChatPrefs(s, { channelStyle: style });
      seeded.messages = s.messages.filter((m) => m.channelId !== ENG_ID);
      seeded.approvals = [];
      const apps = [ORDERS, DAILY].map(({ id, name, handle = "" }) => fakeAppEntry(id, { id, name, handle }));
      seeded.workspaceAppList = { on: true, ask: null, apps };
      return seeded;
    },
    prepare: async (api) => {
      seeded.messages.push(...(await Promise.all(messages.map((message) => withFiles(api, message)))));
    },
    play: async () => {
      await waitFor(
        () => {
          if (!document.querySelector(".ac-msg .ac-appmark")) throw new Error("the app's post isn't in yet");
        },
        { timeout: 5000 },
      );
    },
  });
};

const POSTS = [
  said("before", JOAO, "Did the returns of this week come in?", 40),
  posted(
    "returns",
    { ...ORDERS, link: "/returns?state=waiting" },
    "**14 returns wait for a label.** The oldest came on Monday.\n\n- 9 from the shop of Porto Alegre\n- 5 from the site",
    30,
    {
      artifacts: [
        { ...PDF, id: "f-1", title: "Returns.pdf", name: "Returns.pdf", size: 120_000 },
        { ...PDF, id: "f-2", title: "Labels.pdf", name: "Labels.pdf", size: 2_400_000 },
      ],
    },
  ),
  said("answer", JOAO, "The one of MUG-01 is mine.", 25, { threadId: "returns" }),
  posted("done", ORDERS, "Noted: MUG-01 is with João.", 24, {}, "returns"),
  posted("short", DAILY, "Nothing late today. @walter can rest.", 12),
  posted("old", { ...DAILY, archived: true }, "The summary of last month is ready.", 8),
  posted("gone", { id: "app-gone", name: "Stock count" }, "3 shelves were counted.", 6),
  { ...posted("empty", ORDERS, "Message deleted", 4, { bodyCode: "post_deleted" }), deleted: true as const },
  said("under", JOAO, "I kept the numbers.", 3, { threadId: "empty" }),
];
/** By its mark, its name and the "App" tag: with files and a page to open, archived, deleted, and one it took back. */
export const Posts: StoryObj = { ...channel("bubbles", POSTS), tags: ["mid-width"] };
export const PostsInComfortable: StoryObj = channel("comfortable", POSTS);
export const PostsInCompact: StoryObj = channel("compact", POSTS);
/** What a person answers under one, and what it answers back. */
export const PostsThread: StoryObj = channel("bubbles", POSTS, "returns");

const LONG_APP = "Quarterly warehouse reconciliation and supplier returns overview of the whole south region";
const UNBROKEN = "Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen";
const LONG_FILE = `${"reconciliation-of-the-supplier-statement-".repeat(5)}final.pdf`;
/** Names and words with no end, files with long names, and a deleted app's. */
export const PostsWorstCase: StoryObj = channel("bubbles", [
  posted(
    "long",
    { ...ORDERS, name: LONG_APP, link: "/returns" },
    `https://shop.example.com/${"returns/waiting/".repeat(16)} ${UNBROKEN.repeat(3)}\n\n| Shop | Waiting | Late | Refused | Sent back | Lost |\n| --- | --- | --- | --- | --- | --- |\n| Porto Alegre | 1,284,902 | 14 | 3 | 0 | 0 |`,
    20,
    {
      artifacts: Array.from({ length: 10 }, (_, n) => ({
        ...{ ...PDF, id: `long-${n}`, size: 268_435_456 },
        ...{ title: n ? `${n}.pdf` : LONG_FILE, name: n ? `${n}.pdf` : LONG_FILE },
      })),
    },
  ),
  posted("unbroken", { ...DAILY, name: UNBROKEN, link: "/" }, "ok", 12),
  posted("gone-long", { id: "app-gone", name: LONG_APP }, "注文が三件待っています。", 6),
  posted("one", { id: "app-q", name: "Q", handle: "q" }, "👍", 2),
]);

/** Pages of an app's browser that wait for somebody of the channel (ADR 0411 §10), and how some of them ended. */
const handed = (id: string, app: Posting, minutes: number, over: Parameters<typeof fakeHandOff>[0] = {}) => {
  const at = (ago: number) => new Date(NOW.getTime() - ago * 60_000).toISOString();
  const its = { id: app.id, handle: app.handle ?? "", name: app.name, ownerUserId: null };
  const handOff = fakeHandOff({ id, app: its, createdAt: at(minutes), dueAt: at(minutes - 20 * 60), ...over });
  return posted(id, app, handOff.doing, minutes, { handOff });
};
const HANDED = [
  handed("h-done", ORDERS, 50, {
    ...{ state: "done", controller: { id: "u-ana", name: "Ana Souza" } },
    ...{ takenAt: NOW.toISOString(), endedAt: NOW.toISOString() },
  }),
  handed("h-missed", DAILY, 40, { state: "out_of_time", endedAt: NOW.toISOString() }),
  handed("h-held", ORDERS, 30, {
    ...{ state: "held", takenAt: NOW.toISOString() },
    controller: { id: "u-long", name: "Bartholomew Featherstonehaugh-Cholmondeley de Vasconcelos e Silva" },
  }),
  handed("h-long", { ...DAILY, name: "Quarterly warehouse reconciliation and supplier returns overview" }, 20, {
    doing:
      "Type the code that the bank sent by text message to whoever signs for the company, then press Continue once and wait for the list of statements at https://bank-of-the-south-region.accounting.example.com/statements/2026",
    computer: "The old laptop in the stock room of the shop of Porto Alegre",
  }),
  handed("h-waits", ORDERS, 10),
];
export const NeedsAPerson = channel("compact", HANDED);
export const NeedsAPersonBubbles = channel("bubbles", HANDED);
