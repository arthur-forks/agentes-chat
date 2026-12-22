// The bundling stage with the decisions under test: the runtime part built as a module of its own beside the bundle,
// and the platform's own aliases. It writes `server.js`, `agenteschat-runtime.js` and one line of JSON, the report.
// Usage: BUILD='{"runtime":"beside",…}' bun stage.ts <source root> <output folder>
import { dirname } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import type { BunPlugin } from "bun";
type Options = {
  runtime: "beside" | "inside" | "twice" | "none"; // where the runtime part goes; "twice" is the mistake to catch: beside, and once more in the bundle
  aliases: "platform" | "preset" | "off";
  without: string[]; // fixes left out of the runtime part, by file name
  typeError: boolean; // PlatformError extends TypeError
  target: "browser" | "node"; // "node": the packages as Node itself would load them, for the reference
  minify: boolean;
  fuller: boolean; // the alias of node-fetch in its fuller form
  asV2: boolean; // the name the probe has for version 2 of node-fetch is replaced as node-fetch is
};
const [src, out] = process.argv.slice(2) as [string, string];
const o: Options = { runtime: "beside", aliases: "platform", without: [], typeError: false, target: "browser", minify: false, fuller: false, asV2: true, ...JSON.parse(process.env.BUILD ?? "{}") };
const RUNTIME = "@agenteschat/app/runtime", FILE = "./agenteschat-runtime.js", FIXED = "file:///app/server.js";
// the preset's list of built-in names, and nothing else of it
const { nonPrefixedNodeModules } = (await import(Bun.resolveSync("@cloudflare/unenv-preset", process.env.PRESET_HOME!))) as { nonPrefixedNodeModules: string[] };
const builtins = new Set(nonPrefixedNodeModules);

// ---- the aliases, each with the words the report says
const OURS: Record<string, [file: string, words: string]> = {
  "node-fetch": ["node-fetch", "the platform's fetch, with node-fetch's error classes"], "node-fetch-native": ["node-fetch", "the platform's fetch, with node-fetch's error classes"],
  "cross-fetch": ["fetch", "the platform's fetch"], "isomorphic-fetch": ["fetch", "the platform's fetch"],
  "node-fetch-native/polyfill": ["empty", "nothing: the runtime has fetch"], "cross-fetch/polyfill": ["empty", "nothing: the runtime has fetch"],
  inherits: ["inherits", "the runtime's util.inherits"], fsevents: ["fsevents", "a watch that never hears anything"],
};
if (o.asV2) OURS.nf2 = OURS["node-fetch"]!;
const PRESETS: Record<string, string> = { "node-fetch": "unenv/npm/node-fetch", nf2: "unenv/npm/node-fetch", "node-fetch-native": "unenv/npm/node-fetch", "cross-fetch": "unenv/npm/cross-fetch", "isomorphic-fetch": "unenv/mock/empty", "node-fetch-native/polyfill": "unenv/mock/empty", "cross-fetch/polyfill": "unenv/mock/empty", inherits: "unenv/npm/inherits", fsevents: "unenv/npm/fsevents" };
const replaced = new Map<string, { version: string | null; by: string; askedBy: Set<string> }>();
const manifest = (from: string, name: string) => { for (let d = from; d !== "/"; d = dirname(d)) try { return JSON.parse(readFileSync(`${d}/node_modules/${name}/package.json`, "utf8")) as { version: string }; } catch { /* further up */ } return null; };
function owner(file: string) { // the package a file belongs to, or the app itself
  const m = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(file); if (!m) return "the app";
  try { return `${m[2]} ${JSON.parse(readFileSync(m[1] + "/package.json", "utf8")).version}`; } catch { return m[2]!; }
}
const left = new Set<string>();
const rules: BunPlugin = { name: "platform-rules", setup(b) {
  if (o.target === "node") return;
  b.onResolve({ filter: /^[^./]/ }, (a) => {
    if (a.path === RUNTIME && o.runtime === "beside") return { path: FILE, external: true };
    if (a.path.startsWith("cloudflare:")) return { path: a.path, external: true };
    const ours = OURS[a.path];
    if (ours && o.aliases !== "off") {
      const pkg = a.path.replace(/\/polyfill$/, "");
      const r = replaced.get(a.path) ?? { version: manifest(dirname(a.importer), pkg)?.version ?? null, by: ours[1], askedBy: new Set<string>() };
      r.askedBy.add(owner(a.importer)); replaced.set(a.path, r);
      const to = o.aliases === "platform" ? Bun.resolveSync(`@agenteschat/app/aliases/${ours[0]}`, src) : Bun.resolveSync(PRESETS[a.path]!, process.env.PRESET_HOME!);
      return a.kind === "require-call" ? { path: "required:" + to, namespace: "alias-required" } : { path: to };
    }
    if (a.path.startsWith("node:") || builtins.has(a.path)) {
      const name = a.path.startsWith("node:") ? a.path : "node:" + a.path;
      return a.kind === "require-call" ? { path: name, namespace: "builtin" } : { path: name, external: true };
    }
    try { Bun.resolveSync(a.path, a.importer ? dirname(a.importer) : src); return undefined; } catch { left.add(a.path); return { path: a.path, external: true }; }
  });
  b.onLoad({ filter: /.*/, namespace: "builtin" }, (a) => ({ loader: "js", contents: `const found = process.getBuiltinModule(${JSON.stringify(a.path)});\nif (found === undefined) throw Object.assign(new Error(${JSON.stringify("No such built-in module: " + a.path)}), { code: "ERR_UNKNOWN_BUILTIN_MODULE" });\nmodule.exports = found;` }));
  // a CommonJS package that asks for a replaced one gets what the package itself hands out: the function, with the
  // other names on it and itself as `default`
  // (the module has a name of its own: under the file's name Bun's bundler takes the two for one module)
  b.onLoad({ filter: /.*/, namespace: "alias-required" }, (a) => ({ loader: "js", contents: o.aliases === "preset"
    ? `import * as esm from ${JSON.stringify(a.path.slice(9))};\nmodule.exports = Object.entries(esm).filter(([k,]) => k !== 'default').reduce((cjs, [k, value]) => Object.defineProperty(cjs, k, { value, enumerable: true }), "default" in esm ? esm.default : {});`
    : `import * as esm from ${JSON.stringify(a.path.slice(9))};\nconst main = esm.default;\nmodule.exports = main === undefined ? {} : Object.assign(main, esm);` }));
} };
// the runtime part inside the bundle: a copy under another name, so that it is a second one when there is one beside
const define = { __PLATFORM_ERROR_IS_A_TYPE_ERROR__: String(o.typeError), __NODE_FETCH_FULLER__: String(o.fuller) };
const drop: BunPlugin = { name: "without", setup(b) { b.onResolve({ filter: /^@agenteschat\/app\/fixes\// }, (a) => (o.without.includes(a.path.split("/").pop()!) ? { path: a.path, namespace: "dropped" } : undefined)); b.onLoad({ filter: /.*/, namespace: "dropped" }, () => ({ contents: "export {};", loader: "js" })); } };
const common = { target: "browser" as const, format: "esm" as const, conditions: ["import"], throw: false, minify: o.minify };
const t = performance.now(); let runtimeBytes = 0, runtimeMs = 0;
if (o.runtime === "beside" || o.runtime === "twice") {
  const r = await Bun.build({ ...common, entrypoints: [Bun.resolveSync(RUNTIME, src)], outdir: out, naming: FILE.slice(2), plugins: [drop, { ...rules, name: "rules-for-the-runtime", setup(b) { b.onResolve({ filter: /^node:/ }, (a) => ({ path: a.path, external: true })); } }], define });
  if (!r.success) { console.log(JSON.stringify({ ok: false, logs: r.logs.map(String) })); process.exit(0); }
  runtimeBytes = r.outputs[0]!.size; runtimeMs = performance.now() - t;
}
writeFileSync(out + "/entry.ts", [
  ...(o.runtime === "none" || o.target === "node" ? [] : [`import ${JSON.stringify(o.runtime === "twice" ? FILE : RUNTIME)};`]),
  `import app from ${JSON.stringify(src + "/index.ts")};`, `import { serve } from "@agenteschat/app";`, `export default serve(app);`, ""].join("\n"));
const beside: BunPlugin = { name: "beside", setup(b) { b.onResolve({ filter: /^\.\/agenteschat-runtime\.js$/ }, (a) => (a.importer === out + "/entry.ts" ? { path: a.path, external: true } : undefined)); } };
const url = o.target === "node" ? {} : {
  banner: `const __moduleUrl = import.meta.url ?? ${JSON.stringify(FIXED)}, __moduleFile = import.meta.filename ?? "/app/server.js", __moduleDir = import.meta.dirname ?? "/app";` };
// with no runtime part at all, `@agenteschat/app` still needs its error classes and its opener, but no fix and no wrapper
const bare: BunPlugin = { name: "bare", setup(b) { if (o.runtime === "none" || o.target === "node") b.onLoad({ filter: /@agenteschat\/app\/runtime\.ts$/ }, () => ({ contents: `export { AppError, PlatformError } from "./errors"; export { openSocket } from "./open-socket";`, loader: "ts" })); } };
const t1 = performance.now();
const r = await Bun.build({
  ...common, ...(o.target === "node" ? { target: "node" as const, conditions: ["node", "import"] } : {}),
  entrypoints: [out + "/entry.ts"], outdir: out, naming: "server.js", plugins: [beside, bare, drop, rules],
  define: { ...define, __HAS_RUNTIME_PART__: String(o.runtime !== "none" && o.target !== "node"), __WITH_UNKNOWN_BUILTIN__: "true", ...(o.target === "node" ? {} : { "import.meta.url": "__moduleUrl", "import.meta.filename": "__moduleFile", "import.meta.dirname": "__moduleDir" }) },
  ...url,
});
const js = r.outputs.find((x) => x.path.endsWith("server.js"));
const text = js ? await js.text() : "";
// where the runtime part is asked for, among the bundle's own lines
const first = /import ?"\.\/agenteschat-runtime\.js"/.exec(text);
writeFileSync(out + "/package.json", '{ "type": "module" }\n'); // for Node, which runs some of these too
console.log(JSON.stringify({
  ok: r.success, logs: r.logs.map((l) => String(l).slice(0, 300)).slice(0, 6), bytes: js?.size ?? 0, ms: Math.round(performance.now() - t1), runtimeBytes, runtimeMs: Math.round(runtimeMs), importAt: first ? `${first.index} of ${text.length}` : "nowhere", leftOut: [...left].sort(),
  // the build report's lines, one per package an alias replaced
  report: [...replaced].map(([name, x]) => `${name}${x.version ? " " + x.version : " (not installed)"} was replaced by ${x.by}. Asked for by ${[...x.askedBy].sort().join(", ")}.`),
}));
