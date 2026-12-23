import { expect, test } from "bun:test";
import type { WorkspaceAppEntry, WorkspaceAppPlace } from "../src/api/types";
import { appsNamed, moveApp, placeApp, putApp } from "../src/lib/workspace-apps";

const app = (name: string, place: WorkspaceAppPlace = "shown"): WorkspaceAppEntry => ({
  id: name,
  handle: name.toLowerCase(),
  name,
  draft: true,
  level: "edit",
  state: "live",
  place,
});
const drawn = (apps: WorkspaceAppEntry[]) => apps.map(({ name, place }) => `${name} ${place}`).join(", ");
const APPS = [app("A"), app("B", "more"), app("C"), app("D", "hidden"), app("E", "more")];

test("an app moves past its neighbour in the same place, whatever sits between them, and stays put at an end", () => {
  expect(drawn(moveApp(APPS, "C", -1))).toBe("C shown, A shown, B more, D hidden, E more");
  expect(drawn(moveApp(APPS, "B", 1))).toBe("A shown, C shown, D hidden, E more, B more");
  expect(drawn(moveApp(APPS, "C", 1))).toBe(drawn(APPS));
  expect(drawn(moveApp(APPS, "gone", 1))).toBe(drawn(APPS));
});

test("dropped beside another, it takes that one's place too", () => {
  expect(drawn(putApp(APPS, "A", "E", "before"))).toBe("B more, C shown, D hidden, A more, E more");
  expect(drawn(putApp(APPS, "D", "A", "after"))).toBe("A shown, D shown, B more, C shown, E more");
  expect(drawn(putApp(APPS, "A", "A", "after"))).toBe(drawn(APPS));
});

test("put somewhere else, it keeps its turn in the order", () => {
  expect(drawn(placeApp(APPS, "A", "hidden"))).toBe("A hidden, B more, C shown, D hidden, E more");
});

test("a search finds an app by the words of its name, without its accents, in any script", () => {
  const apps = [app("Peças & Pedidos"), app("الطلبات"), app("注文の一覧")];
  const found = (query: string) => appsNamed(apps, query).map(({ name }) => name);
  expect(found("pedidos PECAS")).toEqual(["Peças & Pedidos"]);
  expect(found("طلبات")).toEqual(["الطلبات"]);
  expect(found("一覧")).toEqual(["注文の一覧"]);
  expect(found("pedidos orders")).toEqual([]);
  expect(found("  ")).toEqual([]);
});
