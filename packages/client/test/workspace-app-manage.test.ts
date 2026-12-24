import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { WorkspaceAppAccess } from "../src/index";
import { appTabOf, audienceRows, folded, managedAppNamed, tableLine } from "../src/lib/workspace-app-manage";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

describe("an app's manage page (ADR 0401 §5)", () => {
  test("those who can use it come as everyone, the roles, then the people, by name", () => {
    const names = {
      meId: null,
      person: (id: string) => ({ "u-1": "Zoe", "u-2": "Ana" })[id] ?? id,
      agent: (id: string) => id,
      role: () => "Sales",
    };
    const audience: WorkspaceAppAccess["audience"] = [
      { who: { type: "person", id: "u-1" }, level: "use", approvedAt: "" },
      { who: { type: "role", id: "r-1" }, level: "edit", approvedAt: "" },
      { who: { type: "everyone" }, level: "use", approvedAt: "" },
      { who: { type: "person", id: "u-2" }, level: "use", approvedAt: "" },
    ];
    expect(audienceRows(t, { audience }, names).map(({ name, level }) => [name, level])).toEqual([
      ["Everyone in the workspace", "use"],
      ["Everyone in the role Sales", "edit"],
      ["Ana", "use"],
      ["Zoe", "use"],
    ]);
  });

  test("a long list is cut only when that hides more than one row", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => i);
    expect(folded(rows(11), false)).toEqual({ shown: rows(11), folds: false });
    expect(folded(rows(12), false)).toEqual({ shown: rows(10), folds: true });
    expect(folded(rows(12), true)).toEqual({ shown: rows(12), folds: true });
  });

  test("a table says its rows where they were counted, and its size always", () => {
    const line = (rows: number | null, more = false) => tableLine(t, "en", { name: "orders", rows, more, bytes: 8192 });
    expect(line(1)).toBe("1 row · 8 kB");
    expect(line(1200)).toBe("1,200 rows · 8 kB");
    expect(line(100_000, true)).toBe("More than 100,000 rows · 8 kB");
    expect(line(null)).toBe("8 kB");
  });

  test("an address opens the tab it names, else its Reach, of the app it names either way", () => {
    expect([appTabOf("data"), appTabOf("activity"), appTabOf(undefined)]).toEqual(["data", "reach", "reach"]);
    const apps = [{ id: "a1", handle: "orders" }] as unknown as Parameters<typeof managedAppNamed>[0];
    expect([managedAppNamed(apps, "a1"), managedAppNamed(apps, "orders")]).toEqual([apps[0], apps[0]]);
    expect(managedAppNamed(apps, "other")).toBeUndefined();
  });
});
