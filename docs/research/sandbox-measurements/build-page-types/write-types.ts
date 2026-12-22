// Writes the declaration file of one app from its Declaration: what `ctx` holds, and the tools its page may name.
// It is the whole of "the build writes the types". It writes a .ts and not a .d.ts on purpose: with `skipLibCheck`
// a mistake inside a .d.ts is not reported and turns into `any` (pitfalls.ts shows it).
// Usage: bun write-types.ts <declaration.json> <declared.ts>
import { readFileSync, writeFileSync } from "node:fs";
type S = Record<string, any>;
const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
const lit = (v: unknown) => (v !== null && typeof v === "object" ? "unknown" : JSON.stringify(v));

/** A JSON Schema as a TypeScript type. `defs` collects the named and the recursive ones. */
export function typeOf(s: S | boolean | null | undefined, defs: Map<string, string>, prefix: string, root: S = s as S): string {
  if (s === null || s === undefined || s === true) return "unknown";
  if (s === false) return "never";
  const t = (x: S | boolean) => typeOf(x, defs, prefix, root);
  if (s.$ref) {
    const name = prefix + (s.$ref === "#" ? "Self" : "_" + s.$ref.split("/").pop()!.replace(/\W/g, "_"));
    if (!defs.has(name)) { defs.set(name, ""); const target = s.$ref === "#" ? { ...root } : s.$ref.slice(2).split("/").reduce((o: S, p: string) => o[p], root); defs.set(name, typeOf(target, defs, prefix, root)); }
    return name;
  }
  if ("const" in s) return lit(s.const);
  if (s.enum) return s.enum.map(lit).join(" | ") || "never";
  const alt = s.anyOf ?? s.oneOf;
  if (alt) return alt.map((x: S) => { const y = t(x); return /[&]/.test(y) ? `(${y})` : y; }).join(" | ");
  if (s.allOf) return s.allOf.map((x: S) => `(${t(x)})`).join(" & ");
  if (Array.isArray(s.type)) return s.type.map((x: string) => t({ ...s, type: x })).join(" | ");
  switch (s.type) {
    case "string": return "string";
    case "number": case "integer": return "number";
    case "boolean": return "boolean";
    case "null": return "null";
    case "array": {
      if (s.prefixItems) return `[${[...s.prefixItems.map(t), ...(s.items ? [`...(${t(s.items)})[]`] : [])].join(", ")}]`;
      const of = t(s.items ?? true); return /^[\w.]+$/.test(of) ? `${of}[]` : `(${of})[]`;
    }
    case "object": {
      const need = new Set<string>(s.required ?? []);
      const own = Object.entries<S>(s.properties ?? {}).map(([k, v]) => `${key(k)}${need.has(k) ? "" : "?"}: ${t(v)}`);
      const rest = s.additionalProperties;
      if (rest && typeof rest === "object" && !own.length) { const names = s.propertyNames?.enum ? s.propertyNames.enum.map(lit).join(" | ") : "string"; const v = t(rest); return s.propertyNames?.enum ? (need.size ? `{ [K in ${names}]: ${v} }` : `{ [K in ${names}]?: ${v} }`) : `{ [key: string]: ${v} }`; }
      if (!own.length) return rest === false ? "{}" : "{ [key: string]: unknown }";
      return `{ ${own.join("; ")} }${rest && typeof rest === "object" ? ` & { [key: string]: ${t(rest)} }` : ""}`;
    }
  }
  return "unknown";
}

const NEED: S = { agent: "AgentHandle", channel: "ChannelHandle", person: "PersonHandle", browser: "BrowserHandle", folder: "FolderHandle", wiki: "FolderHandle", directory: "DirectoryHandle" };
const FIELD = (f: S) => (f.field === "certificate" ? "app.CertificateHandle" : f.field === "secret" && !f.readable ? "app.StandIn" : "string");
export function declared(d: S): string {
  const defs = new Map<string, string>(); let n = 0;
  const of = (s: S | null) => typeOf(s, defs, `T${n++}`);
  const each = (o: S, f: (v: S) => string) => Object.entries<S>(o).map(([k, v]) => `    ${key(k)}: ${f(v)};`).join("\n");
  const args = (s: S | null, type: string) => (s?.required?.length ? `input: ${type}` : `input?: ${type}`);
  const tools = d.tools.map((t: S) => ({ ...t, in: of(t.input), out: t.output ? of(t.output) : `NoOutput<${JSON.stringify(t.path.join("."))}>` }));
  const tree: S = {};
  for (const t of tools) { let at = tree; for (const p of t.path.slice(0, -1)) at = at[p] ??= {}; at[t.path.at(-1)] = t; }
  const groups: string[] = []; // each router is a named interface, so a message says its name and not its whole shape
  const nest = (o: S, pad: string): string => Object.entries<S>(o).map(([k, v]) => (v.path && v.kind ? `${pad}${key(k)}(${args(v.input, v.in)}): Promise<${v.out}>;` : (() => { const name = "ToolsOf_" + (groups.length + 1) + "_" + k.replace(/\W/g, "_"); groups.push(""); const at = groups.length - 1; groups[at] = `interface ${name} {\n${nest(v, "  ")}\n}\n`; return `${pad}${key(k)}: ${name};`; })())).join("\n");
  const body = `declare module "@agenteschat/app" {
  interface DeclaredNeeds {
${each(d.needs, (v) => `app.${NEED[v as unknown as string]}`)}
  }
  interface DeclaredAccounts {
${each(d.accounts, (a) => `app.${a.scope === "person" ? "PersonAccount" : a.many ? "ManyAccounts" : "OneAccount"}<{ ${Object.entries<S>(a.fields).map(([k, f]) => `${key(k)}: ${FIELD(f)}`).join("; ")} }>`)}
  }
  interface DeclaredListeners {
${each(d.listeners, (l) => `app.ListenerHandle<app.ListenerDef<${l.keyed}>>`)}
  }
  interface DeclaredDurable {
${each(d.durable, (f) => `app.DurableHandle<${of(f.input)}>`)}
  }
  interface DeclaredWebhooks {
${each(d.webhooks, () => "app.WebhookHandle")}
  }
  interface DeclaredTools {
${nest(tree, "    ")}
  }
}
declare module "@agenteschat/app-kit" {
  interface PageTools {
${tools.map((t: S) => `    ${JSON.stringify(t.path.join("."))}: { kind: "${t.kind}"; input: ${t.in}; answer: ${t.out} };`).join("\n")}
  }
}`;
  return `// Written by the build from the app's Declaration. Not part of the source.
import type * as app from "@agenteschat/app";
import type {} from "@agenteschat/app-kit";
/** The answer of a tool that declares no \`output\`. */
export interface NoOutput<Tool extends string> { "this tool declares no output, so its answer has no type: add \`output\` to it": Tool }
${[...defs].map(([k, v]) => `type ${k} = ${v};\n`).join("")}${groups.join("")}${body}
`;
}
if (import.meta.main) writeFileSync(process.argv[3]!, declared(JSON.parse(readFileSync(process.argv[2]!, "utf8"))));
