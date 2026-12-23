/** `ctx.sql`: an app's statements as the server hears them, and its answers as the app's code reads them. */
import type { Sql, UntypedRow } from "./types";

/** Where the platform answers what a call asks of it. No name ends in `.invalid`, so it is never a service's address. */
export const PLATFORM_URL = "http://platform.invalid";

/** One statement on its way: its text, then its values as PostgreSQL reads them. */
export type SentStatement = [text: string, ...values: (string | null)[]];
export interface SqlRequest {
  statements: SentStatement[];
  /** In a Step: how many trips with these same texts it made before. It tells a write done already from the next one. */
  nth?: number;
}
/** A statement that answers rows, each value as PostgreSQL wrote it, or one that answers a count alone. */
export type SqlAnswer =
  | { types: string[]; names: string[]; rows: (string | null)[][]; count: number }
  | { count: number };

const hex = (bytes: Uint8Array) => {
  let text = "\\x";
  for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
  return text;
};
const unhex = (text: string) => {
  const bytes = new Uint8Array((text.length - 2) / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(text.slice(2 + i * 2, 4 + i * 2), 16);
  return bytes;
};

/** A value as PostgreSQL reads it where it stands: a list is an array of its own, and a list of objects or an object JSON. */
export function sent(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  switch (typeof value) {
    case "string":
      return value;
    case "number":
    case "bigint":
    case "boolean":
      return String(value);
    case "object":
      if (value instanceof Date) return value.toISOString();
      if (value instanceof ArrayBuffer) return hex(new Uint8Array(value));
      if (ArrayBuffer.isView(value)) return hex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      return Array.isArray(value) && !value.some(isPlain) ? sentList(value) : JSON.stringify(value);
    default:
      throw new TypeError(`a statement takes no ${typeof value} as a value`);
  }
}
const isPlain = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  !(Array.isArray(value) || value instanceof Date || value instanceof ArrayBuffer || ArrayBuffer.isView(value));
const sentList = (list: unknown[]): string =>
  `{${list
    .map((one) => {
      if (Array.isArray(one)) return sentList(one);
      const text = sent(one);
      return text === null ? "NULL" : `"${text.replace(/["\\]/g, "\\$&")}"`;
    })
    .join(",")}}`;

const asIs = (text: string) => text;
/** In UTC, as the server writes every one of them. */
const moment = (text: string) => text.replace(/\+00:00$/, "Z");
/** Any other type is its text: a `bigint` and a `numeric` too, which a number of JavaScript's would round. */
const READ: Record<string, (text: string) => unknown> = {
  smallint: Number,
  integer: Number,
  real: Number,
  "double precision": Number,
  boolean: (text) => text === "true",
  bytea: unhex,
  json: JSON.parse,
  jsonb: JSON.parse,
  "timestamp with time zone": moment,
};
const LONG_NUMBERS = new Set(["bigint", "numeric"]);

const reader = (type: string): ((text: string) => unknown) => {
  if (!type.endsWith("[]")) return READ[type] ?? asIs;
  const one = type.slice(0, -2);
  // An array comes as JSON, its numbers as they are.
  if (one === "json" || one === "jsonb") return JSON.parse;
  if (LONG_NUMBERS.has(one)) return (text) => JSON.parse(text.replace(/-?\d[\d.]*/g, '"$&"'));
  const read = READ[one];
  const each = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(each) : typeof value === "string" && read ? read(value) : value;
  return (text) => each(JSON.parse(text));
};

/** A statement's answer as `ctx.sql` gives it. */
export function received(answer: SqlAnswer): { rows: UntypedRow[]; count: number } {
  if (!("rows" in answer)) return { rows: [], count: answer.count };
  const readers = answer.types.map(reader);
  const rows = answer.rows.map((row) =>
    Object.fromEntries(row.map((text, i) => [answer.names[i] as string, text === null ? null : readers[i]?.(text)])),
  );
  return { rows, count: answer.count };
}

/** `nthOf`: counts what a Step asks for, by what it asks. Left out: no Step asks. */
export function sqlWith(nthOf?: (what: string) => number): Sql {
  const ask = async (statements: readonly (readonly [string, ...unknown[]])[]) => {
    const body: SqlRequest = {
      statements: statements.map(([text, ...values]) => [String(text), ...values.map(sent)] as SentStatement),
      nth: nthOf?.(JSON.stringify(["sql", ...statements.map(([text]) => String(text))])),
    };
    const response = await fetch(`${PLATFORM_URL}/sql`, { method: "POST", body: JSON.stringify(body) });
    return ((await response.json()) as SqlAnswer[]).map(received);
  };
  return Object.freeze({
    async exec(query: string, ...params: unknown[]) {
      const [answer] = await ask([[query, ...params]]);
      return answer as { rows: never[]; count: number };
    },
    batch: (statements: [query: string, ...params: unknown[]][]) => ask(statements),
  });
}
