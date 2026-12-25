/** `ctx.accounts` as the server answers it (`packages/app/src/accounts.ts` asks). */
import { APP_SIGNED_BYTES, AppRefusal } from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { z } from "zod";
import { refusal } from "../database/answers";
import type { AppRef } from "../database/records";
import { isOwn } from "./approved";
import { type HeldAsked, type HeldAsking, heldOf } from "./held";
import { whoseOwn } from "./own";
import type { AppAccounts } from "./service";

const one = { account: z.string(), key: z.string().optional(), person: z.string().optional() };
const ASKS = {
  get: z.object(one),
  sign: z.object({ ...one, field: z.string(), certificate: z.string(), scheme: z.string(), bytes: z.base64() }),
  "needs-reconnect": z.object({ ...one, reason: z.string() }),
  connected: z.object({ ...one, as: z.string() }),
  list: z.object({ account: z.string() }),
  remove: z.object({ account: z.string(), key: z.string() }),
};
type What = keyof typeof ASKS;
const ASK_BYTES = 64 * 1024;
/** What is signed goes as base64, beside the rest of it. */
const SIGN_BYTES = Math.ceil(APP_SIGNED_BYTES / 3) * 4 + ASK_BYTES;

export type AskedAccounts = Pick<AppAccounts, "get" | "signs" | "needsReconnect" | "connected" | "list" | "remove">;

/** What answers one call's `ctx.accounts`. It remembers which connection the call was given of each account. */
export function answerAccounts(
  accounts: AskedAccounts | null | undefined,
  app: AppRef,
  asking: HeldAsking,
): (what: string, request: Request) => Promise<Response> {
  const given = new Map<string, string | null>();
  /** Whose own it is stands in the key: one call may be given several people's. */
  const keyOf = ({ account, key, person }: HeldAsked) => {
    const declared = Object.hasOwn(asking.accounts, account) ? asking.accounts[account] : undefined;
    return JSON.stringify([account, key, declared && isOwn(declared) ? whoseOwn(asking.caller, person) : null]);
  };
  return async (what, request) => {
    if (!accounts) throw refusal("unreachable", { reason: "server", retryable: true });
    if (!Object.hasOwn(ASKS, what)) return new Response(null, { status: 404 });
    const body = await readCapped(new Response(request.body), what === "sign" ? SIGN_BYTES : ASK_BYTES);
    if (!body) throw new AppRefusal({ code: "message_too_large", retryable: false });
    const asked = <W extends What>(what: W): z.infer<(typeof ASKS)[W]> => {
      try {
        return ASKS[what].parse(JSON.parse(new TextDecoder().decode(body))) as z.infer<(typeof ASKS)[W]>;
      } catch {
        throw new NotAsked();
      }
    };
    try {
      return Response.json(await answered(accounts, what as What, asked));
    } catch (error) {
      // Written by the app's own code, in the place of `ctx.accounts`.
      if (error instanceof NotAsked) return new Response(null, { status: 400 });
      throw error;
    }
  };

  async function answered(
    accounts: AskedAccounts,
    what: What,
    asked: <W extends What>(what: W) => z.infer<(typeof ASKS)[W]>,
  ): Promise<unknown> {
    switch (what) {
      case "get": {
        const which = asked("get");
        const { fields, revision } = await accounts.get(app, asking, which.account, which.person, which.key);
        given.set(keyOf(which), revision);
        return fields;
      }
      case "sign": {
        const { bytes, ...which } = asked("sign");
        if (asking.pause) throw refusal("paused", { reason: asking.pause });
        const signed = Buffer.from(bytes, "base64");
        if (signed.byteLength > APP_SIGNED_BYTES) throw refusal("message_too_large");
        return Buffer.from(await accounts.signs(app, asking, which, signed)).toString("base64");
      }
      case "needs-reconnect": {
        const { reason, ...which } = asked("needs-reconnect");
        if (asking.pause) throw refusal("paused", { reason: asking.pause });
        // It is the app's to say of one it holds, and saying it has the app act: no read does.
        if (asking.readOnly && heldOf(asking, which.account)) throw refusal("read_only", { what: which.account });
        await accounts.needsReconnect(app, asking, { ...which, reason, revision: given.get(keyOf(which)) });
        return null;
      }
      case "connected":
        await accounts.connected(app, asking, asked("connected"));
        return null;
      case "list":
        return accounts.list(app, asking, asked("list").account);
      case "remove":
        await accounts.remove(app, asking, asked("remove"));
        return null;
    }
  }
}

class NotAsked extends Error {}
