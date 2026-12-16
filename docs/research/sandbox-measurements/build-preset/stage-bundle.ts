// The bundling stage of an app's build, with one switch more than the earlier measurement had: the bundle is built
// either with the platform's own rule for Node built-ins, or starting from Cloudflare's polyfill preset
// (`@cloudflare/unenv-preset` over `unenv`) applied the way Cloudflare's esbuild plugin applies it.
// Usage: BUILD='{"preset":true,…}' bun stage-bundle.ts <source root> <output folder>
import { builtinModules } from "node:module";
import { dirname } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import type { BunPlugin } from "bun";

type Options = {
  preset: boolean; // start from the preset
  date: string; flags: string[]; // what the preset is asked for
  // a require() of a built-in: asked of the runtime (process.getBuiltinModule; "bridge-old" is the first measurement's
  // line, which hands over `undefined` for a built-in that does not exist), an import (Cloudflare's way), or left alone
  require: "bridge" | "bridge-old" | "import" | "off";
  url: "define" | "probe" | "off"; // import.meta.url: a fixed text, a fixed text only where the runtime has none, or left alone
  fixes: string[]; // the load-time fixes put first in the bundle: "old" (the first measurement's file) or names under fixes/
  sources?: boolean; // also write the list of files that went into the bundle
  own?: string[]; // npm packages the platform's own rule sends to a stand-in of its own
  apart?: boolean; // the fixes as a module of their own beside the bundle ("fixes.js"), which the bundle imports first
  unknown?: boolean; // the probe of calls: leave in its require() of a built-in that does not exist
  importPath?: "same" | "own"; // Cloudflare's rule for require(): its module under the built-in's own name, or under a name of its own
};
const [src, out] = process.argv.slice(2) as [string, string];
const o: Options = { preset: false, date: "2026-11-01", flags: [], require: "bridge", url: "define", fixes: [], unknown: true, importPath: "own", ...JSON.parse(process.env.BUILD ?? "{}") };
const PRESET_HOME = process.env.PRESET_HOME ?? "/bench/deps/preset";
const how = new Map<string, string>(); // every import this stage decided itself, and what it decided
const note = (path: string, kind: string, what: string) => { how.set(`${path} (${kind.startsWith("require") ? "require" : "import"})`, what); };
const left = new Set<string>();
const short = (p: string) => p.replace(/^.*\/node_modules\//, "");
const bridge = (path: string) => o.require === "bridge-old" ? `module.exports = process.getBuiltinModule(${JSON.stringify(path)});`
  : `const found = process.getBuiltinModule(${JSON.stringify(path)});\nif (found === undefined) throw Object.assign(new Error(${JSON.stringify("No such built-in module: " + path)}), { code: "ERR_UNKNOWN_BUILTIN_MODULE" });\nmodule.exports = found;`;

// Cloudflare's text for a require() of a built-in. In esbuild the module it makes carries the built-in's own name. In
// Bun's bundler the import inside it then resolves to the module itself, so here the module gets a name of its own.
const requiredByImport = (path: string) => `import libDefault from '${path.replace(/^required:/, "")}';\nmodule.exports = libDefault;`;

// Both ways: an import that resolves to nothing (an optional package nobody installed) is left out and recorded.
function leaveOut(a: { path: string; importer: string }) {
  try { Bun.resolveSync(a.path, a.importer ? dirname(a.importer) : src); return undefined; } catch { left.add(a.path); return { path: a.path, external: true }; }
}

// ---- the platform's own rule, as first measured: Bun's list of built-ins, left for the runtime; a require() of one
// goes through a module of one line.
const platformRule: BunPlugin = { name: "platform-rule", setup(b) {
  b.onResolve({ filter: /^[^./]/ }, (a) => {
    if (a.path.startsWith("cloudflare:")) return { path: a.path, external: true };
    if (o.own?.includes(a.path)) { const to = Bun.resolveSync(`@agenteschat/app/stand-ins/${a.path}`, src); note(a.path, a.kind, `alias ${short(to)}`); return { path: to }; }
    const builtin = a.path.startsWith("node:") ? a.path : builtinModules.includes(a.path) ? "node:" + a.path : null;
    if (builtin) {
      if (a.kind === "require-call" && o.require !== "off") { note(a.path, a.kind, o.require === "import" ? `import ${builtin}` : `bridge ${builtin}`); return { path: o.require === "import" && o.importPath === "own" ? "required:" + builtin : builtin, namespace: "builtin" }; }
      note(a.path, a.kind, `external ${builtin}`);
      return { path: builtin, external: true };
    }
    return leaveOut(a);
  });
  b.onLoad({ filter: /.*/, namespace: "builtin" }, (a) => ({ contents: o.require !== "import" ? bridge(a.path) : requiredByImport(a.path), loader: "js" }));
} };

// ---- the preset, applied as Cloudflare's esbuild plugin does it (wrangler's hybrid-nodejs-compat.ts), part by part
let prelude = ""; // what stands in for esbuild's `inject`, which Bun's bundler does not have
async function presetRule(): Promise<BunPlugin> {
  const { defineEnv } = await import(Bun.resolveSync("unenv", PRESET_HOME));
  const { getCloudflarePreset, nonPrefixedNodeModules } = await import(Bun.resolveSync("@cloudflare/unenv-preset", PRESET_HOME));
  const env = defineEnv({ presets: [getCloudflarePreset({ compatibilityDate: o.date, compatibilityFlags: o.flags }), { alias: { debug: "debug" } }], npmShims: true }).env as { alias: Record<string, string>; inject: Record<string, string | string[] | false>; external: string[]; polyfill: string[] };
  const builtinRe = new RegExp(`^(${(nonPrefixedNodeModules as string[]).join("|")}|node:.+)$`);
  // part 1 and 2, aliases and externals: a native module stays an import for the runtime; anything else becomes a
  // file of the preset's
  const target: Record<string, string> = {}; const native = new Set<string>();
  for (const [from, to] of Object.entries(env.alias)) {
    if ((to.startsWith("node:") || nonPrefixedNodeModules.includes(to)) && env.external.includes(to)) { target[from] = to; native.add(from); continue; }
    try { target[from] = Bun.resolveSync(to, PRESET_HOME); } catch { /* an alias for a package that is not installed: ignored, as Cloudflare's plugin does */ }
  }
  // part 3 and 4, injected globals and polyfills: one module, imported first, that sets each global and imports
  // each polyfill. esbuild's `inject` does the same thing by a build option.
  const byModule = new Map<string, [string, string][]>();
  for (const [name, spec] of Object.entries(env.inject)) {
    if (!spec) continue;
    const [mod, exported] = Array.isArray(spec) ? [spec[0]!, spec[1]!] : [spec, "default"];
    byModule.set(mod, [...(byModule.get(mod) ?? []), [name, exported]]);
  }
  let i = 0; const lines: string[] = [];
  for (const [mod, sets] of byModule) { lines.push(`import * as m${i} from ${JSON.stringify(Bun.resolveSync(mod, PRESET_HOME))};`); for (const [name, exported] of sets) lines.push(`globalThis.${name} = m${i}.${exported};`); i++; }
  for (const p of env.polyfill) lines.push(`import ${JSON.stringify(Bun.resolveSync(p, PRESET_HOME))};`);
  prelude = lines.join("\n");
  console.error(JSON.stringify({ preset: { aliases: Object.keys(env.alias).length, native: native.size, toFiles: Object.keys(target).length - native.size, notInstalled: Object.keys(env.alias).length - Object.keys(target).length, inject: Object.entries(env.inject).filter(([, v]) => v).map(([k]) => k), polyfill: env.polyfill.length, external: env.external.length, preludeLines: lines.length } }));
  return { name: "preset-rule", setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (a) => {
      if (a.path.startsWith("cloudflare:")) return { path: a.path, external: true };
      const to = target[a.path];
      // a require() of a built-in. Cloudflare's plugin turns every one into a module that imports it.
      if (builtinRe.test(a.path) && a.kind === "require-call" && o.require !== "off") {
        const nat = to === undefined || native.has(a.path);
        const way = o.require !== "import" && nat ? "bridge" : "import";
        note(a.path, a.kind, `${way} ${to && !nat ? short(to) : a.path}`);
        return { path: way === "import" && o.importPath === "own" ? "required:" + a.path : a.path, namespace: way === "bridge" ? "builtin-bridge" : "builtin-import" };
      }
      if (to !== undefined) {
        const alias = env.alias[a.path]!;
        if (a.kind === "require-call" && (alias.startsWith("unenv/npm/") || alias.startsWith("unenv/mock/"))) { note(a.path, a.kind, `import-all ${short(to)}`); return { path: a.path, namespace: "alias-required" }; }
        if (native.has(a.path)) { note(a.path, a.kind, `external ${to}`); return { path: to, external: true }; }
        note(a.path, a.kind, `alias ${short(to)}`);
        return { path: to };
      }
      if (builtinRe.test(a.path)) { note(a.path, a.kind, `external ${a.path} (no alias)`); return { path: a.path, external: true }; }
      return leaveOut(a);
    });
    b.onLoad({ filter: /.*/, namespace: "builtin-bridge" }, (a) => ({ contents: bridge(a.path.startsWith("node:") ? a.path : "node:" + a.path), loader: "js" }));
    // these two are the texts of Cloudflare's plugin
    b.onLoad({ filter: /.*/, namespace: "builtin-import" }, (a) => ({ contents: requiredByImport(a.path), loader: "js" }));
    b.onLoad({ filter: /.*/, namespace: "alias-required" }, (a) => ({ contents: `import * as esm from '${a.path}';\nmodule.exports = Object.entries(esm).filter(([k,]) => k !== 'default').reduce((cjs, [k, value]) => Object.defineProperty(cjs, k, { value, enumerable: true }), "default" in esm ? esm.default : {});`, loader: "js" }));
  } };
}

const plugin = o.preset ? await presetRule() : platformRule;
const fixes = o.fixes.map((f) => `import ${JSON.stringify(f === "old" ? "@agenteschat/app/shims" : f.startsWith("/") ? f : `@agenteschat/app/fixes/${f}`)};`);
if (prelude) writeFileSync(out + "/prelude.js", prelude + "\n");
const first = [...(prelude ? [`import ${JSON.stringify(out + "/prelude.js")};`] : []), ...fixes];
const apart = { name: "fixes-apart", setup(b: import("bun").PluginBuilder) { b.onResolve({ filter: /^\.\/fixes\.js$/ }, (a) => ({ path: a.path, external: true })); } };
if (o.apart) {
  writeFileSync(out + "/fixes-entry.ts", first.join("\n") + "\n");
  const f = await Bun.build({ entrypoints: [out + "/fixes-entry.ts"], outdir: out, naming: "fixes.js", target: "browser", format: "esm", conditions: ["import"], plugins: [plugin], throw: false });
  if (!f.success) { console.log(JSON.stringify({ ok: false, ms: 0, bytes: 0, logs: f.logs.map(String), leftOut: [], decided: {} })); process.exit(0); }
}
writeFileSync(out + "/entry.ts", [...(o.apart ? [`import "./fixes.js";`] : first), `import app from ${JSON.stringify(src + "/index.ts")};`, `import { serve } from "@agenteschat/app";`, `export default serve(app);`, ""].join("\n"));
const FIXED = "file:///app/server.js";
const t = performance.now();
const r = await Bun.build({
  entrypoints: [out + "/entry.ts"], outdir: out, naming: "server.js", target: "browser", format: "esm", conditions: ["import"], plugins: [apart, plugin], throw: false,
  define: {
    __WITH_UNKNOWN_BUILTIN__: String(o.unknown !== false),
    ...(o.url === "define" ? { "import.meta.url": JSON.stringify(FIXED) } : {}),
    // the fixed address only where the runtime gives none: a first line reads the real one, and the bundle's own reads go to it
    ...(o.url === "probe" ? { "import.meta.url": "__moduleUrl", "import.meta.filename": "__moduleFile", "import.meta.dirname": "__moduleDir" } : {}),
  },
  ...(o.url === "probe" ? { banner: `const __moduleUrl = import.meta.url ?? ${JSON.stringify(FIXED)}, __moduleFile = import.meta.filename ?? "/app/server.js", __moduleDir = import.meta.dirname ?? "/app";` } : {}),
  ...(o.sources ? { sourcemap: "external" as const } : {}),
});
const ms = performance.now() - t;
let sources: string[] | undefined;
if (o.sources && r.success) { try { sources = (JSON.parse(readFileSync(out + "/server.js.map", "utf8")).sources as string[]).map((s) => short(s.replace(/^(\.\.\/)+/, "/"))).sort(); } catch { /* no map */ } }
const js = r.outputs.find((x) => x.path.endsWith("server.js"));
console.log(JSON.stringify({ ok: r.success, ms: Math.round(ms), bytes: js?.size ?? 0, logs: r.logs.map((l) => String(l).slice(0, 300)).slice(0, 6), leftOut: [...left].sort(), decided: Object.fromEntries([...how].sort()), prelude: prelude ? prelude.split("\n").length : 0, sources }));
