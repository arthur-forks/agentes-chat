// What an agent reads. Each case is one mistake put into the fiscal app; the compiler's answer is printed whole.
// Usage: bun cases.ts [written|inferred] [named|plain] [line|pretty] [regular expression on a case's name]
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { HERE, LAY, type Page, check, declarationIn, inParallel, lay, writeTypes } from "./lib.ts";
type Case = { name: string; file: "page.tsx" | "index.ts"; from: string; to: string; says: string[] };
const page = (name: string, from: string, to: string, ...says: string[]): Case => ({ name, file: "page.tsx", from, to, says });
const code = (name: string, from: string, to: string, ...says: string[]): Case => ({ name, file: "index.ts", from, to, says });
const COUNT = 'useWatch("statements.count", { clientId })', LIST = '(await ctx.tools.statements.list({ clientId: input.clientId }))';
// `says`: what the first error has to name for the message to count as plain: the tool, and the field where one is wrong
export const CASES: Case[] = [
  page("page: a tool that does not exist, watched", COUNT, 'useWatch("statements.cuont", { clientId })', "statements.cuont", "statements.count"),
  page("page: a tool that does not exist, called", 'useCall("statements.collect")', 'useCall("statements.colect")', "statements.colect", "statements.collect"),
  page("page: a change watched", COUNT, 'useWatch("statements.collect", { clientId })', "statements.collect", "UseCall"),
  page("page: a read called", 'useCall("statements.collect")', 'useCall("statements.list")', "statements.list", "UseWatch"),
  page("page: a wrong field in a watch", COUNT, 'useWatch("statements.count", { client: clientId })', "client", "clientId"),
  page("page: a misspelt optional field", COUNT, 'useWatch("statements.count", { clientId, mnth: "1" })', "mnth", "month"),
  page("page: a missing field in a watch", COUNT, 'useWatch("statements.count", { month: "1" })', "clientId"),
  page("page: no input where one is needed", COUNT, 'useWatch("statements.count")', "clientId"),
  page("page: a field of the wrong type", COUNT, 'useWatch("statements.count", { clientId: 7 })', "clientId", "number", "string"),
  page("page: a wrong field in a call", "collect.run({ clientId })", "collect.run({ client: clientId })", "client", "clientId"),
  page("page: a missing field in a call", "collect.run({ clientId })", "collect.run({})", "clientId"),
  page("page: no input in a call", "collect.run({ clientId })", "collect.run()", "clientId"),
  page("page: a field the answer does not have", "count.data?.count", "count.data?.total", "total", "count"),
  page("page: a field a row does not have", "number(r.total)", "number(r.totl)", "totl", "total"),
  page("page: an answer read before it is there", "count.data?.count", "count.data.count", "count.data", "undefined"),
  page("page: an answer used as another type", "number(r.total)", "number(r.month)", "string", "number"),
  page("page: a nullable field used as if it were there", "(r.filedAt ? date(r.filedAt) : <Chip tone=\"waiting\">Not yet</Chip>)", "date(r.filedAt)", "null"),
  page("page: the answer of a call misused", "r.started", "r.begun", "begun", "started"),
  code("code: a Need that is not declared", "ctx.needs.analyst.assign", "ctx.needs.analist.assign", "analist", "analyst"),
  code("code: an account that is not declared", "ctx.accounts.portal.get(key)", "ctx.accounts.portals.get(key)", "portals", "portal"),
  code("code: a Listener that is not declared", "ctx.listeners.whatsapp.start", "ctx.listeners.whatsap.start", "whatsap", "whatsapp"),
  code("code: a Durable function that is not declared", "ctx.durable.collect.startMany", "ctx.durable.colect.startMany", "colect", "collect"),
  code("code: a tool that does not exist", LIST, LIST.replace("list", "lst"), "lst", "list"),
  code("code: a wrong field to the app's own tool", LIST, "(await ctx.tools.statements.list({ client: input.clientId }))", "client", "clientId"),
  code("code: a missing field to the app's own tool", LIST, "(await ctx.tools.statements.list({}))", "clientId"),
  code("code: a field of a tool's answer that is not there", "s.month === input.month", "s.mnth === input.month", "mnth", "month"),
  code("code: a field of the input that is not there", "`collect:${input.clientId}`, title", "`collect:${input.client}`, title", "client", "clientId"),
  code("code: a wrong field into a Durable function", "input: { clientId: c.id }", "input: { client: c.id }", "client", "clientId"),
  code("code: a Durable function started with no key", 'start(input, { key: `collect:${input.clientId}`, title', "start(input, { title", "key"),
  code("code: an account's field that is not there", "fields.user);", "fields.usr);", "usr", "user"),
  code("code: the key of a many account left out", "ctx.accounts.portal.get(input.clientId)", "ctx.accounts.portal.get()", "key"),
  code("code: a handler's answer without a declared field", "=> ({ count: (await", "=> ({ cuont: (await", "cuont", "count"),
  code("code: rows with no type into a declared output", "ctx.sql.exec<z.infer<typeof Statement>>(", "ctx.sql.exec(", "id", "clientId"),
  code("code: a column with no type into an input", 'ctx.sql.exec<{ id: string }>(', "ctx.sql.exec(", "unknown", "string"),
  code("code: an outcome read before its status", "outcome.answer.ok ?", 'outcome.answer.fine ?', "fine", "ok"),
  code("code: a wrong option of a tool", '{ description: "How many statements a client has.", input', '{ descripton: "How many statements a client has.", input', "descripton", "description"),
  code("code: a wrong value of an option", '{ description: "How many statements a client has.", input', '{ description: "How many statements a client has.", approval: "aks", input', "aks", "ask"),
  code("code: a wrong key of defineApp", "  schedules: {", "  schedule: {", "schedule", "schedules"),
];
const [mode = "written", hooks = "named", form = "line", filter = "."] = process.argv.slice(2) as [Page, "named" | "plain", "line" | "pretty", string];
const flags = form === "pretty" ? ["--pretty", "true"] : [];
const only = new RegExp(filter), kit = LAY + "/node_modules/@agenteschat/app-kit";
cpSync(`${HERE}/platform/@agenteschat/app-kit/hooks${hooks === "plain" ? "-plain" : ""}.d.ts`, kit + "/hooks.d.ts"); // one run of this script at a time in a LAY
const base = lay("fiscal", undefined, `cases-${mode}-${hooks}-${form}`); writeTypes(base, await declarationIn(base), mode);
const clean = await check(base); console.log(`The page's types ${mode}, the hooks ${hooks}, the compiler's ${form === "pretty" ? "long form (--pretty, its colours taken out)" : "one-line form"}. Without a mistake: exit ${clean.code}${clean.out ? "\n" + clean.out : ""}\n`);
if (clean.code) process.exit(1);
let named = 0, silent = 0;
const run = CASES.filter((c) => only.test(c.name));
const lines = await inParallel(run, async (c, i) => {
  const d = `${base}-${i}`; rmSync(d, { recursive: true, force: true }); cpSync(base, d, { recursive: true });
  const path = `${d}/w/${c.file}`, keep = readFileSync(path, "utf8"); if (keep.split(c.from).length !== 2) throw new Error(`"${c.name}": the text to replace is there ${keep.split(c.from).length - 1} times`);
  writeFileSync(path, keep.replace(c.from, () => c.to)); const r = await check(d, flags); rmSync(d, { recursive: true, force: true });
  const errors = r.out.split(form === "pretty" ? /\n(?=\S+\.tsx?:\d+:\d+ - )/ : /\n(?=\S)/).filter(Boolean), first = errors[0] ?? "", missing = c.says.filter((w) => !first.includes(w));
  if (!r.code) silent++; else if (!missing.length) named++;
  return `## ${c.name}\n   ${c.to.trim()}\n${r.code ? r.out.split("\n").map((l) => "   | " + l).join("\n") : "   | NO ERROR"}\n   → ${!r.code ? "NOT CAUGHT" : `${errors.length} error${errors.length > 1 ? "s" : ""}, ${first.length} characters in the first; ${missing.length ? "the first does not say " + missing.join(", ") : "names what is wrong"}`}\n`;
});
console.log(lines.join("\n"));
console.log(`${run.length} mistakes: ${run.length - silent} caught, ${silent} not; ${named} of the first messages name what is wrong and what it should be`);
process.exit(silent ? 1 : 0);
