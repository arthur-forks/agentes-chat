// Writes a made-up app of a given size. Usage: bun gen.ts <folder> <tools> <views> [fields] [files] [bytes] [form] [code|data]
//   tools   how many tools, ten to a router, a module a router; every handler uses ctx.sql, ctx.tools and one more
//   views   how many components the page has, each with a watch, a call, a table and a form over one tool
//   fields  how many fields an input and a row have beside the fixed ones
//   files, bytes  modules of the app's own are added until the source has this many files and bytes
//   code, data  what those added modules hold: functions, or lists of plain records
//   form    written (one object, the default), plain (one object, handlers as properties) or builder
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
const [dir, T, V, F = "4", FILES = "0", BYTES = "0", form = "written", more = "code"] = process.argv.slice(2) as [string, ...string[]];
const tools = +T!, views = +V!, fields = +F, wantFiles = +FILES, wantBytes = +BYTES;
rmSync(dir, { recursive: true, force: true }); mkdirSync(dir + "/tools", { recursive: true });
let bytes = 0, files = 0; const put = (f: string, s: string) => { writeFileSync(`${dir}/${f}`, s); bytes += Buffer.byteLength(s); files++; };
const KINDS = ["z.string()", "z.number()", "z.boolean()", "z.string().nullable()", 'z.enum(["open", "paid", "late"])', "z.array(z.string())", "z.object({ city: z.string(), zip: z.string().optional() })", "z.iso.datetime()"];
const SAMPLE = ['"x"', "1", "true", "null", '"open" as const', '["x"]', '{ city: "x" }', '"2026-01-01T00:00:00Z"'];
const name = (i: number) => `r${Math.floor(i / 10)}.${i % 2 ? "save" : "list"}${i % 10}`;
const row = (i: number) => `z.object({ id: z.string(), title: z.string(), total: z.number(), at: z.iso.datetime(), kind: z.enum(["a${i}", "b", "c"]), ${Array.from({ length: fields }, (_, k) => `f${k}: ${KINDS[(i + k) % 8]}`).join(", ")} })`;
const input = (i: number) => `z.object({ clientId: z.string(), limit: z.number().int().max(100).default(20), ${Array.from({ length: fields }, (_, k) => `p${k}: ${KINDS[(i + 3 * k) % 8]}${k % 2 ? ".optional()" : ""}`).join(", ")} })`;
const givenInput = (i: number) => `{ clientId: id, ${Array.from({ length: fields }, (_, k) => (k % 2 ? "" : `p${k}: ${SAMPLE[(i + 3 * k) % 8]}, `)).join("")}}`;
const handler = (i: number) => {
  const other = i >= 2 ? (i - 2) - ((i - 2) % 2) : 0, uses = ["const f = await ctx.accounts.portal.get(input.clientId); void f.user;", 'await ctx.durable.collect.start({ clientId: input.clientId }, { key: "k" });', 'await ctx.needs.results.post({ text: input.clientId });', "await ctx.listeners.line.start(input.clientId);"][i % 4];
  const call = form === "plain" ? `ctx.tools.r${Math.floor(other / 10)}_list${other % 10}` : `ctx.tools.${name(other)}`;
  const seen = i >= 2 && form !== "builder" ? `const seen = await ${call}({ ${givenInput(other).slice(2).replace("clientId: id", "clientId: input.clientId")}); const known = new Set(seen.map((s) => s.id));` : "const known = new Set<string>();";
  return `async (ctx, input) => {
      const { rows } = await ctx.sql.exec<z.infer<typeof Row${i}>>("select * from t${i} where client_id = $1 limit $2", input.clientId, input.limit);
      ${seen}
      ${uses}
      ${i % 2 ? "return { saved: rows.filter((r) => known.has(r.id)).length, id: input.clientId };" : "return rows.filter((r) => !known.has(r.id) && r.total > 0);"}
    }`;
};
const out = (i: number) => (i % 2 ? "z.object({ saved: z.number(), id: z.string() })" : `z.array(Row${i})`);
const routers = Math.ceil(tools / 10), inRouter = (r: number) => Array.from({ length: Math.min(10, tools - r * 10) }, (_, k) => r * 10 + k);
const words = 'name: "Large", description: "A made-up app.", language: "en"';
const needs = 'needs: { results: need.channel({ label: "x", post: true }), analyst: need.agent({ label: "x" }) }';
const auth = 'secrets({ user: plain(), password: secret() })';
const collect = '{ input: z.object({ clientId: z.string() }) }, async (step, input) => { await step.do("a", async (ctx) => { await ctx.needs.results.post({ text: input.clientId }); }); }';
if (form === "plain") {
  put("index.ts", `import { defineApp, need, plain, secret, secrets, z } from "@agenteschat/app/plain";\n${Array.from({ length: tools }, (_, i) => `const Row${i} = ${row(i)};`).join("\n")}\nexport default defineApp({ ${words},\n  ${needs},\n  accounts: { portal: { scope: "app", many: true, hosts: ["portal.example.com"], auth: ${auth} } },\n  listeners: { line: { keyed: true, run: async (_ctx, run) => { run.status("up"); } } },\n  durable: { collect: { input: z.object({ clientId: z.string() }), body: async (step, input) => { await step.do("a", async (ctx) => { await ctx.needs.results.post({ text: input.clientId }); }); } } },\n  tools: {\n${Array.from({ length: tools }, (_, i) => `    r${Math.floor(i / 10)}_${i % 2 ? "save" : "list"}${i % 10}: { kind: "${i % 2 ? "change" : "read"}", description: "Tool ${i}.", input: ${input(i)}, output: ${out(i)}, run: ${handler(i)} },`).join("\n")}\n  },\n});\n`);
} else {
  const b = form === "builder", from = b ? 'import { z } from "@agenteschat/app/builder";\nimport { base } from "../base";' : 'import { mutation, query, router, z } from "@agenteschat/app";';
  for (let r = 0; r < routers; r++) put(`tools/r${r}.ts`, `${from}\n${inRouter(r).map((i) => `const Row${i} = ${row(i)};`).join("\n")}\nexport const r${r} = ${b ? "{" : "router({"}\n${inRouter(r).map((i) => `  ${i % 2 ? "save" : "list"}${i % 10}: ${b ? "base." : ""}${i % 2 ? "mutation" : "query"}({ description: "Tool ${i}.", input: ${input(i)}, output: ${out(i)} }, ${handler(i)}),`).join("\n")}\n}${b ? "" : ")"};\n`);
  const all = `{ ${Array.from({ length: routers }, (_, r) => `r${r}`).join(", ")} }`, imports = Array.from({ length: routers }, (_, r) => `import { r${r} } from "./tools/r${r}";`).join("\n");
  if (b) {
    put("base.ts", `import { account, declare, need, plain, secret, secrets, z } from "@agenteschat/app/builder";\nconst first = declare({ ${words}, ${needs}, accounts: { portal: account({ scope: "app", many: true, hosts: ["portal.example.com"], auth: ${auth} }) } });\nconst heard = first.withListeners({ line: first.listener({ keyed: true }, async (_ctx, run) => { run.status("up"); }) });\nexport const base = heard.withDurable({ collect: heard.durable(${collect}) });\n`);
    put("index.ts", `${imports}\nimport { base } from "./base";\nexport default base.withTools(${all});\n`);
  } else {
    const extra = wantFiles ? 'import { all } from "./more/all";\n' : "";
    put("index.ts", `import { account, defineApp, durable, listener, need, plain, router, secret, secrets, z } from "@agenteschat/app";\n${imports}\n${extra}export default defineApp({\n  ${words},\n  ${needs},\n  accounts: { portal: account({ scope: "app", many: true, hosts: ["portal.example.com"], auth: ${auth} }) },\n  listeners: { line: listener({ keyed: true }, async (_ctx, run) => { run.status(${wantFiles ? "String(all.length)" : '"up"'}); }) },\n  durable: { collect: durable(${collect}) },\n  tools: router(${all}),\n});\n`);
  }
}
if (views) {
  const view = (v: number) => {
    const i = (v * 2) % tools - ((v * 2) % tools) % 2, save = Math.min(i + 1, tools - 1);
    return `export function View${v}({ id }: { id: string }) {
  const { date, number } = useLocale();
  const { go } = useRoute();
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const list = useWatch("${name(i)}", ${givenInput(i)});
  const save = useCall("${name(save)}");
  const shown = useMemo(() => (list.data ?? []).filter((r) => r.title.includes(title)), [list.data, title]);
  const total = shown.reduce((sum, r) => sum + r.total, 0);
  return (
    <Section title="View ${v}" actions={<Button variant="main" call={save} onPress={() => save.run(${givenInput(save)}).then((r) => { setPicked([r.id]); go("/v/${v}/" + r.saved); })}>Save</Button>}>
      <Form onSubmit={() => setPicked([])}>
        <Field label="Title" hint="Part of a title"><TextInput value={title} onChange={setTitle} /></Field>
        <Chip tone={total > 100 ? "done" : "neutral"}>{number(total)}</Chip>
      </Form>
      <WatchView watch={list} empty={{ title: "Nothing in view ${v}" }}>
        {(rows) => (
          <Table label="View ${v}" rows={rows} rowKey={(r) => r.id} selected={picked} onSelect={setPicked} onOpen={(r) => go("/v/${v}/" + r.id)} columns={[
            { key: "title", label: "Title", sortable: true },
            { key: "total", label: "Total", number: true, render: (r) => number(r.total) },
            { key: "at", label: "At", render: (r) => date(r.at, "long") },
            { key: "kind", label: "Kind", render: (r) => <Chip tone={r.kind === "a${i}" ? "waiting" : "neutral"}>{r.kind}</Chip> },
            { key: "f0", label: "First", render: (r) => String(r.f0) },
          ]} />
        )}
      </WatchView>
    </Section>
  );
}
`;
  };
  const head = 'import { useMemo, useState } from "react";\nimport { Button, Chip, Field, Form, Section, TextInput, useCall, useLocale, useRoute, useWatch, WatchView } from "@agenteschat/app-kit";\nimport { Table } from "@agenteschat/app-kit/table";\n';
  const page = (own: string, first: string) => `${first}\nexport default function Main() {\n  const { route } = useRoute();\n  const id = route.slice(1);\n  return (\n    <Page title="Large">\n${Array.from({ length: views }, (_, v) => `      {route === "/${v}" ? <View${v} id={id} /> : null}`).join("\n")}\n    </Page>\n  );\n}\n${own}`;
  if (views <= 200) put("page.tsx", page(Array.from({ length: views }, (_, v) => view(v)).join("\n"), head.replace("Form, ", "Form, Page, ")));
  else { // a source file is held to 2,000,000 bytes, so a page at the limit is several files
    mkdirSync(dir + "/views"); const per = 100, parts = Math.ceil(views / per), of = (p: number) => Array.from({ length: Math.min(per, views - p * per) }, (_, k) => p * per + k);
    for (let p = 0; p < parts; p++) put(`views/p${p}.tsx`, head + of(p).map(view).join("\n"));
    put("page.tsx", page("", `import { Page, useRoute } from "@agenteschat/app-kit";\n${Array.from({ length: parts }, (_, p) => `import { ${of(p).map((v) => `View${v}`).join(", ")} } from "./views/p${p}";`).join("\n")}`));
  }
}
if (wantFiles) {
  mkdirSync(dir + "/more"); const n = wantFiles - files - 2, each = Math.max(600, Math.floor((wantBytes - bytes - n * 40) / n));
  for (let m = 0; m < n; m++) {
    if (more === "data") { let s = `export const m${m} = [\n`, k = 0; while (s.length < each - 100) s += `  { id: "${m}-${k}", name: "Client ${k}", city: "Porto", total: ${k * 7}, paid: ${k % 2 === 0}, tags: ["a", "b"] },\n`, k++; put(`more/m${m}.ts`, s + "];\n"); continue; }
    let s = `export type Item${m} = { id: string; amount: number; tags: string[]; next: Item${m} | null };\n`, k = 0;
    while (s.length + 32 * k < each - 460) s += `export function step${m}_${k}(items: Item${m}[], by: number) {\n  const kept = items.filter((x) => x.amount > by && x.tags.length > ${k}).map((x) => ({ ...x, amount: x.amount * by, label: x.tags.join(", ") }));\n  const sums = kept.reduce<Record<string, number>>((all, x) => ({ ...all, [x.label]: (all[x.label] ?? 0) + x.amount }), {});\n  return { kept, sums, first: kept[0]?.next?.id ?? null };\n}\n`, k++;
    put(`more/m${m}.ts`, s + `export const m${m} = [${Array.from({ length: k }, (_, j) => `step${m}_${j}([], ${j}).kept.length`).join(", ")}];\n`);
  }
  put("more/all.ts", `${Array.from({ length: n }, (_, m) => `import { m${m} } from "./m${m}";`).join("\n")}\nexport const all = [${Array.from({ length: n }, (_, m) => `m${m}`).join(", ")}];\n`);
}
put("package.json", '{ "name": "large", "private": true }\n');
console.log(JSON.stringify({ files, bytes, tools, views, fields, form, added: wantFiles ? more : "none" }));
