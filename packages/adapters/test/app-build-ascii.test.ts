import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inAscii, isAscii, NOT_ASCII } from "../src/app-sandbox/build/ascii";

/** What `code` leaves as its default export, once Bun's bundler has printed it: as it printed it, and in ASCII. */
async function both(code: string): Promise<{ printed: unknown; ascii: () => unknown }> {
  const dir = mkdtempSync(join(tmpdir(), "agentes-ascii-"));
  try {
    writeFileSync(join(dir, "index.ts"), code);
    const { outputs } = await Bun.build({ entrypoints: [join(dir, "index.ts")], target: "browser", format: "cjs" });
    const printed = (await outputs[0]?.text()) ?? "";
    expect(isAscii(new TextEncoder().encode(printed))).toBe(false);
    const ascii = printed.replace(NOT_ASCII, inAscii);
    expect(isAscii(new TextEncoder().encode(ascii))).toBe(true);
    const run = (text: string) => {
      const module: { exports: { default?: unknown } } = { exports: {} };
      new Function("module", "exports", text)(module, module.exports);
      return module.exports.default;
    };
    return { printed: run(printed), ascii: () => run(ascii) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const same = async (code: string) => {
  const { printed, ascii } = await both(code);
  expect(ascii()).toEqual(printed);
  return printed;
};

test("every letter of the basic plane, and some past it, in each place code has for text", async () => {
  // In runs of 256, whole pairs past the plane; lone halves are written as an escape by whoever means one.
  const runs = Array.from({ length: 256 - 8 }, (_, i) => (i < 0xd8 ? i : i + 8) * 256).map((from) =>
    String.fromCharCode(...Array.from({ length: 256 }, (_, i) => from + i)),
  );
  runs.push("😀👩‍👩‍👧‍👦𝒳🇧🇷");
  const code = `export default [${runs.map((run) => `${JSON.stringify(run)}, \`\${1}${run.replace(/[\\`$\r]/g, "\\$&")}\``).join(",\n")}];`;
  const values = (await same(code)) as string[];
  expect(values).toHaveLength(2 * runs.length);
  expect(values[2]).toBe(runs[1] as string);
});

test("names, keys, regular expressions, classes, tags, JSX and escapes mean what they did", async () => {
  const code = `
    const ação = { "maçã": 1, naïve: 2, ["日本"]: 3, "\\u00e9": 4 };
    class Número { #ñ = 5; get valor() { return this.#ñ; } static ß = 6; }
    const tag = (texts: TemplateStringsArray, ...rest: unknown[]) => [...texts, ...rest];
    const { naïve: ô = 0 } = ação;
    export default [
      ação, new Número().valor, Número.ß, ô, tag\`é\${7}😀\`,
      "ç\\\\é\\n\\t'\\"", 'a\\é', "line\\\u2028over", \`a\\\u2029b\`, "\\\\\\é", "\\u{1f600}é",
      ["Ação já", "AÇÃO"].map((text) => text.match(/[à-ü]+/gi)),
      "😀x👍".replace(/[😀👍]/gu, "é"), "a😀b".split(/😀/), /^\\é$/.test("é"), "日本語".replace(/(?<字>本)/u, "[$<字>]"),
      "\u00a0\ufeffx".trim(), JSON.parse('{"é":"\\\\u00e9"}'), "e\u0301" === "é", "e\u0301".length,
      (() => { try { throw new Error("não"); } catch (erro) { return (erro as Error).message; } })(),
    ];`;
  const values = (await same(code)) as unknown[];
  expect(values.slice(1, 4)).toEqual([5, 6, 2]);
  expect(values).toContainEqual("[本]".replace("[", "日[").replace("]", "]語"));
});

test("only the exceptions ADR 0403 §7 names see the difference", async () => {
  const { printed, ascii } = await both(
    'export default [String.raw`é`, /é/.source, (() => "é").toString().includes("é")];',
  );
  expect(printed).toEqual(["é", "é", true]);
  expect(ascii()).toEqual(["\\u00e9", "\\u00e9", false]);
  // A name with a letter past the basic plane: it doesn't load, so the build says so.
  const { ascii: loads } = await both("const 𝒳 = 1; export default [𝒳];");
  expect(loads).toThrow(SyntaxError);
});
