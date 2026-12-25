import {
  APP_LISTENER_ACTS,
  APP_LISTENER_ENDS,
  type AskingListener,
  appListenerEndings,
  appListenerLog,
  appListenerPage,
  NotFoundError,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { AppFailure, AppListenerLine, namedInSource } from "./workspace-app-activity";
import { AppStanding } from "./workspace-app-states";

const Key = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    ...AppListenerLine.shape,
    readsAll: z.boolean().openapi({
      description: "`false`: what the app's code said of it is left out, for I am not in its audience",
    }),
    standing: AppStanding,
    together: z.number().int().openapi({
      description: "Of one that Halted as the app's code kept being ended: how many did together, and start together",
    }),
  })
  .openapi("WorkspaceAppListener");

const Before = z.object({ before: z.uuid().optional() });
const next = z.string().nullable().openapi({ description: "The `before` of the page after this one" });
const Endings = z
  .object({
    endings: z.array(
      z.object({
        id: z.uuid(),
        startedAt: z.date(),
        endedAt: z.date(),
        reason: z.enum(APP_LISTENER_ENDS),
        said: z.string().nullable().openapi({ description: "Why its code stopped it, as it says" }),
        failure: AppFailure.nullable(),
      }),
    ),
    next,
  })
  .openapi("WorkspaceAppListenerEndings");
const Log = z
  .object({
    lines: z
      .array(z.object({ level: z.string(), text: z.string(), at: z.date() }))
      .nullable()
      .openapi({ description: "The newest last. `null`: I am not in the app's audience" }),
    next,
  })
  .openapi("WorkspaceAppListenerLog");

/**
 * One key of an app's Listener (ADR 0407 §10): how it stands, how its copies ended and what they logged, and its stop, start
 * and restart, for the app's owner and whoever manages the workspace's apps. By its id: a key may be somebody's number.
 */
export function workspaceAppListenersRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const params = OrgParams.extend({
    app: z.string().max(64).openapi({ description: "Its handle or its id" }),
    listener: z.uuid().openapi({ description: "The key's id" }),
  });
  const path = "/organizations/{orgId}/workspace-apps/{app}/listeners/{listener}";
  const common = { tags: ["Workspace apps"], security, request: { params } };
  const asking = (param: Omit<AskingListener, "userId">, { id }: { id: string }) => ({ ...param, userId: id });

  app.openapi(
    createRoute({
      ...{ method: "get", path, ...common },
      summary: "One key of an app's Listener: how it stands, and since when",
      responses: { 200: json(Key), ...errors },
    }),
    async (c) => c.json(await appListenerPage(deps.db, asking(c.req.valid("param"), c.get("user"))), 200),
  );
  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/endings`, ...common },
      summary: "How a key's copies ended, the newest first",
      request: { params, query: Before },
      responses: { 200: json(Endings), ...errors },
    }),
    async (c) => {
      const { before } = c.req.valid("query");
      const its = asking(c.req.valid("param"), c.get("user"));
      return c.json(await namedInSource(deps, its.orgId, await appListenerEndings(deps.db, its, before)), 200);
    },
  );
  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/log`, ...common },
      summary: "What a key's copies logged in the last 30 days",
      request: { params, query: Before },
      responses: { 200: json(Log), ...errors },
    }),
    async (c) => {
      const { before } = c.req.valid("query");
      const its = asking(c.req.valid("param"), c.get("user"));
      return c.json(await namedInSource(deps, its.orgId, await appListenerLog(deps.db, its, before)), 200);
    },
  );
  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/change`, ...common },
      summary: "Stop a key, start it, or have it start again",
      description:
        "A stop holds until a person's start: the app's code doesn't lift it. Starting one that Halted as the app's code kept being ended starts every one that did. 409 `workspace_app.listener_not_live` where the live Version has none of it, `workspace_app.listener_keys` and `workspace_app.listener_keys_workspace` where as many as may run are started. An audit entry.",
      request: {
        params,
        body: {
          content: { "application/json": { schema: z.object({ act: z.enum(APP_LISTENER_ACTS) }) } },
          required: true,
        },
      },
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      const listeners = deps.extras?.appListeners;
      if (!listeners) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
      await listeners.change(asking(c.req.valid("param"), c.get("user")), c.req.valid("json").act);
      return c.json({ ok: true as const }, 200);
    },
  );
  return app;
}
