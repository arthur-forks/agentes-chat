import { describe, expect, test } from "bun:test";
import type { ErrorCode } from "@agenteschat/app-kit-runtime/wire";
import { en } from "@agenteschat/i18n";
import { loadStrings } from "@agenteschat/i18n/load";
import { LOCALES, localeInfo } from "@agenteschat/i18n/locale";
import i18next from "i18next";
import { ApiError } from "../src/api/http";
import type { WorkspaceAppPage } from "../src/api/types";
import { appAddress, appRoute } from "../src/lib/workspace-app-address";
import {
  appPageDocument,
  appPageParts,
  appPageStart,
  appRefusalText,
  appWithoutPage,
} from "../src/lib/workspace-app-page";

const OPENED: WorkspaceAppPage & { page: NonNullable<WorkspaceAppPage["page"]> } = {
  app: { id: "a1", handle: "orders", name: "Orders", draft: true },
  viewer: { id: "u1", name: "Ana </script><script>alert(1)</script>", level: "edit" },
  manages: false,
  asks: false,
  standing: { state: "live", reasons: [], resumable: false, by: null },
  owner: null,
  seen: "",
  page: {
    version: 3,
    language: "pt-BR",
    reads: ["list"],
    script: "PAGE",
    kit: { major: 1, frame: "", scripts: [], styles: [] },
  },
  without: null,
};
const start = appPageStart(OPENED, {
  language: "en",
  route: "/orders/12",
  look: { theme: "dark", accent: null },
  inset: 0,
  text: {},
});

describe("the page's document", () => {
  const html = appPageDocument(
    appPageParts({ script: "PAGE</script>" }, { scripts: ["KIT"], styles: ["STYLE"] }, start),
  );

  test("holds the policy before anything of the app's, and the kit before the page", () => {
    const order = ["Content-Security-Policy", "STYLE", "KIT", "PAGE"].map((one) => html.indexOf(one));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test("neither a person's name nor the page's script can end the script they are written in", () => {
    const written = html.slice(html.indexOf('{"styles"'), html.lastIndexOf(");</script>"));
    expect(written).not.toContain("<");
    const parts = JSON.parse(written);
    expect(parts.start.viewer.name).toBe(OPENED.viewer.name);
    expect(parts.scripts[1]).toStartWith("PAGE</script>");
  });
});

test("a page moves inside its app and nowhere else", () => {
  for (const path of ["/", "/orders/12", "/orders?open=1#note", "/a%20b", "/Ana Souza/é", "/orders/..."])
    expect(appRoute(path)).toBe(path);
  for (const path of [
    "https://example.com",
    "//example.com",
    "/\\example.com",
    "\\\\example.com",
    "orders",
    "javascript:alert(1)",
    "/../settings",
    "/a/%2e%2E/../b",
    "/a/./b",
    "/a\n/b",
    "/a/.. /b",
    "/\ud800",
    "/%",
    `/${"a".repeat(3000)}`,
    "",
    null,
    { toString: () => "/" },
  ])
    expect([path, appRoute(path)]).toEqual([path, null]);
});

test("a route is one address however it was written", () => {
  expect(appAddress("/Ana Souza/é?q=50%25")).toBe("/Ana%20Souza/%C3%A9?q=50%25");
  expect(appAddress("/Ana%20Souza")).toBe("/Ana%20Souza");
});

/**
 * Every code a page's call may be refused with (ADR 0416 §8), and whether anything built today says it. A code of a part
 * that comes later is on `waits`: it moves to `met` with that part, and needs its sentence then.
 */
const CODES: Record<ErrorCode, "met" | "waits"> = {
  unknown_tool: "met",
  invalid_input: "met",
  not_a_read: "met",
  denied: "met",
  too_many_watches: "met",
  message_too_large: "met",
  answer_too_large: "met",
  rate_limited: "met",
  limit_reached: "met",
  paused: "met",
  updating: "met",
  unreachable: "met",
  timed_out: "met",
  app_error: "met",
  failed: "met",
  host_not_approved: "met",
  read_only: "met",
  needs_approval: "met",
  sql_refused: "met",
  sql_error: "met",
  ambiguous_columns: "met",
  store_full: "met",
  stopping: "met",
  // Access tokens a person lends, and the approval of an action.
  not_lent: "met",
  not_bound: "met",
  needs_reconnect: "met",
  // Connections.
  redirected: "met",
  scheme_refused: "met",
  handshake_failed: "met",
  not_running: "met",
  // What a Durable function's body meets, and no page; and Listeners.
  step_failed: "waits",
  too_many_sockets: "met",
  // Visits.
  navigation_stalled: "met",
  insecure_address: "met",
  element_not_found: "met",
  field_masked: "met",
  visit_expired: "met",
  no_browser: "met",
};

test("every code that can be met reads as a sentence of its own, in all fourteen languages", async () => {
  const met = Object.entries(CODES).flatMap(([code, when]) => (when === "met" ? [code] : []));
  let english: string[] = [];
  for (const { code: lng } of [localeInfo("en"), ...LOCALES]) {
    const i18n = i18next.createInstance();
    const translation = await loadStrings[lng]();
    await i18n.init({ lng, resources: { [lng]: { translation } }, interpolation: { escapeValue: false } });
    const say = (code: string, what = "WHAT") =>
      appRefusalText(i18n.t, { code, what, seconds: 47, message: "The app's own words.", retryable: false });
    const said = [
      ...met.map((code) => say(code)),
      say("store_full", "workspace"),
      say("limit_reached", "bytes_in_flight"),
    ];
    expect(new Set(said).size).toBe(said.length);
    for (const sentence of said) expect(sentence).not.toMatch(/workspaceApps|\{\{/);
    // Only the app's own words are the same in every language.
    if (lng === "en") english = said;
    else expect(said.filter((sentence, i) => sentence === english[i])).toEqual([say("app_error")]);
    for (const code of ["sql_refused", "host_not_approved"]) expect(say(code)).toContain("WHAT");
    expect(say("rate_limited")).toContain("47");
  }
});

test("a refusal is a sentence in the person's words, and the app's own words where it refused", async () => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: "en", resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  const say = (code: string, more: object = {}) => appRefusalText(i18n.t, { code, retryable: false, ...more });
  expect(say("paused")).toBe("This app is paused. Nothing can be changed until it is resumed.");
  expect(say("host_not_approved", { what: "api.example.com" })).toBe(
    "The app is not approved to call api.example.com.",
  );
  // Of a browser that shows a certificate, a page that hangs may be asking for it where it isn't shown.
  const stalled = { what: "portal.example.com" };
  expect(say("navigation_stalled", stalled)).toBe("portal.example.com did not finish loading.");
  expect(say("navigation_stalled", { ...stalled, reason: "certificate" })).toBe(
    "portal.example.com did not finish loading. The page may be asking for a certificate from outside the account's addresses.",
  );
  // A day's end is hours away: counted in seconds it would say nothing.
  const day = "The app reached a limit: how much can be stored in a day.";
  expect(say("rate_limited", { what: "files_a_day", seconds: 40_000 })).toBe(day);
  expect(say("limit_reached", { what: "uploads_a_day" })).toBe(day);
  expect(say("rate_limited", { what: "reads_a_day", seconds: 40_000 })).toBe(
    "The app reached a limit: how often it can read the workspace in a day.",
  );
  expect(say("rate_limited", { seconds: 4 })).toBe("Too many at once. Try again in 4 s.");
  expect(say("limit_reached", { what: "calls_in_flight" })).toBe(
    "The app reached a limit: too many calls at the same time.",
  );
  expect(say("limit_reached", { what: "something_new" })).toBe("The app reached a limit: what one app may use.");
  expect(say("app_error", { message: "Order 12 was already sent." })).toBe("Order 12 was already sent.");
  // A code a newer server answers: never the code itself.
  expect(say("brand_new")).toBe("The app's code failed.");
  expect(say("toString")).toBe("The app's code failed.");
});

test("someone it isn't open to is told whom to ask, also once its owner's account is gone", async () => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: "en", resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  const told = (owner: string | null) =>
    appWithoutPage(i18n.t, {
      error: new ApiError(403, "workspace_app.not_open", "Not open", { app: "Orders", owner }),
    })?.line;
  expect(told("Ana")).toBe("Ask Ana to share it with you.");
  expect(told(null)).toBe("Ask someone who manages apps to share it with you.");
});
