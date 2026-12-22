// What the scripts here share: lay an app down, take its Declaration without workerd, write its types, check it.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { declared } from "./write-types.ts";
export const HERE = import.meta.dir, LAY = process.env.LAY ?? HERE + "/work/lay";
export const TSC = process.env.TSC ?? HERE + "/deps/node_modules/@typescript/typescript-linux-x64/lib/tsc";
/** `none`: the form types itself and nothing is written for it. */
export type Page = "written" | "inferred" | "none";
export const OPTIONS = { noEmit: true, strict: true, skipLibCheck: true, target: "es2023", module: "esnext", moduleResolution: "bundler", jsx: "react-jsx", lib: ["es2023", "dom", "dom.iterable"], types: ["node"], isolatedModules: true, noUncheckedIndexedAccess: true, allowImportingTsExtensions: true };
export function lay(app: string, from = `${HERE}/apps/${app}`, as = app) {
  const d = `${LAY}/${as}`; rmSync(d, { recursive: true, force: true }); mkdirSync(d + "/tc", { recursive: true }); cpSync(from, d + "/w", { recursive: true });
  return d;
}
export async function declarationIn(d: string) {
  const p = Bun.spawnSync([process.execPath, "-e", `const app=(await import(${JSON.stringify(d + "/w/index.ts")})).default; const m=await import(${JSON.stringify(LAY + "/node_modules/@agenteschat/app/main.ts")}); process.stdout.write(JSON.stringify(m.declarationOf(app)))`]);
  if (p.exitCode !== 0) throw new Error("the app did not load: " + p.stderr.toString().trim().split("\n").slice(0, 12).join("\n"));
  return JSON.parse(p.stdout.toString());
}
const PAGE = 'declare module "@agenteschat/app-kit"';
/** Writes what the type check reads beside the source, and one tsconfig a check. With `written` the page needs nothing of
 *  index.ts, so the two can be checked apart: the app's code without the browser's names, the page without Node's. */
export function writeTypes(d: string, declaration: any, page: Page) {
  const sources = (readdirSync(d + "/w", { recursive: true, encoding: "utf8" }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.includes("node_modules")).map((f) => "../w/" + f);
  const config = (name: string, files: string[], options: object = {}) => writeFileSync(`${d}/tc/${name}.json`, JSON.stringify({ compilerOptions: { ...OPTIONS, ...options }, files }));
  if (page === "none") return config("tsconfig", sources);
  let text = declared(declaration);
  if (page === "inferred") { text = text.slice(0, text.indexOf(PAGE)); writeFileSync(d + "/tc/inferred.ts", readFileSync(HERE + "/inferred.ts.txt", "utf8")); }
  writeFileSync(d + "/tc/declared.ts", text);
  config("tsconfig", ["declared.ts", ...(page === "inferred" ? ["inferred.ts"] : []), ...sources]);
  if (page === "inferred") return;
  config("code", ["declared.ts", "../w/index.ts"], { lib: ["es2023", "webworker"] });
  // the page's half stands on the kit alone: the app's side of the file is left out with the import it needs
  const at = text.indexOf('declare module "@agenteschat/app" {'); writeFileSync(d + "/tc/declared-page.ts", text.slice(0, at).replace('import type * as app from "@agenteschat/app";\n', "") + text.slice(text.indexOf(PAGE)));
  if (existsSync(d + "/w/page.tsx")) config("page", ["declared-page.ts", "../w/page.tsx"], { types: [] });
}
export async function check(d: string, flags: string[] = [], config = "tsconfig") {
  const p = Bun.spawn([TSC, "-p", `${d}/tc/${config}.json`, "--singleThreaded", "--pretty", "false", ...flags], { cwd: join(d, "w"), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out: (out + err).replace(/\x1b\[[0-9;]*m/g, "").replaceAll("../w/", "").replaceAll("../tc/", "").trim() };
}
/** Runs `f` over a list, JOBS at a time (2 unless told), and keeps the order. */
export async function inParallel<T, R>(list: T[], f: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = []; let next = 0;
  await Promise.all(Array.from({ length: +(process.env.JOBS ?? 2) }, async () => { while (next < list.length) { const i = next++; out[i] = await f(list[i]!, i); } }));
  return out;
}
