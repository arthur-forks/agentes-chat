/**
 * Where a place of a built bundle is in the app's own source (ADR 0412 §7): a source map read as it stands, with nothing
 * kept of it. What is in one is an app's own to say, for its macros run where it is written: a wrong map gives wrong
 * places and no more.
 */
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < DIGITS.length; i++) VALUE[DIGITS.charCodeAt(i)] = i;
const [COMMA, SEMICOLON] = [",".charCodeAt(0), ";".charCodeAt(0)];

/** The number that starts at `at.i`, which goes past it. NaN: what is there is none. */
function numberAt(text: string, at: { i: number }): number {
  let value = 0;
  for (let bits = 0; bits <= 30; bits += 5) {
    const digit = VALUE[text.charCodeAt(at.i)] ?? -1;
    if (digit < 0) return Number.NaN;
    at.i++;
    value += (digit & 31) * 2 ** bits;
    if ((digit & 32) === 0) return value % 2 === 1 ? -(value - 1) / 2 : value / 2;
  }
  return Number.NaN;
}
function written(value: number): string {
  let text = "";
  let left = value < 0 ? -value * 2 + 1 : value * 2;
  do {
    const digit = left % 32;
    left = Math.floor(left / 32);
    text += DIGITS[left > 0 ? digit + 32 : digit];
  } while (left > 0);
  return text;
}

/**
 * `text` with every match of `pattern` in it written as `by` says, and the `mappings` of what comes of it: what follows on
 * its line moved by as much. No match may hold the end of a line.
 */
export function rewritten(
  text: string,
  mappings: string,
  pattern: RegExp,
  by: (found: string) => string,
): { text: string; mappings: string } {
  /** Of each line that moved, from which column on, and by how much in all. */
  const moved = new Map<number, { from: number; by: number }[]>();
  let line = 0;
  let lineAt = 0;
  let next = text.indexOf("\n");
  const said = text.replace(pattern, (found, ...rest) => {
    const at = rest.find((one) => typeof one === "number") as number;
    const now = by(found);
    if (now.length === found.length) return now;
    for (; next >= 0 && next < at; next = text.indexOf("\n", lineAt)) {
      line++;
      lineAt = next + 1;
    }
    const its = moved.get(line) ?? [];
    its.push({ from: at - lineAt + found.length, by: (its.at(-1)?.by ?? 0) + now.length - found.length });
    moved.set(line, its);
    return now;
  });
  if (moved.size === 0) return { text: said, mappings };
  const lines = mappings.split(";");
  for (const [line, moves] of moved) {
    const its = lines[line];
    if (!its) continue;
    let [column, last, m] = [0, 0, 0];
    lines[line] = its
      .split(",")
      .map((segment) => {
        const at = { i: 0 };
        column += numberAt(segment, at);
        while (m < moves.length && (moves[m]?.from ?? 0) <= column) m++;
        const now = column + (moves[m - 1]?.by ?? 0);
        const text = written(now - last) + segment.slice(at.i);
        last = now;
        return text;
      })
      .join(",");
  }
  return { text: said, mappings: lines.join(";") };
}

/** As an engine names one: both from 1. */
export interface PlaceInBundle {
  line: number;
  column: number;
}
export interface PlaceInSource extends PlaceInBundle {
  /** As the map names it. */
  file: string;
}

/** Where each of `places` is in the source, or null: the map says nothing of it. The whole map is read once for all of them. */
export function placesInSource(map: Uint8Array, places: readonly PlaceInBundle[]): (PlaceInSource | null)[] {
  let read: { sources?: unknown; mappings?: unknown };
  try {
    read = JSON.parse(new TextDecoder().decode(map));
  } catch {
    return places.map(() => null);
  }
  const { sources, mappings } = read ?? {};
  if (!Array.isArray(sources) || typeof mappings !== "string") return places.map(() => null);
  /** In the order the map has them. */
  const wanted = places.map((place, i) => ({ ...place, i })).sort((a, b) => a.line - b.line || a.column - b.column);
  const found: (PlaceInSource | null)[] = places.map(() => null);
  const at = { i: 0 };
  let [line, column, source, sourceLine, sourceColumn] = [1, 0, 0, 0, 0];
  /** The last one of its line that says where it is from. */
  let last: PlaceInSource | null = null;
  let w = 0;
  /** Those that come before the segment at `until` get the last one there was. */
  const settle = (until: number) => {
    for (; w < wanted.length; w++) {
      const one = wanted[w] as (typeof wanted)[number];
      if (one.line > line || (one.line === line && one.column - 1 >= until)) return;
      if (one.line === line) found[one.i] = last;
    }
  };
  while (at.i < mappings.length && w < wanted.length) {
    const code = mappings.charCodeAt(at.i);
    if (code === SEMICOLON) {
      settle(Number.POSITIVE_INFINITY);
      line++;
      column = 0;
      last = null;
      at.i++;
      continue;
    }
    if (code === COMMA) {
      at.i++;
      continue;
    }
    column += numberAt(mappings, at);
    settle(column);
    const fields: number[] = [];
    let isWhole = !Number.isNaN(column);
    while (isWhole && at.i < mappings.length && ![COMMA, SEMICOLON].includes(mappings.charCodeAt(at.i))) {
      const field = numberAt(mappings, at);
      isWhole = !Number.isNaN(field);
      fields.push(field);
    }
    if (!isWhole) break;
    if (fields.length < 3) {
      last = null;
      continue;
    }
    source += fields[0] as number;
    sourceLine += fields[1] as number;
    sourceColumn += fields[2] as number;
    const file = sources[source];
    last = typeof file === "string" ? { file, line: sourceLine + 1, column: sourceColumn + 1 } : null;
  }
  settle(Number.POSITIVE_INFINITY);
  return found;
}
