/**
 * Stand-ins (ADR 0408 §3): what an app's code holds in place of a secret, the secret in its place in what goes to the
 * account's hosts, and the Stand-in back in its place in what a service answers. A match of patterns and no more: a
 * Stand-in cut in two or encoded goes out as it is, and an encoded copy of a secret comes in as it is.
 */
import { APP_MASKED_CHARS } from "@agenteschat/adapters";

/**
 * Letters and digits alone, so that it reads the same in an address, a header, JSON and a form. Nobody can guess one:
 * whoever wrote it in a text that an app passes on to the account's service would have the secret put there.
 */
export const makeStandIn = () => `standin_${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")}`;

/** Every one a text holds, whosever it is. */
export const standInsIn = (text: string): string[] => text.match(/standin_[0-9a-f]{48}/g) ?? [];

/** One value of an account as the server uses it. */
export interface HeldValue {
  field: string;
  standIn: string;
  value: string;
  /** `hidden`: the app's code never sees it. Of the others `secret` is still kept out of its log. */
  kind: "hidden" | "secret" | "plain";
  /** The Vault item it was read from. */
  itemId?: string;
}

type Write = (value: string) => string;
const asIs: Write = (value) => value;
const inJson: Write = (value) => JSON.stringify(value).slice(1, -1);
const inForm: Write = (value) => new URLSearchParams([["", value]]).toString().slice(1);
const inXml: Write = (value) => value.replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);

/** A text with each Stand-in's value in its place. Null: it holds none. */
type Put = (text: string, write: Write) => string | null;

/** An address with the values in its path and query. Its host never holds one: that is what was approved. */
function swapUrl(url: URL, put: Put): URL {
  const now = new URL(url);
  now.pathname = put(url.pathname, encodeURIComponent) ?? url.pathname;
  now.search = put(url.search, encodeURIComponent) ?? url.search;
  return now;
}

/** A header carries bytes: any other letter goes out in UTF-8, as every client sends it. */
const inHeader: Write = (value) => Buffer.from(value, "utf8").toString("latin1");
const BASIC = /^(basic\s+)([a-z0-9+/=]+)$/i;

/** The name and password of a header that sends them as `Basic`, which is one text in base64. */
export const basicPair = (header: string) => Buffer.from(BASIC.exec(header)?.[2] ?? "", "base64").toString("utf8");

/** What was made of the values in one, where a name and password were put together. */
function swapHeaders(headers: Headers, put: Put): Masked[] {
  const made: Masked[] = [];
  for (const [name, given] of [...headers]) {
    const [, basic = "", coded = ""] = BASIC.exec(given) ?? [];
    const pair = put(basicPair(given), asIs);
    if (pair) {
      const sent = Buffer.from(pair, "utf8").toString("base64");
      headers.set(name, basic + sent);
      made.push({ find: sent, put: coded });
      continue;
    }
    const now = put(given, inHeader);
    if (now !== null) headers.set(name, now);
  }
  return made;
}

const typeOf = (headers: Headers) => (headers.get("content-type") ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
const isXml = (type: string) => /^(application|text)\/xml$|\+xml$/.test(type);
const FORM = "application/x-www-form-urlencoded";
/** What of a request or an answer is read as text: JSON, a form or any kind of text. */
export function isReadAsText(headers: Headers): boolean {
  const type = typeOf(headers);
  return /^text\/|^application\/([\w.-]+\+)?json$|^multipart\/form-data$/.test(type) || type === FORM || isXml(type);
}

/** A whole body with the values in it, each written as its type wants it. */
function swapBody(body: Uint8Array, headers: Headers, put: Put): Uint8Array {
  const type = typeOf(headers);
  const write = /json$/.test(type) ? inJson : type === FORM ? inForm : isXml(type) ? inXml : asIs;
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  // As bytes: a file in the same form isn't text.
  const now = put(bytes.toString("latin1"), (value) => Buffer.from(write(value), "utf8").toString("latin1"));
  return now === null ? body : Buffer.from(now, "latin1");
}

/** What puts these values into one request, and remembers which of them went in. */
export function createSwap(held: readonly HeldValue[]) {
  const used = new Set<HeldValue>();
  const put: Put = (text, write) => {
    let now = text;
    for (const one of held) {
      if (!now.includes(one.standIn)) continue;
      used.add(one);
      now = now.replaceAll(one.standIn, () => write(one.value));
    }
    return now === text ? null : now;
  };
  return {
    used,
    url: (url: URL) => swapUrl(url, put),
    /** Changes them in place. Throws a `TypeError` for a value no header can hold. */
    headers: (headers: Headers) => swapHeaders(headers, put),
    body: (body: Uint8Array, headers: Headers) => swapBody(body, headers, put),
  };
}

/** A text to look for and what takes its place. */
export interface Masked {
  find: string;
  put: string;
}

const lower: Write = (value) => value.replace(/%[0-9A-F]{2}/g, (one) => one.toLowerCase());
const ascii: Write = (value) =>
  value.replace(/[^\0-\x7f]/g, (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}`);
/** A value as a service writes it back: as it is, in JSON by any of its ways, in an address or in a form. */
const WAYS: Write[] = [
  asIs,
  inJson,
  (value) => inJson(value).replaceAll("/", "\\/"),
  (value) => ascii(inJson(value)),
  (value) => ascii(inJson(value)).replaceAll("/", "\\/"),
  encodeURIComponent,
  (value) => lower(encodeURIComponent(value)),
  inForm,
  (value) => lower(inForm(value)),
];
/** What to look for of these values. `as`: what takes their place, their Stand-in unless it says otherwise. */
export function maskedOf(held: readonly HeldValue[], as?: string): Masked[] {
  const found = new Map<string, string>();
  for (const { value, standIn } of held)
    if (value.length >= APP_MASKED_CHARS)
      for (const way of WAYS) if (!found.has(way(value))) found.set(way(value), as ?? standIn);
  // The longest first: one value may begin another.
  return [...found].map(([find, put]) => ({ find, put })).sort((a, b) => b.find.length - a.find.length);
}

/** A text with none of them in it. */
export const maskText = (text: string, masked: readonly Masked[]) =>
  masked.reduce((now, { find, put }) => now.replaceAll(find, () => put), text);

/** Looks through bytes as they pass, holding back no more than what may be the start of one. */
export function createByteMask(masked: readonly Masked[]) {
  const patterns = masked.map(({ find, put }) => ({ find: Buffer.from(find, "utf8"), put: Buffer.from(put, "utf8") }));
  let held: Buffer = Buffer.alloc(0);

  /** Where in `all`, from `from` on, a pattern begins that its end cuts off. Its length: nowhere. */
  const cutOff = (all: Buffer, from: number) => {
    let at = all.length;
    for (const { find } of patterns)
      for (let i = Math.max(from, all.length - find.length + 1); i < at; i++)
        if (all[i] === find[0] && all.compare(find, 0, all.length - i, i) === 0) at = i;
    return at;
  };
  const pass = (piece: Uint8Array, isLast: boolean): Uint8Array => {
    const given = Buffer.from(piece.buffer, piece.byteOffset, piece.byteLength);
    const all = held.length > 0 ? Buffer.concat([held, given]) : given;
    const out: Uint8Array[] = [];
    const next = patterns.map(({ find }) => all.indexOf(find));
    let from = 0;
    let end = isLast ? all.length : cutOff(all, 0);
    for (;;) {
      let first = -1;
      for (const [i, { find }] of patterns.entries()) {
        if (next[i] !== -1 && (next[i] as number) < from) next[i] = all.indexOf(find, from);
        const at = next[i] as number;
        if (at !== -1 && (first === -1 || at < (next[first] as number))) first = i;
      }
      const at = first === -1 ? all.length : (next[first] as number);
      // Another one that began no later may still turn out to be there.
      if (first === -1 || (at >= end && !isLast)) break;
      const { find, put } = patterns[first] as (typeof patterns)[number];
      out.push(all.subarray(from, at), put);
      from = at + find.length;
      if (!isLast && end < from) end = cutOff(all, from);
    }
    out.push(all.subarray(from, end));
    held = Buffer.from(all.subarray(end));
    return Buffer.concat(out);
  };
  return { pass: (piece: Uint8Array) => pass(piece, false), end: () => pass(new Uint8Array(), true) };
}

/** An answer's headers with none of them in it. A header is bytes: what isn't plain letters comes in as UTF-8 read apart. */
export function maskHeaders(headers: Headers, masked: readonly Masked[]): Headers {
  const every = masked.flatMap((one) => [one, { ...one, find: Buffer.from(one.find, "utf8").toString("latin1") }]);
  const now = new Headers();
  for (const [name, value] of headers) now.append(name, maskText(value, every));
  return now;
}
