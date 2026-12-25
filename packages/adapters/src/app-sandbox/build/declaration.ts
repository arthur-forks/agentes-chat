/**
 * An app's Declaration as the build's run of its code gave it (ADR 0403 §4), checked: the code that answered is the app's
 * own, so nothing of it is taken as it comes. The shape is the record kept with a Version. What a key means, and what
 * more it may hold, is the ADR's that owns it.
 */
import { milliseconds } from "@agenteschat/app/durable";
import { z } from "zod";
import {
  APP_ACCOUNT_FIELDS,
  APP_ACCOUNTS,
  APP_DESCRIPTION_CHARS,
  APP_HOSTS,
  APP_LISTENERS,
  APP_NAME_CHARS,
  APP_PAGE_ROUTE_CHARS,
  APP_SCHEDULE_LEAST_MS,
  APP_SCHEDULE_MOST_MS,
  APP_SCHEDULES,
  APP_SIGN_IN_SCOPE_CHARS,
  APP_SIGN_IN_SCOPES,
  APP_SIGN_IN_URL_CHARS,
  APP_TOOLS,
  APP_VISIT_SITES,
  APP_WEBHOOK_BODY_BYTES,
  APP_WEBHOOK_BODY_MAX_BYTES,
  APP_WEBHOOKS,
} from "../../app-guards";
import { nextCronTime, parseCron } from "../../cron";
import { isVisitSite } from "../../visits";
import { readAppHost } from "../hosts";
import type { AppBuildProblem } from "../protocol";

/** What code writes behind a dot: `ctx.needs.results`. */
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, "a name is letters, digits and _, a letter first");
const named = <T extends z.ZodType>(of: T) => z.record(name, of);
const words = (most: number) =>
  z.string().refine((text) => text.trim() !== "" && text.length <= most, `it is text of 1 to ${most} characters`);
const label = words(APP_DESCRIPTION_CHARS);
const schema = z.record(z.string(), z.unknown());
const secretOf = z.union([z.string(), z.strictObject({ generated: z.literal(true) })]);
const method = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);
/** A header a service sends, in the one form it is looked up in. */
const header = z
  .string()
  .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/, "it is the name of a header, such as X-Hub-Signature-256")
  .transform((name) => name.toLowerCase());
const BYTES = { KiB: 1024, MiB: 1024 * 1024 };
/** `"3 MiB"`, in bytes, or null for what is no such thing. */
function bytesOf(text: string): number | null {
  const [, count, unit] = /^(\d{1,6}(?:\.\d{1,3})?) (KiB|MiB)$/.exec(text) ?? [];
  return count && unit ? Math.floor(Number(count) * BYTES[unit as keyof typeof BYTES]) : null;
}
/** The most bytes a call to a webhook may carry (ADR 0406 §4). */
export const webhookBodyBytes = ({ maxBody }: { maxBody?: string }): number =>
  maxBody === undefined ? APP_WEBHOOK_BODY_BYTES : (bytesOf(maxBody) ?? APP_WEBHOOK_BODY_BYTES);

/** An interval as it is written, in milliseconds. */
const interval = z.union([z.number(), z.string()]).transform((given, ctx) => {
  let ms = Number.NaN;
  try {
    ms = milliseconds(given as `${number} minutes`);
  } catch {}
  // Whole minutes, so that it can be said to people as it is.
  if (ms % 60_000 === 0 && ms >= APP_SCHEDULE_LEAST_MS && ms <= APP_SCHEDULE_MOST_MS) return ms;
  ctx.addIssue({
    code: "custom",
    message: `${JSON.stringify(given)} is no interval: write whole minutes, hours or days, from "1 minute" to "365 days"`,
  });
  return z.NEVER;
});
/** Read as it is built, so that a schedule that is live always has a next time (ADR 0406 §2). */
const cronTiming = z.strictObject({ cron: z.string(), timezone: z.string() }).transform(({ cron, timezone }, ctx) => {
  const refuse = (key: "cron" | "timezone", message: string) => {
    ctx.addIssue({ code: "custom", path: [key], message });
    return z.NEVER;
  };
  try {
    parseCron(cron);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return refuse("cron", `${why}. It is five fields of numbers, such as "0 9 * * 1-5" for weekdays at 9:00`);
  }
  let zone: string;
  try {
    // An offset such as "+03:00" is a zone too for `Intl`, one that knows no summer.
    if (!/^[A-Za-z]/.test(timezone)) throw new RangeError();
    zone = new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return refuse("timezone", `"${timezone}" is no time zone: write its IANA name, such as "America/Sao_Paulo"`);
  }
  if (!nextCronTime(cron, zone, new Date())) return refuse("cron", `"${cron}" never comes`);
  return { cron: cron.trim().replace(/\s+/g, " "), timezone: zone };
});
/** When a schedule fires: every so many milliseconds, or by a cron in a zone. */
export type AppTiming = z.infer<typeof cronTiming> | { every: number };

const labelled = <K extends string, T extends z.ZodRawShape>(need: K, more: T) =>
  z.strictObject({ need: z.literal(need), label, ...more });
const field = <K extends string, T extends z.ZodRawShape>(kind: K, more: T) =>
  z.strictObject({ field: z.literal(kind), label: label.optional(), ...more });

/** Kept in the one form that is approved and compared (`readAppHost`). */
function hostAsRead(given: string, ctx: z.RefinementCtx): string {
  const read = readAppHost(given);
  if ("host" in read) return read.host;
  ctx.addIssue({ code: "custom", message: read.problem });
  return z.NEVER;
}
/** The same of a site a browser opens (ADR 0411 §5): never an address, nor a name of a network of one's own. */
function siteAsRead(given: string, ctx: z.RefinementCtx): string {
  const site = hostAsRead(given, ctx);
  if (site === z.NEVER || isVisitSite(site)) return site;
  ctx.addIssue({ code: "custom", message: `${JSON.stringify(site)} is no public site: a browser opens no other` });
  return z.NEVER;
}
const outsideHost = z
  .union([
    z.string(),
    z.strictObject({ host: z.string(), postReads: z.boolean().optional() }),
    z.strictObject({ publicWeb: z.literal(true) }),
  ])
  .transform((one, ctx) =>
    typeof one === "string" ? hostAsRead(one, ctx) : "host" in one ? { ...one, host: hostAsRead(one.host, ctx) } : one,
  );
const nameOf = (one: z.infer<typeof outsideHost>) =>
  typeof one === "string" ? one : "host" in one ? one.host : "publicWeb()";

/** An address of a service where people sign in. It is kept as it is written: a client's secret goes to no other. */
const signInAddress = z
  .string()
  .max(APP_SIGN_IN_URL_CHARS)
  .refine((given) => {
    const url = URL.parse(given);
    return url?.protocol === "https:" && !url.username && !url.password && !given.includes("#");
  }, "it is an https:// address, with no user, password or #");
/** What the platform adds to an authorization address, or what would change what it adds. */
const OURS_TO_ASK = new Set([
  "client_id",
  "client_secret",
  "code_challenge",
  "code_challenge_method",
  "redirect_uri",
  "request",
  "request_uri",
  "response_mode",
  "response_type",
  "scope",
  "state",
]);

/** Any language can be named, not only those the product speaks (ADR 0416 §2). */
const language = z
  .string({ error: 'the app names no language: add language: "en", the one its words are written in' })
  .refine((tag) => {
    try {
      return /^[a-z]{2,3}(-|$)/i.test(tag) && Intl.getCanonicalLocales(tag).length === 1;
    } catch {
      return false;
    }
  }, 'it is a language tag, such as "en" or "pt-BR"');

export const appDeclaration = z.strictObject({
  name: words(APP_NAME_CHARS),
  description: words(APP_DESCRIPTION_CHARS),
  language,
  mark: z.strictObject({ color: z.enum(["teal", "blue", "red", "amber", "green", "violet"]) }).nullable(),
  needs: named(
    z.discriminatedUnion("need", [
      labelled("agent", {}),
      labelled("channel", { post: z.boolean().optional(), read: z.enum(["from_now", "history"]).optional() }),
      labelled("person", {}),
      labelled("browser", { sites: z.array(z.string().transform(siteAsRead)).min(1).max(APP_VISIT_SITES) }),
      labelled("folder", {}),
      labelled("wiki", {}),
      labelled("directory", { emails: z.boolean().optional() }),
    ]),
  ),
  accounts: named(
    z
      .strictObject({
        scope: z.enum(["app", "person"]),
        many: z.boolean(),
        hosts: z.array(z.string().transform(hostAsRead)).min(1),
        auth: z.enum(["secrets", "oauth2", "held"]),
        signIn: z
          .strictObject({
            authorizationUrl: signInAddress.refine(
              (url) => ![...new URL(url).searchParams.keys()].some((name) => OURS_TO_ASK.has(name)),
              "client_id, redirect_uri, scope, state and what goes with them are the platform's to add",
            ),
            tokenUrl: signInAddress,
            scopes: z
              .array(
                z
                  .string()
                  .max(APP_SIGN_IN_SCOPE_CHARS)
                  // What a scope may be made of (RFC 6749 §3.3).
                  .regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/, "a scope is one word: each goes in a string of its own"),
              )
              .max(APP_SIGN_IN_SCOPES),
            discoveryUrl: signInAddress.optional(),
          })
          .optional(),
        fields: named(
          z.discriminatedUnion("field", [
            field("secret", { readable: z.boolean() }),
            field("plain", {}),
            field("certificate", {}),
          ]),
        ),
        reconnectAt: z
          .string()
          .max(APP_PAGE_ROUTE_CHARS)
          .regex(/^\/(?!\/)[^\s\\]*$/, 'it is a page of the app, such as "/phones"')
          .optional(),
        check: z.boolean(),
        onChange: z.boolean(),
        // What was read once is read again on its way to the server.
        order: z.array(name).optional(),
      })
      .refine(({ auth, signIn, fields }) => {
        if (auth !== "oauth2") return signIn === undefined;
        // Its one field is what the service gives, which no code reads.
        const { token, ...more } = fields;
        const isKept = token?.field === "secret" && !token.readable && Object.keys(more).length === 0;
        return signIn !== undefined && isKept;
      }, "a sign-in at a service is written as oauth2({ … }), which has no fields of its own")
      // Kept as `jsonb`, an object loses the order it was written in, and a person fills the fields in in that order.
      .transform((one) => ({ ...one, order: Object.keys(one.fields) })),
  ),
  hosts: z.array(outsideHost).superRefine((hosts, ctx) => {
    const names = hosts.map(nameOf);
    for (const twice of new Set(names.filter((one, at) => names.indexOf(one) !== at)))
      ctx.addIssue({ code: "custom", message: `${twice} is there twice` });
  }),
  tools: z
    .array(
      z.strictObject({
        path: z
          .array(name)
          .min(1)
          .refine(
            (path) => path.join("_").length <= APP_NAME_CHARS,
            `its name is at most ${APP_NAME_CHARS} characters`,
          ),
        kind: z.enum(["read", "change"]),
        title: words(APP_NAME_CHARS).optional(),
        description: words(APP_DESCRIPTION_CHARS),
        input: schema,
        output: schema.nullable(),
        /** `code`: the app's own function says. */
        approval: z.enum(["ask", "never", "code"]).nullable(),
        /** False: only the app's own page may call it. */
        agents: z.boolean(),
      }),
    )
    .refine(
      (tools) => new Set(tools.map(({ path }) => path.join("_"))).size === tools.length,
      "two tools have one name for an agent, who reads a.b as a_b",
    ),
  durable: named(
    z.strictObject({
      input: schema,
      atOnce: z.strictObject({ total: z.number().int().min(1).optional(), per: z.boolean() }).optional(),
      moves: z.boolean(),
      cleanup: z.boolean(),
    }),
  ),
  schedules: named(
    z.any().transform((given, ctx): AppTiming => {
      const read = ("cron" in (given ?? {}) ? cronTiming : z.strictObject({ every: interval })).safeParse(given);
      if (read.success) return read.data;
      for (const { path, message } of read.error.issues) ctx.addIssue({ code: "custom", path, message });
      return z.NEVER;
    }),
  ),
  webhooks: named(
    z
      .strictObject({
        methods: z
          .array(method)
          .min(1)
          .refine((methods) => new Set(methods).size === methods.length, "a method is there twice"),
        signature: z.discriminatedUnion("signature", [
          z.strictObject({
            signature: z.literal("hmac"),
            header,
            prefix: z.string().max(100).optional(),
            secret: secretOf,
          }),
          z.strictObject({ signature: z.literal("standard-webhooks"), secret: secretOf }),
          z.strictObject({ signature: z.literal("none") }),
        ]),
        deliveryId: z.strictObject({ header }).optional(),
        maxBody: z
          .string()
          .refine(
            (text) => {
              const bytes = bytesOf(text);
              return bytes !== null && bytes > 0 && bytes <= APP_WEBHOOK_BODY_MAX_BYTES;
            },
            `it is a size up to ${APP_WEBHOOK_BODY_MAX_BYTES / BYTES.MiB} MiB, such as "3 MiB"`,
          )
          .optional(),
        /** The methods the app's code answers itself. */
        respond: z.array(method),
      })
      .refine(({ methods, respond }) => respond.every((one) => methods.includes(one)), {
        path: ["respond"],
        error: "it answers a method that isn't among its methods",
      }),
  ),
  listeners: named(z.strictObject({ keyed: z.boolean() })),
  /** The Needs its message handler listens on. */
  messages: z.array(name),
  /** It asks people for a Lent view. `hears`: its message handler is called in the name of whoever lends it while away. */
  lentView: z.strictObject({ label, hears: z.boolean() }).optional(),
  /** What it makes in the workspace, each kind with what for. */
  makes: z
    .strictObject({
      files: z.strictObject({ label }).optional(),
      pages: z.strictObject({ label }).optional(),
      tasks: z.strictObject({ label }).optional(),
    })
    .optional(),
  takenBack: z.boolean(),
});
export type AppDeclaration = z.infer<typeof appDeclaration>;

/** Where in the definition a problem is, in the words its author wrote: `tools.orders.list.description`. */
function placeOf(path: readonly PropertyKey[], given: unknown): string {
  const [first, at, ...rest] = path;
  if (first !== "tools" || typeof at !== "number") return path.join(".");
  const tool = (given as { tools?: { path?: unknown }[] }).tools?.[at]?.path;
  return ["tools", ...(Array.isArray(tool) ? tool : [at]), ...rest].join(".");
}

/** Null: the account says all there is to say of how it is signed in to, and nothing that is never read. */
function whyMisheld({ auth, reconnectAt, check }: AppDeclaration["accounts"][string]): string | null {
  if (auth !== "held")
    return reconnectAt === undefined ? null : ".reconnectAt: only an account with auth: held() has a page of the app";
  if (check) return ".check: with auth: held() the app's code says who it is connected as, with ctx.accounts";
  if (reconnectAt === undefined)
    return ".reconnectAt: with auth: held() it names the page of the app a person signs in on";
  return null;
}

export function checkDeclaration(given: unknown): { declaration: AppDeclaration } | { problems: AppBuildProblem[] } {
  const problem = (text: string): AppBuildProblem => ({ kind: "declaration", text });
  const { tools, hosts, accounts, schedules, webhooks, listeners } = given as Partial<
    Record<"tools" | "hosts" | "accounts" | "schedules" | "webhooks" | "listeners", unknown>
  >;
  const count = (what: unknown) => Object.keys(what ?? {}).length;
  const limits: [limit: string, declared: number, most: number, what: string, whose: string][] = [
    ["tools", count(tools), APP_TOOLS, "tools", "An app"],
    ["hosts", count(hosts), APP_HOSTS, "outside hosts", "An app"],
    ["accounts", count(accounts), APP_ACCOUNTS, "accounts", "An app"],
    ["schedules", count(schedules), APP_SCHEDULES, "schedules", "An app"],
    ["webhooks", count(webhooks), APP_WEBHOOKS, "App webhooks", "An app"],
    ["listeners", count(listeners), APP_LISTENERS, "Listeners", "An app"],
  ];
  for (const [name, one] of Object.entries((accounts ?? {}) as Record<string, { fields?: unknown; hosts?: unknown }>))
    limits.push(
      ["account_fields", count(one.fields), APP_ACCOUNT_FIELDS, `fields in the account ${name}`, "An account"],
      ["account_hosts", count(one.hosts), APP_HOSTS, `hosts for the account ${name}`, "An account"],
    );
  for (const [limit, declared, most, what, whose] of limits) {
    if (declared <= most) continue;
    const text = `The app declares ${declared} ${what}. ${whose} may have ${most}.`;
    return { problems: [{ kind: "limit", limit, text }] };
  }
  const read = appDeclaration.safeParse(given);
  if (read.success) {
    const empty = Object.entries(read.data.accounts).find(
      ([, { auth, fields }]) => auth === "secrets" && Object.keys(fields).length === 0,
    );
    if (empty) return { problems: [problem(`accounts.${empty[0]}: it has no field for a person to fill in`)] };
    const { webhooks, accounts } = read.data;
    const misheld = Object.entries(accounts).flatMap(([name, one]) => {
      const why = whyMisheld(one);
      return why ? [problem(`accounts.${name}${why}`)] : [];
    });
    if (misheld.length > 0) return { problems: misheld };
    const unsigned = Object.entries(webhooks).flatMap(([name, { signature }]) => {
      if (!("secret" in signature) || typeof signature.secret !== "string") return [];
      const [account = "", field = "", ...more] = signature.secret.split(".");
      const its = Object.hasOwn(accounts, account) ? accounts[account] : undefined;
      const kind = its && Object.hasOwn(its.fields, field) ? its.fields[field]?.field : undefined;
      if (kind === "secret" && its?.scope === "app" && !its.many && more.length === 0) return [];
      const why = `webhooks.${name}.signature.secret: "${signature.secret}" is no secret field of an account the workspace shares: write "account.field", or generated()`;
      return [problem(why)];
    });
    if (unsigned.length > 0) return { problems: unsigned };
    return { declaration: read.data };
  }
  return { problems: read.error.issues.map(({ path, message }) => problem(`${placeOf(path, given)}: ${message}`)) };
}
