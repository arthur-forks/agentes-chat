// One app checked here, without the cage: bun one.ts <folder> [written|inferred|none] [tsconfig|code|page]. Prints the errors and the compiler's own count.
import { basename } from "node:path";
import { declarationIn, check, lay, writeTypes } from "./lib.ts";
const d = lay(basename(process.argv[2]!), process.argv[2]!), page = (process.argv[3] ?? "written") as "written" | "inferred" | "none";
const t = performance.now(), dec = page === "none" ? null : await declarationIn(d), t1 = performance.now(); writeTypes(d, dec, page); const t2 = performance.now();
const r = await check(d, ["--extendedDiagnostics"], process.argv[4]); console.log(`${page}: load ${(t1 - t).toFixed(0)} ms, write ${(t2 - t1).toFixed(0)} ms, check ${(performance.now() - t2).toFixed(0)} ms, exit ${r.code}`);
console.log(r.out.split("\n").filter((l) => /error/.test(l)).slice(0, 8).join("\n")); console.log(r.out.split("\n").filter((l) => /^(Files|Lines|Types|Instantiations|Memory used|Check time|Total time)/.test(l)).join(" | "));
