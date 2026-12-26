import { describe, expect, test } from "bun:test";
import type { Actor } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import {
  type FakeAppComment,
  type FakeAppTalk,
  fakeAppMessages,
} from "../../../web/test/fakes/workspace-app-conversation";
import { fakeExecution, fakeFailedStep } from "../../../web/test/fakes/workspace-app-executions";
import {
  type FakeWorkspaceApp,
  fakeAppAccess,
  fakeAppTools,
  fakeWorkspaceApp,
  READY,
} from "../../../web/test/fakes/workspace-apps";
import { openChat, say as write } from "../chat";
import { given } from "../native";
import { ADA_ID, asked, controls, type FakeState, phone, press, seedState, settle, show, words } from "../render";
import { notification } from "./fixtures";

const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");
const { AppExecutionScreen } = await import("../../src/features/workspace-apps/AppExecution");
const { notificationHref } = await import("../../src/features/links/logic");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");

/* An app's own conversation on the phone (ADR 0412 §12): the phone's conversation, over the app. */

const APP = { id: "app-orders", name: "Orders" };
const BUILDER = { id: ADA_ID, name: "Ada", handle: "ada" };
const ada: Actor = { type: "agent", id: ADA_ID };
const CHANNEL = `app-conversation-${APP.id}`;
const ROOT = `app-root-${APP.id}`;
const CHAT = `/chat/${CHANNEL}?thread=${ROOT}`;
const TITLE = /^App conversation/;

const page = () => document.querySelector<HTMLElement>("[data-web-view]");
const post = async (data: string) => {
  await act(async () => given.get(page() as HTMLElement)?.onMessage({ nativeEvent: { data } }));
  await settle();
};
const says = (message: object) => post(JSON.stringify({ agentes: 1, ...message }));
const BROKE = { type: "error", kind: "load", message: "rows is undefined", stack: "at Page (page.tsx:12:9)" };

function workspace({
  comments,
  talk = {},
  app = {},
  more = {},
}: {
  comments?: FakeAppComment[];
  talk?: FakeAppTalk;
  app?: Partial<FakeWorkspaceApp>;
  more?: Partial<FakeState>;
}) {
  const orders = fakeWorkspaceApp({ manages: true, ...app, talk: { builder: BUILDER, ...talk } });
  const state = seedState({ openedApps: [orders], ...more });
  if (comments) state.messages.push(...fakeAppMessages(APP, comments));
  return state;
}
async function openApp(its: Parameters<typeof workspace>[0] & { at?: string; talkAt?: string } = {}) {
  const state = workspace(its);
  await show(<AppScreen app="orders" at={its.at} talk={its.talkAt} />, { state });
  if (page()) await post(READY);
  return state;
}
const openTalk = (state: FakeState) => openChat({ state, channelId: CHANNEL, threadId: ROOT });
/** What the messages sent say of the app's page. */
const said = (state: FakeState) => asked(state, "chat.post").map((args) => (args[2] as { appRef?: unknown }).appRef);
const calls = (state: FakeState, method: string) =>
  asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));

describe("an app's own conversation on the phone", () => {
  test("the app's header opens it on the page it was at, and what is written there says so once", async () => {
    const state = await openApp({ at: "/late" });
    await press(TITLE);
    expect(calls(state, "openConversation")).toEqual([[APP.id]]);
    expect(phone.opened.at(-1)).toBe(CHAT);
    await openTalk(state);
    expect(words()).toContain("/late");
    expect(words()).toContain("Version 1");
    await write("Sort these by date");
    await write("And show the total");
    expect(said(state)).toEqual([{ route: "/late", version: 1, test: false }, undefined]);
  });

  test("the page is left out by its ×", async () => {
    const state = await openApp({ comments: [] });
    await press(TITLE);
    await openTalk(state);
    await press("Don't send the page");
    await write("What does it do?");
    expect(said(state)).toEqual([undefined]);
  });

  test("whoever may only use the app finds no way to it, nor does anyone while agentes.chat holds the app", async () => {
    const { viewer } = fakeWorkspaceApp();
    const state = await openApp({ app: { viewer: { ...viewer, level: "use" } } });
    expect(controls().some((name) => TITLE.test(name))).toBe(false);
    expect(calls(state, "openConversation")).toEqual([]);
    await openApp({ app: { page: null, without: "held" } });
    expect(controls().some((name) => TITLE.test(name))).toBe(false);
  });

  test("of an archived app only what was written is there to read", async () => {
    const archived = { page: null, without: "archived" } as const;
    await openApp({ app: archived });
    expect(controls().some((name) => TITLE.test(name))).toBe(false);
    await openApp({ app: archived, comments: [{ id: "m-1", body: "Can it sort?" }], talk: { unread: 1 } });
    await press("App conversation, 1 unread message");
    expect(phone.opened.at(-1)).toBe(CHAT);
    await openTalk(workspace({ app: archived, comments: [{ id: "m-1", body: "Can it sort?" }] }));
    expect(words()).toContain("This app is archived");
    expect(controls().some((name) => /^Message /.test(name))).toBe(false);
  });

  test("says whose it is, who reads it and who answers", async () => {
    const readerIds = ["u-walter", "u-joao"];
    await openTalk(workspace({ comments: [{ id: "m-1", body: "Can it sort?" }], talk: { readerIds } }));
    expect(words()).toContain("Orders");
    expect(words()).toContain("Read by João and by you");
    expect(words()).toContain("Ada, who builds the app");
    expect(words()).toContain("Can it sort?");
  });

  test("a message's line opens the app where it was marked, or the test it is of", async () => {
    const mark = { path: "p-1", number: 3, words: "Total" };
    await openTalk(
      workspace({
        comments: [
          { id: "m-1", body: "In bold", about: { route: "/late", version: 1, mark } },
          { id: "m-2", body: "Wrong here", about: { route: "/pair", version: 8, test: true } },
        ],
      }),
    );
    await press(/^Show Element 3/);
    await press(/^Show \/pair/);
    expect(phone.opened.slice(-2)).toEqual(["/apps/app-orders?route=%2Flate", "/app-tests/app-orders/8?route=%2Fpair"]);
  });

  test("a link to it opens the app, with the conversation over it at the message", async () => {
    const org = "11111111-1111-4111-8111-111111111111";
    const href = (path: string) => appLinkFromUrl(`https://chat.example.com/org/${org}/app-conversation/${path}`, org);
    expect(href("orders")).toEqual({ href: "/apps/orders?talk=open" });
    expect(href("orders?m=m-2")).toEqual({ href: "/apps/orders?talk=m-2" });
    await openApp({ comments: [{ id: "m-2", by: ada, body: "Done" }], talkAt: "m-2" });
    expect(phone.opened).toEqual([`${CHAT}&m=m-2`]);
  });

  test("a notice of it opens it the same way, at its message", () => {
    const source = { channelId: "c1", threadId: "t1", messageId: "m1", workspaceAppId: APP.id, appHandle: "orders" };
    expect(notificationHref(notification({ id: "n", kind: "mention", source }))).toBe("/apps/orders?talk=m1");
  });
});

describe("asking the builder to fix it, on the phone", () => {
  test("a live page that broke: a press asks in the app's conversation, and opens it at the message", async () => {
    const state = await openApp({ at: "/late" });
    await says(BROKE);
    expect(words()).toContain("rows is undefined");
    await press("Ask Ada to fix it");
    expect(calls(state, "askToFix")).toEqual([[APP.id, { page: { route: "/late", version: 1, test: false } }]]);
    const message = state.messages.at(-1);
    expect(phone.opened.at(-1)).toBe(`${CHAT}&m=${message?.id}`);
    // The app's own words stand apart from the person's.
    await openTalk(state);
    expect(words()).toContain("The page failed. Please find out why and fix it.");
    expect(words()).toContain("What the app failed with");
  });

  test("with no agent that builds it, a page that broke only opens again", async () => {
    await openApp({ talk: { builder: null } });
    await says(BROKE);
    expect(controls()).toContain("Try again");
    expect(controls().some((name) => /to fix it$/.test(name))).toBe(false);
  });

  test("a Halted execution asks with itself, and one that runs offers nothing", async () => {
    const steps = [fakeFailedStep("charge", "The card was refused")];
    const of = (state: "halted" | "running") =>
      workspace({
        more: {
          appTools: [fakeAppTools()],
          appAccesses: [fakeAppAccess()],
          appActivity: { executions: [fakeExecution("1", { state, steps })] },
        },
      });
    await show(<AppExecutionScreen app="orders" id="1" />, { state: of("running") });
    expect(controls()).not.toContain("Ask Ada to fix it");
    const halted = of("halted");
    await show(<AppExecutionScreen app="orders" id="1" />, { state: halted });
    await press("Ask Ada to fix it");
    expect(calls(halted, "askToFix")).toEqual([[APP.id, { execution: "1" }]]);
    expect(phone.opened.at(-1)).toStartWith(`${CHAT}&m=`);
  });
});
