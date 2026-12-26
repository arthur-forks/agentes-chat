import { APP_PAGE_FRAME } from "@agenteschat/client/lib/page-text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { type FakeAppComment, type FakeAppTalk, fakeAppMessages } from "../../test/fakes/workspace-app-conversation";
import { fakeExecution, fakeFailedStep } from "../../test/fakes/workspace-app-executions";
import { type FakeWorkspaceApp, fakeAppAccess, fakeAppTools, fakeWorkspaceApp } from "../../test/fakes/workspace-apps";
import { ATLAS_ID, NOW, ORG_ID, screen, storyI18n } from "../app";

/* An app's own conversation, beside its page (ADR 0412 §12): asking for a change, and the comments on its elements. */
const meta = {
  title: "Web/Work/App conversation",
  tags: ["long-text", "mid-width"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-conversation/$app",
      files: [
        "components/workspace-app/conversation/useAppBeside.tsx",
        "components/workspace-app/conversation/AppPins.tsx",
        "components/workspace-app/conversation/AppRefBits.tsx",
        "components/workspace-app/conversation/AskBuilder.tsx",
        "components/workspace-app/conversation/BrokenPage.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const APP = { id: "app-orders", handle: "orders", name: "Orders", draft: false };
const LONG_APP = { ...APP, name: "Orders and invoices of the shops of the whole south region" };
const BUILDER = { id: ATLAS_ID, name: "Atlas", handle: "atlas" };
/** The server's frame, which the catalog has no server to ask for. */
const frame = URL.createObjectURL(new Blob([APP_PAGE_FRAME], { type: "text/html" }));
/** A page of orders, which says where its elements are as the kit does: once it is asked, and as it moves. */
const PAGE = `document.body.innerHTML = '<div style="padding:16px;font:14px/20px sans-serif"><h2 id="title" style="margin:0 0 12px">Orders</h2><p id="ana">o-1 · Maria · 3 items</p><p id="bruno">o-2 · Bruno · 1 item</p><p id="total" style="margin-top:32px;font-weight:600">Total: 4 items</p></div>';
let track = [];
let on = false;
const say = () => {
  const places = {};
  for (const path of track) {
    const at = document.getElementById(path)?.getBoundingClientRect();
    if (at) places[path] = [at.left, at.top, at.width, at.height];
  }
  const { left, top, width, height } = document.getElementById("ana").getBoundingClientRect();
  parent.postMessage(JSON.stringify({ agentes: 1, type: "rects", places, over: on ? [left, top, width, height] : null }), "*");
};
addEventListener("message", ({ data }) => {
  const said = typeof data === "string" ? JSON.parse(data) : {};
  if (said.type !== "mark" || !said.track) return;
  track = said.track;
  on = said.on === true;
  say();
});
addEventListener("resize", say);`;

const walter = { type: "person", id: "u-walter" } as const;
const atlas = { type: "agent", id: ATLAS_ID } as const;
const mark = (path: string, number: number, words: string): FakeAppComment["about"] => ({
  route: "/",
  version: 1,
  mark: { path, number, words },
});
const TALK: FakeAppComment[] = [
  { id: "m-1", by: walter, body: "Show the date beside the customer's name.", about: mark("ana", 1, "o-1 · Maria") },
  { id: "m-2", by: atlas, body: "Done. Version 2 is ready for you to look at." },
  {
    ...{ id: "m-3", by: walter, body: "The total is not in bold.", about: mark("total", 2, "Total: 4 items") },
    resolved: { by: atlas, at: NOW.toISOString() },
  },
  { id: "m-4", body: "Can it say how many orders there are?", about: { route: "/", version: 1 } },
  { id: "m-5", body: "And the phone number.", about: mark("ana", 3, "o-1 · Maria") },
  { id: "m-6", body: "This button is gone now.", about: mark("export", 4, "Export") },
];

type Its = { comments?: FakeAppComment[]; talk?: FakeAppTalk; app?: Partial<FakeWorkspaceApp> };
function opened({ comments, talk, app = {} }: Its) {
  const { page, ...rest } = fakeWorkspaceApp({ app: APP, manages: true, ...app });
  const orders = {
    ...rest,
    page: page && { ...page, script: PAGE, ...app.page, kit: { ...page.kit, frame } },
    talk: { builder: BUILDER, readerIds: ["u-walter", "u-joao"], ...talk },
  };
  return {
    state: (s: FakeState): FakeState => ({
      ...s,
      openedApps: [orders],
      messages: comments ? [...s.messages, ...fakeAppMessages(rest.app, comments)] : s.messages,
    }),
  };
}
const PAGE_AT = `/org/${ORG_ID}/apps/orders`;
const TALK_AT = `/org/${ORG_ID}/app-conversation/orders`;

/** By what draws it, never by its words: each of these is pictured in German too. */
const found = async (selector: string): Promise<HTMLElement> =>
  waitFor(
    () => {
      const one = document.querySelector<HTMLElement>(selector);
      if (!one) throw new Error(`Nothing matches ${selector}`);
      return one;
    },
    { timeout: 5000 },
  );
const drawn = () => found(".app-page__frame[data-ready]");
type Context = Parameters<NonNullable<StoryObj["play"]>>[0];
const press = async (context: Context, key: string) => {
  const name = storyI18n(context).t(key as never) as string;
  await userEvent.click(await within(document.body).findByRole("button", { name }, { timeout: 5000 }));
};
/** The page says `message` until what it brings is drawn, as if the person had pressed there. */
const says = async (message: object, brings: string) => {
  Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
  await waitFor(
    () => {
      if (document.querySelector(brings)) return;
      const at = document.querySelector<HTMLIFrameElement>(".app-page__frame > iframe");
      at?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      const data = JSON.stringify({ agentes: 1, ...message });
      if (at?.contentWindow) window.dispatchEvent(new MessageEvent("message", { data, source: at.contentWindow }));
      throw new Error(`Nothing matches ${brings}`);
    },
    { timeout: 10_000, interval: 500 },
  );
  Reflect.deleteProperty(navigator, "userActivation");
};

/** Closed: the app's header counts it, with what is new in it. */
export const Closed: StoryObj = screen(PAGE_AT, {
  ...opened({ comments: TALK, talk: { unread: 2, mentions: 1 } }),
  play: drawn as never,
});
/** Beside the page, whose comments stand on their elements. Over it where there is no room. */
export const Open: StoryObj = screen(TALK_AT, {
  ...opened({ comments: TALK }),
  play: async () => {
    await found(".lf-about");
  },
});
/** Nobody wrote anything there yet, and no agent builds the app now. */
export const NobodyYet: StoryObj = screen(TALK_AT, {
  ...opened({ comments: [], talk: { builder: null, readerIds: ["u-walter"] } }),
  play: async () => {
    await found(".lf-origin");
  },
});
/** Of an archived app: what was said is there to read, with a line in place of the field. */
export const Archived: StoryObj = screen(TALK_AT, {
  ...opened({ comments: TALK, app: { page: null, without: "archived" } }),
  play: async () => {
    await found(".channel__readonly");
  },
});
/** "Ask for a change": the page and its Version over the field. */
export const Asking: StoryObj = screen(`${PAGE_AT}/late?by=date`, {
  ...opened({ comments: TALK }),
  play: async (context) => {
    await drawn();
    await press(context, "workspaceApps.talk.ask");
    await found(".app-asked li");
  },
});
/** A press on the page marks one of its elements. */
export const Marking: StoryObj = screen(PAGE_AT, {
  ...opened({ comments: TALK }),
  play: async (context) => {
    await drawn();
    await press(context, "workspaceApps.talk.ask");
    await press(context, "workspaceApps.talk.mark");
    await found(".mf-area--hover");
  },
});
/** The element goes with the message, and its pin stands on it already. */
export const Marked: StoryObj = screen(PAGE_AT, {
  ...opened({ comments: TALK }),
  play: async (context) => {
    await drawn();
    await press(context, "workspaceApps.talk.ask");
    await press(context, "workspaceApps.talk.mark");
    await says({ type: "marked", path: "bruno", words: "o-2 · Bruno · 1 item" }, ".app-asked li + li + li");
  },
});

const WORDS = "Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen und vierteljährliche Lagerabstimmung";
/** Forty comments on one element, an element that says a lot on a page with a long address, and many readers. */
export const Worst: StoryObj = screen(`${PAGE_AT}/shops/porto-alegre/orders?from=2026-01-01&until=2026-12-31`, {
  ...opened({
    app: { app: LONG_APP },
    comments: Array.from({ length: 40 }, (_, i) => ({
      id: `m-${i}`,
      by: i % 2 ? atlas : walter,
      body: i % 2 ? "Done." : `Again, please: ${WORDS}`,
      about: {
        ...{ route: "/shops/porto-alegre/orders?from=2026-01-01&until=2026-12-31", version: 128 },
        mark: { path: "title", number: i + 1, words: WORDS.repeat(2).slice(0, 200) },
      },
    })),
    talk: { mentions: 120, unread: 140, readerIds: ["u-walter", "u-joao", "u-marina", "u-ana"] },
  }),
  play: async (context) => {
    await drawn();
    await press(context, "workspaceApps.talk.ask");
    await found(".app-asked li");
  },
});

const ERROR = [
  "TypeError: Cannot read properties of undefined (reading 'toLocaleDateString') of the order 8f14e45fceea167a5a36dedd4bea2543c9f0f895",
  ...["OrderRow (page.tsx:112:27)", "Orders (page.tsx:64:9)", "Page (page.tsx:12:5)"].map((one) => `    at ${one}`),
].join("\n");
const ASKED: FakeAppComment = {
  id: "m-9",
  by: walter,
  body: "The page of Version 1 fails. Please find out why and fix it.",
  about: { route: "/", version: 1 },
  meta: { appFix: { errors: [{ text: ERROR }] } },
};
const BROKE = { type: "error", kind: "load", message: ERROR };
/** The page broke, and the agent that builds the app is a press away. */
export const Broke: StoryObj = screen(PAGE_AT, {
  ...opened({}),
  play: async () => {
    await drawn();
    await says(BROKE, ".app-act__text");
  },
});
const HALTED = fakeExecution("1", {
  state: "halted",
  steps: [fakeFailedStep("charge", "The card was refused")],
});
const failed = opened({});
/** A Halted execution, with the same press. */
export const Halted: StoryObj = screen(`/org/${ORG_ID}/app-manage/orders/executions/1`, {
  state: (s: FakeState): FakeState => ({
    ...failed.state(s),
    appTools: [fakeAppTools()],
    appAccesses: [fakeAppAccess()],
    appActivity: { executions: [HALTED] },
  }),
  play: async () => {
    await found(".ac-notice .ac-btn");
  },
});
/** What that press posted: the app's own words apart from the person's. */
export const AskedToFix: StoryObj = screen(TALK_AT, {
  ...opened({ comments: [...TALK.slice(0, 2), ASKED] }),
  play: async () => {
    await found(".app-fix");
  },
});
