/**
 * What an app says of itself, as plain data: the build runs the app's code once and keeps this with the Version. Nothing
 * is asked of the code again later.
 */
import { z } from "zod";
import type { Account, App, Definition, Durable, Listener, Need, Schedule, Tool, ToolTree, Webhook } from "./types";

/** What Zod can write no JSON Schema for, by its own name for it, and what to write in its place. */
const NO_SCHEMA: Record<string, string> = {
  date: "a date has no JSON form: use z.iso.datetime() and send text",
  map: "a map has no JSON form: use z.record()",
  set: "a set has no JSON form: use z.array()",
  transform: "a transform can't be told to a caller: do it in the handler",
  bigint: "a bigint has no JSON form: use z.string()",
  undefined: "undefined has no JSON form: use .optional()",
  void: "void has no JSON form: leave the output out",
  symbol: "a symbol has no JSON form",
  nan: "NaN has no JSON form",
  custom:
    "what z.custom() and z.instanceof() check can't be told to a caller: use z.unknown() and check it in the handler",
  function: "a function has no JSON form",
  promise: "a promise has no JSON form: give the schema of what it holds",
};
/** The parts of a JSON Schema's path that name no field. */
const STRUCTURE = new Set(["properties", "items", "prefixItems", "anyOf", "oneOf", "allOf", "additionalProperties"]);

const named = <T, R>(of: Record<string, T> | undefined, what: (one: T, name: string) => R): Record<string, R> =>
  Object.fromEntries(Object.entries(of ?? {}).map(([name, one]) => [name, what(one, name)]));

const isTool = (one: Tool | ToolTree): one is Tool => typeof one.tool === "string";
const isTree = (one: unknown): one is ToolTree => typeof one === "object" && one !== null;

/** Every tool with its path, `["orders", "list"]`. */
export function toolsOf(tree: ToolTree = {}, above: string[] = []): { path: string[]; tool: Tool }[] {
  return Object.entries(tree).flatMap(([name, one]) => {
    if (!isTree(one)) return [];
    return isTool(one) ? { path: [...above, name], tool: one } : toolsOf(one, [...above, name]);
  });
}

/** The JSON Schema of what a schema of the app's takes or gives. What it can't say goes in `problems`, a line each. */
export function schemaOf(
  type: z.ZodType | undefined,
  io: "input" | "output",
  where: string,
  problems: string[],
): Record<string, unknown> | null {
  if (!type) return null;
  if (typeof type !== "object" || !("_zod" in type)) {
    problems.push(`${where} is no schema of the z that @agenteschat/app exports`);
    return null;
  }
  const { $schema: _, ...json } = z.toJSONSchema(type, {
    io,
    unrepresentable: "any",
    override: ({ zodSchema, path }) => {
      const why = NO_SCHEMA[zodSchema._zod.def.type];
      if (!why) return;
      const field = path.filter((part) => typeof part === "string" && !STRUCTURE.has(part)).join(".");
      problems.push(`${where}${field ? `, field ${field}` : ""}: ${why}`);
    },
  });
  return json;
}

/** The app's Declaration, or what in it can't be declared: a line each, naming the tool and the field. */
export function declarationOf(app: App | undefined): { declaration: unknown } | { problems: string[] } {
  const of: Definition | undefined = app?.app;
  if (!of) return { problems: ["index.ts has no app: its default export must be defineApp({ … })"] };
  const problems: string[] = [];

  const schema = (type: z.ZodType | undefined, io: "input" | "output", where: string): unknown =>
    schemaOf(type, io, where, problems);

  const declaration = {
    name: of.name,
    description: of.description,
    language: of.language,
    mark: of.mark ?? null,
    needs: named(of.needs, (one: Need) => ({ ...one })),
    accounts: named(of.accounts, ({ scope, many, hosts, auth, reconnectAt, check, onChange }: Account) => ({
      scope,
      many,
      hosts,
      auth: auth.auth,
      signIn: auth.auth === "oauth2" ? auth.signIn : undefined,
      fields: auth.fields,
      reconnectAt,
      check: check !== undefined,
      onChange: onChange !== undefined,
    })),
    hosts: of.hosts ?? [],
    tools: toolsOf(of.tools).map(({ path, tool }) => {
      const name = `tool ${path.join(".")}`;
      // The types say it too, but they are checked only once the app has told what it declares.
      if (typeof tool.handler !== "function") problems.push(`${name} has no handler: it is the second argument`);
      return {
        path,
        kind: tool.tool,
        title: tool.title,
        description: tool.description,
        input: schema(tool.input, "input", `${name}, input`),
        output: schema(tool.output, "output", `${name}, output`),
        approval: typeof tool.approval === "function" ? "code" : (tool.approval ?? null),
        agents: tool.agents !== false,
      };
    }),
    durable: named(of.durable, (one: Durable, name) => ({
      input: schema(one.input, "input", `durable ${name}, input`),
      atOnce: one.atOnce && { total: one.atOnce.total, per: one.atOnce.per !== undefined },
      moves: one.moves ?? false,
      cleanup: one.cleanup !== undefined,
    })),
    schedules: named(of.schedules, (one: Schedule, name) => {
      if (typeof one.handler !== "function")
        problems.push(`schedule ${name} has no handler: it is the second argument`);
      return "every" in one ? { every: one.every } : { cron: one.cron, timezone: one.timezone ?? "UTC" };
    }),
    webhooks: named(of.webhooks, ({ methods, signature, deliveryId, maxBody, respond, handle }: Webhook, name) => {
      if (typeof handle !== "function") problems.push(`webhook ${name} has no handle`);
      const answers = Object.entries(respond ?? {}).filter(([, code]) => code !== undefined);
      for (const [method, code] of answers)
        if (typeof code !== "function") problems.push(`webhook ${name}, respond.${method} is no function`);
      return { methods, signature, deliveryId, maxBody, respond: answers.map(([method]) => method) };
    }),
    listeners: named(of.listeners, ({ keyed, run }: Listener, name) => {
      if (typeof run !== "function") problems.push(`listener ${name} has no code: it is the second argument`);
      return { keyed };
    }),
    // The Needs its message handler listens on: every channel the app reads, or posts in and hears the answers of.
    messages: of.on?.message
      ? Object.entries(of.needs ?? {}).flatMap(([name, one]) =>
          one.need === "channel" && (one.read || one.post) ? name : [],
        )
      : [],
    lentView: of.lentView && { ...of.lentView, hears: of.on?.message !== undefined },
    makes: of.makes,
    takenBack: of.on?.takenBack !== undefined,
  };
  return problems.length > 0 ? { problems } : { declaration };
}
