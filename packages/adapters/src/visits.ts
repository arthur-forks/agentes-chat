/**
 * What an app's Visit asks of the browser on a connected computer (ADR 0411 §3, §4), as it goes to the runner. Every verb
 * there is stands here, and `readVisitCommand` is the gate: the runner does what it gives back and nothing else, whatever
 * the server sent, and the server asks it of an app's code first.
 */
import {
  APP_FILE_BYTES,
  APP_VISIT_ATTRIBUTES,
  APP_VISIT_CERTIFICATE_BYTES,
  APP_VISIT_ELEMENT_MAX_MS,
  APP_VISIT_HOLD_MS,
  APP_VISIT_PRESSES,
  APP_VISIT_SITES,
  APP_VISIT_TARGET_CHARS,
  APP_VISIT_TEXT_CHARS,
  APP_VISIT_URL_CHARS,
} from "./app-guards";

import type { BrowserCaptchaApplyRequest, MachineReplies } from "./machine-protocol";
import { parseSecretBox, type SecretBox } from "./secret-box";

/** An element: a CSS selector, or a role with its exact name. */
export type VisitTarget = string | { role: string; name: string };

export type VisitCommand =
  | { verb: "goto"; url: string }
  | { verb: "click"; target: VisitTarget }
  | { verb: "fill"; target: VisitTarget; text: string }
  | VisitSecretCommand
  | { verb: "select"; target: VisitTarget; value: string }
  | { verb: "press"; key: string }
  | { verb: "waitFor"; target: VisitTarget; timeoutMs?: number }
  | { verb: "text"; target: VisitTarget }
  | { verb: "attr"; target: VisitTarget; name: string }
  | { verb: "all"; target: VisitTarget; attributes: string[] }
  | { verb: "html"; target: VisitTarget }
  | VisitFileCommand
  | VisitUploadCommand;
/**
 * Types a field of an account (ADR 0411 §8), only on a page of `hosts`. The server alone makes one: `box` is the value
 * sealed to the key `visit.key` gave (`visitSecretAad`), and an app's code names the field, never the value.
 */
export interface VisitSecretCommand {
  verb: "fillSecret";
  target: VisitTarget;
  hosts: string[];
  keyId: string;
  box: SecretBox;
}
/**
 * The certificate a Visit's browser shows (ADR 0411 §9), to `hosts` and to no other address. `box`: a `VisitCertificateFile`
 * as JSON, sealed to the key `visit.key` gave before the Visit opened (`visitCertificateAad`).
 */
export interface VisitCertificate {
  /** Each an exact name, with its port where that isn't 443. */
  hosts: string[];
  keyId: string;
  box: SecretBox;
}
/** One packed for this Visit alone. */
export interface VisitCertificateFile {
  /** PKCS#12, in base64. */
  file: string;
  password: string;
  /** The common name of its subject, by which Chrome is told of it. Null: it has none. */
  name: string | null;
}
/**
 * Makes a file on the computer (ADR 0411 §11), of `most` bytes: it stays in the Visit's own folder until `visit.send` or
 * whatever the Visit does next. The server alone makes one, for `most` is what the store takes.
 */
export type VisitFileCommand =
  | { verb: "screenshot"; most: number }
  | { verb: "pdf"; most: number }
  /** What a press on `from`, or going to its `url`, has the site send. `timeoutMs`: until it begins to come. */
  | { verb: "download"; from: VisitTarget | { url: string }; most: number; timeoutMs?: number };
/** Puts a file of the app's in a field of the page. The server alone makes one: `pull` is good for one fetch by this computer. */
export interface VisitUploadCommand {
  verb: "upload";
  target: VisitTarget;
  file: { pull: string; name: string; size: number; sha256: string };
}
export type VisitVerb = VisitCommand["verb"];
/** The verbs an app's code never sends as they are: the server makes their commands of what it asked. */
const OF_SERVER = ["fillSecret", "screenshot", "pdf", "download", "upload"] as const;
type OfServer = (typeof OF_SERVER)[number];
export const isOfServer = (command: VisitCommand): command is Extract<VisitCommand, { verb: OfServer }> =>
  (OF_SERVER as readonly string[]).includes(command.verb);

/** One match of `all`. An attribute it hasn't is null. */
export interface VisitRow {
  text: string;
  attributes: Record<string, string | null>;
}
/** A file that waits in the Visit's folder on its computer. `name`: as the site calls it. */
export interface VisitFile {
  file: string;
  name: string;
  size: number;
}
/** What a command answers: the text or attribute it read, the rows of `all`, the file it made, null for one that only acts. */
export type VisitValue = string | null | { rows: VisitRow[]; cut: boolean } | VisitFile;
/** Where `visit.send` sends one: the server's own id for it, and how large each part is but the last. */
export interface VisitFileTo {
  id: string;
  partSize: number;
}
/** The path at the server that takes a part of it. Whoever holds the computer's token makes the address, of the id alone. */
export const visitFilePart = (id: string, number: number) => `/api/machines/visit-files/${id}/parts/${number}`;

/** Why the computer closed a Visit's browser: what `visit_expired` says in its `reason`. */
export const VISIT_ENDS = ["idle", "time", "commands", "made_way", "browser_gone", "computer_restarted"] as const;
export type VisitEnd = (typeof VISIT_ENDS)[number];

/** Of the closed list of codes that an app's code meets (ADR 0403 §3), those a command of a Visit can be refused with. */
export interface VisitRefusal {
  code:
    | "navigation_stalled"
    | "insecure_address"
    | "host_not_approved"
    | "element_not_found"
    | "field_masked"
    | "visit_expired"
    | "invalid_input"
    | "answer_too_large"
    | "message_too_large";
  /** The address, the host or the element. */
  what?: string;
  reason?: string;
  /** With `element_not_found`: how long it was waited for. */
  seconds?: number;
}
export type VisitAnswer = { value: VisitValue } | { refused: VisitRefusal };

/** `busy`: no browser is free for it now, or, with `why`, another Visit has its profile open. */
export type VisitOpened = { opened: true } | { busy: true; why?: "profile_in_use" };

/**
 * Who has a Visit's browser (ADR 0411 §10): its app's code, or nobody yet, a person or an agent in its place. While it isn't
 * the code's, no command of the code runs and its time as a Visit stands still. A person's idle time runs.
 */
export const VISIT_HOLDERS = ["code", "nobody", "person", "agent"] as const;
export type VisitHolder = (typeof VISIT_HOLDERS)[number];
/** `held` false: its browser isn't there any more, and why where the computer knows. */
export type VisitHeld = { held: true } | { held: false; reason?: VisitEnd };

/**
 * What a Visit's page shows, as a JPEG in base64, with dots where a typed value would be. `mark` stands for this very
 * picture: named in the next question, that one is answered as the page shows another, or with `same` after a while.
 */
export interface VisitLook {
  mark: string;
  data: string;
  /** Of the page, in its own pixels: where a person's press lands. */
  width: number;
  height: number;
  /** The site's name and the page's title, a typed value masked. */
  host: string;
  title: string;
  /** What the page says, where that was asked for. */
  words?: string;
}
export type VisitSeen = { look: VisitLook } | { same: true } | { gone: true };
/** How a person's keys and presses went. `kept`: some would have changed what the platform typed, and did nothing. */
export type VisitHanded = { did: true; kept?: true } | { gone: true };

/** An element of what an agent saw last, by the number that `VisitScreen` gives it. */
export interface VisitSpot {
  seen: string;
}
/**
 * What an agent that has a Visit asks of its page (ADR 0411 §10): every way there is, read by `readVisitDrive`. None runs a
 * script, and none asks for a cookie, the page's storage, a file or another tab. What acts answers with the page after it.
 */
export type VisitDrive =
  | { does: "see" }
  | { does: "open"; url: string }
  | { does: "back" }
  /** `holdMs`: the button stays down that long. */
  | { does: "click"; at: VisitSpot; holdMs?: number }
  | { does: "hover"; at: VisitSpot }
  | { does: "check"; at: VisitSpot; on: boolean }
  | { does: "fill"; at: VisitSpot; text: string }
  | { does: "select"; at: VisitSpot; value: string }
  | { does: "press"; key: string; count: number; intervalMs: number }
  /** In the page's pixels, of the page itself or of what scrolls at `at`. */
  | { does: "scroll"; x: number; y: number; at?: VisitSpot }
  /** As `VisitSecretCommand`: the server alone makes one, for a field of the Visit's own account. */
  | { does: "secret"; at: VisitSpot; hosts: string[]; keyId: string; box: SecretBox }
  /** The text that shows there, or on the whole page, or all matches, past the first `from` characters or matches. */
  | { does: "read"; css: string | null; all: boolean; from: number }
  | { does: "wait"; css: string; ms: number }
  /** Automatic verification (ADR 0040 §23): what it looks for, and what it puts there. */
  | { does: "captcha" }
  | { does: "solve"; request: BrowserCaptchaApplyRequest };

/** A page in words, a line for each thing on it as `agent-browser` writes them, with dots where a typed value would be. */
export interface VisitScreen {
  url: string;
  text: string;
  /** There was more. */
  cut?: true;
}
export interface VisitMatch {
  text: string;
  label?: string;
  href?: string;
  src?: string;
  alt?: string;
}
/** `screen` null: the page went on to another as it was looked at. `host`: where a secret was typed. */
export type VisitDriven =
  | { screen: VisitScreen | null; host?: string }
  | { text: string | null; more?: true }
  | { items: VisitMatch[]; more?: true }
  | { found: boolean }
  | { captcha: MachineReplies["browser.captcha.detect"] }
  | { solved: MachineReplies["browser.captcha.apply"] }
  | { refused: VisitRefusal }
  | { gone: true; reason?: VisitEnd };

/** A browser profile an app comes back to (ADR 0411 §7). Which client it is for only the app knows. */
export interface VisitProfile {
  id: string;
  /** ISO. */
  usedAt: string;
  bytes: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, most: number, least = 1): string | null =>
  typeof v === "string" && v.length >= least && v.length <= most ? v : null;

/**
 * How a computer knows a profile: a SHA-256 of the app and the key its code gave. The key is often a client's name or
 * number, and no computer is told it.
 */
export const isVisitProfileKey = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

export function readVisitTarget(v: unknown): VisitTarget | null {
  if (!isRecord(v)) return text(v, APP_VISIT_TARGET_CHARS);
  const name = text(v.name, APP_VISIT_TARGET_CHARS);
  return typeof v.role === "string" && /^[a-zA-Z]{1,40}$/.test(v.role) && name !== null ? { role: v.role, name } : null;
}
const readName = (v: unknown) => (typeof v === "string" && /^[a-zA-Z_:][\w:.-]{0,99}$/.test(v) ? v : null);

const NAMED = "Enter|Tab|Escape|Backspace|Delete|Space|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)";
/**
 * The keys `press` takes: one by name or one character, with Shift, and with Control, Alt or Meta a named one or `a`. None
 * that copies, cuts or pastes: on some computers the clipboard is the person's own.
 */
const KEY = new RegExp(
  `^(?:(?:Shift\\+)?(?:${NAMED}|[^\\s\\p{C}])|(?:(?:Control|Alt|Meta|Shift)\\+){1,4}(?:${NAMED}|[aA]))$`,
  "u",
);
const cuts = (key: string) => key.includes("Shift+") && key.endsWith("Delete");

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isVisitFileId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isUpTo = (v: unknown, most: number, least = 0): v is number =>
  Number.isInteger(v) && Number(v) >= least && Number(v) <= most;
export function readVisitFileTo(v: unknown): VisitFileTo | null {
  if (!isRecord(v) || !isVisitFileId(v.id) || !isUpTo(v.partSize, APP_FILE_BYTES, 1)) return null;
  return { id: v.id, partSize: v.partSize };
}
/** What a computer says of a file it made: weighed as anything it says, for the app's room is taken by it. */
export function readVisitFile(v: unknown): VisitFile | null {
  if (!isRecord(v) || !isVisitFileId(v.file) || !isUpTo(v.size, Number.MAX_SAFE_INTEGER)) return null;
  const name = text(v.name, NAME_CHARS);
  return name === null ? null : { file: v.file, name, size: v.size };
}
/** Longer than any system's names are. */
const NAME_CHARS = 1000;
/** A name that is one and leads nowhere, on any computer. */
const isFileName = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[^\p{Cc}\p{Cs}/\\:*?"<>|]+$/u.test(v) &&
  !/^\.*$|[. ]$/.test(v) &&
  new Blob([v]).size <= 255;

function readFrom(v: unknown): VisitTarget | { url: string } | null {
  if (!isRecord(v) || !("url" in v)) return readVisitTarget(v);
  const url = text(v.url, APP_VISIT_URL_CHARS);
  return url === null ? null : { url };
}
function readFileCommand(v: Record<string, unknown>): VisitFileCommand | null {
  const { verb, most, timeoutMs } = v;
  if (!isUpTo(most, APP_FILE_BYTES, 1)) return null;
  if (verb !== "download") return { verb: verb === "pdf" ? verb : "screenshot", most };
  const from = readFrom(v.from);
  if (from === null || (timeoutMs !== undefined && !isUpTo(timeoutMs, APP_VISIT_ELEMENT_MAX_MS))) return null;
  return { verb, from, most, ...(timeoutMs === undefined ? {} : { timeoutMs }) };
}

/** The certificate a Visit is to open with. Null: it is none. */
export function readVisitCertificate(v: unknown): VisitCertificate | null {
  if (!isRecord(v)) return null;
  const [hosts, box] = [readVisitSites(v.hosts), parseSecretBox(v.box, APP_VISIT_CERTIFICATE_BYTES)];
  if (!hosts || hosts.some((host) => host.includes("*")) || !box || typeof v.keyId !== "string") return null;
  return v.keyId.length <= 40 ? { hosts, keyId: v.keyId, box } : null;
}
/** What its box holds. */
export function readVisitCertificateFile(json: string): VisitCertificateFile | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(v) || typeof v.file !== "string" || typeof v.password !== "string") return null;
  const isWhole = v.file.length > 0 && /^[\w-]{1,200}$/.test(v.password);
  return isWhole ? { file: v.file, password: v.password, name: typeof v.name === "string" ? v.name : null } : null;
}

/** The command, made of its known parts alone, or null: it is none. */
export function readVisitCommand(v: unknown): VisitCommand | null {
  if (!isRecord(v)) return null;
  const { verb } = v;
  if (verb === "goto") {
    const url = text(v.url, APP_VISIT_URL_CHARS);
    return url === null ? null : { verb, url };
  }
  if (verb === "press")
    return typeof v.key === "string" && KEY.test(v.key) && !cuts(v.key) ? { verb, key: v.key } : null;
  if (verb === "screenshot" || verb === "pdf" || verb === "download") return readFileCommand(v);
  const target = readVisitTarget(v.target);
  if (target === null) return null;
  switch (verb) {
    case "upload": {
      const { pull, name, size, sha256 } = isRecord(v.file) ? v.file : {};
      const isWhole = isVisitFileId(pull) && isFileName(name) && isUpTo(size, APP_FILE_BYTES);
      if (!isWhole || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return null;
      return { verb, target, file: { pull, name, size, sha256 } };
    }
    case "click":
    case "text":
    case "html":
      return { verb, target };
    case "fill": {
      const filled = text(v.text, APP_VISIT_TEXT_CHARS, 0);
      return filled === null ? null : { verb, target, text: filled };
    }
    case "fillSecret": {
      const [hosts, box] = [readVisitSites(v.hosts), parseSecretBox(v.box)];
      const isWhole = hosts !== null && box !== null && typeof v.keyId === "string" && v.keyId.length <= 40;
      return isWhole ? { verb, target, hosts, keyId: String(v.keyId), box } : null;
    }
    case "select": {
      const value = text(v.value, APP_VISIT_TARGET_CHARS, 0);
      return value === null ? null : { verb, target, value };
    }
    case "waitFor": {
      const { timeoutMs } = v;
      if (timeoutMs === undefined) return { verb, target };
      return isUpTo(timeoutMs, APP_VISIT_ELEMENT_MAX_MS) ? { verb, target, timeoutMs } : null;
    }
    case "attr": {
      const name = readName(v.name);
      return name === null ? null : { verb, target, name };
    }
    case "all": {
      if (!Array.isArray(v.attributes) || v.attributes.length > APP_VISIT_ATTRIBUTES) return null;
      const attributes = v.attributes.map(readName);
      return attributes.every((name) => name !== null) ? { verb, target, attributes } : null;
    }
    default:
      return null;
  }
}

/** The number of an element: made by the computer, so nothing else is one. */
const readSpot = (v: unknown): VisitSpot | null =>
  isRecord(v) && typeof v.seen === "string" && /^e[1-9]\d{0,8}$/.test(v.seen) ? { seen: v.seen } : null;
const upTo = (v: unknown, most: number, otherwise: number): number | null =>
  v === undefined ? otherwise : isUpTo(v, most) ? v : null;
const SCROLLS = 10_000;

/** What an agent asks, made of its known parts alone, or null: it is nothing of the kind. */
export function readVisitDrive(v: unknown): VisitDrive | null {
  if (!isRecord(v)) return null;
  const { does } = v;
  switch (does) {
    case "see":
    case "back":
    case "captcha":
      return { does };
    case "open": {
      const url = text(v.url, APP_VISIT_URL_CHARS);
      return url === null ? null : { does, url };
    }
    case "press": {
      const pressed = readVisitCommand({ verb: "press", key: v.key });
      const [count, intervalMs] = [upTo(v.count, APP_VISIT_PRESSES, 1), upTo(v.intervalMs, 1000, 0)];
      if (pressed?.verb !== "press" || !count || intervalMs === null) return null;
      return { does, key: pressed.key, count, intervalMs };
    }
    case "read": {
      const css = v.css === null ? null : text(v.css, APP_VISIT_TARGET_CHARS);
      const from = upTo(v.from, Number.MAX_SAFE_INTEGER, 0);
      return (css === null && v.css !== null) || from === null ? null : { does, css, all: v.all === true, from };
    }
    case "wait": {
      const [css, ms] = [text(v.css, APP_VISIT_TARGET_CHARS), upTo(v.ms, APP_VISIT_ELEMENT_MAX_MS, 0)];
      return css === null || ms === null ? null : { does, css, ms };
    }
    case "solve":
      return isRecord(v.request) ? { does, request: v.request as unknown as BrowserCaptchaApplyRequest } : null;
    case "scroll": {
      const { x, y } = v;
      const isWhole = [x, y].every((n) => Number.isInteger(n) && Math.abs(Number(n)) <= SCROLLS);
      if (!isWhole) return null;
      const scrolls = { does, x: Number(x), y: Number(y) } as const;
      if (v.at === undefined) return scrolls;
      const over = readSpot(v.at);
      return over && { ...scrolls, at: over };
    }
  }
  const at = readSpot(v.at);
  if (!at) return null;
  switch (does) {
    case "hover":
      return { does, at };
    case "click": {
      const holdMs = upTo(v.holdMs, APP_VISIT_HOLD_MS, 0);
      return holdMs === null ? null : { does, at, ...(holdMs ? { holdMs } : {}) };
    }
    case "check":
      return typeof v.on === "boolean" ? { does, at, on: v.on } : null;
    case "fill":
    case "select": {
      const its = readVisitCommand({ verb: does, target: "*", text: v.text, value: v.value });
      if (its?.verb === "fill") return { does: "fill", at, text: its.text };
      return its?.verb === "select" ? { does: "select", at, value: its.value } : null;
    }
    case "secret": {
      const its = readVisitCommand({ verb: "fillSecret", target: "*", hosts: v.hosts, keyId: v.keyId, box: v.box });
      return its?.verb === "fillSecret" ? { does, at, hosts: its.hosts, keyId: its.keyId, box: its.box } : null;
    }
    default:
      return null;
  }
}

/** A name of two labels and more, `*.` before it or a port after it as `readAppHost` writes them: never an address or a bare name. */
const SITE = /^(?:\*\.)?(?:[a-z0-9_-]{1,63}\.)+(?=[a-z0-9-]*[a-z])[a-z0-9-]{1,63}(?::[1-9]\d{0,4})?$/;
const OWN = /(?:^|\.)(?:localhost|local|internal|home\.arpa|lan)(?::\d+)?$/;
export const isVisitSite = (site: unknown): site is string =>
  typeof site === "string" && site.length <= 270 && SITE.test(site) && !OWN.test(site);

/** The sites a Visit is held to, or null: without a list of them no browser opens. */
export const readVisitSites = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.length <= APP_VISIT_SITES && v.every(isVisitSite) ? v : null;
