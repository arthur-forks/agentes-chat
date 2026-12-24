export type DiffKind = "same" | "add" | "del";
export interface DiffLine {
  kind: DiffKind;
  text: string;
}

/** Past this many pairs of lines between what both begin and end with, they are read as all gone and all new. */
const PAIRS = 4_000_000;

/**
 * Line diff of two texts (longest common subsequence), for before/after
 * proposals. Equal lines are kept, removed lines come before added ones.
 */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  let end = 0;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const [was, is] = [before.slice(start, before.length - end), after.slice(start, after.length - end)];
  const all = (kind: DiffKind, lines: string[]) => lines.map((text): DiffLine => ({ kind, text }));
  return [
    ...all("same", before.slice(0, start)),
    ...(was.length * is.length > PAIRS ? [...all("del", was), ...all("add", is)] : between(was, is)),
    ...all("same", before.slice(before.length - end)),
  ];
}

function between(before: string[], after: string[]): DiffLine[] {
  const n = before.length;
  const m = after.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const row = lcs[i] as number[];
      row[j] =
        before[i] === after[j]
          ? ((lcs[i + 1] as number[])[j + 1] as number) + 1
          : Math.max((lcs[i + 1] as number[])[j] as number, row[j + 1] as number);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      out.push({ kind: "same", text: before[i] as string });
      i++;
      j++;
    } else if (
      i < n &&
      (j >= m || ((lcs[i + 1] as number[])[j] as number) >= ((lcs[i] as number[])[j + 1] as number))
    ) {
      out.push({ kind: "del", text: before[i] as string });
      i++;
    } else {
      out.push({ kind: "add", text: after[j] as string });
      j++;
    }
  }
  return out;
}

/** A run of unchanged lines folded away. */
export interface DiffFold {
  kind: "fold";
  count: number;
}

/** A diff of code with its unchanged runs folded, but for the `context` lines beside each change. */
export function foldDiff(lines: readonly DiffLine[], context = 3): (DiffLine | DiffFold)[] {
  const out: (DiffLine | DiffFold)[] = [];
  for (let i = 0; i < lines.length; ) {
    if (lines[i]?.kind !== "same") {
      out.push(lines[i++] as DiffLine);
      continue;
    }
    let end = i;
    while (lines[end]?.kind === "same") end++;
    const [head, tail] = [i === 0 ? i : i + context, end === lines.length ? end : end - context];
    // One line folded takes as much room as itself.
    if (tail - head < 2) out.push(...lines.slice(i, end));
    else out.push(...lines.slice(i, head), { kind: "fold", count: tail - head }, ...lines.slice(tail, end));
    i = end;
  }
  return out;
}

/** A run of one kind of line, joined, or a run of unchanged lines folded away (`count` of them). */
export type DiffBlock = { kind: DiffKind; text: string } | { kind: "fold"; count: number };

/**
 * A text diff the way a reader takes it in, as GitHub shows a rendered change: each run of lines of one kind joined
 * into one block, and a run of more than `fold` unchanged lines cut to the `context` lines beside each change, the
 * rest counted. A diff with no change keeps its text whole. The lines kept beside a change are ones with words: a blank
 * line or a code fence alone would draw as an empty gap or an empty code block.
 */
const hasWords = (line: string) => line.trim() !== "" && !/^(`{3,}|~{3,})[\w-]*$/.test(line.trim());

export function diffBlocks(lines: DiffLine[], context = 1, fold = 3): DiffBlock[] {
  const runs: { kind: DiffKind; lines: string[] }[] = [];
  for (const l of lines) {
    const last = runs.at(-1);
    if (last?.kind === l.kind) last.lines.push(l.text);
    else runs.push({ kind: l.kind, lines: [l.text] });
  }
  if (runs.every((r) => r.kind === "same")) return runs.map((r) => ({ kind: r.kind, text: r.lines.join("\n") }));
  const out: DiffBlock[] = [];
  runs.forEach((r, i) => {
    if (r.kind !== "same" || r.lines.length <= fold) {
      out.push({ kind: r.kind, text: r.lines.join("\n") });
      return;
    }
    const worded = r.lines.filter(hasWords);
    const head = i > 0 ? worded.slice(0, context) : [];
    const tail = i < runs.length - 1 ? worded.slice(-context) : [];
    if (head.length) out.push({ kind: "same", text: head.join("\n") });
    out.push({ kind: "fold", count: r.lines.length - head.length - tail.length });
    if (tail.length) out.push({ kind: "same", text: tail.join("\n") });
  });
  return out;
}
