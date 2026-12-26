/**
 * The two tools an agent tries a Version with (ADR 0412 §2, §5, §6), beside the ones it builds with (`../tools.ts`), which
 * give them who asks and which app.
 */
import { APP_INPUT_DEPTH, APP_TEST_ROWS, APP_TESTS, type AppFailure, AppRefusal } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { getAgentCached } from "../../agents";
import { ConflictError, NotFoundError, UnavailableError, ValidationError } from "../../errors";
import { formatBytes } from "../../format";
import { APPS_BUILD_SCOPE } from "../../tools/scopes";
import type { ToolContext, ToolDefinition, ToolOutput } from "../../tools/types";
import { untrustedBlock } from "../../untrusted";
import { isDraft, type WorkspaceApp } from "../apps";
import { appToolName, valueNestsPast } from "../call";
import type { AppDatabases } from "../database";
import type { BrowserWait } from "../executions/away";
import { inSourceOf, linesBuiltAs } from "../in-source";
import { type AppVersion, refOf } from "../versions";
import { runOnTest, type TestAnswer, type TestTable, testTables } from "./data";
import { lookAtTest, type TestExecution, type TestLook, testExecution } from "./look";
import { type Drive, drive, type TestRunDeps, type Tried } from "./runs";
import { type AppTestingDeps, consumeTestRun, openTest, requireRunning, testOf } from "./state";

export interface TestToolDeps extends Omit<TestRunDeps, "appDatabases" | "appSandbox"> {
  appSandbox: TestRunDeps["appSandbox"] & AppTestingDeps["appSandbox"];
  appDatabases?: (Pick<AppDatabases, "run" | "migrate"> & Partial<Pick<AppDatabases, "changed">>) | null;
  rateLimiter: AppTestingDeps["rateLimiter"];
}
interface Beside {
  guarded(run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutput>): ToolDefinition["execute"];
  /** The app and the Version the call names, and who is behind the run, who may have it changed. */
  named(
    input: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<{ userId: string; app: WorkspaceApp; version: AppVersion }>;
  appRef: Record<string, unknown>;
  deps: Omit<TestToolDeps, "db">;
}

const DOES = ["tool", "schedule", "webhook", "message", "listener", "execution"] as const;
const LISTENER_ACTS = ["start", "stop", "restart"] as const;
const EXECUTION_ACTS = ["wake", "answer", "retry", "cancel"] as const;
const isOneOf = <T extends string>(those: readonly T[], act: string): act is T =>
  (those as readonly string[]).includes(act);
const str = (value: unknown) => (typeof value === "string" ? value : "");
const version = {
  type: "integer",
  minimum: 1,
  maximum: 2_147_483_647,
  description: "The Version's number. Left out: the newest.",
};
const startOver = {
  type: "boolean",
  description: "Drop all that the test kept so far, its tables and files too, and begin it empty",
};

export function testTools({ guarded, named, appRef, deps }: Beside): ToolDefinition[] {
  const of = (ctx: ToolContext): TestToolDeps => ({ ...deps, db: ctx.db });
  const answered = (run: Parameters<Beside["guarded"]>[0]) =>
    guarded((input, ctx) =>
      run(input, ctx).catch((error) => {
        if (!(error instanceof AppRefusal)) throw error;
        return { content: failureText(error.failure), isError: true, data: { code: error.failure.code } };
      }),
    );
  /** The calls that nobody is asked about because their Version wasn't live as that was decided. */
  const apart = new Set<string | undefined>();
  const wentLive = (app: WorkspaceApp, version: AppVersion) =>
    new ConflictError(
      `${titleOf(app, version)} went live just now, before anything of this ran. It works on the app's own data from now on.`,
      "workspace_app.is_live",
    );

  return [
    {
      name: "test_app",
      description: `Try a Version of a Workspace app: run one piece of its code now and read what came of it. A Version that isn't live runs on data of its own, begun empty: nothing in it is the app's, and what it posts, notifies or makes is written down for you and reaches nobody. Two things are real all the same: calls to outside services with the app's approved accounts (a payment is a payment), and work it gives an agent. The live Version runs on the app itself. Without \`run\`: how the test stands, its Durable executions and Listeners too. An app keeps ${APP_TESTS} tests, each until its Version goes live or 7 days pass unused.`,
      scope: APPS_BUILD_SCOPE,
      inputSchema: {
        type: "object",
        properties: {
          app: appRef,
          version,
          run: {
            type: "string",
            enum: [...DOES],
            description:
              "tool: call it with `input`. schedule: fire it now. webhook: a made-up `call`. message: a made-up `message` in a channel it reads. listener: start, stop or restart it, for 15 minutes a start. execution: a Durable execution of the test.",
          },
          name: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            description:
              "Which one, as the app's code names it: a tool by its path, such as statements.list. Of a message, the Need of the channel. Of an execution, its id.",
          },
          input: { type: "object", description: "What a tool is called with", additionalProperties: true },
          as_agent: {
            type: "boolean",
            description: "Call the tool as an agent does, and not as the person who asked does on the app's page",
          },
          firing: {
            type: "object",
            properties: {
              slot: { type: "string", format: "date-time", description: "The time it stands for. Left out: now." },
              missed: { type: "integer", minimum: 0, maximum: 1_000_000 },
            },
            additionalProperties: false,
          },
          call: {
            type: "object",
            properties: {
              method: { type: "string", enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] },
              path: { type: "string", maxLength: 2000, description: "What follows the webhook's address" },
              query: { type: "object", additionalProperties: { type: "string" } },
              headers: { type: "object", additionalProperties: { type: "string" } },
              body: { type: "string" },
              signature: {
                type: "string",
                enum: ["valid", "invalid", "missing"],
                description: "Whether it is signed as the webhook asks. Left out: valid.",
              },
            },
            required: ["method"],
            additionalProperties: false,
          },
          message: {
            type: "object",
            properties: {
              text: { type: "string", maxLength: 40_000 },
              thread: { type: "string", format: "uuid", description: "The message it answers under" },
              change: { type: "string", enum: ["edited", "deleted"] },
            },
            required: ["text"],
            additionalProperties: false,
          },
          act: {
            type: "string",
            enum: [...LISTENER_ACTS, ...EXECUTION_ACTS],
            description:
              "Of a listener: start, stop or restart. Of an execution: wake its sleep, answer what it waits for with `event`, retry or cancel it.",
          },
          key: { type: "string", maxLength: 200, description: "Of a Listener that has keys" },
          event: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1, maxLength: 200, description: "As step.waitFor names it" },
              payload: { description: "Any JSON" },
            },
            required: ["name"],
            additionalProperties: false,
          },
          start_over: startOver,
        },
        required: ["app"],
        additionalProperties: false,
      },
      describe: (input) => ({
        title: `Try the app ${str(input.app)}`,
        detail: [str(input.run), str(input.name)].filter(Boolean).join(" "),
      }),
      // What changes something in an app that others use is a person's to say yes to, as on its page.
      asksWhen: async (input, ctx) => {
        if (input.run === undefined) return "approved";
        const found = await named(input, ctx).catch(() => null);
        // What is wrong with it, the call itself says.
        if (!found) return "approved";
        if (found.version.id !== found.app.liveVersionId) {
          apart.add(ctx.toolUseId);
          return "approved";
        }
        if (await isDraft(ctx.db, found.app)) return "approved";
        const tool = found.version.declaration.tools.find((one) => appToolName(one) === input.name);
        return tool?.kind === "change" ? "ask" : "approved";
      },
      execute: answered(async (input, ctx) => {
        const wasApart = apart.delete(ctx.toolUseId);
        const { userId, app, version } = await named(input, ctx);
        const isLive = version.id === app.liveVersionId;
        if (isLive && wasApart) throw wentLive(app, version);
        const its = input.run === undefined ? null : driveOf(input);
        if (isLive) await requireOnLive(ctx, app, its);
        if (!its && input.start_over !== true) return stands(of(ctx), app, version, input);
        const run = Bun.randomUUIDv7();
        const signal = ctx.signal;
        await consumeTestRun(deps.rateLimiter, app.id);
        const opened = await openTest(of(ctx), version, { run, anew: input.start_over === true, signal });
        if (!isLive && !opened.version.test) throw wentLive(app, version);
        if (!its) return { content: `The test of ${titleOf(app, version)} begins again, with nothing in it.` };
        const began = new Date();
        const tried = await drive(of(ctx), opened.version, run, its, { ...(await whoTries(ctx, userId)), signal });
        const where = opened.version.test
          ? opened.isNew
            ? "on data of its own, begun now and empty"
            : "on data of its own"
          : "on the app itself and its data, for it is the live one";
        const { answer } = tried;
        if (answer) {
          const lines = linesBuiltAs({ lines: answer.logs, versionId: version.id });
          await inSourceOf(of(ctx), app.orgId, lines);
          tried.answer = { ...answer, logs: lines };
        }
        const lines = [`Ran ${titleOf(app, version)} ${where}.`, came(tried)];
        if (opened.version.test) {
          await Promise.race([deps.outbound?.settled?.(), Bun.sleep(1000)]);
          const look = await inSourceOf(of(ctx), app.orgId, await lookAtTest(ctx.db, refOf(opened.version), { run }));
          lines.push(...did({ ...look, realCalls: look.realCalls.filter(({ at }) => at >= began) }), ...going(look));
        }
        return {
          content: lines.join("\n"),
          ...(tried.answer && !tried.answer.ok ? { isError: true, data: { code: tried.answer.error.code } } : {}),
        };
      }),
    },
    {
      name: "query_app_test_data",
      description: `Look into the data of an app's test, and fill it to test with. Without \`sql\`: its tables, their columns and how many rows each has. With it: runs the statements, all or none, reads and writes alike, as the app's own code could. No change of shape: that is an App migration. One EXPLAIN alone, without ANALYZE, says how a statement would run. At most ${APP_TEST_ROWS} rows come back. Only of a Version that isn't live: the live app's data is read through its own tools.`,
      scope: APPS_BUILD_SCOPE,
      inputSchema: {
        type: "object",
        properties: {
          app: appRef,
          version,
          sql: { type: "string", minLength: 1, maxLength: 200_000 },
          start_over: startOver,
        },
        required: ["app"],
        additionalProperties: false,
      },
      describe: (input) => ({ title: `Look into the test data of ${str(input.app)}`, detail: str(input.sql) }),
      execute: answered(async (input, ctx) => {
        const { app, version } = await named(input, ctx);
        if (version.id === app.liveVersionId)
          throw new ValidationError(
            `${titleOf(app, version)} is live, and nobody runs SQL on the app's own data. Read it through the app's tools, or test another Version.`,
            "workspace_app.is_live",
          );
        if (!deps.appDatabases)
          throw new UnavailableError("This server's database keeps no apps' data", "workspace_app.test_not_made");
        if (input.sql !== undefined) await requireRunning(ctx.db, app);
        const anew = input.start_over === true;
        // Looking into one is no Test run, and beginning one is.
        if (anew || !(await testOf(ctx.db, version))) await consumeTestRun(deps.rateLimiter, app.id);
        const opened = await openTest(of(ctx), version, { anew, signal: ctx.signal });
        if (!opened.version.test) throw wentLive(app, version);
        const test = refOf(opened.version);
        const whose = `The test of ${titleOf(app, version)}${opened.isNew ? ", begun now and empty" : ""}`;
        if (input.sql === undefined) return { content: `${whose}:\n${tablesText(await testTables(ctx.db, test))}` };
        try {
          const answer = await runOnTest(deps.appDatabases, test, str(input.sql), ctx.signal);
          const text = "plan" in answer ? answer.plan.join("\n") : answer.map(answerText).join("\n\n");
          return { content: `${whose}:\n${block(text)}` };
        } catch (error) {
          if (!(error instanceof AppRefusal)) throw error;
          return {
            content: `${whose}: nothing was run or kept. ${failureText(error.failure)}`,
            isError: true,
            data: { code: error.failure.code },
          };
        }
      }),
    },
  ];

  /** How a test stands, or one of its executions, with nothing run. */
  async function stands(at: TestToolDeps, app: WorkspaceApp, version: AppVersion, input: Record<string, unknown>) {
    const tested = await testOf(at.db, version);
    if (!tested)
      return {
        content: `${titleOf(app, version)} has no test yet: run a piece of it, or fill its data, and it begins.`,
      };
    const test = refOf(tested);
    if (input.name !== undefined) {
      const one = await inSourceOf(at, app.orgId, await testExecution(at.db, test, str(input.name)));
      if (!one) throw new NotFoundError("The test has no such execution", "workspace_app.no_execution");
      const steps = one.steps.map(
        ({ kind, name, state, result, error }) =>
          `- ${kind} ${JSON.stringify(name)}: ${state}${result === null ? "" : `, ${result}`}${error ? `, ${JSON.stringify(error)}` : ""}`,
      );
      const text = [
        executionLine(one),
        ...(one.halt ? [`Halted: ${JSON.stringify(one.halt)}`] : []),
        ...(one.result === null ? [] : [`Result: ${one.result}`]),
        ...steps,
        ...one.visits.map(({ verb, target, ms, error }) =>
          [`[browser] ${verb}`, target, `${ms} ms`, error].filter(Boolean).join(" "),
        ),
        ...logLines(one.lines),
      ];
      return { content: `An execution of the test of ${titleOf(app, version)}:\n${block(text.join("\n"))}` };
    }
    const look = await inSourceOf(at, app.orgId, await lookAtTest(at.db, test));
    const lines = [...did(look), ...going(look)];
    return {
      content: `The test of ${titleOf(app, version)}:\n${lines.length > 0 ? lines.join("\n") : "It posted nothing, called nobody and has nothing running."}`,
    };
  }

  /** On the live Version a try is a use of the app: what runs there by itself is its owner's, on the app's page. */
  async function requireOnLive(ctx: ToolContext, app: WorkspaceApp, its: Drive | null) {
    const draft = await isDraft(ctx.db, app);
    if (its?.does === "tool" || (draft && its && its.does !== "listener" && its.does !== "execution")) return;
    throw new ValidationError(
      `That Version is live, so there is no test of it.${its ? " Its Listeners, its executions and what comes from outside are its owner's to look after, on the app's page." : ""} To try this apart from the app's data, keep a Version with change_app's build_only and test that one.`,
      "workspace_app.is_live",
    );
  }
}

async function whoTries(ctx: ToolContext, userId: string) {
  const { users } = schema;
  const [person] = await ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, userId));
  const agent = await getAgentCached(ctx.db, ctx.orgId, ctx.agentId);
  return { person: person ?? { id: userId, name: "" }, agent: { id: ctx.agentId, name: agent?.name ?? "" } };
}

const titleOf = (app: WorkspaceApp, { number }: AppVersion) => `Version ${number} of ${app.handle}`;

/** The flat input as one drive. */
function driveOf(input: Record<string, unknown>): Drive {
  const name = str(input.name);
  const needed = (what: string) =>
    new ValidationError(`run "${input.run}" needs ${what}`, "workspace_app.invalid_change");
  const needs = (what: string, has: boolean) => {
    if (!has) throw needed(what);
  };
  const act = str(input.act);
  switch (input.run) {
    case "tool":
      needs("`name`", name !== "");
      if (valueNestsPast(input.input, APP_INPUT_DEPTH))
        throw new ValidationError("`input` nests too deep", "workspace_app.invalid_change");
      return { does: "tool", tool: name, input: input.input, as: input.as_agent === true ? "agent" : "person" };
    case "schedule": {
      needs("`name`", name !== "");
      return { does: "schedule", schedule: name, ...(input.firing as { slot?: string; missed?: number } | undefined) };
    }
    case "webhook": {
      needs("`name` and `call`", name !== "" && input.call !== undefined);
      const { signature = "valid", ...call } = input.call as Extract<Drive, { does: "webhook" }>["call"] & {
        signature?: "valid" | "invalid" | "missing";
      };
      return { does: "webhook", webhook: name, signature, call };
    }
    case "message": {
      needs("`message`", input.message !== undefined);
      const message = input.message as Extract<Drive, { does: "message" }>["message"];
      return { does: "message", message: { ...message, ...(name ? { need: name } : {}) } };
    }
    case "listener":
      if (name === "" || !isOneOf(LISTENER_ACTS, act)) throw needed("`name` and `act`: start, stop or restart");
      return { does: "listener", listener: name, key: str(input.key), act };
    default: {
      if (name === "" || !isOneOf(EXECUTION_ACTS, act))
        throw needed("`name`, its id, and `act`: wake, answer, retry or cancel");
      const event = input.event as { name: string; payload?: unknown } | undefined;
      needs("`event` to answer with", act !== "answer" || event !== undefined);
      return {
        ...{ does: "execution", execution: name, act },
        ...(event ? { event: event.name, payload: event.payload } : {}),
      };
    }
  }
}

// --- What it says of it ---

/** Why the app's code didn't run, or how it failed, for whoever mends it: the code its own calls are answered with too. */
function failureText({ code, what, reason, appCode, message, seconds, retryable }: AppFailure): string {
  if (code === "app_error") return `The app refused: ${JSON.stringify(message ?? "")} (${appCode})`;
  const words =
    code === "needs_approval"
      ? `It needs ${what} (${reason}), which nobody has approved for this app. A person approves it: publish_app has them asked. Until then a test can't reach it.`
      : code === "stopping" && reason === "test_over"
        ? "The test ended while it ran, and its data went with it."
        : code === "store_full" && what === "app"
          ? "store_full: its tables take no more. Reads and deletes go on, and a test begins again with start_over."
          : [code, what, reason].filter(Boolean).join(", ");
  const again = seconds !== undefined ? ` Try again in ${seconds} s.` : retryable ? " It may work another time." : "";
  return `${words}${again}`;
}

/** Whatever an app's code wrote may be anybody's words. */
const block = (text: string) => untrustedBlock("a test of a Workspace app", text, 60_000);
const logLines = (lines: readonly { level: string; text: string }[]) =>
  lines.map(({ level, text }) => `[${level}] ${text}`);

function came({ answer, note, ms }: Tried): string {
  const lines = note ? [note] : [];
  if (answer) {
    lines.unshift(answer.ok ? `It answered in ${ms} ms:` : `It failed after ${ms} ms. ${failureText(answer.error)}`);
    if (answer.ok) lines.splice(1, 0, block(JSON.stringify(answer.value) ?? "nothing"));
    if (answer.logs.length > 0) lines.push(`It logged:\n${block(logLines(answer.logs).join("\n"))}`);
  }
  return lines.join("\n");
}

const did = ({ notDelivered, realCalls }: TestLook): string[] => [
  ...(realCalls.length > 0
    ? [
        `These calls to outside services were real, and what they did there happened:\n${realCalls
          .map(({ method, host, status, error }) => `- ${method} ${host}: ${error ?? status ?? "no answer"}`)
          .join("\n")}`,
      ]
    : []),
  ...(notDelivered.length > 0
    ? [
        `Written down here and given to nobody:\n${block(
          notDelivered
            .map(
              ({ what, thing, said }) =>
                `- ${what.replace("_", " ")}${thing ? ` ${thing}` : ""}: ${JSON.stringify(said)}`,
            )
            .join("\n"),
        )}`,
      ]
    : []),
];

const WAITS = {
  offline: "waits for the computer of its browsers, which is off: it goes on by itself once that is back",
  busy: "waits for a free browser on its computer",
} as const satisfies Record<BrowserWait, string>;
const executionLine = ({ id, name, key, title, state, open }: TestExecution) =>
  [
    `${name} ${id}: ${state}`,
    ...(key ? [`key ${JSON.stringify(key)}`] : []),
    ...(title ? [JSON.stringify(title)] : []),
    ...open.map(
      ({ kind, name, dueAt, browser }) =>
        `${kind} ${JSON.stringify(name)}${dueAt ? ` until ${dueAt.toISOString()}` : ""}${browser ? ` ${WAITS[browser]}` : ""}`,
    ),
  ].join(", ");

const going = ({ executions, listeners }: TestLook): string[] => [
  ...(executions.length > 0
    ? [
        `Its Durable executions, the newest first:\n${block(executions.map((one) => `- ${executionLine(one)}`).join("\n"))}`,
      ]
    : []),
  ...(listeners.length > 0
    ? [
        `Its Listeners:\n${block(
          listeners
            .flatMap(({ listener, key, state, last, status, lines, open }) => [
              `- ${listener}${key ? ` ${JSON.stringify(key)}` : ""}: ${state}${status ? `, ${JSON.stringify(status)}` : ""}${last ? `, last ended ${last.at.toISOString()} for ${last.reason}` : ""}`,
              ...open.map(
                ({ host, openedAt, sentBytes, receivedBytes }) =>
                  `  connected to ${host} since ${openedAt.toISOString()}, ${formatBytes(sentBytes)} sent, ${formatBytes(receivedBytes)} received`,
              ),
              ...logLines(lines).map((line) => `  ${line}`),
            ])
            .join("\n"),
        )}`,
      ]
    : []),
];

function tablesText(tables: TestTable[] | null): string {
  if (tables === null) return "Its tables didn't pass the server's check, so nobody reads them. Start the test over.";
  if (tables.length === 0) return "It has no table: the Version has no App migration.";
  return tables
    .map(
      ({ name, rows, more, bytes, columns }) =>
        `- ${name}, ${rows === null ? "rows not counted" : `${rows}${more ? " or more" : ""} rows`}, ${formatBytes(bytes)}: ${columns
          .map((column) => `${column.name} ${column.type}${column.isRequired ? "" : " null"}`)
          .join(", ")}`,
    )
    .join("\n");
}

function answerText({ names, rows, count }: TestAnswer): string {
  if (names.length === 0) return `${count} ${count === 1 ? "row" : "rows"} changed`;
  const more =
    count > rows.length ? `\n[${rows.length} of ${count} rows: ask for a part of them, or of a long value]` : "";
  return `${JSON.stringify(names)}\n${rows.map((row) => JSON.stringify(row)).join("\n")}${more}`;
}
