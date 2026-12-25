import { account, defineApp, hmac, need, plain, secret, secrets, webhook } from "@agenteschat/app";
import { neverSent } from "./lib/added";
import { draft, drafting } from "./lib/drafts";
import { duty } from "./lib/duty";
import { bring } from "./lib/fetching";
import { inbox } from "./lib/inbox";
import { receive } from "./lib/incoming";
import { forPerson, readNumber } from "./lib/meta";
import { leftBehind, send } from "./lib/outgoing";
import { line } from "./lib/phone/line";
import { phone, phoneAccount } from "./lib/phone/pairing";
import { setup } from "./lib/setup";

export default defineApp({
  name: "WhatsApp inbox",
  description: "The team reads and answers what customers send to its WhatsApp number.",
  language: "en",
  mark: { color: "green" },
  needs: { drafter: need.agent({ label: "Drafts answers to customers, which a person reads, changes and sends" }) },
  accounts: {
    // Apart from the number: when its token is over, what people write still comes in. Nothing of Meta's can say whether
    // these two are right, so it has no check.
    meta_app: account({
      scope: "app",
      hosts: ["graph.facebook.com"],
      auth: secrets({
        app_secret: secret({ label: "App secret" }),
        verify_token: secret({ label: "Verify token (make one up)", readable: true }),
      }),
    }),
    number: account({
      scope: "app",
      // The second is where Meta hands over what people send.
      hosts: ["graph.facebook.com", "lookaside.fbsbx.com"],
      auth: secrets({
        phone_number_id: plain({ label: "Phone number ID" }),
        account_id: plain({ label: "WhatsApp Business Account ID" }),
        token: secret({ label: "Access token of the system user" }),
        pin: secret({ label: "Six-digit PIN of the number (choose one if it has none)" }),
      }),
      check: async (ctx) => {
        try {
          const { display_phone_number, verified_name } = await readNumber(ctx);
          return { as: `${verified_name}, ${display_phone_number}` };
        } catch (error) {
          throw await forPerson(ctx, "Reading the number", error);
        }
      },
    }),
    // The other way: the inbox as one more device of a phone.
    phone: phoneAccount,
  },
  listeners: { phone: line },
  webhooks: {
    whatsapp: webhook({
      methods: ["GET", "POST"],
      signature: hmac({ header: "x-hub-signature-256", prefix: "sha256=", secret: "meta_app.app_secret" }),
      // Meta gathers up to 3 MB in a call.
      maxBody: "4 MiB",
      respond: {
        GET: async (ctx, { query }) => {
          const { verify_token } = await ctx.accounts.meta_app.get();
          const isMeta = query["hub.mode"] === "subscribe" && query["hub.verify_token"] === verify_token;
          return isMeta ? { status: 200, body: query["hub.challenge"] ?? "" } : { status: 403 };
        },
      },
      handle: (ctx, call) => receive(ctx, call.json()),
    }),
  },
  durable: { send, bring, drafting },
  schedules: { leftBehind, neverSent },
  tools: { inbox, draft, duty, setup, phone },
});
