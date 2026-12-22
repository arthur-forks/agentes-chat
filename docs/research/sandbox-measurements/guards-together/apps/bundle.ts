// Bundles the apps with the build's own rule for a require() of a Node built-in (../guards/apps/bundle.ts, whose plugin
// this is). bare, wa and google are the apps measured before. g8, g12 … import single APIs out of googleapis, each a
// different one, until the bundle is as large as its name says in MiB. *-ascii are the same with
// no letter outside ASCII, tight is google with its white space and names shortened (minified).
import { builtinModules } from "node:module";
import type { BunPlugin } from "bun";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
const mine = (f: string) => /^\/(g|t)\/(apps|bundles)/.test(f);
const rules: BunPlugin = { name: "built-ins", setup(b) {
  b.onResolve({ filter: /work\.js$/ }, (a) => ({ path: a.importer === "/t/apps/work.js" ? "/g/apps/work.js" : "/t/apps/work.js" }));
  b.onResolve({ filter: /^[^./]/ }, (a) => {
    const node = a.path.startsWith("node:") ? a.path : builtinModules.includes(a.path) ? "node:" + a.path : null;
    if (node) return a.kind === "require-call" ? { path: node, namespace: "builtin" } : { path: node, external: true };
    try { Bun.resolveSync(a.path, mine(a.importer) ? "/t/deps" : dirname(a.importer)); } catch { return { path: a.path, external: true }; }
    return mine(a.importer) ? { path: Bun.resolveSync(a.path, "/t/deps") } : undefined;
  });
  b.onLoad({ filter: /.*/, namespace: "builtin" }, (a) => ({ contents: `module.exports = process.getBuiltinModule(${JSON.stringify(a.path)});`, loader: "js" }));
} };
const MIB = 2 ** 20;
async function bundle(name: string, entry: string, minify = false): Promise<number> {
  const r = await Bun.build({ entrypoints: [entry], outdir: "/t/bundles", naming: name + ".js", target: "browser", format: "esm", minify, conditions: ["import"], define: { "import.meta.url": JSON.stringify("file:///app/worker.js") }, plugins: [rules], throw: false });
  if (!r.success) { console.log(name, "FAILED", ...r.logs.map(String)); process.exit(1); } return r.outputs[0].size;
}
const say = (name: string, more = "") => { const b = readFileSync(`/t/bundles/${name}.js`); console.log(`BUNDLE ${name} ${(b.byteLength / MIB).toFixed(2)} MiB, letters outside ASCII: ${b.some((x) => x > 127) ? "yes" : "no"} ${more}`); };
for (const n of ["bare", "wa", "google"]) { await bundle(n, `/g/apps/${n}.ts`); say(n); }
await bundle("tight", "/g/apps/google.ts", true); say("tight");
// the APIs an app for an office would take first, then the rest by name
const APIS = "/t/deps/node_modules/googleapis/build/src/apis", first = ["drive", "calendar", "gmail", "sheets", "docs", "slides", "people", "tasks", "forms", "chat"];
const all = [...first, ...readdirSync(APIS, { withFileTypes: true }).filter((d) => d.isDirectory() && !first.includes(d.name)).map((d) => d.name).sort()].filter((d) => d !== "safebrowsing"); // its files alone have letters outside ASCII
const size = (d: string) => readdirSync(`${APIS}/${d}`).filter((f) => f.endsWith(".js")).reduce((s, f) => s + readFileSync(`${APIS}/${d}/${f}`).byteLength, 0);
mkdirSync("/t/bundles/src", { recursive: true });
const entry = async (name: string, apis: string[]) => { const f = `/t/bundles/src/${name}.ts`; await Bun.write(f, apis.map((d, i) => `import { ${d} as a${i} } from "${APIS}/${d}/index.js";`).join("\n") + `\nimport { serve } from "/t/apps/work.js";\nconst apis: any[] = [${apis.map((_, i) => "a" + i)}];
export default serve({ async drive(q: any) { const page = await apis[0]({ version: "v3" }).files.list({ pageSize: 100, fields: "files(id, name)", key: "made-up" }); const data = typeof page.data === "string" ? JSON.parse(page.data) : page.data; return "files " + data.files.length + " of " + apis.length + " id=" + q.id; } });\n`); return f; };
for (const target of (process.argv[2] ?? "8,12,14,16,18,20,24").split(",").map(Number)) {
  // take APIs in order until the next would go past; then fill what is left with the largest that still fits
  const base = await bundle("probe", await entry("probe", ["drive"])) - size("drive"), room = target * MIB, taken: string[] = []; let at = base, ratio = 0.94;
  for (let again = 0; again < 4; again++) {
    taken.length = 0; at = base; for (const d of all) if (at + size(d) * ratio <= room) { taken.push(d); at += size(d) * ratio; }
    const got = await bundle("g" + target, await entry("g" + target, taken)); ratio *= (got - base) / (at - base); if (Math.abs(got - room) < 0.15 * MIB && got <= room) break;
  }
  say("g" + target, `APIs: ${taken.length}`);
}
// The same bundles with the few letters outside ASCII written as \\uXXXX: V8 then keeps the source at one byte a letter.
for (const n of ["wa", "tight", "g12", "g16", "g18", "g20", "google"]) { if (!existsSync(`/t/bundles/${n}.js`)) continue; await Bun.write(`/t/bundles/${n}-ascii.js`, readFileSync(`/t/bundles/${n}.js`, "utf8").replace(/[^\x00-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))); say(n + "-ascii"); }
