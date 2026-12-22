// Bundles the three apps for workerd with the build's own rule for a require() of a Node built-in (../build on the
// branch research/app-sandbox-build): bare (no library), wa (an unofficial WhatsApp client, 5.8 MB) and google
// (googleapis, 27 MB). All three carry the same calls (work.js).
import { builtinModules } from "node:module";
import type { BunPlugin } from "bun";
import { dirname } from "node:path";
const rules: BunPlugin = { name: "built-ins", setup(b) {
  b.onResolve({ filter: /^[^./]/ }, (a) => {
    const node = a.path.startsWith("node:") ? a.path : builtinModules.includes(a.path) ? "node:" + a.path : null;
    if (node) return a.kind === "require-call" ? { path: node, namespace: "builtin" } : { path: node, external: true };
    try { Bun.resolveSync(a.path, a.importer.startsWith("/g/apps") ? "/g/deps" : dirname(a.importer)); } catch { return { path: a.path, external: true }; }
    return a.importer.startsWith("/g/apps") ? { path: Bun.resolveSync(a.path, "/g/deps") } : undefined;
  });
  b.onLoad({ filter: /.*/, namespace: "builtin" }, (a) => ({ contents: `module.exports = process.getBuiltinModule(${JSON.stringify(a.path)});`, loader: "js" }));
} };
for (const name of ["bare", "wa", "google"]) {
  const r = await Bun.build({ entrypoints: [`/g/apps/${name}.ts`], outdir: "/g/bundles", target: "browser", format: "esm", conditions: ["import"], define: { "import.meta.url": JSON.stringify("file:///app/worker.js") }, plugins: [rules] });
  if (!r.success) { console.log(name, "FAILED", ...r.logs.map(String)); process.exit(1); }
  console.log(name, (r.outputs[0].size / 2 ** 20).toFixed(1) + " MiB");
}
// near48: a bundle near the 48 MiB a Version may have (ADR 0403 section 14), made of the two above: google and three copies of wa
await Bun.write("/g/bundles/near48.ts", [1, 2, 3].map((i) => `import * as w${i} from "./copy${i}.js";`).join("\n") + `\nimport g from "./google.js";\nglobalThis.kept = [w1, w2, w3];\nexport default g;\n`);
for (const i of [1, 2, 3]) await Bun.write(`/g/bundles/copy${i}.js`, Bun.file("/g/bundles/wa.js"));
const big = await Bun.build({ entrypoints: ["/g/bundles/near48.ts"], outdir: "/g/bundles", target: "browser", format: "esm", external: ["node:*"], treeShaking: false } as never);
if (!big.success) { console.log("near48 FAILED", ...big.logs.map(String)); process.exit(1); } console.log("near48", (big.outputs[0].size / 2 ** 20).toFixed(1) + " MiB");
