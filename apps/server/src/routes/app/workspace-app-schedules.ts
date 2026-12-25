import {
  APP_FIRING_LEFT_WHY,
  APP_FIRING_OUTCOMES,
  APP_SCHEDULE_ACTS,
  type AppFiringLeftWhy,
  type AskingSchedule,
  appFirings,
  appSchedulePage,
  NotFoundError,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { AppFailure, AppScheduleLine, namedInSource } from "./workspace-app-activity";
import { AppStanding } from "./workspace-app-states";

const Schedule = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    ...AppScheduleLine.shape,
    readsAll: z.boolean().openapi({
      description:
        "`false`: what the app's code said of a firing that failed is left out, for I am not in its audience",
    }),
    standing: AppStanding,
  })
  .openapi("WorkspaceAppSchedule");

const Firings = z
  .object({
    firings: z.array(
      z.object({
        id: z.uuid(),
        slot: z.date().openapi({ description: "The moment it stands for, whenever it ran" }),
        outcome: z.enum(APP_FIRING_OUTCOMES).openapi({
          description:
            "`started`: some of the executions it started aren't over. `halted`: all of them Halted. `left`: given up.",
        }),
        missed: z.number().int().openapi({ description: "Slots before it that nothing fired for" }),
        skipped: z.number().int().openapi({ description: "Slots that came as it was going, and were passed over" }),
        why: z.enum(APP_FIRING_LEFT_WHY).nullable().openapi({ description: "Why it was given up" }),
        startedAt: z.date(),
        endedAt: z.date().nullable(),
        ms: z.number().int().nullable().openapi({ description: "How long its code took" }),
        attempts: z.number().int().openapi({ description: "Tries of its handler that failed" }),
        dueAt: z.date().nullable().openapi({ description: "When it is tried next, where it waits" }),
        failure: AppFailure.nullable(),
        executions: z
          .object({
            count: z.number().int(),
            first: z.array(z.object({ id: z.uuid(), function: z.string(), title: z.string().nullable() })),
          })
          .openapi({ description: "What it started: how many, and the first few" }),
      }),
    ),
    next: z.string().nullable().openapi({ description: "The `before` of the page after this one" }),
  })
  .openapi("WorkspaceAppFirings");

/**
 * An app's own schedule (ADR 0406 §10): when it fires, what became of the times it did, and its switch, for the app's owner
 * and whoever manages the workspace's apps.
 */
export function workspaceAppSchedulesRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const params = OrgParams.extend({
    app: z.string().max(64).openapi({ description: "Its handle or its id" }),
    schedule: z.string().max(64).openapi({ description: "Its name in the app" }),
  });
  const path = "/organizations/{orgId}/workspace-apps/{app}/schedules/{schedule}";
  const common = { tags: ["Workspace apps"], security, request: { params } };
  const asking = (param: Omit<AskingSchedule, "userId">, { id }: { id: string }) => ({ ...param, userId: id });

  app.openapi(
    createRoute({
      ...{ method: "get", path, ...common },
      summary: "One of an app's schedules: how often it fires, and when next",
      responses: { 200: json(Schedule), ...errors },
    }),
    async (c) => c.json(await appSchedulePage(deps.db, asking(c.req.valid("param"), c.get("user"))), 200),
  );
  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/firings`, ...common },
      summary: "The record of a schedule's firings, the newest first",
      request: { params, query: z.object({ before: z.uuid().optional() }) },
      responses: { 200: json(Firings), ...errors },
    }),
    async (c) => {
      const { before } = c.req.valid("query");
      const its = asking(c.req.valid("param"), c.get("user"));
      const { firings, next } = await namedInSource(deps, its.orgId, await appFirings(deps.db, its, before));
      const lines = firings.map((one) => ({ ...one, why: one.why as AppFiringLeftWhy | null }));
      return c.json({ firings: lines, next }, 200);
    },
  );
  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/change`, ...common },
      summary: "Switch a schedule off or on, or let one go on that its failing firings paused",
      description:
        "Switched off, it passes over its slots. Resumed, it fires once for those it missed. 409 `workspace_app.schedule_not_live` where the live Version has none of the name to resume. An audit entry.",
      request: {
        params,
        body: {
          content: { "application/json": { schema: z.object({ act: z.enum(APP_SCHEDULE_ACTS) }) } },
          required: true,
        },
      },
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      const schedules = deps.extras?.appSchedules;
      if (!schedules) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
      await schedules.change(asking(c.req.valid("param"), c.get("user")), c.req.valid("json").act);
      return c.json({ ok: true as const }, 200);
    },
  );
  return app;
}
