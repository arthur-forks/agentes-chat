/**
 * A stand-in for Meta, for the WhatsApp inbox of `docs/examples/whatsapp-inbox`: the part of its Cloud API that the app
 * calls, and the calls it makes to the app's webhook. Written from Meta's documentation of v27.0
 * (https://developers.facebook.com/docs/whatsapp/cloud-api). Nothing here reaches Meta, and every name and number is made
 * up.
 */
import { request as httpRequest } from "node:http";
import type { request as httpsRequest } from "node:https";
import type { Outside } from "./executions-app";
import { sha256Of } from "./webhooks-app";

export const NUMBER_ID = "100000000000001";
export const ACCOUNT_ID = "200000000000002";
export const APP_SECRET = "a-made-up-app-secret";
export const VERIFY_TOKEN = "a-made-up-verify-token";
export const TOKEN = "a-made-up-token";
/** What a person types as they connect the app's two accounts, field by field. */
export const ACCOUNTS = {
  meta_app: { app_secret: { value: APP_SECRET }, verify_token: { value: VERIFY_TOKEN } },
  number: {
    token: { value: TOKEN },
    pin: { value: "482913" },
    phone_number_id: { value: NUMBER_ID },
    account_id: { value: ACCOUNT_ID },
  },
};

/** An answer the app asked it to deliver. */
export interface Taken {
  wamid: string;
  to: string;
  text: string;
  /** What the app wants back with each status (`biz_opaque_callback_data`). */
  tag: string;
}
/** What it does with the next answer it is given. */
export type Next =
  /** Takes it, and says nothing until the app gives up. */
  | "takes it and says nothing"
  /** An error as Meta writes them. */
  | { status: number; code: number; details?: string };
export type Status = "sent" | "delivered" | "read" | "failed";

const ada = { name: "Ada Example", number: "15550100001" };
export type Person = typeof ada;

export function standInForMeta() {
  const taken: Taken[] = [];
  const next: Next[] = [];
  /** Every call, as `GET /path`. */
  const asked: string[] = [];
  const number = { status: "PENDING", pin: "", subscribed: false };
  let ids = 0;
  const wamid = () => `wamid.made-up-${++ids}`;
  const refuse = (status: number, code: number, details = "Details of the error") =>
    Response.json(
      { error: { message: `(#${code}) An error`, type: "OAuthException", code, error_data: { details } } },
      { status },
    );

  const service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, server) {
      const { pathname } = new URL(req.url);
      asked.push(`${req.method} ${pathname}`);
      if (req.headers.get("authorization") !== `Bearer ${TOKEN}`) return refuse(401, 190, "The token is not valid");
      // biome-ignore lint/suspicious/noExplicitAny: whatever the app sends.
      const body: any = req.method === "POST" ? await req.json().catch(() => ({})) : null;
      if (pathname === `/v27.0/${NUMBER_ID}` && !body)
        return Response.json({
          id: NUMBER_ID,
          display_phone_number: "+1 555-010-0000",
          verified_name: "Example Shop",
          status: number.status,
        });
      if (pathname === `/v27.0/${NUMBER_ID}/register`) {
        if (!/^\d{6}$/.test(body.pin)) return refuse(400, 100, "The PIN has six digits");
        Object.assign(number, { status: "CONNECTED", pin: body.pin });
        return Response.json({ success: true });
      }
      if (pathname === `/v27.0/${ACCOUNT_ID}/subscribed_apps` && body) {
        number.subscribed = true;
        return Response.json({ success: true });
      }
      if (pathname !== `/v27.0/${NUMBER_ID}/messages`) return refuse(404, 100, "There is no such thing");
      const how = next.shift();
      if (typeof how === "object") return refuse(how.status, how.code, how.details);
      const one = {
        wamid: wamid(),
        to: body.to ?? body.recipient,
        text: body.text.body,
        tag: body.biz_opaque_callback_data,
      };
      taken.push(one);
      if (how === "takes it and says nothing") {
        server.timeout(req, 0);
        await new Promise((done) => req.signal.addEventListener("abort", done));
        return new Response(null, { status: 499 });
      }
      return Response.json({
        messaging_product: "whatsapp",
        contacts: [{ input: one.to, wa_id: one.to }],
        messages: [{ id: one.wamid }],
      });
    },
  });
  const request = (({ method, path, headers, hostname }: Record<string, unknown>, onAnswer: (res: unknown) => void) =>
    httpRequest(
      {
        ...{ hostname: "127.0.0.1", port: service.port, method, path, agent: false },
        headers: { host: hostname, ...(headers as object) },
      } as never,
      onAnswer,
    )) as unknown as typeof httpsRequest;
  const outside: Outside = { request, resolve: async () => [{ address: "93.184.216.34", family: 4 }] };

  /** Seconds, as Meta says them. */
  const secondsAt = (at: Date) => String(Math.floor(at.getTime() / 1000));
  const value = (more: object, id = NUMBER_ID) => ({
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "15550100000", phone_number_id: id },
    ...more,
  });
  const userOf = ({ number }: Person) => `US.${number}`;

  return {
    ...{ taken, next, asked, number, outside, value },
    /** A message of a person's, as it stands in a call. Text, unless `more` says otherwise. */
    message(
      text: string,
      { from = ada, at = new Date(), ...more }: { from?: Person; at?: Date; [field: string]: unknown } = {},
    ) {
      return {
        contacts: [{ profile: { name: from.name }, wa_id: from.number, user_id: userOf(from) }],
        messages: [
          {
            ...{ from: from.number, from_user_id: userOf(from), id: wamid(), timestamp: secondsAt(at) },
            ...{ type: "text", text: { body: text }, ...more },
          },
        ],
      };
    },
    /** How an answer it took stands. */
    status({ wamid, to, tag }: Taken, status: Status, error?: { code: number; details: string }) {
      return {
        statuses: [
          {
            ...{ id: wamid, status, timestamp: secondsAt(new Date()), recipient_id: to, biz_opaque_callback_data: tag },
            ...(error && {
              errors: [{ code: error.code, title: "An error", error_data: { details: error.details } }],
            }),
          },
        ],
      };
    },
    /** One call to the webhook with all of `parts`, signed as Meta signs it. */
    call(...parts: object[]) {
      return this.signed({
        object: "whatsapp_business_account",
        entry: parts.map((part) => ({ id: ACCOUNT_ID, changes: [{ field: "messages", value: value(part) }] })),
      });
    },
    signed(payload: unknown, secret = APP_SECRET) {
      const body = JSON.stringify(payload);
      return { body, headers: { "x-hub-signature-256": `sha256=${sha256Of(secret, body)}` } };
    },
    close: () => service.stop(true),
  };
}
