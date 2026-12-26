import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { added, broken, promisesOf } from "../scripts/promise";

const KIT = `
export type Tone = "ok" | "late";
export interface Item { title: string; note?: string }
export interface ChipProps {
  /** @default "ok" */
  tone?: Tone; size: "sm" | "md"; items: readonly Item[]; onPress?: (at: { x: number }) => void }
export declare function Chip(props: ChipProps): string;
export declare function useRoute(): { route: string; state: "in" | "out"; go: (to: string) => void };
export declare function useSend(): { send: (to: { key: string } | { id: string }) => void };
export declare function useTool<N extends Tone | "x">(name: N): { rows: string[] };
`;
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function read(types: string) {
  const dir = mkdtempSync(join(tmpdir(), "app-kit-promise-"));
  dirs.push(dir);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "kit", exports: { ".": { types: "./index.d.ts" }, "./package.json": "./package.json" } }),
  );
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { strict: true, types: [], lib: ["ES2022"], noEmit: true },
      include: ["*.d.ts"],
    }),
  );
  writeFileSync(join(dir, "index.d.ts"), types);
  return promisesOf(dir);
}
const before = read(KIT);
/** What a change of the kit breaks. */
const after = async (from: string, to: string) => {
  expect(KIT).toContain(from);
  const now = await read(KIT.replace(from, to));
  return { broken: broken((await before).facts, now), added: added((await before).facts, now) };
};

test("what stays as it was keeps every promise", async () => {
  const now = await read(KIT);
  expect(broken((await before).facts, now)).toEqual([]);
});

describe("a promise that is gone", () => {
  const cases: [what: string, from: string, to: string, says: string][] = [
    ["a part", "export declare function Chip(props: ChipProps): string;", "", "gone: kit has Chip"],
    ["a prop", "tone?: Tone; ", "", "gone: ChipProps.tone: Tone"],
    ["a prop of a list's item", "; note?: string", "", "gone: Item.note: string"],
    ["a value a prop takes", '"sm" | "md"', '"md"', 'gone: ChipProps.size: "sm"'],
    ["a name of a list", '"ok" | "late"', '"ok"', 'gone: Tone: "late"'],
    ["a prop that could be left out", "tone?: Tone", "tone: Tone", "gone: ChipProps.tone may be left out"],
    [
      "a new prop every page has to give",
      "tone?: Tone",
      "tone?: Tone; id: string",
      "now asked of every page: ChipProps.id",
    ],
    ["what a handler is told", "{ x: number }", "{}", "gone: ChipProps.onPress(0).x: number"],
    ["what a hook answers", "go: (to: string) => void", "", "gone: useRoute().go: a function"],
    ["what a hook always answered", "route: string", "route?: string", "gone: useRoute().route is always there"],
    ["a default", '@default "ok"', '@default "late"', 'gone: ChipProps.tone is "ok" when left out'],
    [
      "a list a prop takes, read-only too",
      "readonly Item[]",
      "Item[]",
      "gone: ChipProps.items: a list that may be read-only",
    ],
    ["a list a hook lets a page change", "string[]", "readonly string[]", "gone: useTool().rows: a list it may change"],
    ["what a hook never answered with", "state:", "state: null |", "gone: useRoute().state is never null"],
    ["what a hook can be asked for", 'Tone | "x"', "Tone", 'gone: useTool(0): any "x" | Tone'],
    ["what a hook's function takes", "(to: string)", "(to: number)", "gone: useRoute().go(0): string"],
  ];
  for (const [what, from, to, says] of cases) {
    test(what, async () => expect((await after(from, to)).broken).toContain(says));
  }
});

describe("what is only added breaks no page", () => {
  const cases: [what: string, from: string, to: string, says: string][] = [
    [
      "a part",
      "export interface Item",
      "export declare function Dot(props: Item): string;\nexport interface Item",
      "kit has Dot",
    ],
    ["a prop", "tone?: Tone", "tone?: Tone; hint?: string", "ChipProps.hint: string"],
    ["a value a prop takes", '"sm" | "md"', '"sm" | "md" | "lg"', 'ChipProps.size: "lg"'],
    ["a name of a list", '"ok" | "late"', '"ok" | "late" | "new"', 'Tone: "new"'],
    ["a prop that can now be left out", 'size: "sm"', 'size?: "sm"', "ChipProps.size may be left out"],
    ["more that a hook answers", "route: string", "route: string; from: string", "useRoute().from: string"],
  ];
  for (const [what, from, to, says] of cases) {
    test(what, async () => {
      const now = await after(from, to);
      expect(now.broken).toEqual([]);
      expect(now.added).toContain(says);
    });
  }
});
