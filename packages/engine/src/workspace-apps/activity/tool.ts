/**
 * `read_app_activity` (ADR 0412 §7): what an app did, for the agent that builds it, by the same reads a person's Activity
 * is drawn from, as the person it works for. Whatever the app's code wrote reaches the model as outside text.
 */
import { APP_ACTIVITY_READ_CHARS } from "@agenteschat/adapters";
import type { Database } from "@agenteschat/db";
import { NotFoundError, ValidationError } from "../../errors";
import { APPS_BUILD_SCOPE } from "../../tools/scopes";
import type { ToolContext, ToolDefinition, ToolOutput } from "../../tools/types";
import { untrustedBlock } from "../../untrusted";
import type { WorkspaceApp } from "../apps";
import { type InSourceDeps, inSourceOf } from "../in-source";
import { appListenerEndings, appListenerLog, appListenerPage } from "../listeners/read";
import { appPageErrors } from "../page";
import type { Asking } from "../requests";
import { appFirings, appSchedulePage } from "../schedules/read";
import { appTestRun, appTestRuns } from "../tests/ran";
import type { AppVersion } from "../versions";
import { appWebhookCalls, appWebhookPage } from "../webhooks/read";
import { appCalls } from "./calls";
import { appExecution, appExecutionStep, appExecutionSteps } from "./execution";
import { type AppActivityDeps, appActivity, appExecutions } from "./read";

const READS = [
  "calls",
  "executions",
  "execution",
  "step",
  "schedule",
  "webhook",
  "listener",
  "test_runs",
  "test_run",
] as const;
type Reads = (typeof READS)[number];

interface Beside {
  guarded(run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutput>): ToolDefinition["execute"];
  /** The app the call names and who is behind the run, who may have it changed, with the Version it asks for. */
  named(
    input: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<{ userId: string; app: WorkspaceApp; version: AppVersion }>;
  appRef: Record<string, unknown>;
  deps: Omit<AppActivityDeps, "db"> & Omit<InSourceDeps, "db">;
}
const str = (value: unknown) => (typeof value === "string" ? value : "");
/** How many of each the first look holds. */
const FIRST = 5;

export function activityTool({ guarded, named, appRef, deps }: Beside): ToolDefinition {
  return {
    name: "read_app_activity",
    description:
      "Read what a Workspace app did, once it was used or tried: how its calls, Durable executions, schedule firings, webhook calls, Listeners and Test runs went, what its code logged, and where each error was thrown, by file and line of the source. Without `what`: what needs a look first, and the newest of each. With `version`, one that isn't live: what its test did, apart from the live app. Read it when something failed, before you change the source.",
    scope: APPS_BUILD_SCOPE,
    inputSchema: {
      type: "object",
      properties: {
        app: appRef,
        version: {
          type: "integer",
          minimum: 1,
          maximum: 2_147_483_647,
          description: "Of the test of this Version. Left out: of the live app.",
        },
        what: {
          type: "string",
          enum: [...READS],
          description:
            "calls: plain calls of its tools, with their log lines. executions: its Durable executions. execution: one by `id`, with its Steps. step: one of them, by `step`, with each of its tries. schedule, webhook, listener: one by `name`. test_runs: what was tried of its Versions. test_run: one of those, by `id`.",
        },
        id: { type: "string", maxLength: 64, description: "Of an execution or a Test run" },
        step: { type: "string", maxLength: 64, description: "Of a Step, as the execution lists it" },
        name: { type: "string", maxLength: 200, description: "Of a tool, a schedule, a webhook or a Listener" },
        key: { type: "string", maxLength: 200, description: "Of a Listener that has keys" },
        failed: { type: "boolean", description: "Only the calls that failed, or the executions that are Halted" },
        before: { type: "string", maxLength: 64, description: "Goes on from there, as the read before it says" },
      },
      required: ["app"],
      additionalProperties: false,
    },
    execute: guarded(async (input, ctx) => {
      const { userId, app, version } = await named(input, ctx);
      const isTest = input.version !== undefined && version.id !== app.liveVersionId;
      const asking: Asking = { orgId: ctx.orgId, userId, app: app.id, asBuilder: true };
      const { said, next } = await read({ ...deps, db: ctx.db }, asking, app, input, isTest ? version.number : null);
      await inSourceOf({ ...deps, db: ctx.db }, app.orgId, said);
      const whose = isTest ? `The test of Version ${version.number} of ${app.handle}` : `${app.handle}, the live app`;
      const text = told(said).join("\n");
      return {
        content: [
          `${whose}:`,
          text ? untrustedBlock("the activity of a Workspace app", text, APP_ACTIVITY_READ_CHARS) : "Nothing yet.",
          ...(next ? [`There are older ones: read on with before "${next}".`] : []),
        ].join("\n"),
      };
    }),
  };
}

/** `test`: the number of the Version whose test it is of. Null: the live app. */
async function read(
  deps: AppActivityDeps & InSourceDeps,
  asking: Asking,
  app: WorkspaceApp,
  input: Record<string, unknown>,
  test: number | null,
): Promise<{ said: unknown; next?: string | null }> {
  const { db } = deps;
  const name = str(input.name);
  const before = str(input.before) || undefined;
  const version = test ?? undefined;
  const failed = input.failed === true;
  const needs = (value: string, what: string) => {
    if (!value) throw new ValidationError(`what "${input.what}" needs ${what}`, "workspace_app.invalid_change");
    return value;
  };
  const liveOnly = (what: string) => {
    if (test !== null)
      throw new ValidationError(
        `A test has no ${what} of its own: what was tried of one is among its test_runs.`,
        "workspace_app.invalid_change",
      );
  };
  switch (input.what as Reads | undefined) {
    case undefined:
      return { said: test === null ? await ofLive(deps, asking, app) : await ofTest(db, deps, asking, test) };
    case "calls": {
      const { calls, next } = await appCalls(db, asking, { version, tool: name || undefined, failed, before });
      return { said: calls, next };
    }
    case "executions": {
      const which = { tests: version, before, ...(failed ? { state: "halted" as const } : {}) };
      const { executions, next } = await appExecutions(deps, asking, which);
      return { said: executions.map(withoutApp), next };
    }
    case "execution": {
      const id = needs(str(input.id), "`id`");
      const one = await appExecution(deps, asking, id);
      const { steps, next } = await appExecutionSteps(deps, asking, id, { after: before });
      const { stepId } = one.halted ?? {};
      const haltedOn = stepId ? await appExecutionStep(deps, asking, { execution: id, step: stepId }) : null;
      return { said: { ...withoutApp(one), steps, haltedOn }, next };
    }
    case "step": {
      const which = {
        execution: needs(str(input.id), "`id`, the execution's"),
        step: needs(str(input.step), "`step`"),
      };
      return { said: withoutApp(await appExecutionStep(deps, asking, which)) };
    }
    case "schedule": {
      liveOnly("schedules");
      const its = { ...asking, schedule: needs(name, "`name`") };
      const { firings, next } = await appFirings(db, its, before);
      return { said: { ...withoutApp(await appSchedulePage(db, its)), firings }, next };
    }
    case "webhook": {
      liveOnly("webhooks' calls");
      const its = { ...asking, webhook: needs(name, "`name`") };
      const { calls, next } = await appWebhookCalls(db, its, before);
      return { said: { ...withoutApp(await appWebhookPage(db, its)), calls }, next };
    }
    case "listener": {
      const key = str(input.key);
      needs(name, "`name`");
      if (test !== null) {
        const { listeners } = await appTestRuns(db, asking, { version: test });
        const [found, another] = listeners.filter((one) => one.name === name);
        if (!found) throw noListener(name, key);
        if (another)
          throw new ValidationError(
            `This test keeps ${name} running for several keys: read one as a test_run, by the \`id\` that test_runs says`,
            "workspace_app.invalid_change",
          );
        return { said: withoutApp(await appTestRun(db, asking, found.id)) };
      }
      const { listeners } = await appActivity(deps, asking);
      const found = listeners.find((one) => one.listener === name && (one.key ?? "") === key);
      if (!found) throw noListener(name, key);
      const its = { ...asking, listener: found.id };
      const [page, { endings }, { lines, next }] = await Promise.all([
        appListenerPage(db, its),
        appListenerEndings(db, its),
        appListenerLog(db, its, before),
      ]);
      return { said: { ...withoutApp(page), endings, lines }, next };
    }
    case "test_runs": {
      const { runs, listeners, next } = await appTestRuns(db, asking, { version, before });
      return { said: { runs, listeners }, next };
    }
    case "test_run":
      return { said: withoutApp(await appTestRun(db, asking, needs(str(input.id), "`id`"))) };
  }
}
const noListener = (name: string, key: string) =>
  new NotFoundError(
    `It has no Listener ${JSON.stringify(name)}${key ? ` with the key ${JSON.stringify(key)}` : ""} that ever started`,
    "workspace_app.no_listener",
  );

async function ofLive(deps: AppActivityDeps & InSourceDeps, asking: Asking, app: WorkspaceApp) {
  const { db } = deps;
  const [{ needs, away, newest, counts, ...rest }, failed, pageErrors] = await Promise.all([
    appActivity(deps, asking),
    appCalls(db, asking, { failed: true }),
    appPageErrors(db, app, FIRST),
  ]);
  return {
    needsALook: needs.rows,
    waitsForComputer: away,
    executions: { ...counts, newest },
    ...{ schedules: rest.schedules, webhooks: rest.webhooks, listeners: rest.listeners },
    callsThatFailed: failed.calls.slice(0, FIRST),
    errorsOfItsPage: pageErrors,
  };
}
async function ofTest(db: Database, deps: AppActivityDeps, asking: Asking, version: number) {
  const [{ runs, listeners }, { executions }, failed] = await Promise.all([
    appTestRuns(db, asking, { version }),
    appExecutions(deps, asking, { tests: version }),
    appCalls(db, asking, { version, failed: true }),
  ]);
  return {
    ...{ runs: runs.slice(0, 2 * FIRST), listeners },
    executions: executions.slice(0, 2 * FIRST).map(withoutApp),
    callsThatFailed: failed.calls.slice(0, FIRST),
  };
}

/** Of what a person's page is drawn from, what an agent knows already or can do nothing with. */
const withoutApp = <T extends object>(one: T) => {
  const { app: _, readsAll: __, manages: ___, acts: ____, ...rest } = one as T & Record<string, unknown>;
  return rest;
};

const isLogLine = (one: object): one is { level: string; text: string } => "level" in one && "text" in one;
/** Any of those pages as lines of names and values, with what is empty left out. */
function told(value: unknown): string[] {
  if (value === null || value === undefined || value === "") return [];
  if (value instanceof Date) return [value.toISOString()];
  if (typeof value !== "object") return String(value).split("\n");
  if (Array.isArray(value))
    return value.flatMap((one) => told(one).map((line, i) => (i === 0 ? `- ${line}` : `  ${line}`)));
  if (isLogLine(value)) return told(`[${value.level}] ${value.text}`);
  return Object.entries(value).flatMap(([name, one]) => {
    const its = told(one);
    if (its.length === 0) return [];
    if (its.length === 1 && (typeof one !== "object" || one instanceof Date)) return [`${name}: ${its[0]}`];
    return [`${name}:`, ...its.map((line) => `  ${line}`)];
  });
}
