// Times an app's build inside the App sandbox: bundle, run once, write the types, check. Runs in the product's image.
// Usage (in the container): bun driver.ts <app> [repeats]     apps: small hundred limit limit-files lib limit-lib form-* sweep sweep-data
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { Compiler } from "./api.ts";
import { ARCH, B, type Ran, TSC_LIB, bundle, hwm, mb, mid, run, serve, spread, tsc, tscCage } from "./box.ts";
import { type Page, lay, writeTypes } from "./lib.ts";
const app = process.argv[2] ?? "small", REPS = +(process.argv[3] ?? 7);
const say = (k: string, v = "") => console.log(v ? k.padEnd(58) + " " + v : k);
const kept: Record<string, unknown>[] = []; let failed = 0;
const SIZES: Record<string, string[]> = { // tools, views, fields, files, bytes, form
  hundred: ["100", "100", "4"], limit: ["200", "1535", "12"], "limit-files": ["200", "1535", "12", "4096", String(16 * 2 ** 20)], lib: ["100", "100", "4"], "limit-lib": ["200", "1535", "12"],
  "form-written": ["100", "0", "4", "0", "0", "written"], "form-plain": ["100", "0", "4", "0", "0", "plain"], "form-builder": ["100", "0", "4", "0", "0", "builder"],
};
function record(what: string, rs: Ran[], ok = true) {
  // a stage the supervisor ended is a result and is said as one; any other bad ending is a fault of the measurement
  const over = rs.filter((r) => r.stopped), bad = rs.filter((r) => !r.stopped && (r.code !== 0) === ok), n = (k: string) => (rs[0]!.out.match(new RegExp(`${k}:\\s+(\\d+)`)) ?? [])[1];
  const types = n("Types") ? `; ${n("Files")} files, ${n("Lines")} lines, ${n("Types")} types, ${n("Instantiations")} instantiations` : "";
  say(what, `${spread(rs.map((r) => r.ms))} ms, CPU ${spread(rs.map((r) => r.cpu))} ms, peak ${mb(Math.max(...rs.map((r) => r.peak)))} (middle ${mb(mid(rs.map((r) => r.peak)))}), ${rs.length} runs${types}${over.length ? `  ENDED FOR ${over[0]!.stopped!.toUpperCase()} in ${over.length} of ${rs.length}` : ""}${bad.length ? `  ${bad.length} NOT AS EXPECTED: exit ${bad[0]!.code}, ${(bad[0]!.out + bad[0]!.err).split("\n").filter((l) => /error|panic|fatal/i.test(l)).slice(0, 3).join(" | ").slice(0, 500)}` : ""}`);
  kept.push({ app, what, ms: rs.map((r) => Math.round(r.ms)), cpu: rs.map((r) => r.cpu), peak: rs.map((r) => r.peak), stopped: rs.map((r) => r.stopped) }); if (bad.length) failed++;
  return !bad.length;
}
const times = async <T>(n: number, f: () => Promise<T>) => { const out: T[] = []; for (let i = 0; i < n; i++) out.push(await f()); return out; };
/** One process that answers with the errors and with every retired name: tsc's own API, under the same confinement. */
async function throughApi(d: string, files: string[]): Promise<Ran> {
  const t = performance.now(), c = new Compiler(tscCage, d + "/tc"); await c.open(d + "/tc/tsconfig.json"); const errors = await c.errors(); let retired = 0;
  for (const f of files) retired += (await c.suggestions(f)).filter((s) => s.reportsDeprecated).length;
  const ms = performance.now() - t, peak = hwm(c.pid), stat = readFileSync(`/proc/${c.pid}/stat`, "utf8").split(") ")[1]!.split(" "); c.close(); await c.exited;
  return { ms, peak, cpu: (+stat[11]! + +stat[12]!) * 10, code: errors.length ? 1 : 0, out: `errors ${errors.length}, retired names ${retired}`, err: "", stopped: null };
}
if (!existsSync(B + "/node_modules")) { mkdirSync(B, { recursive: true }); await run(["/bin/sh", "/bench/lay.sh", B]); }
say(`\n## ${app}`);
if (app === "machine") {
  say("kernel, CPUs, Bun", `${(await run(["/bin/uname", "-rm"])).out.trim()}, ${navigator.hardwareConcurrency}, ${Bun.version}`); say("processor", /model name\s*:\s*(.*)/.exec(readFileSync("/proc/cpuinfo", "utf8"))?.[1] ?? ARCH);
  say("the compiler the image carries", (await run([TSC_LIB + "/tsc", "--version"])).out.trim()); say("load", readFileSync("/proc/loadavg", "utf8").trim()); process.exit(0);
}
if (app === "sweep" || app === "sweep-data") { // how much source fits: a small app, and modules of its own up to a size; the limit is lifted to 5 GiB to see the need
  for (const [files, mib] of [[256, 1], [512, 2], [1024, 4], [1536, 6], [2048, 8], [3072, 12], [4096, 16]] as const) { if (mib > +(process.env.MIB ?? 16)) continue;
    const src = `${B}/gen-${app}`, g = Bun.spawnSync([process.execPath, "/bench/gen.ts", src, "10", "10", "4", String(files), String(mib * 2 ** 20), "written", app === "sweep" ? "code" : "data"]); const made = JSON.parse(g.stdout.toString());
    const d = lay(app, src); for (const x of ["out", "run"]) mkdirSync(`${d}/${x}`); const b = await bundle(d); cpSync(d + "/out/server.js", d + "/run/server.js"); const s = await serve(d + "/run", "server.js", ["/__declaration"]);
    if (s.answers[0]?.status !== 200) { say(`${mib} MiB: run once FAILED`, (b.err + s.err).slice(0, 400)); failed++; continue; }
    writeTypes(d, JSON.parse(s.answers[0].body), "written"); say(`${mib} MiB`, `${made.files} files, ${made.bytes} bytes; bundling peaked at ${mb(b.peak)}`);
    record(`  check, the app's code, ${mib} MiB`, await times(Math.min(REPS, 5), () => tsc(d, "code", undefined, {}, 5 * 2 ** 30)));
  }
  mkdirSync("/out", { recursive: true }); writeFileSync(`/out/timings-${app}.json`, JSON.stringify(kept, null, 1) + "\n"); say("done", failed ? `${failed} FAILED` : "every measurement ended"); process.exit(failed ? 1 : 0);
}
let from = `/bench/apps/fiscal`;
if (SIZES[app]) { from = `${B}/gen-${app}`; const g = Bun.spawnSync([process.execPath, "/bench/gen.ts", from, ...SIZES[app]!]); say("made", g.stdout.toString().trim()); if (g.exitCode) { console.log(g.stderr.toString()); process.exit(1); } }
const d = lay(app, from); for (const x of ["out", "run"]) mkdirSync(`${d}/${x}`);
if (app.endsWith("lib")) { // the heaviest package the earlier build tried, beside the hundred tools
  cpSync("/lib-app/node_modules", d + "/w/node_modules", { recursive: true });
  writeFileSync(d + "/w/index.ts", readFileSync(d + "/w/index.ts", "utf8").replace("export default", 'import { google } from "googleapis";\nconst sheets = google.sheets({ version: "v4" });\nexport const read = async () => (await sheets.spreadsheets.values.get({ spreadsheetId: "x", range: "A1" })).data.values ?? [];\nexport default'));
}
if (app.startsWith("form-")) {
  const page: Page = app === "form-written" ? "written" : "none"; let declaration = null;
  if (page === "written") { await bundle(d); cpSync(d + "/out/server.js", d + "/run/server.js"); declaration = JSON.parse((await serve(d + "/run", "server.js", ["/__declaration"])).answers[0]!.body); }
  writeTypes(d, declaration, page); record(`check, the form "${app.slice(5)}"`, await times(REPS, () => tsc(d, "tsconfig")));
} else {
  const b = await times(Math.min(REPS, 5), () => bundle(d)); record("bundle, server and page", b); const sizes = JSON.parse(b[0]!.out.trim().split("\n").pop() ?? "{}"); say("  server bundle, page script", `${sizes.server?.bytes} and ${sizes.page?.bytes} bytes${sizes.server?.ok && sizes.page?.ok ? "" : " FAILED " + JSON.stringify(sizes)}`);
  const s = await times(Math.min(REPS, 5), () => { cpSync(d + "/out/server.js", d + "/run/server.js"); return serve(d + "/run", "server.js", ["/__declaration"]); });
  if (!s[0]!.answers[0] || s[0]!.answers[0].status !== 200) { say("run once FAILED", s[0]!.err.slice(0, 800) + s[0]!.answers[0]?.body.slice(0, 300)); process.exit(1); }
  say("run once, start to the Declaration read", `${spread(s.map((x) => x.ready))} ms, peak ${mb(Math.max(...s.map((x) => x.peak)))}, ${s.length} runs; the Declaration is ${s[0]!.answers[0].body.length} bytes`); kept.push({ app, what: "run once", ms: s.map((x) => Math.round(x.ready)), peak: s.map((x) => x.peak) });
  const declaration = JSON.parse(s[0]!.answers[0].body);
  const w: number[] = []; for (let i = 0; i < REPS; i++) { const t = performance.now(); writeTypes(d, declaration, "written"); w.push(performance.now() - t); }
  say("write the types, in the supervisor", `${spread(w, (n) => n.toFixed(1))} ms, ${readFileSync(d + "/tc/declared.ts").length} bytes`);
  const files = (readdirSync(d + "/w", { recursive: true, encoding: "utf8" }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.includes("node_modules")).map((f) => `${d}/w/${f}`);
  const whole = await times(REPS, () => tsc(d, "tsconfig")); record("check, types written, one program, one thread", whole);
  record("check, types written, the app's code alone", await times(REPS, () => tsc(d, "code"))); record("check, types written, the page alone", await times(REPS, () => tsc(d, "page")));
  const both = await times(REPS, async () => { const t = performance.now(), [x, y] = await Promise.all([tsc(d, "code"), tsc(d, "page")]); return { ...x, ms: performance.now() - t, cpu: x.cpu + y.cpu, peak: x.peak + y.peak, code: x.code || y.code, out: "" }; }); record("  both at once (peaks added)", both);
  record("check, types written, one program, all cores", await times(REPS, () => tsc(d, "tsconfig", [])));
  record("errors and retired names, one process, the API", await times(REPS, () => throughApi(d, files)));
  if (app.startsWith("limit") || app === "lib") for (const m of app === "limit" ? ["1024MiB", "768MiB", "512MiB"] : ["1024MiB"]) record(`check, one program, the compiler told to hold ${m}`, await times(Math.min(REPS, 5), () => tsc(d, "tsconfig", ["--singleThreaded"], { GOMEMLIMIT: m })));
  if (whole.some((r) => r.stopped)) record("check, one program, the limit lifted to 5 GiB", await times(3, () => tsc(d, "tsconfig", undefined, {}, 5 * 2 ** 30)));
  writeTypes(d, declaration, "inferred"); record("check, types inferred from the source, one program", await times(REPS, () => tsc(d, "tsconfig")));
}
mkdirSync("/out", { recursive: true }); writeFileSync(`/out/timings-${app}.json`, JSON.stringify(kept, null, 1) + "\n");
say("done", failed ? `${failed} measurements did not end as expected` : "every measurement ended as expected"); process.exit(failed ? 1 : 0);
