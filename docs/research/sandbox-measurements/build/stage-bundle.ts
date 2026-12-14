// The bundling stage, as the confined child runs it: the server bundle for workerd and the page's one script.
// Usage: bun stage-bundle.ts <source root> <output folder>
import { builtinModules } from "node:module";
import { dirname } from "node:path";
import { existsSync, writeFileSync } from "node:fs";
import type { BunPlugin } from "bun";
const [src, out] = process.argv.slice(2);
const left = new Set<string>();
const bridged = new Set<string>();
// A bare import that resolves to nothing (an optional peer nobody installed) is left out of the bundle and
// recorded, so the build does not fail on it; a Node built-in is left for the runtime.
const leaveOut: BunPlugin = { name: "leave-out", setup(b) {
  b.onResolve({ filter: /^[^./]/ }, (a) => {
    if (a.path.startsWith("cloudflare:")) return { path: a.path, external: true };
    const builtin = a.path.startsWith("node:") ? a.path : builtinModules.includes(a.path) ? "node:" + a.path : null;
    if (builtin) {
      // An import of a built-in is left for the runtime as it is. A require() of one, which is how every CommonJS
      // package asks, would be left as a call the runtime refuses ("Dynamic require of … is not supported"), so it
      // goes through a module of one line that asks the runtime for the built-in (process.getBuiltinModule) and
      // hands over what a require() in Node would have returned.
      if (a.kind === "require-call" && process.env.NO_REQUIRE_BRIDGE !== "1") { bridged.add(builtin); return { path: builtin, namespace: "builtin" }; }
      return { path: builtin, external: true };
    }
    try { Bun.resolveSync(a.path, a.importer ? dirname(a.importer) : src); return undefined; } catch { left.add(a.path); return { path: a.path, external: true }; }
  });
  b.onLoad({ filter: /.*/, namespace: "builtin" }, (a) => ({ contents: `module.exports = process.getBuiltinModule(${JSON.stringify(a.path)});`, loader: "js" }));
} };
// React and the App kit are the platform's: a page's imports of them become reads of what the host put on the page.
const KIT = /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|@agenteschat\/app-kit)$/;
const fromHost: BunPlugin = { name: "from-host", setup(b) {
  b.onResolve({ filter: KIT }, (a) => ({ path: a.path, namespace: "host" }));
  b.onLoad({ filter: /.*/, namespace: "host" }, (a) => ({ contents: `module.exports = globalThis.__appkit.modules[${JSON.stringify(a.path)}];`, loader: "js" }));
} };
const line = (r: Awaited<ReturnType<typeof Bun.build>>, ms: number) => ({ ok: r.success, ms: Math.round(ms), bytes: r.outputs.reduce((n, o) => n + o.size, 0), logs: r.logs.map((l) => String(l).slice(0, 200)).slice(0, 4) });

let t = performance.now();
writeFileSync(out + "/entry.ts", `import "@agenteschat/app/shims";\nimport app from ${JSON.stringify(src + "/index.ts")};\nimport { serve } from "@agenteschat/app";\nexport default serve(app);\n`);
const server = await Bun.build({ entrypoints: [out + "/entry.ts"], outdir: out, naming: "server.js", target: "browser", format: "esm", conditions: ["import"], define: { "import.meta.url": JSON.stringify("file:///app/server.js") }, plugins: [leaveOut], throw: false });
const s = line(server, performance.now() - t);

let p: ReturnType<typeof line> | null = null;
if (existsSync(src + "/page.tsx")) {
  t = performance.now();
  writeFileSync(out + "/page-entry.tsx", `import Page from ${JSON.stringify(src + "/page.tsx")};\n(globalThis as any).__appkit.mount(Page);\n`);
  const page = await Bun.build({ entrypoints: [out + "/page-entry.tsx"], outdir: out, naming: "page.js", target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' }, plugins: [fromHost], throw: false });
  p = line(page, performance.now() - t);
}
console.log(JSON.stringify({ server: s, page: p, leftOut: [...left].sort(), bridged: [...bridged].sort() }));
