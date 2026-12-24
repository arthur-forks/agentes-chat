import { APP_HOOKS_PATH, type CallAnswer } from "@agenteschat/engine";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { requestLimitIp } from "../http/client-ip";
import type { AppDeps } from "./app/context";

/** Decoded where it can be: an app gives its clients words, and a service writes them its own way. */
const pathOf = (raw: string) => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

/**
 * Workspace apps' App webhooks (ADR 0406): public, with no session. Which app, whether the call is taken and what it is
 * answered is the engine's to say (`workspace-apps/webhooks/receive.ts`). Here only the request comes apart, unread.
 */
export function registerAppHooks(api: OpenAPIHono, deps: AppDeps) {
  api.all(`${APP_HOOKS_PATH.replace("/api", "")}*`, async (c) => {
    const { method, headers, body, url } = c.req.raw;
    const { pathname, searchParams: query } = new URL(url);
    const [token = "", ...rest] = pathname.slice(APP_HOOKS_PATH.length).split("/");
    const given = await deps.extras?.appWebhooks?.receive({
      ...{ token, path: pathOf(rest.join("/")), query, method, headers, body },
      ip: requestLimitIp(headers, deps.config.TRUSTED_PROXIES),
    });
    const answer: CallAnswer = given ?? { status: 404, headers: { "cache-control": "no-store" }, body: null };
    return new Response(answer.body, { status: answer.status, headers: answer.headers });
  });
}
