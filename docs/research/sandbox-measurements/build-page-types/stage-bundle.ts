// The bundling stage, cut from ../build/stage-bundle.ts to what this measurement needs: the server bundle for workerd
// and the page's one script. Usage: bun stage-bundle.ts <source root> <output folder>
import { existsSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import type { BunPlugin } from "bun";
const [src, out] = process.argv.slice(2);
const runtime: BunPlugin = { name: "runtime", setup(b) {
  b.onResolve({ filter: /^[^./]/ }, (a) => { const n = a.path.startsWith("node:") ? a.path : builtinModules.includes(a.path) ? "node:" + a.path : null; if (!n) return undefined; return a.kind === "require-call" ? { path: n, namespace: "builtin" } : { path: n, external: true }; });
  b.onLoad({ filter: /.*/, namespace: "builtin" }, (a) => ({ contents: `module.exports = process.getBuiltinModule(${JSON.stringify(a.path)});`, loader: "js" }));
} };
const fromHost: BunPlugin = { name: "from-host", setup(b) {
  b.onResolve({ filter: /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|@agenteschat\/app-kit(\/[a-z]+)?)$/ }, (a) => ({ path: a.path, namespace: "host" }));
  b.onLoad({ filter: /.*/, namespace: "host" }, (a) => ({ contents: `module.exports = globalThis.__appkit.modules[${JSON.stringify(a.path)}];`, loader: "js" }));
} };
const said = (r: Awaited<ReturnType<typeof Bun.build>>) => ({ ok: r.success, bytes: r.outputs.reduce((n, o) => n + o.size, 0), logs: r.logs.map((l) => String(l).slice(0, 300)).slice(0, 4) });
writeFileSync(out + "/entry.ts", `import app from ${JSON.stringify(src + "/index.ts")};\nimport { serve } from "@agenteschat/app";\nexport default serve(app);\n`);
const server = said(await Bun.build({ entrypoints: [out + "/entry.ts"], outdir: out, naming: "server.js", target: "browser", format: "esm", conditions: ["import"], define: { "import.meta.url": '"file:///app/server.js"' }, plugins: [runtime], throw: false }));
let page: ReturnType<typeof said> | null = null;
if (existsSync(src + "/page.tsx")) {
  writeFileSync(out + "/page-entry.tsx", `import Page from ${JSON.stringify(src + "/page.tsx")};\n(globalThis as any).__appkit.mount(Page);\n`);
  page = said(await Bun.build({ entrypoints: [out + "/page-entry.tsx"], outdir: out, naming: "page.js", target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' }, plugins: [fromHost], throw: false }));
}
console.log(JSON.stringify({ server, page }));
