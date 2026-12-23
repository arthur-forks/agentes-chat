import { describe, expect, test } from "bun:test";
import { en } from "@agenteschat/i18n";
import i18next from "i18next";
import type { WorkspaceAppPage } from "../src/api/types";
import {
  appAddress,
  appPageDocument,
  appPageParts,
  appPageStart,
  appRefusalText,
  appRoute,
} from "../src/lib/workspace-app-page";

const OPENED: WorkspaceAppPage & { page: NonNullable<WorkspaceAppPage["page"]> } = {
  app: { id: "a1", handle: "orders", name: "Orders", draft: true },
  viewer: { id: "u1", name: "Ana </script><script>alert(1)</script>", level: "edit" },
  manages: false,
  asks: false,
  standing: { state: "live" },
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

test("a refusal is a sentence in the person's words, and the app's own words where it refused", async () => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: "en", resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  const say = (code: string, more: object = {}) => appRefusalText(i18n.t, { code, retryable: false, ...more });
  expect(say("paused")).toBe("This app is paused. Nothing can be changed until it is resumed.");
  expect(say("host_not_approved", { what: "api.example.com" })).toBe(
    "The app is not approved to call api.example.com.",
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
