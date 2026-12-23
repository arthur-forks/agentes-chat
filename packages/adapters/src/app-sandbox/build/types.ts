/**
 * The types of one app's own names, written from its Declaration (ADR 0403 §2, §7): what `ctx` holds, and the tools its
 * page may call. A `.ts` file and no `.d.ts`: the compiler checks no mistake in one of those, and takes it as `any`.
 */
import { APP_TYPESCRIPT_BYTES } from "../../app-guards";
import type { AppDeclaration } from "./declaration";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
const literal = (value: unknown) => (typeof value === "object" && value !== null ? "unknown" : JSON.stringify(value));
const lines = (of: string[]) => of.map((line) => `    ${line}\n`).join("");

/** An app whose schemas come to more TypeScript than an app may have. */
export class TypesTooLarge extends Error {}

/** JSON Schemas as TypeScript. What one names (`$defs`) or repeats within itself becomes a type of its own. */
class Schemas {
  readonly named = new Map<string, string>();
  private count = 0;
  /** The app wrote the schemas, and a small one may come to types without end: this runs where nothing confines it. */
  private written = 0;

  type(schema: Json): string {
    const prefix = `T${this.count++}`;
    return this.of(schema, schema, prefix);
  }

  private of(schema: unknown, root: Json, prefix: string): string {
    const before = this.written;
    const text = this.write(schema, root, prefix);
    // What it holds counted itself already.
    this.written = Math.max(this.written, before + text.length + 1);
    if (this.written > APP_TYPESCRIPT_BYTES) throw new TypesTooLarge();
    return text;
  }

  private write(schema: unknown, root: Json, prefix: string): string {
    if (schema === false) return "never";
    if (!isObject(schema)) return "unknown";
    const each = (list: unknown) => (Array.isArray(list) ? list.map((one) => this.of(one, root, prefix)) : []);
    if (typeof schema.$ref === "string") return this.ref(schema.$ref, root, prefix);
    if ("const" in schema) return literal(schema.const);
    if (Array.isArray(schema.enum)) return schema.enum.map(literal).join(" | ") || "never";
    const either = schema.anyOf ?? schema.oneOf;
    if (either)
      return each(either)
        .map((one) => `(${one})`)
        .join(" | ");
    if (schema.allOf)
      return each(schema.allOf)
        .map((one) => `(${one})`)
        .join(" & ");
    if (Array.isArray(schema.type))
      return [...new Set(schema.type)].map((type) => this.of({ ...schema, type }, root, prefix)).join(" | ");
    switch (schema.type) {
      case "string":
      case "boolean":
      case "null":
        return schema.type;
      case "number":
      case "integer":
        return "number";
      case "array": {
        const rest = schema.items === undefined ? null : `(${this.of(schema.items, root, prefix)})[]`;
        if (schema.prefixItems) return `[${[...each(schema.prefixItems), ...(rest ? [`...${rest}`] : [])].join(", ")}]`;
        return rest ?? "unknown[]";
      }
      case "object":
        return this.object(schema, root, prefix);
    }
    return "unknown";
  }

  private object(schema: Json, root: Json, prefix: string): string {
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    const own = Object.entries(isObject(schema.properties) ? schema.properties : {}).map(
      ([name, of]) => `${key(name)}${required.has(name) ? "" : "?"}: ${this.of(of, root, prefix)}`,
    );
    const { additionalProperties: more, propertyNames } = schema;
    const rest = isObject(more) ? this.of(more, root, prefix) : more === false ? null : "unknown";
    if (own.length > 0) return `{ ${own.join("; ")} }${isObject(more) ? ` & { [key: string]: ${rest} }` : ""}`;
    if (rest === null) return "Record<string, never>";
    const names = isObject(propertyNames) && Array.isArray(propertyNames.enum) ? propertyNames.enum.map(literal) : null;
    if (names) return `{ [K in ${names.join(" | ")}]${required.size > 0 ? "" : "?"}: ${rest} }`;
    return `{ [key: string]: ${rest} }`;
  }

  private ref(ref: string, root: Json, prefix: string): string {
    const name = `${prefix}${ref === "#" ? "" : `_${ref.split("/").at(-1)?.replace(/\W/g, "_")}`}`;
    if (!this.named.has(name)) {
      this.named.set(name, "unknown");
      const target =
        ref === "#"
          ? root
          : ref
              .slice(2)
              .split("/")
              .reduce<unknown>((at, part) => (isObject(at) ? at[part] : undefined), root);
      this.named.set(name, this.of(target, root, prefix));
    }
    return name;
  }
}

const NEEDS = {
  agent: "AgentHandle",
  channel: "ChannelHandle",
  person: "PersonHandle",
  browser: "BrowserHandle",
  folder: "FolderHandle",
  wiki: "FolderHandle",
  directory: "DirectoryHandle",
} as const;

interface ToolType {
  path: string[];
  reads: boolean;
  args: string;
  input: string;
  output: string;
}

/** A router is an interface with a name, so that a message says the name and not all it holds. */
function toolTree(tools: ToolType[], depth: number, groups: string[]): string[] {
  const under = new Map<string, ToolType[]>();
  for (const tool of tools) {
    const name = tool.path[depth] as string;
    under.set(name, [...(under.get(name) ?? []), tool]);
  }
  return [...under].map(([name, of]) => {
    const [first] = of;
    if (first?.path.length === depth + 1) return `${key(name)}(${first.args}): Promise<${first.output}>;`;
    const group = `ToolsOf_${of[0]?.path.slice(0, depth + 1).join("_")}_${groups.length}`;
    groups.push("");
    const at = groups.length - 1;
    groups[at] = `export interface ${group} {\n${lines(toolTree(of, depth + 1, groups))}}\n`;
    return `${key(name)}: ${group};`;
  });
}

/** What the check of the app's code reads beside it, and what the check of its page does. */
export function appTypes(declaration: AppDeclaration): { code: string; page: string } {
  const schemas = new Schemas();
  const tools = declaration.tools.map(({ path, kind, input, output }): ToolType => {
    const type = schemas.type(input);
    const asked = Array.isArray(input.required) && input.required.length > 0;
    return {
      path,
      reads: kind === "read",
      args: `input${asked ? "" : "?"}: ${type}`,
      input: type,
      output: output ? schemas.type(output) : `NoOutput<${JSON.stringify(path.join("."))}>`,
    };
  });
  const groups: string[] = [];
  const tree = toolTree(tools, 0, groups);
  const durable = Object.entries(declaration.durable).map(
    ([name, { input }]) => `${key(name)}: app.DurableHandle<${schemas.type(input)}>;`,
  );
  const members = <T>(of: Record<string, T>, type: (one: T) => string) =>
    Object.entries(of).map(([name, one]) => `${key(name)}: app.${type(one)};`);
  const accounts = members(declaration.accounts, ({ scope, many, fields }) => {
    const values = Object.entries(fields).map(([name, field]) => {
      const readable = field.field === "plain" || (field.field === "secret" && field.readable);
      const type = field.field === "certificate" ? "app.CertificateHandle" : readable ? "string" : "app.StandIn";
      return `${key(name)}: ${type}`;
    });
    const kind = scope === "person" ? "PersonAccount" : many ? "ManyAccounts" : "OneAccount";
    return `${kind}<{ ${values.join("; ")} }>`;
  });
  const shared = `// Written by the build from what the app declares. It is no part of the source.
/** The answer of a tool that declares no output. */
export interface NoOutput<Tool extends string> {
  "this tool declares no output, so its answer has no type: add output to it": Tool;
}
${[...schemas.named].map(([name, type]) => `export type ${name} = ${type};\n`).join("")}`;
  const kit = tools.map(
    ({ path, reads, input, output }) =>
      `${JSON.stringify(path.join("."))}: { reads: ${reads}; input: ${input}; output: ${output} };`,
  );
  return {
    code: `${shared}import type * as app from "@agenteschat/app";
${groups.join("")}declare module "@agenteschat/app" {
  interface DeclaredNeeds {
${lines(members(declaration.needs, ({ need }) => NEEDS[need]))}  }
  interface DeclaredAccounts {
${lines(accounts)}  }
  interface DeclaredListeners {
${lines(members(declaration.listeners, ({ keyed }) => `ListenerHandle<${keyed}>`))}  }
  interface DeclaredDurable {
${lines(durable)}  }
  interface DeclaredWebhooks {
${lines(members(declaration.webhooks, () => "WebhookHandle"))}  }
  interface DeclaredTools {
${lines(tree)}  }
}
`,
    page: `${shared}import type {} from "@agenteschat/app-kit";
declare module "@agenteschat/app-kit" {
  interface Tools {
${lines(kit)}  }
}
`,
  };
}
