// Bundles the app's side for workerd. `import.meta.url` is given a fixed address because the library calls
// `createRequire(import.meta.url)` for an optional native backend, and workerd has no `import.meta.url`.
const r = await Bun.build({ entrypoints: [import.meta.dir + "/worker/worker.ts"], outdir: import.meta.dir + "/worker/out", target: "browser", format: "esm", conditions: ["import"], define: { "import.meta.url": JSON.stringify("file:///app/worker.js") }, external: ["node:*", "@zapo-js/*", "https-proxy-agent", "ws", "pino", "pino-pretty"] });
console.log(r.success ? "built" : "FAILED", r.outputs.map((o) => `${o.path.split("/").pop()} ${(o.size / 1024).toFixed(0)} kB`).join(", ")); for (const l of r.logs) console.log(String(l).slice(0, 300));
if (!r.success) process.exit(1);
