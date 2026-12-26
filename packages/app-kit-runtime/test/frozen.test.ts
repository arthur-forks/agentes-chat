/** Two majors of the kit served side by side, the earlier one as it was frozen (ADR 0410 §9). The first one made here. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BuiltKit, buildKit } from "../scripts/build";
import { type KitFiles, type KitList, kitFiles } from "../scripts/files";
import { freeze, frozenWrong, kitBefore } from "../scripts/frozen";

const frozen = mkdtempSync(join(tmpdir(), "app-kit-frozen-"));
const topics = mkdtempSync(join(tmpdir(), "app-kit-topics-"));
afterAll(() => {
  for (const dir of [frozen, topics]) rmSync(dir, { recursive: true, force: true });
});

let today: BuiltKit;
let served: KitFiles<KitList>;
beforeAll(async () => {
  today = await buildKit();
  const old = {
    ...today.core,
    script: `${today.core.script}/*as it was*/`,
    styles: "@layer kit{:root{--ink:#111;--gone:1px}}",
  };
  const { list, files } = kitFiles({ ...today, core: old });
  freeze({ list: { ...list, major: 1 }, files }, join(frozen, "1"));
  served = kitFiles(today, kitBefore([1, 2], frozen));
}, 60_000);

const textOf = (file = "") => served.files.get(file) ?? "";

test("a page of the earlier major gets its own code, with today's colors and sizes after its styles", () => {
  const { parts, before } = served.list;
  expect(before?.major).toBe(1);
  expect(textOf(before?.parts.core?.script)).toEndWith("/*as it was*/");
  expect(textOf(parts.core?.script)).not.toContain("/*as it was*/");
  const styles = textOf(before?.parts.core?.styles);
  expect(styles.indexOf("--ink:#111")).toBeGreaterThan(-1);
  expect(styles.lastIndexOf("--ink:")).toBeGreaterThan(styles.indexOf("--ink:#111"));
  expect(styles).toContain("--gone:1px");
  // What didn't change between them is one file.
  expect(before?.parts.table).toEqual(parts.table as NonNullable<typeof parts.table>);
});

test("a release that serves one major hands out one", () => {
  expect(kitBefore([1], frozen)).toBeUndefined();
});

test("the check refuses a release whose majors aren't as it says", () => {
  const release = { kits: [1, 2], today: 2, frozen, topics };
  expect(frozenWrong(release)).toEqual([expect.stringContaining("no kit-2.md")]);
  writeFileSync(join(topics, "kit-2.md"), "# Moving to the App kit 2\n");
  expect(frozenWrong(release)).toEqual([]);
  expect(frozenWrong({ ...release, today: 3 })).toContainEqual(expect.stringContaining("of major 3"));
  expect(frozenWrong({ ...release, kits: [0, 1, 2] })).toContainEqual(expect.stringContaining("App kit 0 is served"));
  const list = JSON.parse(readFileSync(join(frozen, "1/kit.json"), "utf8")) as KitList;
  appendFileSync(join(frozen, "1", list.parts.core?.script as string), "changed()");
  expect(frozenWrong(release)).toEqual([expect.stringContaining("was changed")]);
});
