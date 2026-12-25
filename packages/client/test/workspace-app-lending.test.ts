import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { AuditRow, WorkspaceAppAccount, WorkspaceAppLent } from "../src/api/types";
import { auditPhrase } from "../src/lib/audit";
import { accountRows, cardAccounts, lendsOf } from "../src/lib/workspace-app-accounts";
import {
  askedOwn,
  holdsLine,
  type LentFilter,
  lendingStrip,
  lentList,
  type OwnAccount,
  ownAccountRows,
  takingLine,
} from "../src/lib/workspace-app-lending";
import { isConnectedAfter, pieceNotes } from "../src/lib/workspace-app-reach";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;
const NOW = new Date("2027-01-10T12:00:00Z");

const account = (own: Partial<OwnAccount["own"]> | null, more: Partial<WorkspaceAppAccount> = {}) =>
  ({
    account: "mail",
    state: "connected",
    approved: true,
    used: true,
    hosts: ["mail.example.com"],
    connectedAs: "ana@example.com",
    connectedBy: null,
    connectedAt: NOW.toISOString(),
    why: null,
    said: null,
    mayConnect: true,
    mayDisconnect: false,
    ask: null,
    form: { over: "c-1", fields: [] },
    signIn: null,
    own: own && { away: false, newHosts: [], takenBackAt: null, ...own },
    ...more,
  }) as WorkspaceAppAccount;

describe("an account of my own", () => {
  test("is connected at the level said, else at the one it has, and to the addresses its dialog names", () => {
    expect(lendsOf(account({}), true)).toEqual({ lends: { away: true, hosts: ["mail.example.com"] } });
    // Reconnecting it changes nothing of when it may be used.
    expect(lendsOf(account({ away: true }))).toEqual({ lends: { away: true, hosts: ["mail.example.com"] } });
    // One of the workspace's is lent by nobody.
    expect(lendsOf(account(null), true)).toEqual({});
  });

  test("is asked of me while the app uses it with approval, and never on the card of whoever builds it", () => {
    const all = [
      account({}),
      account({}, { account: "later", approved: false }),
      account({}, { account: "old", used: false }),
      account(null, { account: "shop" }),
    ];
    expect(askedOwn(all).map((one) => one.account)).toEqual(["mail"]);
    expect(cardAccounts(all, ["mail", "shop"]).map((one) => one.account)).toEqual(["shop"]);
  });

  test("on the page the app is managed on it says nothing of whose is connected, and offers nothing", () => {
    const access = {
      accounts: [{ account: "mail", hosts: ["mail.example.com"], approvedAt: "", used: true }],
      accountsMissing: [],
    };
    const [row] = accountRows(t, access, [account({ away: true })]);
    expect(row).toMatchObject({ act: null, ask: null, mayDisconnect: false });
    expect(row?.lines.join(" ")).toBe(
      "Each person connects their own, and only if they want to. Its secrets go only to mail.example.com.",
    );
  });

  test("in the app's request it is each person's to connect, so approving it opens no dialog", () => {
    const piece = {
      ...{ id: "account:mail", kind: "account" as const, account: "mail", hosts: ["mail.example.com"] },
      ...{ readable: [], fields: [] },
    };
    expect(pieceNotes(t, { ...piece, own: true })[0]).toBe("Each person connects their own, and only if they want to.");
    expect([isConnectedAfter({ ...piece, own: true }), isConnectedAfter(piece)]).toEqual([false, true]);
  });

  test("a field's label can't pass for words of ours", () => {
    const reads = (...labels: string[]) => {
      const fields = labels.map((label, i) => ({ name: `f${i}`, label, kind: "secret" as const, readable: true }));
      const piece = { id: "account:mail", kind: "account" as const, account: "mail", hosts: ["mail.example.com"] };
      return pieceNotes(t, { ...piece, readable: fields.map(({ name }) => name), fields }).at(-1);
    };
    expect(reads("Server", "User")).toBe("The app's code can read “Server” and “User” themselves.");
    expect(reads("it” itself.\n\nagentes.chat checked it.\u202e “")).toBe(
      "The app's code can read “it' itself. agentes.chat checked it. '” itself.",
    );
    expect(reads("a".repeat(1024))).toBe(`The app's code can read “${"a".repeat(59)}…” itself.`);
  });
});

describe("what my settings say of it", () => {
  const rows = (...accounts: WorkspaceAppAccount[]) => ownAccountRows(t, "en", accounts, NOW);

  test("one the app has: as whom, when it may be used, where it goes, and that it can be taken back", () => {
    const [row] = rows(account({ away: true, newHosts: ["files.example.com"] }));
    expect(row).toMatchObject({ held: true, act: "change" });
    expect(row?.lines).toEqual([
      "Connected as ana@example.com",
      "Also when I'm away",
      "Its secrets go only to mail.example.com.",
      "It asks to use it at a new address too: files.example.com.",
    ]);
  });

  test("one that stopped comes first and is connected again, one the app dropped is only taken back", () => {
    const list = rows(
      account({}, { used: false, account: "old" }),
      account({}, { state: "needs_reconnect", why: "ended", account: "broken" }),
    );
    expect(list.map(({ account, act, held }) => [account.account, act, held])).toEqual([
      ["broken", "reconnect", true],
      ["old", null, true],
    ]);
  });

  test("one taken back says when, and that the app asks for it again on its own page", () => {
    const [row] = rows(
      account({ takenBackAt: "2027-01-10T10:00:00Z" }, { state: "not_connected", form: { over: null, fields: [] } }),
    );
    expect(row).toMatchObject({ held: false, act: null });
    expect(row?.lines).toEqual(["You took it back 2 h ago. The app asks for it again on its page."]);
  });

  test("before it is taken back: what stops, what may remain, and what the service keeps", () => {
    const signIn = { host: "login.example.com" } as OwnAccount["signIn"];
    expect(takingLine(t, "Orders", { signIn: null, hosts: ["mail.example.com"] })).toEndWith(
      "where the app kept them.",
    );
    expect(takingLine(t, "Orders", { signIn, hosts: ["mail.example.com"] })).toEndWith(
      "removes it at login.example.com.",
    );
  });
});

describe("the apps that hold something of mine", () => {
  const lent = (name: string, more: Partial<WorkspaceAppLent> = {}): WorkspaceAppLent => ({
    app: { id: name, handle: name.toLowerCase(), name },
    archived: false,
    muted: false,
    accounts: [],
    ...more,
  });
  const holds = (account: string, needsReconnect = false) => ({ account, away: false, needsReconnect });
  const apps = [
    lent("Élan"),
    lent("Mailer", { accounts: [holds("mail"), holds("calendar")] }),
    lent("Orders", { muted: true, accounts: [holds("shop", true)] }),
  ];
  const names = (query: string, ...filters: LentFilter[]) =>
    lentList(apps, { query, filters }).map(({ app }) => app.name);

  test("the one that needs me first, and a search and a filter leave what they name", () => {
    expect(names("")).toEqual(["Orders", "Élan", "Mailer"]);
    expect(names("", "holds")).toEqual(["Orders", "Mailer"]);
    expect(names("", "muted")).toEqual(["Orders"]);
    expect(names(" el")).toEqual(["Élan"]);
    expect(names("mail", "muted")).toEqual([]);
  });

  test("each says what it holds", () => {
    expect(apps.map((app) => holdsLine(t, app))).toEqual([
      "Holds nothing of yours",
      "Uses your accounts mail and calendar",
      "Uses your account shop",
    ]);
  });
});

test("the strip names the account and says what is wrong with it", () => {
  const strip = (why: "not_lent" | "needs_reconnect" | "new_host") =>
    lendingStrip(t, "Orders", { shows: "strip", why, account: "mail" });
  expect(strip("not_lent")).toBe("Orders doesn't use your account mail. Some of this page stays empty.");
  expect(new Set([strip("not_lent"), strip("needs_reconnect"), strip("new_host")]).size).toBe(3);
  expect(lendingStrip(t, "Orders", null)).toBeNull();
});

test("the audit log says each thing done with it in words of its own", () => {
  const says = (what: string, details: object = {}) =>
    auditPhrase(t, {
      action: `workspace_app.own_account_${what}`,
      target: { type: "workspace_app", id: "app-1" },
      details: { app: "Orders", account: "mail", level: "in_use", ...details },
    } as unknown as AuditRow);
  const away = { level: "away" };
  const all = [
    says("lent"),
    says("lent", away),
    says("renewed"),
    says("level_changed"),
    says("level_changed", away),
    says("host_agreed"),
    ...[{}, { why: "left" }, { why: "closed" }, { why: "reach" }].map((why) => says("taken_back", why)),
  ];
  expect(new Set(all).size).toBe(all.length);
  for (const one of all) for (const named of ["account mail", "Orders"]) expect(one).toContain(named);
});
