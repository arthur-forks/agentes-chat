import {
  APP_PAGE_ERROR_CHARS,
  APP_PAGE_MESSAGE_BYTES,
  APP_PAGE_NAMES,
  APP_PAGE_STACK_CHARS,
} from "@agenteschat/adapters/app-guards";
import {
  askingOfLook,
  callFromLook,
  faultOfLook,
  openLook,
  PAGE_THINGS,
  pageNames,
  pagePeople,
  pagePicture,
  pageSoundLength,
  THUMB_WIDTHS,
  TooManyError,
  UnauthorizedError,
} from "@agenteschat/engine";
import { type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { AppKit } from "../app-kit";
import { requestLimitIp } from "../http/client-ip";
import type { AppDeps } from "./app/context";
import { pageDeps, withKit } from "./app/workspace-apps";

/** Per address, of what is given and stands for no look: a key of 256 bits isn't found by trying either. */
const OPENS = { limit: 120, windowMs: 60_000 };
/** What a page's call carries beside the message itself. */
const AROUND_BYTES = 4096;
export const APP_LOOK_BODY_BYTES = APP_PAGE_MESSAGE_BYTES + AROUND_BYTES;

const Ref = z.string().min(1).max(4000);
const ASKED = {
  call: z.object({
    tool: z.string().min(1).max(200),
    input: z.unknown().optional(),
    watch: z.boolean(),
    first: z.boolean().optional(),
  }),
  names: z.object({
    things: z
      .array(z.object({ kind: z.enum(PAGE_THINGS), id: z.string().min(1).max(200) }))
      .min(1)
      .max(APP_PAGE_NAMES),
  }),
  people: z.object({ typed: z.string().max(200) }),
  picture: z.object({ ref: Ref, width: z.union(THUMB_WIDTHS.map((one) => z.literal(one))) }),
  length: z.object({ ref: Ref }),
  fault: z.object({
    message: z.string().max(APP_PAGE_ERROR_CHARS),
    stack: z.string().max(APP_PAGE_STACK_CHARS).optional(),
  }),
};

/**
 * `POST /api/app-look/*` (ADR 0412 §11): the page of an app as an agent looks at it, on its own computer. No session: `open`
 * takes the address's one-time ticket, and the rest the key it answered, both good for that look alone. A cookie that
 * came along is nothing here, and there is no route by which a look's page would add, connect or open anything.
 */
export function registerAppLook(api: OpenAPIHono, deps: AppDeps, kit: AppKit) {
  const given = (c: Context) => {
    c.header("cache-control", "no-store");
    const [, secret] = /^Bearer\s+([\w-]{43})$/.exec(c.req.header("authorization") ?? "") ?? [];
    if (!secret) throw new UnauthorizedError("No look at an app was named");
    return secret;
  };

  api.post("/app-look/open", async (c) => {
    const ticket = given(c);
    const ip = requestLimitIp(c.req.raw.headers, deps.config.TRUSTED_PROXIES);
    const { allowed } = await deps.adapters.rateLimiter.consume(`app-look:${ip}`, OPENS);
    if (!allowed) throw new TooManyError("Too many looks from here", "rate_limited");
    const { key, opened, locale, accent } = await openLook(pageDeps(deps), ticket);
    const { page, viewer, standing } = await withKit(kit, Promise.resolve(opened));
    // What the page itself is started with, and no more of what stands around it for a person.
    const { state, reason } = standing;
    return c.json({ key, locale, accent, viewer, standing: { state, reason }, page });
  });

  const ask = <K extends keyof typeof ASKED>(
    what: K,
    answer: (key: string, asked: z.infer<(typeof ASKED)[K]>, signal: AbortSignal) => Promise<unknown>,
  ) =>
    api.post(`/app-look/${what}`, async (c) => {
      const key = given(c);
      const asked = ASKED[what].safeParse(await c.req.json().catch(() => null));
      if (!asked.success) return c.json({ error: { code: "invalid_request", message: "Not what a page asks" } }, 400);
      const value = await answer(key, asked.data as z.infer<(typeof ASKED)[K]>, c.req.raw.signal);
      return c.json({ value: value ?? null });
    });
  const its = (key: string) => askingOfLook(deps.db, key);

  ask("call", (key, call, signal) => callFromLook(pageDeps(deps), key, { ...call, input: call.input, signal }));
  ask("names", async (key, { things }) => pageNames(pageDeps(deps), await its(key), things));
  ask("people", async (key, { typed }) => pagePeople(pageDeps(deps), await its(key), typed));
  ask("picture", async (key, { ref, width }) => {
    const small = await pagePicture(pageDeps(deps), await its(key), ref, width);
    return small && Buffer.from(small).toString("base64");
  });
  ask("length", async (key, { ref }) => pageSoundLength(pageDeps(deps), await its(key), ref));
  ask("fault", (key, fault) => faultOfLook(deps.db, key, fault));
}
