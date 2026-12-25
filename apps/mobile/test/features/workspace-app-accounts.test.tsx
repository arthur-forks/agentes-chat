import { describe, expect, test } from "bun:test";
import type { AppNotification, WorkspaceAppAccountItem } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import {
  type FakeAppAccess,
  fakeAccountField,
  fakeAccountPiece,
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeAppTools,
  fakeCertificate,
  fakeReachRequest,
  fakeWorkspaceApp,
  READY,
} from "../../../web/test/fakes/workspace-apps";
import { message, openChat } from "../chat";
import { files, given } from "../native";
import {
  ADA_ID,
  actionsOf,
  asked,
  controls,
  type FakeState,
  phone,
  press,
  pressAction,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { ConnectAccountScreen } = await import("../../src/features/workspace-apps/ConnectAccount");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppRequestScreen } = await import("../../src/features/workspace-apps/AppRequest");
const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");
const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");

/* An account a Workspace app uses, connected on the phone's one screen for it (ADR 0408 §7). */

const JOAO = { id: "u-joao", name: "João Lima" };
const withAccess = (access: Partial<FakeAppAccess>, more: Partial<FakeState> = {}) =>
  seedState({ appAccesses: [fakeAppAccess(access)], appTools: [fakeAppTools()], ...more });
const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(2));
const opened = async (state: FakeState, then?: string[]) => {
  await show(<ConnectAccountScreen app="app-orders" account="shop" {...(then ? { then } : {})} />, { state });
  return state;
};

describe("connecting an account on the phone", () => {
  test("says where its secrets go and what the app reads, sends what was typed once, and goes on to the next", async () => {
    const state = await opened(withAccess(fakeAccounts(fakeAppAccount("shop"), fakeAppAccount("bank"))), ["bank"]);
    expect(words()).toContain("Its secrets go only to api.example.com");
    expect(words().match(/The app can read this/g)).toHaveLength(1);
    await type("User", "ana");
    await type("Password", "s3cret-of-ana");
    expect(words()).toContain("2 of 2 filled in");
    await press("Connect");
    expect(sent(state, "connectAccount")).toEqual([
      ["shop", { over: null, fields: { user: { value: "ana" }, password: { value: "s3cret-of-ana" } } }],
    ]);
    expect(words()).toContain("Connected as The shop of Ana");
    await press("Done");
    expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=bank");
  });

  test("a check that fails keeps what was typed, and it can be connected without one", async () => {
    const state = await opened(
      withAccess({
        ...fakeAccounts(fakeAppAccount("shop", { form: { over: null, fields: [fakeAccountField("key")] } })),
        check: () => ({ why: "failed", said: "Wrong key" }),
      }),
    );
    await type("key", "not-this-one");
    await press("Connect");
    expect(words()).toContain("Wrong key");
    await press("Connect without the check");
    expect(sent(state, "connectAccount")[1]).toEqual([
      "shop",
      { over: null, fields: { key: { value: "not-this-one" } }, unchecked: true },
    ]);
  });

  test("a Vault item fills both fields, and one filled in before changes the one that is opened", async () => {
    const item = { id: "vi-1", title: "Shop login", username: "ana", hasSecret: true, personal: false };
    const more = { accountItems: [item as WorkspaceAppAccountItem] };
    const state = await opened(withAccess(fakeAccounts(fakeAppAccount("shop")), more));
    await press("Fill from a Vault item");
    await press(/^Shop login/);
    await press("Connect");
    expect(sent(state, "connectAccount")).toEqual([
      ["shop", { over: null, fields: { user: { item: "vi-1" }, password: { item: "vi-1" } } }],
    ]);
    await opened(state);
    await pressAction(controls().find((name) => name.startsWith("Password")) ?? "", "Change: Password");
    await type("Password", "a-new-one");
    await press("Replace");
    expect(sent(state, "connectAccount")[1]).toEqual([
      "shop",
      { over: expect.any(String), fields: { user: { keep: true }, password: { value: "a-new-one" } } },
    ]);
  });

  test("a certificate goes as its file and the file's password, and one too large is refused before it is read", async () => {
    const company = { label: "Company certificate", kind: "certificate", takes: null } as const;
    const form = { over: null, fields: [fakeAccountField("company", company)] };
    const state = await opened(withAccess(fakeAccounts(fakeAppAccount("shop", { form }))));
    expect(words()).toContain("never gets its key");
    phone.picks = [{ uri: "cache/video.mp4", name: "video.mp4", size: 65 * 1024 }];
    await press("Choose file");
    expect(words()).toContain("This file is too large for a certificate.");
    phone.picks = [{ uri: "cache/company.pfx", name: "company.pfx", size: 3 }];
    files.set("cache/company.pfx", String.fromCharCode(48, 0, 255));
    await press("Choose file");
    expect(words()).toContain("company.pfx");
    await type("File password, if it has one: Company certificate", "s3cret-of-the-file");
    await press("Connect");
    expect(sent(state, "connectAccount")).toEqual([
      ["shop", { over: null, fields: { company: { file: "MAD/", password: "s3cret-of-the-file" } } }],
    ]);
  });

  test("a certificate that is kept says whose it is, who issued it and until when", async () => {
    const kept = { item: null, vault: false, by: null, certificate: fakeCertificate() };
    const fields = [fakeAccountField("company", { kind: "certificate", takes: null, kept })];
    await opened(
      withAccess(fakeAccounts(fakeAppAccount("shop", { state: "connected", form: { over: "c-1", fields } }))),
    );
    for (const line of ["Example Company · 11222333000181", "Issued by Example Authority", "Valid until May 4, 2027"])
      expect(words()).toContain(line);
    await press("About company");
    expect(words()).toContain(`SHA-256: ${kept.certificate.fingerprint}`);
  });

  test("whoever may not connect it asks who may, and is given nothing to fill in", async () => {
    await opened(withAccess(fakeAccounts(fakeAppAccount("shop", { mayConnect: false, form: null, ask: JOAO }))));
    expect(controls()).toContain("Ask João Lima");
    expect(controls()).not.toContain("Connect");
  });
});

describe("where it opens from", () => {
  test("the app's manage page: connected, asked for, disconnected and taken back, each asked first", async () => {
    const connected = fakeAppAccount("bank", { state: "connected", connectedBy: JOAO, mayDisconnect: true });
    const dead = fakeAppAccount("shop", { state: "needs_reconnect", said: "The password expired" });
    const state = withAccess(fakeAccounts(connected, dead));
    await show(<AppManageTabScreen app="app-orders" tab="reach" />, { state });
    const row = (account: string) => controls().find((name) => name.startsWith(account)) ?? "";
    // What needs a person comes first.
    expect(controls().indexOf(row("shop"))).toBeLessThan(controls().indexOf(row("bank")));
    expect(words()).toContain("The app says: The password expired");
    await pressAction(row("shop"), "Reconnect: shop");
    expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=shop");
    expect(actionsOf(row("shop"))).not.toContain("Disconnect");
    await pressAction(row("bank"), "Disconnect");
    expect(sent(state, "disconnectAccount")).toEqual([]);
    await press("Disconnect");
    expect(sent(state, "disconnectAccount")).toEqual([["bank"]]);
    await pressAction(row("shop"), "Take back");
    await press("Take back");
    expect(sent(state, "changeAccess")).toEqual([[{ accountsOut: ["shop"] }]]);
    expect(words()).toContain("The live Version still uses it and is refused.");
  });

  test("its approval: the ones to connect now come after it, one after another", async () => {
    const pieces = ["bank", "shop", "mail"].map((account) => fakeAccountPiece(account));
    const state = withAccess({ request: fakeReachRequest({ pieces }) });
    await show(<AppRequestScreen id="ask-1" />, { state });
    expect(words()).toContain("The app's code can read “User” itself.");
    const row = controls().find((name) => name.includes("the account shop")) ?? "";
    await pressAction(row, "When to connect shop");
    await press("Later");
    await press("Approve 3");
    expect(asked(state, "workspaceApps.decideRequest")).toHaveLength(1);
    expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=bank&then=mail");
  });

  test("the agent's reply, and the notice that one stopped working", async () => {
    const state = withAccess(fakeAccounts(fakeAppAccount("shop"), fakeAppAccount("other")));
    const made = { appId: "app-orders", name: "Orders", state: "live", version: 1, accounts: ["shop"] };
    state.messages = [
      message({
        body: "It is ready.",
        author: { type: "agent", id: ADA_ID },
        agentRunId: "r-app",
        meta: { workspaceApps: [{ ...made, forUserId: state.me?.user.id }] },
      }),
    ];
    await openChat({ state });
    expect(controls()).not.toContain("Connect other");
    await press("Connect shop");
    expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=shop");

    const at = new Date().toISOString();
    const id = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0003";
    const notice = {
      id,
      kind: "workspace_app_account",
      waiting: true,
      count: 1,
      actors: [],
      source: { workspaceAppId: id, label: "Orders" },
      latest: { title: "shop", text: "" },
      readAt: null,
      doneAt: null,
      createdAt: at,
      updatedAt: at,
    } as unknown as AppNotification;
    await show(<ActivityScreen />, { state: withAccess({}, { notifications: [notice] }) });
    await press(/An account of Orders needs reconnecting/);
    expect(phone.opened.at(-1)).toBe(`/app-manage/${id}`);
  });

  test("the app's own page, once the person touched it", async () => {
    await show(<AppScreen app="orders" />, { state: seedState({ openedApps: [fakeWorkspaceApp()] }) });
    const page = document.querySelector<HTMLElement>("[data-web-view]") as HTMLElement;
    const post = async (data: string) => {
      await act(async () => given.get(page)?.onMessage({ nativeEvent: { data } }));
      await settle();
    };
    await post(READY);
    const before = phone.opened.length;
    const ask = JSON.stringify({ agentes: 1, type: "connect", account: "shop" });
    await post(ask);
    expect(phone.opened).toHaveLength(before);
    await act(async () => void fireEvent.touchStart(page));
    await post(ask);
    expect(phone.opened.at(-1)).toBe("/app-account/app-orders?account=shop");
  });
});
