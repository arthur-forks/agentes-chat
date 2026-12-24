import { describe, expect, test } from "bun:test";
import type { Message, WorkspaceAppEntry } from "@agenteschat/client";
import { fakeAppEntry } from "../../../web/test/fakes/workspace-apps";
import { controls, ENG_ID, phone, press, seedState, show, words } from "../render";

const { MessageRow } = await import("../../src/features/chat/MessageRow");

/* What a Workspace app posts in a channel (ADR 0409 §10), on the phone. */

const ORDERS = { workspace: true, id: "app-orders", handle: "orders", name: "Orders" };
const post = (app: object = {}, body = "Three orders wait."): Message => ({
  ...{ id: "m-post", channelId: ENG_ID, threadId: null, author: { type: "app", id: ORDERS.id }, body },
  ...{ mentionedAgentIds: [], agentRunId: null, createdAt: "2026-12-23T12:00:00.000Z" },
  meta: { app: { ...ORDERS, ...app } },
});
const open = (message: Message, mine: WorkspaceAppEntry[] = [fakeAppEntry(ORDERS.id, ORDERS)]) =>
  show(<MessageRow message={message} grouped={false} meId={null} />, {
    state: seedState({ workspaceAppList: { on: true, ask: null, apps: mine } }),
  });

describe("a Workspace app's post, on the phone", () => {
  test("is under the app's name, and opens it and the page it leads to for whoever can use it", async () => {
    await open(post({ link: "/orders?state=late" }));
    expect(words()).toContain("Orders");
    expect(words()).toContain("Three orders wait.");
    await press("Orders");
    await press("Open in Orders");
    await press("App");
    expect(phone.opened).toEqual(["/apps/orders", "/apps/orders?route=%2Forders%3Fstate%3Dlate", "/apps/orders"]);
  });

  test("stays under its name with nothing to open once the app is archived or deleted, and for who can't use it", async () => {
    const ways: [object, WorkspaceAppEntry[]?][] = [[{ archived: true }], [{ handle: null }, []], [{}, []]];
    for (const [app, mine] of ways) {
      await open(post({ link: "/orders", ...app }), mine);
      expect(words()).toContain("Orders");
      for (const name of ["Orders", "App", "Open in Orders"]) expect(controls()).not.toContain(name);
    }
  });
});
