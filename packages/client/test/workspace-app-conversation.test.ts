import { expect, test } from "bun:test";
import { resources } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { AppNotification, Message } from "../src/api/types";
import { openTarget } from "../src/lib/notifications";
import {
  appCommentsOf,
  appFixErrors,
  appPinsOf,
  appReadersLine,
  appRefOf,
  appRefSent,
  appRefWords,
  nextMark,
  pinOpens,
} from "../src/lib/workspace-app-conversation";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources, interpolation: { escapeValue: false } });
const t = i18n.t as TFunction;

const comment = (id: string, number: number, over: { path?: string; route?: string | null; resolved?: boolean } = {}) =>
  ({
    id,
    meta: {
      appRef: {
        appId: "app-1",
        name: "Orders",
        route: over.route === undefined ? "/orders" : over.route,
        version: 4,
        test: false,
        mark: { path: over.path ?? "main:1", number, words: "Total" },
      },
      ...(over.resolved ? { resolved: { by: { type: "person", id: "u1" }, at: "2026-12-20T10:00:00Z" } } : {}),
    },
  }) as unknown as Message;

test("what a message says of the page is read only when it reads right, and sent without what the server says", () => {
  const ref = appRefOf(comment("m1", 3).meta);
  expect(ref).toMatchObject({ route: "/orders", version: 4, mark: { path: "main:1", number: 3, words: "Total" } });
  expect(ref && appRefSent(ref)).toEqual({
    route: "/orders",
    version: 4,
    test: false,
    mark: { path: "main:1", words: "Total" },
  });
  for (const meta of [null, {}, { appRef: "x" }, { appRef: { route: "/" } }]) expect(appRefOf(meta)).toBeNull();
  expect(appRefOf({ appRef: { appId: "a", version: -1, mark: { path: 7, number: "1" } } })).toEqual({
    appId: "a",
    name: "",
    route: null,
    version: null,
    test: false,
    mark: null,
  });
});

test("a line over a message names the element first, then what it says and where it is", () => {
  const ref = appRefOf(comment("m1", 3).meta);
  if (!ref) throw new Error("no reference");
  expect(appRefWords(t, ref)).toEqual({ what: "Element 3", where: "Total · /orders · Version 4" });
  expect(appRefWords(t, { ...ref, mark: null })).toEqual({ what: "/orders", where: "Version 4" });
  expect(appRefWords(t, { ...ref, mark: null, route: null, test: true }).what).toBe("Test of Version 4");
});

test("one pin stands for every comment on an element, however many, and a press goes through them", () => {
  const all = appCommentsOf(Array.from({ length: 40 }, (_, i) => comment(`m${i + 1}`, i + 1)));
  expect(nextMark(all)).toBe(41);
  const [pin, ...rest] = appPinsOf(all, { route: "/orders", focus: null, resolved: false });
  expect(rest).toEqual([]);
  if (!pin) throw new Error("no pin");
  expect([pin.comments.length, pin.lead.ref.mark.number, pin.faded]).toEqual([40, 40, false]);

  // Pressed again and again, every one of the forty is reached.
  const seen: number[] = [];
  let focus: string | null = null;
  for (let i = 0; i < 40; i++) {
    const [at] = appPinsOf(all, { route: "/orders", focus, resolved: false });
    if (!at) throw new Error("no pin");
    const opened = pinOpens(at, focus);
    seen.push(opened.ref.mark.number);
    focus = opened.message.id;
  }
  expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => 40 - i));
});

test("a pin is of its own page: another route's stays off it, and what follows a # makes no other page", () => {
  const all = appCommentsOf([
    comment("m1", 1),
    comment("m2", 2, { route: "/orders?tab=late", path: "main:2" }),
    comment("m3", 3, { route: "/orders#foot", path: "main:3" }),
    comment("m4", 4, { route: null, path: "main:4" }),
  ]);
  const on = (route: string) =>
    appPinsOf(all, { route, focus: null, resolved: false }).map((pin) => pin.lead.ref.mark.number);
  expect(on("/orders")).toEqual([3, 1]);
  expect(on("/orders?tab=late")).toEqual([2]);
  expect(on("/")).toEqual([4]);
});

test("a resolved comment leaves the page, but for the one that is open and where they are shown", () => {
  const all = appCommentsOf([
    comment("m1", 1, { resolved: true }),
    comment("m2", 2, { path: "main:2", resolved: true }),
    comment("m3", 3, { path: "main:2" }),
  ]);
  const pins = (over: { focus?: string; resolved?: boolean }) =>
    appPinsOf(all, { route: "/orders", focus: over.focus ?? null, resolved: over.resolved ?? false }).map((pin) => [
      pin.lead.ref.mark.number,
      pin.comments.length,
      pin.faded,
    ]);
  expect(pins({})).toEqual([[3, 1, false]]);
  expect(pins({ focus: "m1" })).toEqual([
    [3, 1, false],
    [1, 1, true],
  ]);
  expect(pins({ resolved: true })).toEqual([
    [3, 2, false],
    [1, 1, true],
  ]);
});

test("the errors under a message that a button sent are read as text alone", () => {
  expect(appFixErrors({ appFix: { errors: [{ text: "TypeError: x" }, { text: " " }, "no", { text: 4 }] } })).toEqual([
    "TypeError: x",
  ]);
  expect(appFixErrors({ appFix: "x" })).toEqual([]);
});

test("who reads the conversation is said by name, without whoever looks and whoever left", () => {
  const names: Record<string, string> = { a: "Ana", b: "Bruno" };
  const line = (readerIds: string[]) => appReadersLine(t, { readerIds }, "me", (id) => names[id]);
  expect(line(["me", "a", "b", "gone"])).toBe("Read by Ana and Bruno and by you, who can change this app.");
  expect(line(["me"])).toBe("Only you read this. Nobody else can change this app.");
});

test("a notice about a message of an app's conversation opens the app at it", () => {
  const n = {
    kind: "mention",
    source: { workspaceAppId: "app-1", appHandle: "orders", messageId: "m9", threadId: "m0", channelId: "c1" },
  } as unknown as AppNotification;
  expect(openTarget(n)).toEqual({
    to: "/org/$orgId/app-conversation/$app",
    params: { app: "orders" },
    search: { m: "m9" },
  });
});
