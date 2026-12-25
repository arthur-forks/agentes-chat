import { appTestRun, appTestRuns, openTestPage, runTestPairing, TEST_RUN_DOES } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import type { AppKit } from "../../app-kit";
import { type AppDeps, body, createAppRouter, errors, json, requireSession, security } from "./context";
import { App, AppFailure, AppNotReached, namedInSource, ReadsAll, Visits } from "./workspace-app-activity";
import { AppPage, AppParams, AppTestPairing, pageDeps, withKit } from "./workspace-apps";

const VersionNumber = z.coerce.number().pipe(z.number().int().min(1).max(2_147_483_647));
const Line = {
  id: z.uuid(),
  version: z.number().int(),
  does: z.enum(TEST_RUN_DOES).openapi({ description: "What was tried: the Version's page, or a piece of its code" }),
  name: z.string().nullable().openapi({ description: "Which piece, as the app's code calls it. `null` for a page" }),
  at: z.date(),
  ms: z.number().nullable().openapi({ description: "`null`: a page, open for as long as somebody looks" }),
  person: z.string().nullable().openapi({ description: "Who it was for. `null`: their account is gone" }),
  agent: z.string().nullable().openapi({ description: "The agent that did it. `null`: the person themselves" }),
  failure: AppFailure.nullable(),
  notDelivered: z.number().int().openapi({ description: "What of it people would have got, and nobody did" }),
  realCalls: z.number().int().openapi({ description: "Its calls to outside services, which really happened" }),
};
const Runs = z
  .object({
    app: App,
    readsAll: ReadsAll,
    runs: z.array(z.object(Line)),
    listeners: z.array(z.object(Line)).openapi({
      description:
        "What keeps running of these tests, each read as a run by its `id`: what it did after whatever started it. Empty with `before`.",
    }),
    next: z.uuid().nullable().openapi({ description: "The `before` of the page after this one" }),
  })
  .openapi("WorkspaceAppTestRuns");
const Run = z
  .object({
    ...Line,
    app: App,
    readsAll: ReadsAll,
    given: z.string().nullable(),
    answered: z.string().nullable(),
    lines: z.array(z.object({ level: z.string(), text: z.string(), at: z.string() })).nullable(),
    notReached: z.array(AppNotReached).openapi({ description: "What people would have got, in order" }),
    calls: z
      .array(
        z.object({
          host: z.string(),
          method: z.string(),
          status: z.number().int().nullable(),
          error: z.string().nullable().openapi({ description: "Why it had no answer, by its code" }),
          at: z.date(),
        }),
      )
      .openapi({ description: "Its calls to outside services: these really happened" }),
    visits: Visits.openapi({
      description: "What the executions it started did in a browser, which really happened too",
    }),
  })
  .openapi("WorkspaceAppTestRun");

/**
 * A Version tried by a person (ADR 0412 §9, §10): its page opened as a test, on data of its own, and what tests did. The page
 * is asked for by the app; what it asks from then on goes by the test's own id, on the routes every page has.
 */
export function workspaceAppTestsRoutes(deps: AppDeps, kit: AppKit) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const common = { tags: ["Workspace apps"], security };
  const path = "/organizations/{orgId}/workspace-apps/{app}";

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/versions/{version}/test`, ...common },
      summary: "Open a Version's page as a test, on data of its own",
      description:
        "For whoever may have the app changed. Its calls to outside services are real; nothing it posts, says or makes reaches anybody. `app.id` of the answer is the test's: the page's calls, files and errors go by it. 409 `workspace_app.is_live`: people use that one already.",
      request: {
        params: AppParams.extend({ version: VersionNumber }),
        body: body(
          z.object({
            anew: z.boolean().optional().openapi({
              description: "What the test kept so far goes first, its files and its pairing too",
            }),
          }),
        ),
      },
      responses: { 200: json(AppPage), ...errors },
    }),
    async (c) => {
      const { version, ...asking } = c.req.valid("param");
      const opening = openTestPage(
        pageDeps(deps),
        { ...asking, userId: c.get("user").id },
        { version, anew: c.req.valid("json").anew, signal: c.req.raw.signal },
      );
      return c.json(await withKit(kit, opening), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/page/pairing`, ...common },
      summary: "Have what a test's accounts are paired through run again for its time, or end it now",
      description: "`{app}` is the test's own id. 409 `workspace_app.test_refused`, with the code of what refused it.",
      request: { params: AppParams, body: body(z.object({ act: z.enum(["start", "stop"]) })) },
      responses: { 200: json(AppTestPairing), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await runTestPairing(pageDeps(deps), asking, c.req.valid("json").act), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/test-runs`, ...common },
      summary: "An app's Test runs, the newest first: every Version's, or one's",
      description: "Every Version's is for whoever looks after the app. One's, for whoever may have it changed too.",
      request: {
        params: AppParams,
        query: z.object({ version: VersionNumber.optional(), before: z.uuid().optional() }),
      },
      responses: { 200: json(Runs), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await appTestRuns(deps.db, asking, c.req.valid("query")), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/test-runs/{run}`, ...common },
      summary: "One Test run: what would have reached people, and what really happened",
      request: { params: AppParams.extend({ run: z.uuid() }) },
      responses: { 200: json(Run), ...errors },
    }),
    async (c) => {
      const { run, ...asking } = c.req.valid("param");
      const page = await appTestRun(deps.db, { ...asking, userId: c.get("user").id }, run);
      return c.json(await namedInSource(deps, asking.orgId, page), 200);
    },
  );

  return app;
}
