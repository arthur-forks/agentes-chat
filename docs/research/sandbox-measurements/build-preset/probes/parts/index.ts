// One read through each of the preset's four parts, so a build can be checked part by part: an aliased built-in
// (imported and required), an aliased npm package, an injected global and a polyfill. It only reads; nothing leaves.
import os from "node:os";
import * as fs from "node:fs";
import nodeFetch from "node-fetch";
const lines: string[] = [];
const t = async (name: string, f: () => unknown) => { try { lines.push(`${name}: ${await f()}`); } catch (e: any) { lines.push(`${name}: THREW ${e?.name} ${String(e?.message).slice(0, 90)}`); } };
export default { async fetch() {
  lines.length = 0; const g = globalThis as any;
  await t("alias, import of node:os", () => `${typeof os.platform}, platform ${os.platform()}, ${os.cpus().length} CPUs`);
  await t("alias, import of node:fs", () => `${typeof fs.readFileSync}, existsSync('/') ${(() => { try { return fs.existsSync("/"); } catch (e: any) { return "throws: " + String(e.message).slice(0, 60); } })()}`);
  await t("alias, require('os') in a CommonJS package", async () => (await import("./lib.cjs")).eol());
  await t("alias, an npm package (node-fetch)", () => `${typeof nodeFetch}, ${String(nodeFetch).length} characters of source`);
  await t("alias, an npm package asked with require() (inherits)", async () => (await import("./lib.cjs")).inherits());
  await t("inject, process", () => `node ${g.process?.versions?.node}, nextTick ${typeof g.process?.nextTick}, hrtime.bigint ${typeof g.process?.hrtime?.bigint}, getBuiltinModule ${typeof g.process?.getBuiltinModule}`);
  await t("inject, console", () => `Console ${typeof g.console?.Console}, table ${typeof g.console?.table}`);
  await t("polyfill, performance", () => `mark ${typeof g.performance?.mark}, eventLoopUtilization ${typeof g.performance?.eventLoopUtilization}, PerformanceObserver ${typeof g.PerformanceObserver}`);
  return new Response(lines.join("\n") + "\n");
} };
