import { expect, test } from "bun:test";
import { loadStrings } from "@agenteschat/i18n/load";
import { LOCALE_CODES } from "@agenteschat/i18n/locale";
import { apart, type KitWord, kitText, sayIn } from "../src/text";

const english = kitText(await loadStrings.en(), {});
const words = [...new Set(Object.keys(english).map((key) => key.replace(/_(zero|one|two|few|many|other)$/, "")))];

test("every language says each of the kit's words in its own, whatever the count", async () => {
  for (const code of LOCALE_CODES) {
    const strings = await loadStrings[code]();
    // With nothing to fall back on: a word the language lacks would be missing here.
    const say = sayIn(code, kitText(strings, {}));
    const silent = words.filter((word) =>
      [undefined, 0, 1, 2, 5, 11, 21, 1_000_000].some(
        (count) => !say(word as KitWord, { count: count ?? "", name: "A", label: "A", where: "A", pct: 5 }),
      ),
    );
    expect({ code, silent }).toEqual({ code, silent: [] });
  }
});

test("a word takes its count's form and its names, written as the language does", () => {
  const say = sayIn("en", {
    inside_one: "{{count}} more",
    inside_other: "{{count}} more ones",
    about: "About {{label}}",
  });
  expect(say("inside", { count: 1 })).toBe("1 more");
  expect(say("inside", { count: 1200 })).toBe("1,200 more ones");
  expect(say("about", { label: "{{count}}" })).toBe("About {{count}}");
});

test("on a page read the other way, a word that starts with a number keeps its own order", () => {
  const say = apart(sayIn("en", { picked_one: "{{count}} selected" }));
  // Between a "first strong isolate" and its end, which a browser orders by itself.
  expect(say("picked", { count: 1 })).toBe("\u20681 selected\u2069");
});
