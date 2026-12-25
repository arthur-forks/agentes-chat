import {
  APP_CALL_ACTS,
  type AppHaltedCalls,
  type AskingWebhook,
  appWebhookCalls,
  appWebhookPage,
  decideCalls,
  makeWebhookSecret,
  NotFoundError,
  newWebhookAddress,
  resumeWebhook,
  webhookAddress,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { AppFailure, namedInSource } from "./workspace-app-activity";
import { AppStanding } from "./workspace-app-states";

export const AppWebhookCheck = z
  .object({
    kind: z.enum(["hmac", "standard-webhooks", "none"]),
    header: z.string().nullable().openapi({ description: "The header its signature comes in" }),
    account: z.string().nullable().openapi({ description: "The account whose secret signs its calls" }),
    field: z.string().nullable(),
    made: z
      .object({ at: z.string().nullable() })
      .nullable()
      .openapi({ description: "The platform makes its secret, and did then. `at` null: it has none yet." }),
  })
  .openapi("WorkspaceAppWebhookCheck", {
    description: "How the platform checks who calls. `none`: it doesn't, and anyone with the address may.",
  });
const Webhook = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    webhook: z.string().openapi({ description: "Its name in the app" }),
    manages: z.boolean().openapi({ description: "Whether I may give it another address" }),
    readsAll: z.boolean().openapi({
      description: "`false`: what the app's code said of a call that failed is left out, for I am not in its audience",
    }),
    approvedAt: z.string().nullable().openapi({ description: "`null`: taken back. Its address answers nobody." }),
    declared: z
      .object({
        methods: z.array(z.string()),
        respond: z.array(z.string()).openapi({ description: "The methods its own code answers" }),
        check: AppWebhookCheck,
        deliveryId: z.string().nullable().openapi({ description: "The header a repeat is known by" }),
        maxBytes: z.number().int(),
      })
      .nullable()
      .openapi({ description: "As the live Version has it. `null`: it has none of the name." }),
    standing: AppStanding,
    pausedAt: z.string().nullable().openapi({ description: "Since when it is paused: its calls kept failing" }),
    waiting: z.number().int().openapi({ description: "Calls that are kept and not handled yet" }),
    halted: z
      .object({
        count: z.number().int(),
        groups: z.array(
          z.object({
            what: z.string().openapi({ description: "Of this group, for `decide`" }),
            why: z.string(),
            failure: AppFailure.nullable(),
            count: z.number().int(),
            first: z.string(),
            last: z.string(),
          }),
        ),
      })
      .openapi({ description: "Calls that wait for a person's decision, those that failed alike together" }),
    lastCallAt: z.string().nullable(),
  })
  .openapi("WorkspaceAppWebhook");

const Calls = z
  .object({
    calls: z.array(
      z.object({
        id: z.uuid(),
        state: z.enum([
          "kept",
          "answering",
          "handled",
          "answered",
          "unanswered",
          "halted",
          "discarded",
          "refused",
          "repeat",
        ]),
        method: z.string(),
        status: z.number().int().openapi({ description: "What the service was answered" }),
        times: z.number().int().openapi({ description: "How many came within one minute that this line stands for" }),
        bytes: z.number().int().openapi({ description: "Of its body" }),
        ms: z.number().int().nullable().openapi({ description: "How long its code took" }),
        attempts: z.number().int().openapi({ description: "Tries of its handler that failed" }),
        why: z.string().nullable(),
        failure: AppFailure.nullable(),
        receivedAt: z.string(),
        endedAt: z.string().nullable(),
        dueAt: z.string().nullable().openapi({ description: "When it is tried next, where it waits" }),
      }),
    ),
    next: z.string().nullable().openapi({ description: "The `before` of the page after this one" }),
  })
  .openapi("WorkspaceAppWebhookCalls");

const iso = (at: Date | null) => at?.toISOString() ?? null;
const groupJson = ({ first, last, ...group }: AppHaltedCalls) => ({
  ...group,
  first: first.toISOString(),
  last: last.toISOString(),
});

/**
 * An app's own webhook (ADR 0406 §10): what its page shows and what a person does there, for the app's owner and whoever
 * manages the workspace's apps. Nothing here holds a call's path, query, headers or body.
 */
export function workspaceAppWebhooksRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const params = OrgParams.extend({
    app: z.string().max(64).openapi({ description: "Its handle or its id" }),
    webhook: z.string().max(64).openapi({ description: "Its name in the app" }),
  });
  const path = "/organizations/{orgId}/workspace-apps/{app}/webhooks/{webhook}";
  const common = { tags: ["Workspace apps"], security, request: { params } };
  const atWork = () => {
    const at = deps.extras?.appWebhooks?.deps;
    if (!at) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
    return { ...at, pubsub: deps.adapters.pubsub };
  };
  const asking = (param: Omit<AskingWebhook, "userId">, { id }: { id: string }) => ({ ...param, userId: id });

  app.openapi(
    createRoute({
      ...{ method: "get", path, ...common },
      summary: "One of an app's webhooks, and its calls that wait for a person",
      responses: { 200: json(Webhook), ...errors },
    }),
    async (c) => {
      const its = asking(c.req.valid("param"), c.get("user"));
      const page = await namedInSource(deps, its.orgId, await appWebhookPage(deps.db, its));
      const { declared, halted } = page;
      return c.json(
        {
          ...page,
          ...{ approvedAt: iso(page.approvedAt), pausedAt: iso(page.pausedAt), lastCallAt: iso(page.lastCallAt) },
          declared: declared && {
            ...declared,
            check: { ...declared.check, made: declared.check.made && { at: iso(declared.check.made.at) } },
          },
          halted: { ...halted, groups: halted.groups.map(groupJson) },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/calls`, ...common },
      summary: "The record of a webhook's calls, the newest first",
      description: "Neither what a call brought nor its address is in it.",
      request: { params, query: z.object({ before: z.uuid().optional() }) },
      responses: { 200: json(Calls), ...errors },
    }),
    async (c) => {
      const { before } = c.req.valid("query");
      const its = asking(c.req.valid("param"), c.get("user"));
      const { calls, next } = await namedInSource(deps, its.orgId, await appWebhookCalls(deps.db, its, before));
      const lines = calls.map((call) => ({
        ...call,
        ...{ receivedAt: call.receivedAt.toISOString(), endedAt: iso(call.endedAt), dueAt: iso(call.dueAt) },
      }));
      return c.json({ calls: lines, next }, 200);
    },
  );

  const Address = z.object({
    address: z.string().openapi({ description: "For the service: whoever has it may call" }),
  });
  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/address`, ...common },
      summary: "A webhook's address, once a person asks for it",
      responses: { 200: json(Address), ...errors },
    }),
    async (c) => c.json(await webhookAddress(atWork(), asking(c.req.valid("param"), c.get("user"))), 200),
  );
  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/address`, ...common },
      summary: "Give a webhook another address",
      description: "For whoever holds `manage_apps`. The one it had answers nobody from then on. An audit entry.",
      responses: { 200: json(Address), ...errors },
    }),
    async (c) => c.json(await newWebhookAddress(atWork(), asking(c.req.valid("param"), c.get("user"))), 200),
  );
  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/secret`, ...common },
      summary: "Make the secret a webhook's calls are signed with",
      description:
        "It is given this once. Calls signed with the one before are refused from then on. 409 `workspace_app.no_made_secret` where its secret is another's to give. An audit entry.",
      responses: { 200: json(z.object({ secret: z.string() })), ...errors },
    }),
    async (c) => c.json(await makeWebhookSecret(atWork(), asking(c.req.valid("param"), c.get("user"))), 200),
  );
  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/decide`, ...common },
      summary: "Handle a webhook's Halted calls again, or discard them",
      description:
        "`count` is how many it was for: one that somebody else decided on meanwhile isn't counted. 409 `workspace_app.webhook_not_live` where nothing would handle them. An audit entry.",
      request: {
        params,
        body: {
          content: {
            "application/json": {
              schema: z.object({
                act: z.enum(APP_CALL_ACTS),
                what: z.string().max(64).optional().openapi({ description: "One group's. Left out: all of them." }),
              }),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(z.object({ count: z.number().int() })), ...errors },
    }),
    async (c) =>
      c.json(await decideCalls(atWork(), asking(c.req.valid("param"), c.get("user")), c.req.valid("json")), 200),
  );
  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/resume`, ...common },
      summary: "Let a webhook go on that its failing calls paused",
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      await resumeWebhook(atWork(), asking(c.req.valid("param"), c.get("user")));
      return c.json({ ok: true as const }, 200);
    },
  );

  return app;
}
