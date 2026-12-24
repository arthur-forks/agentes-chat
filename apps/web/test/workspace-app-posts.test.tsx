import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ChannelEvent, Message, WorkspaceAppEntry } from "@agenteschat/client";
import { act, cleanup, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { fakeAppEntry } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

/* What a Workspace app posts in a channel (ADR 0409 §10), as whoever reads the channel sees it. */

afterEach(() => cleanup());

const ORDERS = { workspace: true, id: "app-orders", handle: "orders", name: "Orders" };
const post = (app: object = {}, over: Partial<Message> = {}): Message => ({
  ...{ id: "m-post", channelId: ENG_ID, threadId: null, author: { type: "app", id: ORDERS.id } },
  ...{ body: "Three orders wait.", mentionedAgentIds: [], agentRunId: null, createdAt: new Date().toISOString() },
  ...{ meta: { app: { ...ORDERS, ...app } }, ...over },
});

async function open(message: Message, mine: WorkspaceAppEntry[] = [fakeAppEntry(ORDERS.id, ORDERS)]) {
  const state = seedState({ workspaceAppList: { on: true, ask: null, apps: mine } });
  state.messages.push(message);
  const { sockets } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
  await settle(8);
  const row = () =>
    screen()
      .getByText(/orders? waits?/)
      .closest(".ac-msg") as HTMLElement;
  const push = async (event: ChannelEvent) => {
    await act(async () => sockets.last()?.push({ type: "event", channelId: ENG_ID, event }));
    await settle(6);
  };
  return { row, push };
}
const links = (row: HTMLElement) =>
  within(row)
    .queryAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);

describe("a Workspace app's post", () => {
  test("is the app's: its mark, its name and the page it leads to, for whoever can use it", async () => {
    const { row } = await open(post({ link: "/orders?state=late" }));
    expect(row().querySelector(".ac-appmark")).toBeTruthy();
    expect(within(row()).getByTitle(/nunca como uma pessoa/).textContent).toBe("App");
    expect(links(row())).toEqual([
      ["Orders", `/org/${ORG_ID}/apps/orders`],
      ["Abrir em Orders", `/org/${ORG_ID}/apps/orders/orders?state=late`],
    ]);
  });

  test("stays under its name with nothing to open once the app is archived or deleted, and for who can't use it", async () => {
    const of = async (app: object, mine?: WorkspaceAppEntry[]) => {
      const { row } = await open(post({ link: "/orders", ...app }), mine);
      expect(row().textContent).toContain("Orders");
      expect(links(row())).toEqual([]);
      const tip = within(row()).getByText("App").title;
      cleanup();
      return tip;
    };
    expect(await of({ archived: true })).toContain("foi arquivado");
    expect(await of({ handle: null }, [])).toContain("Ele foi excluído");
    expect(await of({}, [])).toContain("nunca como uma pessoa");
  });

  test("calls nobody, whoever it names", async () => {
    const { row } = await open(post({}, { body: "@walter @ada @todos three orders wait." }));
    expect(row().className).not.toContain("mentions-me");
    expect(row().querySelector(".mention, .ac-mention")).toBeNull();
  });

  test("changes where it stands as the app edits it, and goes as it is deleted", async () => {
    const first = post();
    const { row, push } = await open(first);
    const message = { ...first, body: "One order waits." };
    await push({ type: "message.created", channelId: ENG_ID, messageId: first.id, changed: true, message });
    expect(row().textContent).toContain("One order waits.");
    expect(screen().queryByText("Three orders wait.")).toBeNull();
    await push({ type: "message.deleted", channelId: ENG_ID, messageId: first.id, threadId: null });
    expect(screen().queryByText("One order waits.")).toBeNull();
  });
});
