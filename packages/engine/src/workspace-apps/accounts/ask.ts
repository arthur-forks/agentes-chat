/** `ctx.accounts` as the server answers it (`packages/app/src/accounts.ts` asks). */
import { AppRefusal } from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { z } from "zod";
import { refusal } from "../database/answers";
import type { AppRef } from "../database/records";
import type { AccountsAsking, AppAccounts } from "./service";

const ASKS = {
  get: z.object({ account: z.string() }),
  "needs-reconnect": z.object({ account: z.string(), reason: z.string() }),
};
const ASK_BYTES = 64 * 1024;

/** What answers one call's `ctx.accounts`. It remembers which connection the call was given of each account. */
export function answerAccounts(
  accounts: Pick<AppAccounts, "get" | "needsReconnect"> | null | undefined,
  app: AppRef,
  asking: AccountsAsking & { pause?: string | null },
): (what: string, request: Request) => Promise<Response> {
  const given = new Map<string, string | null>();
  return async (what, request) => {
    if (!accounts) throw refusal("unreachable", { reason: "server", retryable: true });
    if (!Object.hasOwn(ASKS, what)) return new Response(null, { status: 404 });
    const body = await readCapped(new Response(request.body), ASK_BYTES);
    if (!body) throw new AppRefusal({ code: "message_too_large", retryable: false });
    const asked = await z
      .string()
      .transform((text) => JSON.parse(text) as unknown)
      .pipe(ASKS[what as keyof typeof ASKS])
      .safeParseAsync(new TextDecoder().decode(body))
      .catch(() => null);
    // Written by the app's own code, in the place of `ctx.accounts`.
    if (!asked?.success) return new Response(null, { status: 400 });
    if ("reason" in asked.data) {
      const { account, reason } = asked.data as { account: string; reason: string };
      if (asking.pause) throw refusal("paused", { reason: asking.pause });
      await accounts.needsReconnect(app, asking, { account, reason, revision: given.get(account) });
      return Response.json(null);
    }
    const { fields, revision } = await accounts.get(app, asking, asked.data.account);
    given.set(asked.data.account, revision);
    return Response.json(fields);
  };
}
