import { expect, test } from "bun:test";
import { placesInSource, rewritten } from "../src/app-sandbox/build/source-map";

/** What Bun prints of `code`, with its map, and where each `at(…)` in what it printed is said to be from. */
async function printed(code: string, options: Partial<Bun.BuildConfig> = {}) {
  const entry = "/app/index.ts";
  const { outputs } = await Bun.build({
    ...{ entrypoints: [entry], files: { [entry]: code }, target: "browser", sourcemap: "external" },
    ...options,
  } as Bun.BuildConfig);
  const [text = "", map = ""] = await Promise.all(outputs.map((output) => output.text()));
  return { text, map: JSON.parse(map) as { mappings: string; sources: string[] } };
}
const placesOf = (text: string, map: object) => {
  const places = [...text.matchAll(/at\("/g)].map(({ index }) => {
    const before = text.slice(0, index).split("\n");
    return { line: before.length, column: (before.at(-1) ?? "").length + 1 };
  });
  return placesInSource(new TextEncoder().encode(JSON.stringify(map)), places);
};
/** Where each `at("` of a source is. */
const inSource = (code: string) =>
  code.split("\n").flatMap((line, i) => [...line.matchAll(/at\("/g)].map(({ index }) => [i + 1, index + 1]));

const CODE = `declare const at: (text: string) => string;
// é
const one = ["é", at("a"), "ção", "</script>", at("b"), "日本語", at("c")];
if (at("d") > "<!--") {
  const açúcar = \`é \${at("e")} ü \${at("f")} \\é\`; console.log(açúcar, one, at("g"));
}
`;

test("what is written another way after the bundler leaves its map right, on a line of its own and all on one", async () => {
  for (const minify of [false, true]) {
    const { text, map } = await printed(CODE, { minify });
    for (const [pattern, by] of [
      [/[\u0080-\uffff]/g, (found: string) => `\\u${found.charCodeAt(0).toString(16).padStart(4, "0")}`],
      [/<\/script|<!--/g, (found: string) => `<\\${found.slice(1)}`],
      [/ç/g, () => ""],
    ] as const) {
      const now = rewritten(text, map.mappings, pattern, by);
      expect(now.text).not.toBe(text);
      const places = placesOf(now.text, { ...map, mappings: now.mappings });
      expect(places.map((place) => [place?.line, place?.column])).toEqual(inSource(CODE));
    }
  }
});

test("a map that says nothing of a place, or is none, gives no place and never hangs", () => {
  const read = (map: unknown) =>
    placesInSource(new TextEncoder().encode(JSON.stringify(map)), [{ line: 2, column: 3 }]);
  expect(read({ sources: ["a.ts"], mappings: ";AAAA" })).toEqual([{ file: "a.ts", line: 1, column: 1 }]);
  for (const mappings of ["", ";", ";;AAAA", ";GAAA", ";A", ";!!!!", ";gggggggggggggggg", "AAAA", 7])
    expect(read({ sources: ["a.ts"], mappings })).toEqual([null]);
  expect(read({ sources: [], mappings: ";AAAA" })).toEqual([null]);
  expect(read(null)).toEqual([null]);
  expect(placesInSource(new TextEncoder().encode("{"), [{ line: 1, column: 1 }])).toEqual([null]);
});
