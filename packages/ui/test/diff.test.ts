import { describe, expect, test } from "bun:test";
import { type DiffFold, type DiffLine, diffLines, foldDiff } from "../src/diff";

const lines = (count: number, of = "line") => Array.from({ length: count }, (_, i) => `${of} ${i}`);
const read = (diff: readonly (DiffLine | DiffFold)[]) =>
  diff.map((l) => (l.kind === "fold" ? `… ${l.count}` : `${{ add: "+", del: "-", same: " " }[l.kind]}${l.text}`));

describe("a diff of code", () => {
  test("keeps what stands beside each change and folds the rest", () => {
    const before = lines(12);
    const after = before.map((line, i) => (i === 6 ? "new" : line));
    expect(read(foldDiff(diffLines(before, after), 2))).toEqual([
      "… 4",
      " line 4",
      " line 5",
      "-line 6",
      "+new",
      " line 7",
      " line 8",
      "… 3",
    ]);
  });

  test("of two long files that share only their ends still answers at once", () => {
    const [head, tail] = [lines(3, "head"), lines(3, "tail")];
    const [was, is] = [lines(30_000, "was"), lines(30_000, "is")];
    const diff = diffLines([...head, ...was, ...tail], [...head, ...is, ...tail]);
    expect(diff.filter(({ kind }) => kind === "same").map(({ text }) => text)).toEqual([...head, ...tail]);
    expect(diff).toHaveLength(60_006);
  });
});
