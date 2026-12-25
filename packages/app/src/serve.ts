/** What the platform calls in a built app: the bundle's default export (the build writes `serve(app)` around it). */
import { accountsOf } from "./accounts";
import { declarationOf, toolsOf } from "./declaration";
import { type DurableRuntime, describe, durableHandle, runDurable } from "./durable";
import { filesWith } from "./files";
import { type AppErrors, type CopyStart, listenersOf, runListener } from "./listeners";
import { makesWith } from "./makes";
import { notificationsWith } from "./notifications";
import { needsOf, workspaceOf } from "./places";
import { sqlWith } from "./sql";
import type { AccountChange, App, ApprovalAnswer, Caller, Ctx, Firing, Message, StepCtx, Tool } from "./types";
import { runWebhook, type SentCall, webhooksOf } from "./webhooks";

interface Request {
  kind: string;
  name: string;
  input: unknown;
  caller: Caller;
}

/** The protocol this package speaks to the server, kept with every Version built with it. */
export const PROTOCOL = 1;

/**
 * What was sent is not what the tool takes. The runtime part knows it by its name: this file is read on the server too,
 * where that module may not load.
 */
class InvalidInput extends Error {
  override name = "InvalidInput";
  constructor(readonly what: string | undefined) {
    super(what ? `the input's ${what} is not what the tool takes` : "the input is not what the tool takes");
  }
}

/** The tool's own approval refused the call, whoever made it. Known by its name too. */
class Denied extends Error {
  override name = "Denied";
  constructor() {
    super("the tool's own approval refused the call");
  }
}

/** What a tool's approval says of a call. One that says nothing never asks by itself. */
async function approvalOf({ approval }: Tool, ctx: Ctx, given: unknown): Promise<ApprovalAnswer> {
  if (typeof approval !== "function") return approval === "ask" ? "ask" : "approved";
  const answer = await approval(ctx, given);
  if (answer === "approved" || answer === "ask" || answer === "denied") return answer;
  throw new Error(`the tool's approval answered neither "approved", "ask" nor "denied"`);
}

/** The calls that name a tool. `approval`: only whether the call would ask a person, and nothing of the tool runs. */
const RUNS_A_TOOL = new Set(["tool", "read", "action", "approval"]);

export function serve(app: App | undefined) {
  let AppError: ReturnType<AppErrors>;
  let openSocket: Ctx["openSocket"] | undefined;
  const tools = new Map(toolsOf(app?.app?.tools).map(({ path, tool }) => [path.join("."), { path, tool }]));

  const run = async (tool: Tool, ctx: Ctx, input: unknown): Promise<unknown> => {
    const given = await tool.input.parseAsync(input);
    // For every caller, the app's own code among them. `"ask"` is the server's to act on, where an agent calls.
    if ((await approvalOf(tool, ctx, given)) === "denied") throw new Denied();
    const answer = await tool.handler(ctx, given);
    return tool.output ? tool.output.parseAsync(answer) : answer;
  };

  /** `more`: what a Step's has beside the rest. Its writes and starts are counted, so that a retry repeats none. */
  const ctxOf = (caller: Caller, signal: AbortSignal, more?: Pick<StepCtx, "step" | "execution">): Ctx => {
    const own: Record<string, unknown> = {};
    const asked = new Map<string, number>();
    const count = (what: string) => {
      const before = asked.get(what) ?? 0;
      asked.set(what, before + 1);
      return before;
    };
    const nthOf = more && count;
    const durable = Object.fromEntries(
      Object.entries(app?.app?.durable ?? {}).map(([name, one]) => [name, durableHandle(name, one, nthOf)]),
    );
    const accounts = accountsOf(app?.app?.accounts);
    const webhooks = webhooksOf(app?.app?.webhooks);
    const listeners = listenersOf(app?.app?.listeners, () => AppError);
    const notifications = notificationsWith(nthOf);
    const ctx = {
      caller,
      signal,
      sql: sqlWith(nthOf),
      files: filesWith(nthOf),
      tools: own,
      durable,
      accounts,
      webhooks,
      listeners,
      notifications,
      openSocket,
      needs: needsOf(app?.app?.needs, nthOf),
      workspace: workspaceOf(nthOf),
      makes: makesWith(nthOf),
      ...more,
    };
    for (const { path, tool } of tools.values()) {
      let at = own;
      for (const part of path.slice(0, -1)) {
        at[part] ??= {};
        at = at[part] as Record<string, unknown>;
      }
      at[path.at(-1) as string] = (input: unknown) => run(tool, ctx as unknown as Ctx, input);
    }
    return ctx as unknown as Ctx;
  };

  return {
    async call(
      { kind, name, input, caller }: Request,
      {
        signal,
        durable: runtime,
        ...own
      }: { signal: AbortSignal; durable?: DurableRuntime; AppError?: typeof AppError; openSocket?: typeof openSocket },
    ): Promise<unknown> {
      ({ AppError, openSocket } = own);
      if (kind === "declaration") return declarationOf(app);
      if (kind === "body" || kind === "step") {
        const durable = Object.hasOwn(app?.app?.durable ?? {}, name) ? app?.app?.durable?.[name] : undefined;
        if (!durable || !runtime) throw new Error(`the app has no Durable function ${name}`);
        return runDurable(durable, runtime, ({ op: [, step], key, attempt }, id) => {
          const more = { step: { name: step, key, attempt }, execution: { id, describe } };
          return ctxOf(caller, signal, more) as StepCtx;
        });
      }
      if (kind === "check") {
        const account = Object.hasOwn(app?.app?.accounts ?? {}, name) ? app?.app?.accounts?.[name] : undefined;
        if (!account?.check) throw new Error(`the app checks no account ${name}`);
        // A key is one of many's: an account there is one of has none.
        const answer = await account.check(ctxOf(caller, signal), (input as { key?: string } | null)?.key ?? "");
        return { as: String(answer?.as ?? "") };
      }
      if (kind === "handler" || kind === "respond") {
        // `on.message`, `on.takenBack`, `webhooks.<name>`, `schedules.<name>` or `accounts.<name>`: what starts code unattended.
        if (kind === "handler" && name === "on.message") {
          if (!app?.app?.on?.message) throw new Error("the app has no message handler");
          await app.app.on.message(ctxOf(caller, signal), input as Message);
          return null;
        }
        if (kind === "handler" && name === "on.takenBack") {
          if (!app?.app?.on?.takenBack) throw new Error("the app has no handler for what is taken back");
          await app.app.on.takenBack(ctxOf(caller, signal), input as { need: string });
          return null;
        }
        const [, of, its = ""] = /^(webhooks|schedules|accounts)\.(\w+)$/.exec(name) ?? [];
        if (of === "schedules" && kind === "handler") {
          const schedule = Object.hasOwn(app?.app?.schedules ?? {}, its) ? app?.app?.schedules?.[its] : undefined;
          if (!schedule) throw new Error(`the app has no schedule ${its}`);
          await schedule.handler(ctxOf(caller, signal), input as Firing);
          return null;
        }
        if (of === "accounts" && kind === "handler") {
          const account = Object.hasOwn(app?.app?.accounts ?? {}, its) ? app?.app?.accounts?.[its] : undefined;
          if (!account?.onChange) throw new Error(`the app hears nothing of an account ${its}`);
          await account.onChange(ctxOf(caller, signal), input as AccountChange);
          return null;
        }
        const webhook =
          of === "webhooks" && Object.hasOwn(app?.app?.webhooks ?? {}, its) ? app?.app?.webhooks?.[its] : undefined;
        if (!webhook) throw new Error(`the app has no handler ${name}`);
        return runWebhook(webhook, kind, ctxOf(caller, signal), input as SentCall);
      }
      if (kind === "listener") {
        const listener = Object.hasOwn(app?.app?.listeners ?? {}, name) ? app?.app?.listeners?.[name] : undefined;
        if (!listener) throw new Error(`the app has no Listener ${name}`);
        return runListener(listener, ctxOf(caller, signal), input as CopyStart, signal);
      }
      const found = RUNS_A_TOOL.has(kind) ? tools.get(name) : undefined;
      if (!found) throw new Error(`the app has nothing to run for ${kind} ${name}`);
      // Whoever called sent it, so it is their mistake and no failure of the app's code.
      const given = await found.tool.input.safeParseAsync(input);
      if (!given.success) throw new InvalidInput(given.error.issues[0]?.path.join(".") || undefined);
      const ctx = ctxOf(caller, signal);
      return kind === "approval" ? approvalOf(found.tool, ctx, given.data) : run(found.tool, ctx, input);
    },
  };
}
