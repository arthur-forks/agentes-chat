import { describe, expect, test } from "bun:test";
import {
  DEFAULT_LAYOUT,
  HOME_PARTS,
  isDefaultLayout,
  movePart,
  parseLayout,
  serializeLayout,
  setShown,
  shows,
} from "../../src/features/chats/home-layout";

describe("Conversas as the person arranged it (Você › Personalizar Conversas)", () => {
  test("nothing remembered, or anything unreadable, is the default: the parts in their order, with the field", () => {
    for (const raw of [null, "", "nope", "[]", "42"]) expect(parseLayout(raw)).toEqual(DEFAULT_LAYOUT);
    expect(DEFAULT_LAYOUT.order).toEqual([...HOME_PARTS]);
    expect(serializeLayout(DEFAULT_LAYOUT)).toBeNull();
  });

  test("the place I was last and the favorites' strip start off; turned on they are remembered, as what was arranged before", () => {
    expect(HOME_PARTS.filter((part) => !shows(DEFAULT_LAYOUT, part))).toEqual(["continue", "pinned"]);
    const on = setShown(DEFAULT_LAYOUT, "continue", true);
    expect(isDefaultLayout(on)).toBe(false);
    expect(shows(parseLayout(serializeLayout(on)), "continue")).toBe(true);
    // Arranged before they were turned off for everyone: it said they showed, so they show.
    const before = parseLayout(JSON.stringify({ order: ["pinned"], hidden: ["continue"], field: true }));
    expect([shows(before, "continue"), shows(before, "pinned")]).toEqual([false, true]);
  });

  test("hiding a part, and showing it again, comes back to the default; Recentes can't be hidden", () => {
    const off = setShown(DEFAULT_LAYOUT, "widgets", false);
    expect(shows(off, "widgets")).toBe(false);
    expect(shows(off, "recent")).toBe(true);
    expect(isDefaultLayout(off)).toBe(false);
    expect(parseLayout(serializeLayout(off))).toEqual(off);
    expect(isDefaultLayout(setShown(off, "widgets", true))).toBe(true);
    // Hiding twice keeps one entry.
    expect(setShown(off, "widgets", false).hidden).toEqual(["continue", "pinned", "widgets"]);
    expect(parseLayout(JSON.stringify({ hidden: ["recent", "pinned"] })).hidden).toEqual(["pinned"]);
  });

  test("a part moves to its new place; a move out of range changes nothing", () => {
    const moved = movePart(DEFAULT_LAYOUT, 3, 0);
    expect(moved.order).toEqual(["pinned", "continue", "widgets", "apps", "recent"]);
    expect(movePart(moved, 0, 3).order).toEqual(["continue", "widgets", "apps", "pinned", "recent"]);
    expect(movePart(DEFAULT_LAYOUT, 9, 0)).toBe(DEFAULT_LAYOUT);
    expect(movePart(DEFAULT_LAYOUT, 0, 9)).toBe(DEFAULT_LAYOUT);
  });

  test("a part moves among the ones listed, and one that isn't keeps its place", () => {
    const listed = ["continue", "widgets", "pinned", "recent"] as const;
    expect(movePart(DEFAULT_LAYOUT, 2, 1, listed).order).toEqual(["continue", "pinned", "widgets", "apps", "recent"]);
    expect(movePart(DEFAULT_LAYOUT, 1, 2, listed).order).toEqual(["continue", "apps", "pinned", "widgets", "recent"]);
  });

  test("the field turned off is remembered", () => {
    const layout = { ...DEFAULT_LAYOUT, field: false };
    expect(parseLayout(serializeLayout(layout))).toEqual(layout);
  });

  test("a part the remembered order lacks takes its default place; unknown and repeated names are dropped", () => {
    expect(parseLayout(JSON.stringify({ order: ["recent", "pinned"] })).order).toEqual([
      "continue",
      "widgets",
      "apps",
      "recent",
      "pinned",
    ]);
    expect(parseLayout(JSON.stringify({ order: ["pinned", "x", "pinned", "recent"] })).order).toEqual([
      "continue",
      "widgets",
      "apps",
      "pinned",
      "recent",
    ]);
  });
});
