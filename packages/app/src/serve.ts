/** What the platform calls in a built app: the bundle's default export (the build writes `serve(app)` around it). */
import { declarationOf, toolsOf } from "./declaration";
import { sql } from "./sql";
import type { App, ApprovalAnswer, Caller, Ctx, Tool } from "./types";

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

/** What `ctx` holds that this protocol number has no way to ask the server for. */
const NOT_YET = [
  "needs",
  "accounts",
  "listeners",
  "durable",
  "webhooks",
  "files",
  "workspace",
  "notifications",
  "openSocket",
] as const;

/** The calls that name a tool. `approval`: only whether the call would ask a person, and nothing of the tool runs. */
const RUNS_A_TOOL = new Set(["tool", "read", "action", "approval"]);

export function serve(app: App | undefined) {
  const tools = new Map(toolsOf(app?.app?.tools).map(({ path, tool }) => [path.join("."), { path, tool }]));

  const run = async (tool: Tool, ctx: Ctx, input: unknown): Promise<unknown> => {
    const given = await tool.input.parseAsync(input);
    // For every caller, the app's own code among them. `"ask"` is the server's to act on, where an agent calls.
    if ((await approvalOf(tool, ctx, given)) === "denied") throw new Denied();
    const answer = await tool.handler(ctx, given);
    return tool.output ? tool.output.parseAsync(answer) : answer;
  };

  const ctxOf = (caller: Caller, signal: AbortSignal): Ctx => {
    const own: Record<string, unknown> = {};
    const ctx = { caller, signal, sql, tools: own };
    for (const { path, tool } of tools.values()) {
      let at = own;
      for (const part of path.slice(0, -1)) {
        at[part] ??= {};
        at = at[part] as Record<string, unknown>;
      }
      at[path.at(-1) as string] = (input: unknown) => run(tool, ctx as unknown as Ctx, input);
    }
    for (const what of NOT_YET)
      Object.defineProperty(ctx, what, {
        get: () => {
          throw new Error(`ctx.${what} is not served by this server yet`);
        },
      });
    return ctx as unknown as Ctx;
  };

  return {
    async call({ kind, name, input, caller }: Request, { signal }: { signal: AbortSignal }): Promise<unknown> {
      if (kind === "declaration") return declarationOf(app);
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
