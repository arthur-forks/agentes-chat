import { APP_USAGE_SHOWN_DAYS, appUsage, workspaceAppsUsage } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const Days = z
  .array(z.object({ day: z.string().openapi({ description: "A UTC day" }), seconds: z.number() }))
  .openapi({ description: `Seconds of computing of the last ${APP_USAGE_SHOWN_DAYS} days, today last` });

const Usage = z
  .object({
    computing: Days,
    counts: z.array(
      z.object({
        measure: z
          .enum([
            ...([
              "calls",
              "cpu_ms",
              "outside",
              "executions",
              "visits",
              "browser_ms",
              "recordings",
              "assignments",
            ] as const),
            ...(["builds", "starts", "kills", "refusals"] as const),
          ])
          .openapi({
            description:
              "`calls` by who called in `word`; `cpu_ms` and `browser_ms` in milliseconds; `outside`: requests that went out; `starts` of its processes; `kills` by reason; `refusals` by code, and after a dot which limit.",
          }),
        word: z.string(),
        today: z.number(),
        total: z.number().openapi({ description: "Of the same days as `computing`" }),
      }),
    ),
    bytes: z
      .object({ database: z.number(), files: z.number(), source: z.number() })
      .openapi({ description: "What it kept as it was last read, within the hour" }),
  })
  .openapi("WorkspaceAppUsage");

const AppsUsage = z
  .object({
    apps: z.object({
      count: z.number().int().openapi({ description: "Drafts and Paused ones among them, Archived ones not" }),
      limit: z.number().int().nullable().openapi({ description: "`null`: none is set, as on a self-hosted server" }),
    }),
    computing: z.object({
      today: z.number().openapi({ description: "Seconds its apps computed since midnight UTC, builds included" }),
      limit: z.number().int().nullable(),
      pausedUntil: z.date().nullable().openapi({ description: "All its apps are Paused until then: it is used up" }),
      days: Days,
    }),
    most: z
      .array(z.object({ id: z.uuid(), handle: z.string(), name: z.string(), seconds: z.number() }))
      .openapi({ description: "The apps that computed most today" }),
  })
  .openapi("WorkspaceAppsUsage");

/** What Workspace apps use (ADR 0413 §3, §6): plain counts, and a workspace's two limits where they are set. */
export function workspaceAppUsageRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/usage",
      tags,
      security,
      summary: "What an app uses",
      description:
        "For its owner and whoever manages the workspace's apps. Numbers alone: no content, and no host's name.",
      request: {
        params: OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) }),
      },
      responses: { 200: json(Usage), ...errors },
    }),
    async (c) => {
      const { computing, counts, bytes } = await appUsage(deps.db, {
        ...c.req.valid("param"),
        userId: c.get("user").id,
      });
      return c.json({ computing, bytes, counts: counts.flatMap(countOf) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-usage",
      tags,
      security,
      summary: "How many apps the workspace has, and what they compute",
      description:
        "For whoever manages the workspace's apps (`manage_apps`). A limit is there only where the server's operator set one.",
      request: { params: OrgParams },
      responses: { 200: json(AppsUsage), ...errors },
    }),
    async (c) =>
      c.json(await workspaceAppsUsage(deps.db, { orgId: c.req.valid("param").orgId, userId: c.get("user").id }), 200),
  );

  return app;
}

type Count = Awaited<ReturnType<typeof appUsage>>["counts"][number];
/** What an app keeps is no count: it has a place of its own. What its processes held is the operator's to read. */
const countOf = ({ measure, ...one }: Count) =>
  measure === "bytes" || measure === "memory" ? [] : [{ ...one, measure }];
