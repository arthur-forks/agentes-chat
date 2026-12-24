/**
 * What an app's code answers a call with (`respond`, ADR 0406 §4), weighed: it goes out from the server's own address, so
 * nothing of it may act there as a page of ours, or reach a proxy before us as an order.
 */
import {
  APP_WEBHOOK_ANSWER_BYTES,
  APP_WEBHOOK_ANSWER_HEAD_BYTES,
  APP_WEBHOOK_ANSWER_HEADERS,
} from "@agenteschat/adapters";
import { z } from "zod";

export interface CallAnswer {
  status: number;
  headers: Record<string, string>;
  body: string | null;
}

/** With every answer of an address, whoever wrote it: whatever a browser makes of it, it runs nothing and frames nothing. */
const INERT = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
};
export const inert = (
  status: number,
  headers: Record<string, string> = {},
  body: string | null = null,
): CallAnswer => ({
  status,
  headers: { "cache-control": "no-store", ...headers, ...INERT },
  body,
});

/** Nobody listens there, or not now. Which of those it is, nobody outside is told. */
export const nobodyListens = () => inert(404);

/** What services read, and no browser takes for a page. */
const TYPES = new Set([
  "text/plain",
  "text/csv",
  "text/xml",
  "application/xml",
  "application/json",
  "application/x-www-form-urlencoded",
  "application/octet-stream",
]);
/** Beside the names a service reads (`X-…`, `Webhook-…`). */
const TAKEN = new Set(["content-type", "cache-control", "retry-after", "content-language"]);
/** Of those, what a browser or a proxy in front of the server obeys, and the platform's own. */
const OBEYED =
  /^x-(?:accel|sendfile|lighttpd|litespeed|reproxy|agentes|frame|content|xss|ua|dns|permitted|download|robots|forwarded|real-ip|powered-by)/;
const isTaken = (name: string) => TAKEN.has(name) || (/^(?:x|webhook)-[a-z0-9-]+$/.test(name) && !OBEYED.test(name));

const answer = z.object({
  status: z.number().int(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().optional(),
});

/** The answer as it goes out, or what is wrong with it, for whoever wrote the app. */
export function weighAnswer(given: unknown): CallAnswer | { wrong: string } {
  const read = answer.safeParse(given);
  if (!read.success) return { wrong: "respond answers { status, headers?, body? }, the body as text" };
  const { status, headers = {}, body = "" } = read.data;
  // Of the rest one sends a browser elsewhere from here, and one changes the connection.
  if (!((status >= 200 && status < 300) || (status >= 400 && status < 600)))
    return { wrong: `the status ${status}: it is one of 200 to 299 or 400 to 599` };
  const own = Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value] as const);
  if (own.length > APP_WEBHOOK_ANSWER_HEADERS)
    return { wrong: `${own.length} headers: an answer has at most ${APP_WEBHOOK_ANSWER_HEADERS}` };
  if (own.reduce((sum, [name, value]) => sum + name.length + value.length, 0) > APP_WEBHOOK_ANSWER_HEAD_BYTES)
    return { wrong: `its headers are over ${APP_WEBHOOK_ANSWER_HEAD_BYTES / 1024} KB` };
  const bytes = Buffer.byteLength(body);
  if (bytes > APP_WEBHOOK_ANSWER_BYTES)
    return { wrong: `a body of ${bytes} bytes: it is at most ${APP_WEBHOOK_ANSWER_BYTES / 1024} KB` };
  const its: Record<string, string> = { "content-type": "text/plain; charset=utf-8" };
  for (const [name, value] of own) {
    if (!isTaken(name)) return { wrong: `the header ${name.slice(0, 100)}, which an app's answer can't carry` };
    if (!/^[\x20-\x7e]*$/.test(value)) return { wrong: `the header ${name}: its value is plain letters on one line` };
    if (name !== "content-type") {
      its[name] = value;
      continue;
    }
    const type = value.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!TYPES.has(type))
      return { wrong: `the content type ${type.slice(0, 100)}: it is one of ${[...TYPES].join(", ")}` };
    // Its own words after the type are left out: the text is written as UTF-8, whatever they say.
    its[name] = type === "application/octet-stream" ? type : `${type}; charset=utf-8`;
  }
  const isEmpty = status === 204 || status === 205;
  if (isEmpty) delete its["content-type"];
  return inert(status, its, isEmpty ? null : body);
}
