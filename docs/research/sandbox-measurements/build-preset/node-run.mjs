// Runs the bundles the measurement left for Node, each in a process of its own, and writes each answer beside the
// answers workerd gave. Usage (in a Node container that shares the stand-in's loopback): node node-run.mjs
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
if (process.argv[2] === "one") {
  const m = await import(process.argv[3]);
  const r = await m.default.fetch(new Request("http://app" + process.argv[4]));
  process.stdout.write(await r.text()); process.exit(0);
}
if (process.argv[2] === "cjs") {
  // what the made-up CommonJS package answers when Node itself loads it, with Node's own require()
  const { createRequire } = await import("node:module"); const need = createRequire(import.meta.url), lib = need(process.argv[3] + "/lib.cjs"); const fs = await import("node:fs");
  console.log(`gap 5, require() of a built-in in a CommonJS package => ${lib.heard()}`);
  console.log(`require: a class that extends a required built-in's class => ${lib.heard()}`);
  console.log(`require: what comes back => ${lib.same()}${lib.fs.readFileSync === fs.readFileSync}`);
  console.log(`require: a built-in that does not exist => ${need(process.argv[3] + "/unknown.cjs").unknown()}`);
  console.log(`require: a built-in the runtime only stubs => ${lib.stub()}`);
  process.exit(0);
}
const jobs = JSON.parse(readFileSync("/work/node-jobs.json", "utf8"));
console.log("Node " + process.version);
writeFileSync("/work/results/node.version.txt", process.version + "\n");
for (const j of jobs) {
  const r = spawnSync(process.execPath, [import.meta.filename, ...j.argv], { encoding: "utf8", timeout: 120_000 });
  writeFileSync(`/work/results/${j.name}.txt`, r.status === 0 ? r.stdout : `FAILED code ${r.status}\n${(r.stderr || "").split("\n").filter((l) => l.trim()).slice(0, 6).join("\n")}\n`);
  console.log(`${j.name}: ${r.status === 0 ? r.stdout.split("\n").length - 1 + " lines" : "FAILED " + (r.stderr || "").trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`);
}
