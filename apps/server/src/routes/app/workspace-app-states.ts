import { APP_PAUSE_REASONS, APP_STATE_ACTS, changeAppState, managedApps, usableConnectors } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

/** Whether an app acts, as its page, its row and the answer to a change of it say. */
export const AppStanding = z
  .object({
    state: z.enum(["live", "paused", "archived"]).openapi({
      description:
        "`paused`: people read it on its page, and nothing changes nor happens by itself. `archived`: nothing runs and nobody sees it. Its data is kept.",
    }),
    reason: z
      .enum(APP_PAUSE_REASONS)
      .optional()
      .openapi({ description: "Why it is Paused, the first to be said where there is more than one" }),
    reasons: z.array(z.enum(APP_PAUSE_REASONS)).openapi({ description: "All of them. Each ends with its own cause." }),
    resumable: z.boolean().openapi({ description: "Whether a person's resume ends one of them" }),
    by: z.object({ name: z.string().nullable(), at: z.date() }).nullable().openapi({
      description: "The person who paused or archived it, and when. `name` is null once their account is gone.",
    }),
    ownerTold: z.boolean().openapi({
      description:
        "With `app_hold`, agentes.chat's own pause, which nobody here ends: whether the app's owner was told",
    }),
  })
  .openapi("WorkspaceAppStanding");

/** What the list says of an app to anyone who has it there. */
const Made = {
  id: z.uuid(),
  handle: z.string(),
  name: z.string(),
  description: z.string().nullable().openapi({
    description: "What it is for, in its live Version's own words. `null`: none is live yet",
  }),
  owner: z.object({ id: z.string(), name: z.string() }).nullable().openapi({ description: "`null`: nobody's" }),
  tools: z.number().int().openapi({ description: "How many tools its live Version has" }),
  offered: z.number().int().openapi({ description: "How many of them agents may be given" }),
  agents: z.number().int().openapi({ description: "How many agents have any of those" }),
};

const Connectors = z
  .object({
    apps: z.array(z.object({ ...Made, paused: z.boolean().openapi({ description: "Its tools do nothing for now" }) })),
  })
  .openapi("WorkspaceAppConnectors");

const Managed = z
  .object({
    apps: z.array(
      z.object({
        ...Made,
        draft: z.boolean().openapi({ description: "Nobody but its owner may use it" }),
        standing: AppStanding,
        version: z.number().int().nullable().openapi({ description: "Its live Version. `null`: none is live yet" }),
        hasPage: z.boolean(),
        level: z.enum(["use", "edit"]).nullable().openapi({
          description: "What I may do on its page. `null`: it isn't open to me, who only manage it",
        }),
        audience: z
          .object({ everyone: z.boolean(), roles: z.number().int(), people: z.number().int() })
          .openapi({ description: "Whom it is open to beside its owner" }),
        asks: z.boolean().openapi({ description: "Whether it asks to reach something now" }),
        signIns: z.array(z.string()).openapi({
          description: "The services where a sign-in it holds may stay listed once it is deleted, by address",
        }),
      }),
    ),
  })
  .openapi("WorkspaceAppsManaged");

/**
 * Every app of a workspace in one list, and what stops one and lets it go on (ADR 0401 §7): for its owner, and for
 * whoever manages the workspace's apps (`manage_apps`).
 */
export function workspaceAppStatesRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/managed-workspace-apps",
      tags,
      security,
      summary: "The apps made here that I look after",
      description:
        "My own, and every one of the workspace for whoever manages its apps: Drafts, Paused and Archived ones, and those with nothing live yet.",
      request: { params: OrgParams },
      responses: { 200: json(Managed), ...errors },
    }),
    async (c) =>
      c.json(
        { apps: await managedApps(deps.db, { orgId: c.req.valid("param").orgId, userId: c.get("user").id }) },
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-connectors",
      tags,
      security,
      summary: "The Connectors made here that are open to me",
      description:
        "Apps with tools and no page (ADR 0408 §11) that somebody else looks after: live or Paused, and open to me. One with a page is in `GET …/workspace-apps`, and the ones I look after are in `GET …/managed-workspace-apps`.",
      request: { params: OrgParams },
      responses: { 200: json(Connectors), ...errors },
    }),
    async (c) =>
      c.json(
        { apps: await usableConnectors(deps.db, { orgId: c.req.valid("param").orgId, userId: c.get("user").id }) },
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/state",
      tags,
      security,
      summary: "Pause, resume, archive or restore an app",
      description:
        "For its owner and whoever manages the workspace's apps, whoever did it before. The answer is how the app is now: a resume lifts what a person lifts (their pause, one for code that kept being ended, one for an owner who left), and the app stays Paused while another reason stands. An Archived app is restored before anything else: 409 `workspace_app.archived`. Restoring a Draft may meet the limit of Drafts: 409 `workspace_app.drafts_limit`, and restoring any the workspace's own: 409 `workspace_app.apps_limit`. Each is an audit entry.",
      request: {
        params: OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) }),
        body: {
          content: { "application/json": { schema: z.object({ act: z.enum(APP_STATE_ACTS) }) } },
          required: true,
        },
      },
      responses: { 200: json(AppStanding), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      const { pubsub } = deps.adapters;
      const { app: _, ...standing } = await changeAppState({ db: deps.db, pubsub }, asking, c.req.valid("json").act);
      return c.json(standing, 200);
    },
  );

  return app;
}
