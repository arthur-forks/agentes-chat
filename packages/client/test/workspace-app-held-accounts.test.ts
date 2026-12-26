/** An account an app signs in to by itself (ADR 0408 §8), as people read it on the web and the phone. */
import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type {
  AppNotification,
  WorkspaceAppAccount,
  WorkspaceAppAccountOfKey,
  WorkspaceAppReachPiece,
} from "../src/api/types";
import { appToldTitle } from "../src/lib/app-notices";
import { openTarget } from "../src/lib/notifications";
import { accountEnding, accountIs, accountKeyRow, accountRows } from "../src/lib/workspace-app-accounts";
import { needRow } from "../src/lib/workspace-app-activity";
import { type OwnAccount, ownAccountRows, takingLine } from "../src/lib/workspace-app-lending";
import { pieceNotes } from "../src/lib/workspace-app-reach";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;
const NOW = new Date("2027-01-10T12:00:00Z");
const HELD = "This app holds its own sign-in to phones.example.com, and its code can read it.";

const phone = (more: Partial<WorkspaceAppAccount> = {}): WorkspaceAppAccount => ({
  account: "phone",
  state: "connected",
  approved: true,
  used: true,
  hosts: ["phones.example.com"],
  connectedAs: "+55 11 5555 0100",
  connectedBy: { id: "u-1", name: "Ana" },
  connectedAt: NOW.toISOString(),
  why: null,
  said: null,
  mayConnect: true,
  mayDisconnect: true,
  ask: null,
  form: null,
  signIn: null,
  own: null,
  held: { at: "/pair" },
  many: null,
  ...more,
});
const rowOf = (account: WorkspaceAppAccount) =>
  accountRows(
    t,
    {
      accounts: [{ account: "phone", hosts: ["phones.example.com"], approvedAt: NOW.toISOString(), used: true }],
      accountsMissing: [],
    },
    [account],
    "en",
  )[0];

describe("before it is approved", () => {
  const piece = (more: object) =>
    ({
      ...{ id: "p", kind: "account", account: "phone", auth: "held", hosts: ["phones.example.com"] },
      ...{ readable: [], fields: [], held: true, ...more },
    }) as unknown as WorkspaceAppReachPiece;

  test("a person reads that the app's code can read the sign-in, and nothing that says otherwise", () => {
    expect(pieceNotes(t, piece({}))).toEqual([HELD]);
  });

  test("and reads it again as the app comes to hold one it had, or reaches further with it", () => {
    expect(pieceNotes(t, piece({ adds: { hosts: [], readable: [], held: true } }))).toEqual([HELD]);
    const further = piece({
      hosts: ["phones.example.com", "files.example.com"],
      adds: { hosts: ["files.example.com"], readable: [] },
    });
    expect(pieceNotes(t, further)).toEqual([
      "This app holds its own sign-in to phones.example.com and files.example.com, and its code can read it.",
    ]);
  });
});

describe("on the app's manage page", () => {
  test("one says who it is and what the app's code can do with it", () => {
    expect(rowOf(phone())).toMatchObject({ lines: ["Connected as +55 11 5555 0100", HELD], act: "replace" });
  });

  test("many of a kind say how many work and how many don't, and open in a list", () => {
    const row = rowOf(phone({ state: "needs_reconnect", many: { total: 12, broken: 2 }, connectedAs: null }));
    expect(row).toMatchObject({ lines: ["10 connected · 2 need reconnecting", HELD], act: null, lists: true });
    expect(accountIs(t, phone({ state: "needs_reconnect", many: { total: 1, broken: 1 } }))).toBe(
      "1 needs reconnecting",
    );
    // With none yet, the first is signed in to on the app's page like any other.
    const none = rowOf(phone({ state: "not_connected", many: { total: 0, broken: 0 }, connectedAs: null }));
    expect(none).toMatchObject({ act: "connect", lists: false });
  });

  test("one of many is known by who it is, its key beside that, and by why it stopped", () => {
    const one: WorkspaceAppAccountOfKey = {
      ...{ key: "sales", connectedAs: "+55 11 5555 0101", connectedBy: { id: "u-1", name: "Ana" } },
      ...{ connectedAt: NOW.toISOString(), why: null, said: null, mayConnect: true, mayDisconnect: true },
    };
    expect(accountKeyRow(t, one)).toEqual({
      title: "+55 11 5555 0101",
      lines: ["sales · Connected by Ana"],
      reconnects: false,
    });
    const dropped = accountKeyRow(t, { ...one, connectedAs: null, why: "app", said: "Signed out on the phone" });
    expect(dropped).toMatchObject({ title: "sales", reconnects: true });
    expect(dropped.lines[0]).toContain("Signed out on the phone");
  });

  test("before it is disconnected, that the app signs out by itself. Before its approval ends, that it can't", () => {
    expect(accountEnding(t, "Inbox", "disconnect", phone())).toStartWith(
      "Inbox stops using it now and signs out at phones.example.com by itself.",
    );
    expect(accountEnding(t, "Inbox", "takeBack", phone())).toContain("not even to sign out");
  });
});

describe("one of my own", () => {
  const mine = (more: Partial<WorkspaceAppAccount> = {}) =>
    phone({
      ...{ own: { away: true, newHosts: [], takenBackAt: null }, form: { over: "c-1", fields: [] } },
      ...more,
    }) as OwnAccount;
  const rows = (one: OwnAccount) => ownAccountRows(t, "en", [one], NOW)[0];

  test("that the app may hold and I haven't signed in to is connected on its page, and can be taken back", () => {
    const row = rows(mine({ state: "needs_reconnect", why: "unpaired", connectedAs: null }));
    expect(row).toMatchObject({ act: "connect", held: true });
    expect(row?.lines).toEqual([
      "Not connected",
      "You haven't signed in on the app's page yet.",
      "Also when I'm away",
      HELD,
    ]);
  });

  test("before I take it back, that the app signs out", () => {
    expect(takingLine(t, "Inbox", mine())).toContain("signs out at phones.example.com by itself");
  });
});

describe("what a person is told", () => {
  const notice = (more: object) =>
    ({
      ...{ id: "n-1", kind: "workspace_app_account", count: 1, latest: { title: "phone" } },
      source: { workspaceAppId: "a-1", label: "Inbox", appHandle: "inbox", appRoute: "/pair/sales" },
      ...more,
    }) as unknown as AppNotification;

  test("that it needs reconnecting opens the page of the app where that is done", () => {
    expect(openTarget(notice({}))).toMatchObject({ params: { app: "inbox" }, route: "/pair/sales" });
  });

  test("several that dropped are said together", () => {
    expect(appToldTitle(t, notice({ latest: { accounts: 3 } }), null, "en")).toBe(
      "3 accounts of Inbox need reconnecting",
    );
    expect(appToldTitle(t, notice({ latest: { accounts: 1 } }), null, "en")).toBeNull();
  });

  test("that the app's code couldn't take a change opens where it is decided, and so does its row there", () => {
    const halted = notice({
      ...{ kind: "workspace_app_halted", latest: { account: "phone", halted: 2 } },
      source: { workspaceAppId: "a-1", label: "Inbox" },
    });
    expect(appToldTitle(t, halted, null, "en")).toBe("Inbox couldn't handle 2 changes to the account phone");
    expect(openTarget(halted)).toMatchObject({ params: { app: "a-1" }, search: { tab: "activity" } });
    const row = needRow(
      t,
      "en",
      { kind: "account", account: "phone", count: 1, since: "2027-01-10T10:00:00Z", failure: null },
      NOW,
    );
    expect(row).toMatchObject({
      title: "phone",
      why: ["The app couldn't handle 1 change to this account"],
      opens: { changes: "phone" },
    });
  });
});
