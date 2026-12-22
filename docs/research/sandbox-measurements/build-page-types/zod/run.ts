// Zod 4 as the package's `z`: its weight in a server bundle, that it loads and answers in workerd, what it costs there,
// and a second copy brought by the app. Runs in the product's image through ../run.sh.
import { gzipSync } from "bun";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { B, bundle, mb, run, serve, spread, tsc } from "../box.ts";
import { lay, writeTypes } from "../lib.ts";
const N = +(process.env.STARTS ?? 21), S = B + "/zod-run"; mkdirSync(B, { recursive: true });
if (!existsSync(B + "/node_modules")) await run(["/bin/sh", "/bench/lay.sh", B]);
rmSync(S, { recursive: true, force: true }); mkdirSync(S); cpSync("/bench/zod/schemas.ts", S + "/schemas.ts");
const { rows } = (await import(S + "/schemas.ts")) as typeof import("./schemas.ts"); // from there it finds the zod that was laid down
const n = (x: number) => Math.round(x).toLocaleString("en"), wrap = (head: string, body: string) => `${head}\nexport default { async fetch(req) { const at = new URL(req.url); ${body} return new Response("up"); } };\n`;
const parse = 'if (at.pathname === "/parse") { let ok = 0; for (let i = 0; i < 100000; i++) ok += Row.safeParse({ id: "x", total: i, kind: "a", tags: ["b"] }).success ? 1 : 0; return new Response(String(ok)); }';
const schema = 'const Row = z.object({ id: z.string(), total: z.number(), kind: z.enum(["a", "b"]), tags: z.array(z.string()) });';
const sources: Record<string, string> = {
  "nothing (a worker of one line)": wrap("", ""),
  "z, one schema": wrap(`import { z } from "zod";\n${schema}`, parse),
  "z kept whole, as a module shared by apps would": wrap(`import { z } from "zod";\n${schema} globalThis.z = z;`, parse),
  "the same, the messages in other languages left out": wrap(`import { z } from "zod";\n${schema} globalThis.z = z;`, parse),
  "zod/mini kept whole": wrap(`import * as z from "zod/mini";\n${schema} globalThis.z = z;`, parse),
  "the schemas of schemas.ts": wrap('import { rows } from "./schemas.ts";', 'if (at.pathname === "/rows") return Response.json(rows());'),
};
console.log("\n## The weight of Zod in a server bundle\n");
const built: Record<string, string> = {}; let i = 0, failed = 0;
for (const [name, text] of Object.entries(sources)) {
  const from = `${S}/e${i}.ts`, to = `w${i++}.js`; writeFileSync(from, text);
  const only = { name: "english-only", setup(b: any) { b.onLoad({ filter: /zod\/v4\/locales\/index\.js$/ }, () => ({ contents: 'export { default as en } from "./en.js";', loader: "js" })); } };
  const build = (minify: boolean) => Bun.build({ entrypoints: [from], target: "browser", format: "esm", conditions: ["import"], minify, plugins: name.includes("left out") ? [only] : [] });
  const plain = new Uint8Array(await (await build(false)).outputs[0]!.arrayBuffer()), small = new Uint8Array(await (await build(true)).outputs[0]!.arrayBuffer());
  writeFileSync(`${S}/${to}`, plain); built[name] = to; console.log(`${name.padEnd(56)} ${n(plain.length)} bytes, ${n(gzipSync(plain).length)} gzipped; minified ${n(small.length)}, ${n(gzipSync(small).length)} gzipped`);
}
console.log(`\n## In workerd, confined, ${N} starts each, taken in turns\n`);
const seen: Record<string, { ready: number[]; peak: number[]; parse: number[] }> = {};
for (let r = 0; r < N; r++) for (const [name, file] of Object.entries(built)) {
  const has = sources[name]!.includes("/parse"), s = await serve(S, file, ["/", ...(has ? ["/parse"] : [])]); const at = (seen[name] ??= { ready: [], peak: [], parse: [] });
  if (s.answers[0]?.body !== "up" || (has && s.answers[1]?.body !== "100000")) { failed++; console.log("FAILED", name, s.err.slice(0, 400)); break; }
  at.ready.push(s.ready); at.peak.push(s.peak); if (has) at.parse.push(s.answers[1]!.ms);
}
for (const [name, s] of Object.entries(seen)) console.log(`${name.padEnd(56)} first answer ${spread(s.ready)} ms, peak ${spread(s.peak, mb)}${s.parse.length ? `, 100,000 parses ${spread(s.parse)} ms` : ""}`);
console.log("\n## z.toJSONSchema, asked inside workerd and inside Bun\n");
const there = await serve(S, built["the schemas of schemas.ts"]!, ["/rows"]), theirs = JSON.parse(there.answers[0]?.body ?? "[]") as ReturnType<typeof rows>, ours = rows();
const differ = ours.filter((r, k) => r.input !== theirs[k]?.input || r.output !== theirs[k]?.output);
console.log(`${ours.length} schemas; ${differ.length} answered otherwise in workerd${differ.length ? ": " + differ.map((r) => r.name).join(", ") : ""}\n`);
for (const r of ours) console.log(`${r.name}\n   input   ${r.input}\n   output  ${r.output === r.input ? "the same" : r.output}`);
console.log("\n## An app that brings its own Zod (4.1.13) beside the package's (4.6.7)\n");
const d = lay("own-zod", "/bench/apps/fiscal"); for (const x of ["out", "run"]) mkdirSync(`${d}/${x}`); mkdirSync(d + "/w/node_modules"); cpSync("/deps/node_modules/zod-older", d + "/w/node_modules/zod", { recursive: true, dereference: true });
const index = readFileSync(d + "/w/index.ts", "utf8"), own = index.replace(/\bz,\s*|,\s*z\b(?=[^;]*from "@agenteschat\/app")/, ""); if (own === index) throw new Error("z was not found in the import");
const ask = async () => { const b = await bundle(d), sizes = JSON.parse(b.out.trim().split("\n").pop() ?? "{}"); cpSync(d + "/out/server.js", d + "/run/server.js"); const s = await serve(d + "/run", "server.js", ["/__declaration"]); return { bytes: sizes.server?.bytes as number, body: s.answers[0]?.body ?? "", err: s.err }; };
const one = await ask(); writeTypes(d, JSON.parse(one.body), "written"); const fine = await tsc(d, "tsconfig");
writeFileSync(d + "/w/index.ts", 'import { z } from "zod";\n' + own); const two = await ask(), mixed = await tsc(d, "tsconfig");
console.log(`server bundle ${n(one.bytes)} bytes with one copy, ${n(two.bytes)} with two; the check: exit ${fine.code} with one, exit ${mixed.code} with two`);
console.log(`the Declaration read from the two copies is ${two.body === one.body ? "the same" : "not the same"}`);
if (two.body !== one.body) { let k = 0; while (one.body[k] === two.body[k]) k++; console.log(`  with one copy   …${one.body.slice(Math.max(0, k - 80), k + 160)}…\n  with two copies …${two.body.slice(Math.max(0, k - 80), k + 160) || "no answer: " + two.err.slice(0, 300)}…`); }
if (mixed.code) console.log(mixed.out.split("\n").filter((l) => l.includes("error")).slice(0, 5).join("\n").slice(0, 2500));
console.log("done", failed ? "with failures" : "every start answered"); process.exit(failed || !theirs.length ? 1 : 0);
