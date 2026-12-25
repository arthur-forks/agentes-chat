/** A browser an app drives on a connected computer, as people approve it, look after it and read what it did (ADR 0411). */
import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { AuditRow, WorkspaceAppAccess, WorkspaceAppComputer, WorkspaceAppReachPiece } from "../src/index";
import { auditPhrase } from "../src/lib/audit";
import {
  appsOnComputer,
  browserRows,
  computerChoices,
  missingBrowsers,
  visitRows,
  visitsShown,
} from "../src/lib/workspace-app-browsers";
import { appRefusalText } from "../src/lib/workspace-app-page";
import { pieceNotes, pieceTitle, ticksOf } from "../src/lib/workspace-app-reach";
import { usageRows } from "../src/lib/workspace-app-usage";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;
const names = { meId: "u1", person: (id: string) => id, agent: (id: string) => id, role: () => "Sales" };

const piece: WorkspaceAppReachPiece = {
  id: "browser:portal",
  kind: "browser",
  need: "portal",
  label: "File each return",
  sites: ["portal.example.com", "*.example.org"],
};
const computer = (over: Partial<WorkspaceAppComputer> = {}): WorkspaceAppComputer => ({
  id: "m1",
  name: "Office Mac",
  online: true,
  why: null,
  ...over,
});

describe("an app that asks for a browser", () => {
  test("names every site and says it is a full browser", () => {
    expect(pieceTitle(t, piece, names)).toBe(
      "It can open portal.example.com and *.example.org in a browser on a computer",
    );
    expect(pieceNotes(t, piece)).toEqual([
      "For “File each return”",
      "It is a full browser. Only the page's own address is checked.",
    ]);
  });

  test("names only what is new of one it has, and starts ticked only once it has a computer", () => {
    const more = { ...piece, adds: ["new.example.com"], now: "m1" };
    // Of one that asks to show a certificate where it goes already, all of them.
    expect(pieceTitle(t, { ...piece, adds: [], certificates: ["portal"], now: "m1" }, names)).toContain(
      "*.example.org",
    );
    expect(pieceTitle(t, more, names)).toBe("It can open new.example.com in a browser on a computer");
    expect([...ticksOf([piece])]).toEqual([]);
    expect([...ticksOf([more])]).toEqual([piece.id]);
  });

  test("that shows a certificate says whose, and where its key is meanwhile", () => {
    expect(pieceNotes(t, { ...piece, certificates: ["portal", "bank"] }).at(-1)).toBe(
      "It shows the certificate of portal and bank, only at the account's addresses. The key is on that computer while the browser is open, and is removed after.",
    );
  });

  test("offers every computer, and says of one that can't be picked why", () => {
    const all = [
      computer(),
      computer({ id: "m2", online: false }),
      computer({ id: "m3", why: "switched_off", online: false }),
      computer({ id: "m4", why: "old_runner", whyNoCertificate: "old_runner" }),
      computer({ id: "m5", whyNoCertificate: "no_certificates" }),
    ];
    const said = (shows: boolean) => computerChoices(t, all, shows).map(({ held, note }) => [held, note]);
    expect(said(false)).toEqual([
      [false, null],
      [false, "Offline"],
      [true, "The computer's owner lets no app open a browser there."],
      [true, "The computer's app is too old for this. Update it and try again."],
      [false, null],
    ]);
    // A certificate goes to fewer.
    const NOT_SYSTEM = "A certificate may only go to a computer where each app works as its own user (system mode).";
    expect(said(true)).toEqual([...said(false).slice(0, -1), [true, NOT_SYSTEM]]);
  });
});

describe("the browsers an app has", () => {
  const one = {
    need: "portal",
    label: "File each return",
    sites: ["portal.example.com"],
    computer: computer({ why: "switched_off" }),
    approvedAt: "2026-12-01T00:00:00.000Z",
    openedAt: null,
    used: false,
  } satisfies NonNullable<WorkspaceAppAccess["browsers"]>[number];

  test("say where, what for and what is in the way, and are taken back by name", () => {
    const [row] = browserRows(t, "en", { browsers: [one] });
    expect(row).toMatchObject({
      title: "Office Mac",
      lines: [
        "portal.example.com",
        "For “File each return”",
        "The computer's owner lets no app open a browser there.",
        "The live Version doesn't use it",
      ],
    });
    expect(row?.takesBack("Filings")).toMatchObject({
      title: "Take Office Mac away from Filings?",
      change: { browsersOut: ["portal"] },
    });
  });

  test("say whose certificate one shows", () => {
    const [row] = browserRows(t, "en", { browsers: [{ ...one, certificates: ["portal"] }] });
    expect(row?.lines[2]).toStartWith("It shows the certificate of portal,");
  });

  test("are asked for again where the live Version needs one", () => {
    const missing = { need: "portal", label: "File each return", sites: ["portal.example.com"], asked: false };
    expect(missingBrowsers(t, { browsersMissing: [missing] })).toEqual([
      { need: "portal", asked: false, title: "Browser: File each return", change: { browsersAgain: ["portal"] } },
    ]);
  });

  test("say on the computer's page when each app last opened one, and nothing of one that never did", () => {
    const app = { id: "p1", handle: "filings", name: "Filings" };
    const lines = appsOnComputer(t, "en", [
      { app, openedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() },
      { app, openedAt: null },
    ]).map(({ line }) => line);
    expect(lines[0]).toStartWith("Last used ");
    expect(lines[1]).toBeNull();
  });
});

test("a try's commands say what was done to which element, and why one failed", () => {
  const at = "2026-12-01T10:00:00.000Z";
  const visits = [
    { at, ms: 420, verb: "goto", target: null, error: null },
    { at, ms: 10_000, verb: "click", target: "#send", error: "element_not_found" },
    { at, ms: 3, verb: "click", target: null, error: "visit_expired" },
    { at, ms: 3, verb: "text", target: "h1", error: "a_code_of_tomorrow" },
  ];
  expect(visitRows(t, "en", { visits }).map(({ title, failed }) => [title, failed])).toEqual([
    ["goto", null],
    ["click #send", "Something that wasn't on a page"],
    ["click", "The Visit's browser was closed"],
    ["text h1", "Failed"],
  ]);
  // A server of before it could.
  expect(visitRows(t, "en", {})).toEqual([]);
});

test("a long run of commands shows its last ones, in order, until all are asked for", () => {
  const run = Array.from({ length: 40 }, (_, i) => i);
  expect(visitsShown(run, false)).toEqual({ shown: run.slice(30), folds: true });
  expect(visitsShown(run, true).shown).toEqual(run);
  expect(visitsShown([1, 2], false)).toEqual({ shown: [1, 2], folds: false });
});

test("a computer that opens no browser says why, and not that all were taken", () => {
  const said = (reason?: string) => appRefusalText(t, { code: "no_browser", ...(reason ? { reason } : {}) });
  expect(said()).toBe("No browser was free in time.");
  expect(said("switched_off")).toBe("The computer's owner lets no app open a browser there.");
  expect(said("offline")).toBe("The computer is offline");
  expect(said("a_reason_of_tomorrow")).toBe("No browser was free in time.");
});

test("the app's Usage tab counts its browsers and what stopped them", () => {
  const count = { today: 1, total: 2 };
  const { did, stopped } = usageRows(t, "en", {
    computing: [{ day: "2026-12-01", seconds: 0 }],
    counts: [
      { measure: "visits", word: "", ...count },
      { measure: "refusals", word: "no_browser", ...count },
    ],
    bytes: { database: 0, files: 0, source: 0 },
  });
  expect(did.map(({ title }) => title)).toEqual(["Browsers opened"]);
  expect(stopped.map(({ title }) => title)).toEqual(["No browser was free in time"]);
});

test("the audit log says who may open what where, and each browser that opened", () => {
  const said = (action: string, details: object) =>
    auditPhrase(t, { action, details, actor: { type: "person" }, target: {} } as unknown as AuditRow);
  const details = { app: "Filings", kind: "browser", sites: ["portal.example.com"] };
  expect(said("workspace_app.reach_approved", details)).toBe(
    "Let the Workspace app Filings open portal.example.com in a browser",
  );
  expect(said("workspace_app.reach_taken_back", details)).toBe(
    "Stopped letting the Workspace app Filings open portal.example.com in a browser",
  );
  expect(said("workspace_app.visit", { ...details, computer: "Office Mac" })).toBe(
    "Opened a browser on Office Mac for portal.example.com",
  );
});
