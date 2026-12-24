/** Whether a call was signed with a webhook's secret (ADR 0406 §4), over the bytes it came with. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { APP_WEBHOOK_SIGNED_WITHIN_MS } from "@agenteschat/adapters";
import { randomToken } from "../../crypto";
import type { DeclaredWebhook } from "./approved";

export type Signed = Exclude<DeclaredWebhook["signature"], { signature: "none" }>;

const HEX = /^[0-9a-f]{64}$/i;
/** 32 bytes, as base64 writes them. */
const BASE64 = /^[A-Za-z0-9+/]{43}=$/;
const digestOf = (text: string) =>
  HEX.test(text) ? Buffer.from(text, "hex") : BASE64.test(text) ? Buffer.from(text, "base64") : null;
const isDigest = (text: string, expected: Buffer) => {
  const given = digestOf(text);
  return given !== null && timingSafeEqual(given, expected);
};

/** Signatures of one call that are looked at: a service sends two as it changes its secret. */
const SIGNATURES = 10;
const PREFIX = "whsec_";

/** A Standard Webhooks secret's key: base64, with its prefix or without. Null: it is none. */
function keyOf(secret: string): Buffer | null {
  const text = secret.trim().replace(new RegExp(`^${PREFIX}`), "");
  return /^[A-Za-z0-9+/]+={0,2}$/.test(text) ? Buffer.from(text, "base64") : null;
}

/** Whether a signature can be checked with this secret at all. */
export const isUsable = ({ signature }: Signed, secret: string) =>
  signature === "hmac" ? secret.length > 0 : (keyOf(secret)?.length ?? 0) > 0;

/** A secret for `generated()`, as the service it goes to takes it. */
export const newSecret = ({ signature }: Signed) =>
  signature === "hmac" ? randomToken() : `${PREFIX}${Buffer.from(randomToken(), "base64url").toString("base64")}`;

/** Compared in constant time. A header that came twice is one no secret signs. */
export function isSigned(scheme: Signed, secret: string, headers: Headers, body: Uint8Array, now: Date): boolean {
  if (scheme.signature === "hmac") {
    const { header, prefix = "" } = scheme;
    const given = headers.get(header);
    if (!given?.startsWith(prefix)) return false;
    return isDigest(given.slice(prefix.length), createHmac("sha256", secret).update(body).digest());
  }
  // https://www.standardwebhooks.com: `<id>.<timestamp>.<body>`, and a list of signatures, each with its version.
  const [id, timestamp, signatures] = ["webhook-id", "webhook-timestamp", "webhook-signature"].map((name) =>
    headers.get(name),
  );
  const key = keyOf(secret);
  if (!id || !timestamp || !signatures || !key || !/^[1-9]\d{0,11}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() - Number(timestamp) * 1000) > APP_WEBHOOK_SIGNED_WITHIN_MS) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest();
  return signatures
    .split(" ")
    .slice(0, SIGNATURES)
    .some((one) => one.startsWith("v1,") && isDigest(one.slice(3), expected));
}
