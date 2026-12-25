/**
 * The CSV file that fills a collection of App accounts (ADR 0408 §7, "Add several"): a row an account, a column for the
 * key and one for each field. Hostile until read: nothing of a row is said back but its key and the place it is in, and a
 * file that can be read in two ways is refused whole.
 */
import { APP_ACCOUNTS_IN_ONE } from "@agenteschat/adapters";
import { ValidationError } from "../../errors";
import { type DeclaredAccount, fieldsOf } from "./approved";

export const KEY_COLUMN = "key";
/** Beside a certificate's column, which has the name of its file. */
const PASSWORD = "password";

interface Column {
  field: string;
  isPassword: boolean;
  /** What stands at its top in the file a person fills in. */
  title: string;
  /** What it may be called there: its title, and its field's name and label. */
  names: string[];
  isNeeded: boolean;
}

/** As a header is compared: a spreadsheet may change its case, and some computers how an accent is written. */
const same = (title: string) => title.normalize("NFC").trim().toLowerCase();
/** A label a spreadsheet would run as a formula, or that takes more than a line, gives way to the field's name. */
const isTitle = (label: string | undefined): label is string =>
  !!label?.trim() && !/^\s*[=+\-@]/.test(label) && !/\p{Cc}/u.test(label);

function columnsOf(declared: DeclaredAccount): Column[] {
  const taken = new Set([KEY_COLUMN]);
  const columns: Column[] = [];
  for (const [field, { label, field: kind }] of fieldsOf(declared)) {
    for (const isPassword of kind === "certificate" ? [false, true] : [false]) {
      const named = (name: string) => (isPassword ? `${name} ${PASSWORD}` : name);
      const names = [...(isTitle(label) ? [label.trim()] : []), field].map(named);
      const title = names.find((name) => !taken.has(same(name))) ?? `${named(field)} (${columns.length + 1})`;
      taken.add(same(title));
      columns.push({ field, isPassword, title, names, isNeeded: !isPassword });
    }
  }
  return columns;
}
/** The first line of the file a person fills in. */
export const severalColumns = (declared: DeclaredAccount): string[] => [
  KEY_COLUMN,
  ...columnsOf(declared).map(({ title }) => title),
];

/** One account of the file. */
export interface SeveralRow {
  /** Where a spreadsheet shows it. */
  row: number;
  key: string;
  /** What is in each field's column: of a certificate the name of its file. */
  fields: Record<string, string>;
  /** Of a certificate: what opens its file. */
  passwords: Record<string, string>;
  /** Something stands past the last column, so a cell of it may be in the place of another. */
  isWide: boolean;
}

const refused = (code: string, message: string, params?: Record<string, string | number>) =>
  new ValidationError(message, `workspace_app.accounts_file_${code}`, params);

/** The text of a file. One that isn't UTF-8 could be read as another's letters, and a password with them kept wrong. */
function textOf(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff;
  try {
    const text = new TextDecoder(utf16 === true ? "utf-16be" : utf16 || "utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {}
  throw refused("encoding", "The file isn't a CSV file in UTF-8");
}

const SEPARATORS = [",", ";", "\t"];
/** What its first line separates its columns with, which depends on where the spreadsheet runs. */
function separatorOf(text: string): string {
  const counts = new Map(SEPARATORS.map((one) => [one, 0]));
  let isQuoted = false;
  for (const c of text) {
    if (c === '"') isQuoted = !isQuoted;
    else if (!isQuoted && (c === "\n" || c === "\r")) break;
    else if (!isQuoted && counts.has(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return SEPARATORS.reduce((most, one) => ((counts.get(one) ?? 0) > (counts.get(most) ?? 0) ? one : most));
}

/**
 * Its lines that hold something, each with its number (RFC 4180): a cell in quotes may hold separators, line breaks and
 * doubled quotes. It stops past `max`: a file of a million lines is never read whole. A quote that never closes, or that
 * something follows, would take other accounts into one cell, so the file is refused.
 */
function* linesOf(text: string, separator: string, max: number): Generator<{ row: number; cells: string[] }> {
  let at = 0;
  let row = 1;
  let found = 0;
  while (at < text.length && found < max) {
    const cells: string[] = [];
    for (;;) {
      let cell = "";
      if (text[at] === '"') {
        for (;;) {
          const end = text.indexOf('"', at + 1);
          if (end === -1) throw refused("quote", "A quote in the file never closes", { row });
          cell += text.slice(at + 1, end);
          at = end + 1;
          if (text[at] !== '"') break;
          cell += '"';
        }
        if (at < text.length && ![separator, "\n", "\r"].includes(text[at] as string))
          throw refused("quote", "A quote in the file closes before its cell ends", { row });
      } else {
        const from = at;
        while (at < text.length && text[at] !== separator && text[at] !== "\n" && text[at] !== "\r") at++;
        cell = text.slice(from, at);
      }
      cells.push(cell);
      if (text[at] !== separator) break;
      at++;
    }
    if (text[at] === "\r" && text[at + 1] === "\n") at++;
    at++;
    if (cells.some((cell) => cell.trim())) {
      found++;
      yield { row, cells };
    }
    row++;
  }
}

/** A column as a spreadsheet names it: "C", "AA". */
const letterOf = (at: number): string =>
  at < 26 ? String.fromCharCode(65 + at) : letterOf(Math.floor(at / 26) - 1) + letterOf(at % 26);

/** The accounts a file has, or what is wrong with it as a whole. */
export function readSeveral(bytes: Uint8Array, declared: DeclaredAccount): SeveralRow[] {
  const whole = textOf(bytes);
  const [first = "", separates] = /^sep=(.)(?:\r\n|\r|\n|$)/i.exec(whole) ?? [];
  const text = whole.slice(first.length);
  // The line that says what separates the others is none of a spreadsheet's.
  const lines = linesOf(text, separates ?? separatorOf(text), APP_ACCOUNTS_IN_ONE + 2);
  const header = lines.next();
  if (header.done) throw refused("empty", "The file has no accounts");

  const columns = columnsOf(declared);
  const titles = header.value.cells.map(same);
  const named = (title: string) =>
    columns.find((one) => same(one.title) === title) ??
    columns.find(({ names }) => names.some((name) => same(name) === title));
  const at = new Map<number, Column | "key">();
  if (!titles.includes(KEY_COLUMN))
    throw refused("no_key", "The file has no column for the key", { column: KEY_COLUMN });
  for (const [i, title] of titles.entries()) {
    if (!title) continue;
    const column = title === KEY_COLUMN ? ("key" as const) : named(title);
    // Said by its place: where the first line was left out, what stands there is somebody's password.
    if (!column) throw refused("unknown_column", "The account has no such field", { column: letterOf(i) });
    if ([...at.values()].includes(column))
      throw refused("same_column", "Two columns are the same", { column: letterOf(i) });
    at.set(i, column);
  }
  const missing = columns.find((column) => column.isNeeded && ![...at.values()].includes(column));
  if (missing) throw refused("missing_column", "A column is missing", { column: missing.title });

  const rows: SeveralRow[] = [];
  for (const { row, cells } of lines) {
    if (rows.length === APP_ACCOUNTS_IN_ONE)
      throw refused("rows", "The file has more accounts than a collection keeps", { max: APP_ACCOUNTS_IN_ONE });
    const one: SeveralRow = { row, key: "", fields: {}, passwords: {}, isWide: false };
    for (const [i, cell] of cells.entries()) {
      const column = at.get(i);
      if (column === "key") one.key = cell.trim();
      else if (column) (column.isPassword ? one.passwords : one.fields)[column.field] = cell;
      else if (cell.trim()) one.isWide = true;
    }
    rows.push(one);
  }
  if (rows.length === 0) throw refused("empty", "The file has no accounts");
  return rows;
}
