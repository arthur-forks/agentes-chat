// What can go wrong in silence, and what a rebuild catches. Each line says what was tried, the compiler's answer, and
// how many expressions of the source are `any` afterwards (any-scan.ts). Usage: bun pitfalls.ts [filter]
import { cpSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { anyIn } from "./any-scan.ts";
import { type Page, OPTIONS, check, declarationIn, inParallel, lay, writeTypes } from "./lib.ts";
type Edit = [file: string, from: string | null, to: string];
type Try = { name: string; edits: Edit[]; page?: Page; after?: (d: string) => void; stale?: boolean; options?: object };
const P = "w/page.tsx", I = "w/index.ts", W = "tc/declared.ts";
const COUNT = '  const count = useWatch("statements.count", { clientId });', COUNTTOOL = 'input: z.object({ clientId: z.string(), month: z.string().optional() }), output: z.object({ count: z.number() })';
const asDts = (d: string) => { renameSync(d + "/tc/declared.ts", d + "/tc/declared.d.ts"); const t = d + "/tc/tsconfig.json"; writeFileSync(t, readFileSync(t, "utf8").replace('"declared.ts"', '"declared.d.ts"')); };
const extra = (t: string): Edit => [I, "    statements: router({", `    extra: query(${t}),\n    statements: router({`];
const TREE = 'type Node = { name: string; children: Node[] };\nconst Node: z.ZodType<Node> = z.lazy(() => z.object({ name: z.string(), children: z.array(Node) }));\nconst Tree = z.object({ name: z.string(), get children() { return z.array(Tree); } });\n';
const TRIES: Try[] = [
  // ---- the written file itself
  { name: "a mistake in the written file, kept as .d.ts: a type that does not exist", edits: [[W, "analyst: app.AgentHandle", "analyst: app.AgentHandel"]], after: asDts },
  { name: "the same mistake, kept as .ts", edits: [[W, "analyst: app.AgentHandle", "analyst: app.AgentHandel"]] },
  { name: "the written file missing (an editor before the first build)", edits: [[W, null, "export {};\n"]] },
  // ---- the author switching the check off, or leaking any
  { name: "// @ts-nocheck on a page with a wrong tool name", edits: [[P, 'import { useState', '// @ts-nocheck\nimport { useState'], [P, "statements.count", "statements.nope"]] },
  { name: "// @ts-ignore over a wrong tool name", edits: [[P, COUNT, '  // @ts-ignore\n  const count = useWatch("statements.nope", { clientId });']] },
  { name: "a mistake in a .d.ts of the app's own", edits: [["w/own.d.ts", null, "export type Rec = { id: Strin; at: Missing };\n"], [P, "import { useState", 'import type { Rec } from "./own";\nexport const nope = (r: Rec) => r.id.a.b;\nimport { useState']] },
  { name: "a tool's name as any", edits: [[P, 'useWatch("statements.count", { clientId })', 'useWatch("statements.count" as any, { clientId })']] },
  { name: "JSON.parse and response.json() in a handler", edits: [[I, "filter((s) =>", "filter((s) => JSON.parse(s.id).a.b.c || "]] },
  { name: "an npm package with no types", edits: [[I, "import { defineApp", 'import thing from "untyped-thing";\nimport { defineApp']] , after: (d) => { cpSync(d + "/w/package.json", d + "/w/node_modules/untyped-thing/package.json"); writeFileSync(d + "/w/node_modules/untyped-thing/index.js", "module.exports = {};"); } },
  { name: "a parameter with no type in a helper", edits: [[P, "export default", "function label(row) { return row.id; }\nexport default"]] },
  { name: "a column read from rows nobody typed", edits: [[I, 'exec<{ id: string }>(', "exec("]] },
  // ---- hooks
  { name: "a name that is there or null: useWatch(x ? name : null, …)", edits: [[P, COUNT, '  const count = useWatch(clientId ? "statements.count" : null, { clientId });']] },
  { name: "the same with a wrong field", edits: [[P, COUNT, '  const count = useWatch(clientId ? "statements.count" : null, { client: clientId });']] },
  { name: "a read that needs nothing, watched with no input and with one", edits: [extra('{ description: "x", input: z.object({ page: z.number().optional() }), output: z.object({ n: z.number() }) }, async () => ({ n: 1 })'), [P, COUNT, COUNT + '\n  const x = useWatch("extra"), y = useWatch("extra", { page: 2 }); console.log((x.data?.n ?? 0) + (y.data?.n ?? 0));']] },
  { name: "useWatch(null)", edits: [[P, COUNT, COUNT + "\n  const none = useWatch(null); console.log(none.data);"]] },
  { name: "a name that is only a string", edits: [[P, COUNT, '  const name: string = "statements.count"; const count = useWatch(name, { clientId });']] },
  { name: "one of two names, with an input that suits both", edits: [[P, COUNT, COUNT + '\n  const two = useWatch(clientId ? "statements.list" : "statements.count", { clientId, month: "1" }); console.log(two.status);']] },
  { name: "one of two names, with the input of only one", edits: [extra('{ description: "x", input: z.object({ other: z.string() }), output: z.string() }, async () => ""'), [P, COUNT, COUNT + '\n  const two = useWatch(clientId ? "extra" : "statements.count", { clientId }); console.log(two.status);']] },
  { name: "the first of a list read without looking (rows[0].id)", edits: [[P, COUNT, COUNT + "\n  console.log(list.data?.[0].id);"]], options: { noUncheckedIndexedAccess: false } },
  { name: "the same with noUncheckedIndexedAccess", edits: [[P, COUNT, COUNT + "\n  console.log(list.data?.[0].id);"]] },
  // ---- names that are the browser's
  { name: "the kit's open() used with its import forgotten", edits: [[P, COUNT, COUNT + '\n  const show = () => open("task", "1"); console.log(show);']] },
  { name: "window, document and localStorage in index.ts", edits: [[I, 'run.status("Connected")', 'run.status(document.title + localStorage.length + window.name)']] },
  { name: "the same, index.ts checked without the browser's names", edits: [[I, 'run.status("Connected")', 'run.status(document.title + localStorage.length + window.name)']], options: { lib: ["es2023", "webworker"] }, after: (d) => { const t = d + "/tc/tsconfig.json"; writeFileSync(t, readFileSync(t, "utf8").replace(',"../w/page.tsx"', "")); } },
  { name: "process and Buffer in the page", edits: [[P, COUNT, COUNT + '\n  console.log(process.env.X, Buffer.from("x"));']] },
  { name: "a relative import with its extension (./rows.ts)", edits: [[P, "import { useState", 'import { rows } from "./rows.ts";\nconsole.log(rows);\nimport { useState'], ["w/rows.ts", null, "export const rows = 1;\n"]], options: { allowImportingTsExtensions: false } },
  { name: "the same with allowImportingTsExtensions", edits: [[P, "import { useState", 'import { rows } from "./rows.ts";\nconsole.log(rows);\nimport { useState'], ["w/rows.ts", null, "export const rows = 1;\n"]] },
  // ---- schemas, both ways of typing the page
  ...(["written", "inferred"] as const).flatMap((page): Try[] => [
    { name: `a recursive schema (${page})`, page, edits: [[I, "export default", TREE + "export default"], extra('{ description: "x", input: z.object({ root: Node }), output: Tree }, async () => ({ name: "", children: [] })'), [P, COUNT, COUNT + '\n  const tree = useWatch("extra", { root: { name: "", children: [{ name: 7, children: [] }] } }); console.log(tree.data?.children[0]?.children[0]?.nme);']] },
    { name: `a date in an output (${page})`, page, edits: [extra('{ description: "x", input: z.object({}), output: z.object({ at: z.date() }) }, async () => ({ at: new Date() })'), [P, COUNT, COUNT + '\n  const at = useWatch("extra"); console.log(at.data?.at.getTime());']] },
    { name: `a default and a transform in an input (${page})`, page, edits: [extra('{ description: "x", input: z.object({ limit: z.number().default(20), id: z.string().transform((s) => s.length) }), output: z.object({ n: z.number() }) }, async (_ctx, input) => ({ n: input.limit + input.id })'), [P, COUNT, COUNT + '\n  const at = useWatch("extra", { id: "a" }); console.log(at.data?.n);']] },
    { name: `no output declared, the answer read on the page (${page})`, page, edits: [extra('{ description: "x", input: z.object({}) }, async () => ({ at: new Date(), n: 1 })'), [P, COUNT, COUNT + '\n  const x = useWatch("extra"); console.log(x.data?.n);']] },
    { name: `a tool calling itself through ctx.tools, no output (${page})`, page, edits: [extra('{ description: "x", input: z.object({ n: z.number() }) }, async (ctx, input) => (input.n > 0 ? ctx.tools.extra({ n: input.n - 1 }) : 1)')] },
    { name: `an output 40 objects deep (${page})`, page, edits: [extra(`{ description: "x", input: z.object({}), output: ${"z.object({ a: ".repeat(40)}z.string()${" })".repeat(40)} }, async () => ({}) as never`), [P, COUNT, COUNT + `\n  const deep = useWatch("extra"); console.log(deep.data${"?.a".repeat(40)}.nope);`]] },
    { name: `a union of 300 kinds (${page})`, page, edits: [extra(`{ description: "x", input: z.object({}), output: z.discriminatedUnion("kind", [${Array.from({ length: 300 }, (_, i) => `z.object({ kind: z.literal("k${i}"), v${i}: z.string() })`).join(", ")}]) }, async () => ({ kind: "k1" as const, v1: "" })`), [P, COUNT, COUNT + `\n  const u = useWatch("extra"); if (u.data?.kind === "k7") console.log(u.data.v7, u.data.v8);`]] },
    // ---- a page left as it was while a tool changed: the rebuild
    { name: `rebuild: a tool's input gained a needed field (${page})`, page, edits: [[I, COUNTTOOL, COUNTTOOL.replace("clientId: z.string()", "clientId: z.string(), year: z.number()")]] },
    { name: `rebuild: a tool's input field was renamed (${page})`, page, edits: [[I, COUNTTOOL, COUNTTOOL.replace("clientId:", "client:")], [I, "clientId: input.clientId })).filter", "clientId: input.client })).filter"]] },
    { name: `rebuild: a tool's input field changed type (${page})`, page, edits: [[I, COUNTTOOL, COUNTTOOL.replace("clientId: z.string()", "clientId: z.number()")], [I, "clientId: input.clientId })).filter", "clientId: String(input.clientId) })).filter"]] },
    { name: `rebuild: a tool's input gained an optional field (${page})`, page, edits: [[I, COUNTTOOL, COUNTTOOL.replace("clientId: z.string()", "clientId: z.string(), year: z.number().optional()")]] },
    { name: `rebuild: a tool's input got a stricter rule, same type (${page})`, page, edits: [[I, COUNTTOOL, COUNTTOOL.replace("clientId: z.string()", "clientId: z.string().min(5)")]] },
    { name: `rebuild: a tool was renamed (${page})`, page, edits: [[I, "      count: query(", "      howMany: query("]] },
    { name: `rebuild: an answer lost a field (${page})`, page, edits: [[I, "z.object({ count: z.number() })", "z.object({ total: z.number() })"], [I, "=> ({ count: (await", "=> ({ total: (await"]] },
  ]),
];
const only = new RegExp(process.argv[2] ?? "."), run = TRIES.filter((t) => only.test(t.name));
const lines = await inParallel(run, async (t, i) => {
  const page = t.page ?? "written", d = lay("fiscal", undefined, `pit-${i}`);
  const edit = (own: boolean) => { for (const [file, from, to] of t.edits) { if (file.startsWith("w/") !== own) continue; const path = `${d}/${file}`; if (from === null) { writeFileSync(path, to); continue; } const s = readFileSync(path, "utf8"); if (s.split(from).length !== 2) throw new Error(`${t.name}: "${from}" is there ${s.split(from).length - 1} times`); writeFileSync(path, s.replace(from, () => to)); } };
  edit(true); if (t.name.startsWith("an npm package")) { require("node:fs").mkdirSync(d + "/w/node_modules/untyped-thing", { recursive: true }); }
  if (t.name.startsWith("an npm package")) t.after!(d);
  let unrepresentable = "";
  try { const dec = await declarationIn(d); unrepresentable = dec.tools.filter((x: any) => x.input?.unrepresentable || x.output?.unrepresentable).map((x: any) => `the Declaration of ${x.path.join(".")}: ${x.input?.unrepresentable ?? x.output?.unrepresentable}`).join("; "); writeTypes(d, dec, page); } catch (e) { return `## ${t.name}\n   | the run that reads the Declaration failed: ${String(e).slice(0, 300)}\n`; }
  edit(false); if (t.options) { const f = d + "/tc/tsconfig.json", j = JSON.parse(readFileSync(f, "utf8")); j.compilerOptions = { ...OPTIONS, ...t.options }; writeFileSync(f, JSON.stringify(j)); }
  if (!t.name.startsWith("an npm package")) t.after?.(d);
  const r = await check(d); const files = readFileSync(d + "/tc/tsconfig.json", "utf8").includes("page.tsx") ? ["page.tsx", "index.ts"] : ["index.ts"];
  const any = await anyIn(d + "/tc/tsconfig.json", files.map((f) => `${d}/w/${f}`)); rmSync(d, { recursive: true, force: true });
  const out = r.out.split("\n"); const shown = out.slice(0, 6).map((l) => "   | " + (l.length > 420 ? l.slice(0, 420) + " …" : l)).join("\n") + (out.length > 6 ? `\n   | … ${out.length - 6} more lines` : "");
  return `## ${t.name}\n${unrepresentable ? "   | " + unrepresentable + "\n" : ""}${r.code ? shown : "   | NO ERROR"}\n   → any in the source: ${any.found.length}${any.found.length ? " (" + any.found.slice(0, 4).map((f) => `${f.at} ${f.text.replace(/\s+/g, " ").slice(0, 50)}`).join("; ") + (any.found.length > 4 ? "; …" : "") + ")" : ""}\n`;
});
console.log(lines.join("\n")); process.exit(0);
