// The build, as the confined child would run it: one Bun.build of the app's source into the output folder.
const [src, outdir] = process.argv.slice(2);
const t0 = performance.now();
const r = await Bun.build({ entrypoints: [src], outdir, target: "browser", format: "esm", conditions: ["import"], define: { "import.meta.url": JSON.stringify("file:///app/worker.js") }, external: ["node:*", "@zapo-js/*", "https-proxy-agent", "ws", "pino", "pino-pretty"], throw: false });
console.log(JSON.stringify({ ok: r.success, ms: Math.round(performance.now() - t0), out: r.outputs.map((o) => `${o.path.split("/").pop()} ${(o.size / 1024).toFixed(0)} kB`), logs: r.logs.map((l) => String(l).slice(0, 160)).slice(0, 3), rssMb: Math.round(process.memoryUsage.rss() / 2 ** 20) }));
