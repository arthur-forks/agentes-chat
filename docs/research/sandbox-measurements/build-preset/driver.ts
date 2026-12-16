// Builds the apps and probes each way and runs them in workerd, in the product's image. Three phases, each its own
// container (see run.sh): "install" (the only one with a network), "measure" and "report".
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { ask, version, type Asked } from "./workerd.ts";

const WORK = "/work", RESULTS = WORK + "/results", BUN = process.execPath;
const OLD = "1.20261209.1", NEW = "1.20261214.1", DATE = "2026-11-01";
const FIXES = ["buffer-write", "generate-key-pair", "websocket-headers"];
const REPS = Number(process.env.REPS ?? 7);
const only = (process.env.ONLY ?? "").split(",").filter(Boolean);
const want = (k: string) => only.length === 0 || only.includes(k);
const say = (k: string, v = "") => console.log(v ? k.padEnd(58) + " " + v : k);
const head = (t: string) => console.log("\n## " + t);
const kb = (n: number) => (n / 1024).toFixed(0) + " kB";
const mb = (n: number) => (n / 2 ** 20).toFixed(1) + " MB";
const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
const spread = (a: number[], unit = "ms") => { const s = sorted(a); return `${s[Math.floor(s.length / 2)]!.toFixed(0)} ${unit} (median of ${s.length}; ${s[0]!.toFixed(0)} to ${s[s.length - 1]!.toFixed(0)})`; };
const keep = (name: string, text: string) => writeFileSync(`${RESULTS}/${name}.txt`, text);
const firstError = (a: Asked) => (a.err.split("\n").find((l) => /rror|refus|not supported|No such/.test(l)) ?? a.err.split("\n")[0] ?? "").trim().slice(0, 260);

function lay() {
  mkdirSync(RESULTS, { recursive: true }); mkdirSync(WORK + "/out", { recursive: true }); mkdirSync(WORK + "/apps", { recursive: true });
  rmSync(WORK + "/node_modules/@agenteschat", { recursive: true, force: true }); cpSync("/bench/platform/@agenteschat", WORK + "/node_modules/@agenteschat", { recursive: true });
  for (const app of ["huge", "large", "names"]) for (const f of readdirSync(`/bench/apps/${app}`)) cpSync(`/bench/apps/${app}/${f}`, `${WORK}/apps/${app}/${f}`, { recursive: true });
  rmSync(WORK + "/probes", { recursive: true, force: true }); for (const p of ["calls", "small", "cost"]) cpSync(`/bench/probes/${p}`, `${WORK}/probes/${p}`, { recursive: true });
  // these two probes use the huge app's packages, so they sit inside its folder
  for (const p of ["parts", "call"]) { rmSync(`${WORK}/apps/huge/probe-${p}`, { recursive: true, force: true }); cpSync(`/bench/probes/${p}`, `${WORK}/apps/huge/probe-${p}`, { recursive: true }); }
}

type Build = { own?: string[]; preset?: boolean; date?: string; flags?: string[]; require?: string; url?: string; fixes?: string[]; sources?: boolean; unknown?: boolean; importPath?: string; apart?: boolean };
type Built = { file: string; ok: boolean; bytes: number; sha: string; wall: number[]; inner: number[]; peak: number; decided: Record<string, string>; leftOut: string[]; logs: string[]; preset?: Record<string, unknown>; sources?: string[]; error: string };
async function build(src: string, name: string, b: Build, reps = 1): Promise<Built> {
  const out = `${WORK}/out/${name}`; rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const wall: number[] = [], inner: number[] = []; let peak = 0, last: any = null, preset: any, error = "";
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    const p = Bun.spawn([BUN, "/bench/stage-bundle.ts", src, out], { cwd: out, env: { PATH: "/usr/bin:/bin", HOME: "/tmp", TMPDIR: "/tmp", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", BUILD: JSON.stringify(b) }, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    wall.push(performance.now() - t0); peak = Math.max(peak, p.resourceUsage()?.maxRSS ?? 0);
    try { last = JSON.parse(o.trim().split("\n").pop()!); inner.push(last.ms); } catch { error = (e + o).trim().split("\n").slice(-4).join(" | ").slice(0, 500); break; }
    for (const l of e.split("\n")) if (l.startsWith('{"preset"')) preset = JSON.parse(l).preset;
  }
  const file = out + "/server.js"; const ok = !!last?.ok && existsSync(file);
  return { file, ok, bytes: last?.bytes ?? 0, sha: ok ? createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12) : "", wall, inner, peak, decided: last?.decided ?? {}, leftOut: last?.leftOut ?? [], logs: last?.logs ?? [], preset, sources: last?.sources, error: error || (ok ? "" : (last?.logs ?? []).join(" ; ")) };
}
const PLATFORM: Build = { preset: false, require: "bridge", url: "probe", fixes: FIXES };
const PRESET: Build = { preset: true, require: "bridge", url: "probe", fixes: FIXES };

// ---------------------------------------------------------------------------------------------------------------
if (process.argv[2] === "install") {
  lay();
  for (const app of ["huge", "large", "names"]) {
    const t0 = performance.now();
    const p = Bun.spawn([BUN, "install", "--ignore-scripts", "--no-progress"], { cwd: `${WORK}/apps/${app}`, env: { PATH: "/usr/bin:/bin", HOME: "/tmp", TMPDIR: "/tmp", BUN_INSTALL_CACHE_DIR: "/tmp/cache", DO_NOT_TRACK: "1" }, stdout: "pipe", stderr: "pipe" });
    const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    console.log(`install "${app}": code ${code}, ${(performance.now() - t0).toFixed(0)} ms | ${(o + e).trim().split("\n").slice(-2).join(" | ")}`);
    if (code !== 0) process.exit(1);
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------------------------
if (process.argv[2] === "measure") {
  lay();
  const pkg = (dir: string, name: string) => { try { return JSON.parse(readFileSync(`${dir}/node_modules/${name}/package.json`, "utf8")).version as string; } catch { return "not installed"; } };
  head("Where this ran");
  say("kernel, CPUs given, Bun", `${(await new Response(Bun.spawn(["uname", "-r"], { stdout: "pipe" }).stdout).text()).trim()}, ${navigator.hardwareConcurrency}, ${Bun.version}`);
  say("workerd, the one measured before", await version(OLD)); say("workerd, the newest release", await version(NEW));
  say("unenv, @cloudflare/unenv-preset", `${pkg("/bench/deps/preset", "unenv")}, ${pkg("/bench/deps/preset", "@cloudflare/unenv-preset")} (asks for workerd ${JSON.parse(readFileSync("/bench/deps/preset/node_modules/@cloudflare/unenv-preset/package.json", "utf8")).peerDependencies.workerd})`);
  say("the huge app's packages", ["googleapis", "googleapis-common", "google-auth-library", "gaxios", "node-fetch", "zod"].map((n) => `${n} ${pkg(WORK + "/apps/huge", n)}`).join(", "));
  say("the large app's packages", ["zapo-js", "zod"].map((n) => `${n} ${pkg(WORK + "/apps/large", n)}`).join(", "));
  say("compatibility date of the builds", `${DATE}, no flag set unless a line says so`);
  const calls = WORK + "/probes/calls", parts = WORK + "/apps/huge/probe-parts", call = WORK + "/apps/huge/probe-call";

  if (want("parts")) {
    head("The preset's four parts, by compatibility date");
    for (const [date, flags] of [["2024-09-23", "nodejs_compat"], ["2025-06-01", "nodejs_compat"], ["2025-09-15", "nodejs_compat"], ["2026-01-29", "nodejs_compat"], ["2026-03-16", "nodejs_compat"], ["2026-03-17", "nodejs_compat"], ["2026-08-04", ""], [DATE, ""], [DATE, "nodejs_compat"]] as const) {
      const j = JSON.parse(await new Response(Bun.spawn([BUN, "/bench/preset-parts.ts", date, flags], { stdout: "pipe" }).stdout).text());
      const files = Object.entries(j.builtinsToFiles as Record<string, string>);
      say(`${date}${flags ? " + " + flags : ""}`, `built-ins left to the runtime ${j.builtinsNative.length}; built-ins sent to a file of the preset's ${files.length}${files.length ? " (" + files.map(([k]) => k).sort().join(", ") + ")" : ""}; npm packages aliased ${Object.keys(j.npm).length}; globals injected ${Object.keys(j.inject).length}${Object.keys(j.inject).length ? " (" + Object.keys(j.inject).join(", ") + ")" : ""}; polyfills ${j.polyfill.length}`);
      if (date === DATE && !flags) { say("  the npm packages it aliases at the build's date", Object.entries(j.npm).map(([k, v]) => `${k} → ${v}`).join("; ")); keep("preset-parts-at-the-build-date", JSON.stringify(j, null, 1) + "\n"); }
      if (date === "2025-06-01") keep("preset-parts-at-2025-06-01", JSON.stringify(j, null, 1) + "\n");
    }
    head("Each part through Bun.build: one read through each, in workerd " + OLD);
    for (const [label, name, b, run] of [
      ["an old date (2025-06-01 + nodejs_compat), the preset, require() Cloudflare's way", "parts-old-preset-import", { preset: true, date: "2025-06-01", flags: ["nodejs_compat"], require: "import", url: "off", fixes: [] }, { date: "2025-06-01", flags: ["nodejs_compat"] }],
      ["the same, require() of a native built-in by the platform's rule", "parts-old-preset-bridge", { preset: true, date: "2025-06-01", flags: ["nodejs_compat"], require: "bridge", url: "off", fixes: [] }, { date: "2025-06-01", flags: ["nodejs_compat"] }],
      ["the same date, the platform's rule alone", "parts-old-platform", { preset: false, require: "bridge", url: "off", fixes: [] }, { date: "2025-06-01", flags: ["nodejs_compat"] }],
      [`the build's date (${DATE}), the preset, require() Cloudflare's way`, "parts-now-preset-import", { preset: true, require: "import", url: "off", fixes: [] }, {}],
      [`the build's date (${DATE}), the preset, require() by the platform's rule`, "parts-now-preset-bridge", { preset: true, require: "bridge", url: "off", fixes: [] }, {}],
      [`the build's date (${DATE}), the platform's rule alone`, "parts-now-platform", { preset: false, require: "bridge", url: "off", fixes: [] }, {}],
    ] as [string, string, Build, { date?: string; flags?: string[] }][]) {
      const bt = await build(parts, name, b); console.log("\n" + label);
      if (!bt.ok) { say("  build FAILED", bt.error); continue; }
      say("  built", `${kb(bt.bytes)}${bt.preset ? `; the preset gave ${JSON.stringify(bt.preset)}` : ""}`);
      const a = await ask(bt.file, "/", run); keep(name, a.status === 200 ? a.body : `status ${a.status}\n${a.err}`);
      console.log(a.status === 200 ? a.body.trimEnd().split("\n").map((l) => "  | " + l).join("\n") : "  did not load: " + firstError(a));
    }
  }

  if (want("names")) {
    head("Which names are built-ins: an app that asks for the npm packages `ws` and `undici`");
    say("its packages", ["ws", "undici"].map((n) => `${n} ${pkg(WORK + "/apps/names", n)}`).join(", "));
    for (const [label, key, b] of [["the platform's rule alone (Bun's list of built-ins)", "platform", PLATFORM], ["the preset, then the platform's rule and fixes (the preset's list)", "preset", PRESET]] as [string, string, Build][]) {
      const bt = await build(WORK + "/apps/names", "names-" + key, b); console.log("\n" + label);
      if (!bt.ok) { say("  build FAILED", bt.error); continue; }
      say("  bundle", `${kb(bt.bytes)}; ws → ${bt.decided["ws (import)"] ?? "the package, resolved by Bun"}; undici → ${bt.decided["undici (import)"] ?? "the package, resolved by Bun"}`);
      const d = await ask(bt.file, "/__declaration");
      say("  loads and declares", d.status === 200 ? `yes: ${JSON.parse(d.body).description}` : `NO: ${firstError(d)}`);
    }
  }

  if (want("apps")) {
    for (const app of ["huge", "large"]) {
      head(`App "${app}": the platform's rule alone, and starting from the preset`);
      const ways: [string, string, Build][] = [["the platform's rule alone", "platform", PLATFORM], ["the preset, then the platform's rule and fixes", "preset", PRESET], ["the preset, require() Cloudflare's way, the platform's fixes", "preset-import", { ...PRESET, require: "import" }], ["the preset alone, no fix of the platform's", "preset-bare", { preset: true, require: "import", url: "off", fixes: [] }], ["the platform's rule, no fix (what the fixes cost)", "platform-bare", { preset: false, require: "bridge", url: "off", fixes: [] }]];
      // the timed runs go round the ways, one of each per round, so that what else the machine was doing falls on all alike
      const got: Record<string, Built> = {}, asked: Record<string, Asked[]> = {};
      for (let i = 0; i < REPS; i++) for (const [, key, b] of ways) {
        const one = await build(`${WORK}/apps/${app}`, `${app}-${key}`, b); const all = got[key];
        got[key] = all ? { ...one, wall: [...all.wall, ...one.wall], inner: [...all.inner, ...one.inner], peak: Math.max(all.peak, one.peak) } : one;
      }
      for (let i = 0; i < REPS; i++) for (const [, key] of ways) if (got[key]!.ok) (asked[key] ??= []).push(await ask(got[key]!.file, "/__declaration"));
      for (const [label, key] of ways) {
        const bt = got[key]!; console.log("\n" + label);
        if (!bt.ok) { say("  build FAILED", bt.error); continue; }
        say("  bundle", `${bt.bytes} bytes (${mb(bt.bytes)}), sha256 ${bt.sha}`);
        say("  the bundling stage, start to end", `${spread(bt.wall)}, peak ${mb(bt.peak)}`);
        say("  Bun.build alone", spread(bt.inner));
        const n = (re: RegExp) => Object.values(bt.decided).filter((v) => re.test(v)).length;
        say("  imports the stage decided itself", `${Object.keys(bt.decided).length}: left to the runtime ${n(/^external/)}, require() bridged ${n(/^bridge/)}, require() turned into an import ${n(/^import /)}, sent to a file of the preset's ${n(/^alias|^import-all/)}; left out ${bt.leftOut.length ? bt.leftOut.join(", ") : "none"}`);
        const ds = asked[key]!, d = ds[0]!; let declared = "";
        if (d.status === 200) { const j = JSON.parse(d.body); declared = `"${j.name}", ${j.tools.length} tools, ${j.accounts.length} accounts, listeners [${j.listeners}]`; }
        say("  loads and declares", d.status === 200 ? `yes: ${declared}; ${spread(ds.map((x) => x.ms))} from start to answer, peak ${mb(Math.max(...ds.map((x) => x.peak)))}` : `NO: ${firstError(d)}`);
        keep(`${app}-${key}.decided`, Object.entries(bt.decided).map(([k, v]) => `${k} → ${v}`).join("\n") + "\n");
      }
      const a = got.platform!, p = got.preset!;
      console.log("\nwhat resolves differently, the platform's rule against the preset with the platform's rule and fixes");
      // the two rules spell a built-in differently ("node:fs" and "fs"), which is the same module to the runtime
      const plain = (v?: string) => v?.replace(/ \(no alias\)$/, "").replace("node:", "");
      const keys = [...new Set([...Object.keys(a.decided), ...Object.keys(p.decided)])].sort();
      const moved = keys.filter((k) => a.decided[k] && p.decided[k] && plain(a.decided[k]) !== plain(p.decided[k])), gone = keys.filter((k) => a.decided[k] && !p.decided[k]), added = keys.filter((k) => !a.decided[k] && p.decided[k]);
      say("  imports both rules decide, to different modules", moved.length ? moved.map((k) => `${k}: ${a.decided[k]} against ${p.decided[k]}`).join("; ") : "none");
      say("  imports only the preset decides (Bun resolves them otherwise)", added.length ? added.map((k) => `${k} → ${p.decided[k]}`).join("; ") : "none");
      say("  built-in imports no longer in the bundle with the preset", gone.length ? `${gone.length}: ${gone.join(", ")}` : "none");
      const sa = await build(`${WORK}/apps/${app}`, `${app}-platform-sources`, { ...PLATFORM, sources: true }), sp = await build(`${WORK}/apps/${app}`, `${app}-preset-sources`, { ...PRESET, sources: true });
      const short = (f: string) => f.replace(/^.*node_modules\//, "");
      // the modules the stage writes itself (the bridges) are left out of the comparison: they are named by the import's spelling
      const real = (l?: string[]) => (l ?? []).filter((f) => !/^[\w-]+:/.test(f));
      const onlyA = real(sa.sources).filter((f) => !real(sp.sources).includes(f)).map(short), onlyP = real(sp.sources).filter((f) => !real(sa.sources).includes(f)).map(short);
      const packages = (l: string[]) => [...new Set(l.map((f) => f.split("/").slice(0, f.startsWith("@") ? 2 : 1).join("/")))].join(", ");
      say("  files of packages in the bundle", `${real(sa.sources).length} and ${real(sp.sources).length}; only with the platform's rule: ${onlyA.length ? `${onlyA.length} files of ${packages(onlyA)}` : "none"}; only with the preset: ${onlyP.length ? onlyP.join(", ") : "none"}`);
      say("  the two bundles", a.sha === p.sha ? "the same bytes" : `differ: ${a.bytes} and ${p.bytes} bytes (${p.bytes - a.bytes >= 0 ? "+" : ""}${p.bytes - a.bytes})`);
    }
  }

  if (want("gaps")) {
    head(`The five gaps, each with its fix removed, in workerd ${OLD} at ${DATE}`);
    const without = (f: string) => FIXES.filter((x) => x !== f);
    for (const [label, name, b] of [
      ["nothing at all: no preset, no rule, no fix", "gaps-nothing", { preset: false, require: "off", url: "off", fixes: [] }],
      ["the platform's rule and fixes, no preset", "gaps-platform", PLATFORM],
      ["the same, the fixes as a module of their own beside the bundle", "gaps-platform-apart", { ...PLATFORM, apart: true }],
      ["the preset alone, Cloudflare's plugin carried over line for line", "gaps-preset-bare-as-is", { preset: true, require: "import", importPath: "same", url: "off", fixes: [], unknown: false }],
      ["the preset alone, its require() module given a name of its own (see the write-up)", "gaps-preset-bare", { preset: true, require: "import", url: "off", fixes: [], unknown: false }],
      ["the same, with a require() of a built-in the runtime lacks somewhere in the bundle", "gaps-preset-bare-unknown", { preset: true, require: "import", url: "off", fixes: [] }],
      ["the preset with every fix of the platform's", "gaps-preset-all", PRESET],
      ["the preset, the fix for gap 1 (the module's address) removed", "gaps-preset-minus-1", { ...PRESET, url: "off" }],
      ["the preset, the fix for gap 2 (key pairs) removed", "gaps-preset-minus-2", { ...PRESET, fixes: without("generate-key-pair") }],
      ["the preset, the fix for gap 3 (WebSocket headers) removed", "gaps-preset-minus-3", { ...PRESET, fixes: without("websocket-headers") }],
      ["the preset, the fix for gap 4 (buffer writes) removed", "gaps-preset-minus-4", { ...PRESET, fixes: without("buffer-write") }],
      ["the preset, the rule for gap 5 removed: require() Cloudflare's way", "gaps-preset-minus-5-import", { ...PRESET, require: "import", unknown: false }],
      ["the preset, the rule for gap 5 removed: require() left alone", "gaps-preset-minus-5-off", { ...PRESET, require: "off" }],
    ] as [string, string, Build][]) {
      const bt = await build(calls, name, b); console.log("\n" + label);
      if (!bt.ok) { say("  build FAILED", bt.error); continue; }
      const a = await ask(bt.file, "/gaps", { local: true, beside: ["fixes.js"] }); keep(name, a.status === 200 ? a.body : `status ${a.status}\n${a.err}`);
      console.log(a.status === 200 ? a.body.trimEnd().split("\n").map((l) => "  | " + l).join("\n") : "  did not load: " + firstError(a));
    }
  }

  if (want("cost")) {
    head("What the fixes cost when a bundle loads: start of workerd to the declaration");
    const ways: [string, string, Build][] = [
      ["no fix, no rule for the module's address", "none", { preset: false, require: "bridge", url: "off", fixes: [] }],
      ["the module's address alone", "url", { preset: false, require: "bridge", url: "probe", fixes: [] }],
      ...FIXES.map((f) => [`the fix "${f}" alone`, f, { preset: false, require: "bridge", url: "off", fixes: [f] }] as [string, string, Build]),
      ["all of them", "all", PLATFORM], ["all of them, starting from the preset", "all-preset", PRESET],
      ["all of them, as a module of their own beside the bundle", "all-apart", { ...PLATFORM, apart: true }],
      ...([["an error of the bundle's own, thrown and caught", "throw-own"], ["an error the engine makes, caught", "throw-engine"], ["an error the runtime's node:buffer makes, caught (the buffer fix's probe alone)", "throw-runtime"], ["node:buffer imported, nothing thrown", "import-buffer"], ["the buffer fix's replacement alone, nothing thrown", "replace-only"]] as const).map(([label, f]) => [`in place of a fix: ${label}`, f, { preset: false, require: "bridge", url: "off", fixes: [`${WORK}/probes/cost/${f}.ts`] }] as [string, string, Build]),
    ];
    for (const [what, src, workerds] of [["the smallest app there is", WORK + "/probes/small", [OLD, NEW]], ["the huge app", WORK + "/apps/huge", [OLD]]] as [string, string, string[]][]) {
      const built: Record<string, Built> = {}; for (const [, key, b] of ways) built[key] = await build(src, `cost-${src.split("/").pop()}-${key}`, b);
      for (const w of workerds) {
        // round after round, one run of each way, so that the machine's other work falls on all alike
        const times: Record<string, number[]> = {};
        for (let i = 0; i < REPS + 4; i++) for (const [, key] of ways) { const a = await ask(built[key]!.file, "/__declaration", { workerd: w, beside: ["fixes.js"] }); if (a.status === 200) (times[key] ??= []).push(a.ms); else if (i === 0) say(`  ${key} FAILED`, firstError(a)); }
        console.log(`\n${what}, workerd ${w}`);
        for (const [label, key] of ways) say("  " + label, times[key] ? `${built[key]!.bytes} bytes; ${spread(times[key]!)}` : "does not load");
      }
    }
  }

  if (want("callers")) {
    head("The same calls with and without the fixes: builds, and the workerd runs (Node's are a later step)");
    const jobs: { name: string; argv: string[] }[] = [{ name: "node.cjs-reference", argv: ["cjs", calls] }];
    for (const [label, name, b] of [
      ["without any fix", "callers-none", { preset: false, require: "off", url: "off", fixes: [] }],
      ["with the fixes as first measured (one file, the constructor replaced for every caller)", "callers-old", { preset: false, require: "bridge-old", url: "define", fixes: ["old"] }],
      ["with the fixes rewritten, each behind its probe", "callers-new", PLATFORM],
    ] as [string, string, Build][]) {
      const bt = await build(calls, name, b);
      if (!bt.ok) { say(label, "build FAILED: " + bt.error); continue; }
      say(label, `${kb(bt.bytes)}`);
      for (const w of [OLD, NEW]) for (const path of ["calls", "opener"]) {
        const a = await ask(bt.file, "/" + path, { local: true, workerd: w, wait: 120_000 }); keep(`workerd-${w}.${name}.${path}`, a.status === 200 ? a.body : `status ${a.status}\n${a.err}`);
        if (a.status !== 200) say(`  workerd ${w} /${path}`, "FAILED: " + firstError(a));
      }
      for (const path of ["calls", "opener"]) jobs.push({ name: `node.${name}.${path}`, argv: ["one", bt.file, "/" + path] });
    }
    writeFileSync(WORK + "/node-jobs.json", JSON.stringify(jobs));
    say("left for Node", `${jobs.length} runs`);
  } else if (!existsSync(WORK + "/node-jobs.json")) writeFileSync(WORK + "/node-jobs.json", "[]");

  if (want("dates")) {
    head("A second date and a second workerd: the bundles built for " + DATE + ", run elsewhere");
    const probe = await build(calls, "dates-calls", PLATFORM);
    const apps: [string, Built][] = [];
    for (const app of ["huge", "large"]) for (const [key, b] of [["platform", PLATFORM], ["preset", PRESET]] as const) apps.push([`${app}, ${key}`, await build(`${WORK}/apps/${app}`, `dates-${app}-${key}`, b)]);
    const base = { gaps: (await ask(probe.file, "/gaps", { local: true })).body, calls: (await ask(probe.file, "/calls", { local: true, wait: 120_000 })).body };
    const differing = (a: string, b: string) => { const x = a.split("\n"), y = b.split("\n"); return x.filter((l, i) => l !== y[i]).length + Math.max(0, y.length - x.length); };
    for (const [w, date, flags] of [[OLD, DATE, []], [OLD, DATE, ["nodejs_compat"]], [NEW, DATE, []], [NEW, "2026-12-14", []], [OLD, "2026-12-14", []], [OLD, "2026-08-04", []], [OLD, "2026-08-03", []], [OLD, "2026-08-03", ["nodejs_compat"]], [OLD, "2026-03-16", ["nodejs_compat"]], [OLD, "2025-06-01", ["nodejs_compat"]], [NEW, "2025-06-01", ["nodejs_compat"]], [OLD, "2024-09-23", ["nodejs_compat"]]] as [string, string, string[]][]) {
      const o = { workerd: w, date, flags, local: true, wait: 120_000 }; console.log(`\nworkerd ${w}, date ${date}${flags.length ? ", flag " + flags.join(" ") : ", no flag"}`);
      const g = await ask(probe.file, "/gaps", o), c = await ask(probe.file, "/calls", o);
      const tag = `dates.${w}.${date}${flags.length ? "+" + flags.join("+") : ""}`;
      keep(tag + ".gaps", g.status === 200 ? g.body : `status ${g.status}\n${g.err}`); keep(tag + ".calls", c.status === 200 ? c.body : `status ${c.status}\n${c.err}`);
      if (g.status !== 200) say("  the probe of calls", "does not load: " + firstError(g));
      else {
        say("  the five gaps, fixes on", `${g.body.trimEnd().split("\n").filter((l) => l.startsWith("gap") && !/THREW|undefined|error/.test(l)).length} of 5 answer as Node does`);
        say("  the callers' calls", c.status === 200 ? `${differing(base.calls, c.body)} of ${base.calls.trimEnd().split("\n").length} lines differ from the first row` : "FAILED: " + firstError(c));
        say("  which fixes acted", (c.body.split("\n").find((l) => l.startsWith("which fixes acted")) ?? "").split(" => ")[1] ?? "?");
        if (c.status === 200 && differing(base.calls, c.body)) { const x = base.calls.split("\n"), y = c.body.split("\n"); for (const [i, l] of y.entries()) if (l !== x[i] && l) console.log(`  | ${l.slice(0, 170)}   (first row: ${(x[i] ?? "").split(" => ").slice(1).join(" => ").slice(0, 90)})`); }
      }
      for (const [label, bt] of apps) { const d = await ask(bt.file, "/__declaration", { ...o, local: false }); say(`  ${label}`, d.status === 200 ? `loads and declares "${JSON.parse(d.body).name}"` : "does not load: " + firstError(d)); }
      // what the preset is for: the same sources built for this date
      if (date < "2026-03-17" && w === OLD) for (const app of ["huge", "large"]) {
        const bt = await build(`${WORK}/apps/${app}`, `dates-${app}-preset-for-${date}`, { ...PRESET, date, flags });
        const d = bt.ok ? await ask(bt.file, "/__declaration", { ...o, local: false }) : null;
        say(`  ${app}, built for this date with the preset`, !bt.ok ? "build FAILED: " + bt.error : d!.status === 200 ? `loads and declares "${JSON.parse(d!.body).name}" (${mb(bt.bytes)}; the preset sent ${Object.values(bt.decided).filter((v) => /^alias|^import /.test(v)).length} imports to files of its own)` : "does not load: " + firstError(d!));
      }
    }
    console.log("\ndates a binary refuses");
    writeFileSync("/tmp/hello.js", `export default { fetch() { return new Response("ok"); } };`);
    const day = (d: Date, plus: number) => new Date(d.getTime() + plus * 864e5).toISOString().slice(0, 10);
    for (const [w, own] of [[OLD, "2026-12-09"], [NEW, "2026-12-14"]] as const) for (const [what, date] of [["today here", day(new Date(), 0)], ["tomorrow here", day(new Date(), 1)], ["its own date and 14 days", day(new Date(own), 14)], ["its own date and 15 days", day(new Date(own), 15)]] as const) {
      const a = await ask("/tmp/hello.js", "/", { workerd: w, date, wait: 5000 });
      say(`  workerd ${w}, ${what} (${date})`, a.status === 200 ? "accepted" : "refused: " + a.err.trim().split("\n").map((l) => l.replace(/^service app: /, "")).slice(0, 2).join(" | ").slice(0, 300));
    }
  }

  if (want("call")) {
    head("One real call: googleapis against the stand-in");
    for (const [label, name, b] of [["the platform's rule alone", "call-platform", PLATFORM], ["the platform's rule with one alias of its own, node-fetch to the runtime's fetch", "call-platform-alias", { ...PLATFORM, own: ["node-fetch"] }], ["the preset, then the platform's rule and fixes", "call-preset", PRESET], ["the preset alone, as Cloudflare's plugin applies it", "call-preset-bare", { preset: true, require: "import", url: "off", fixes: [] }]] as [string, string, Build][]) {
      const bt = await build(call, name, b);
      if (!bt.ok) { say(label, "build FAILED: " + bt.error); continue; }
      const fetches = Object.entries(bt.decided).filter(([k]) => /fetch|http/.test(k)).map(([k, v]) => `${k} → ${v}`).join("; ");
      for (const w of [OLD, NEW]) {
        const times: number[] = []; let a!: Asked;
        for (let i = 0; i < 5; i++) { a = await ask(bt.file, "/", { workerd: w, standin: "127.0.0.1:8787", wait: 120_000 }); times.push(a.ms); }
        console.log(`\n${label}, workerd ${w} (${kb(bt.bytes)}; start to answer ${spread(times)})`); keep(`${name}.${w}`, a.status === 200 ? a.body : `status ${a.status}\n${a.err}`);
        console.log(a.status === 200 ? a.body.trimEnd().split("\n").map((l) => "  | " + l).join("\n") : "  did not answer: " + firstError(a));
      }
      say("  how its HTTP modules were decided", fetches || "none decided by the stage");
    }
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------------------------
if (process.argv[2] === "report") {
  const read = (n: string) => { try { return readFileSync(`${RESULTS}/${n}.txt`, "utf8"); } catch { return ""; } };
  const ACTED = "which fixes acted";
  const table = (text: string) => new Map(text.trimEnd().split("\n").filter((l) => l.includes(" => ")).map((l) => { const i = l.indexOf(" => "); return [l.slice(0, i), l.slice(i + 4)] as [string, string]; }));
  if (!read("node.callers-none.calls")) process.exit(0);
  head(`The same calls with and without the fixes, in workerd and in Node ${read("node.version").trim()}`);
  const cjs = table(read("node.cjs-reference"));
  const col = (who: string, build: string) => table(read(`${who}.callers-${build}.calls`));
  const node = { none: col("node", "none"), old: col("node", "old"), fresh: col("node", "new") };
  // for a require() the reference is Node loading the CommonJS file itself: an ES module bundle has no require() in
  // Node either, so there the unfixed bundle says nothing about Node
  const reference = new Map([...node.none].map(([k, v]) => [k, cjs.get(k) ?? v])); reference.delete(ACTED);
  const names = [...reference.keys()];
  say("calls compared", `${names.length}; kept whole in results/, one file per runtime and build`);
  for (const w of [OLD, NEW]) {
    const wd = { none: col("workerd-" + w, "none"), old: col("workerd-" + w, "old"), fresh: col("workerd-" + w, "new") };
    console.log(`\nworkerd ${w}`);
    const gap = names.filter((k) => wd.none.get(k) !== reference.get(k));
    say("  calls it answers differently from Node, no fix", String(gap.length));
    for (const [label, c] of [["the fixes as first measured", wd.old], ["the fixes behind probes", wd.fresh]] as const) {
      const closed = gap.filter((k) => c.get(k) === reference.get(k)), still = gap.filter((k) => c.get(k) !== reference.get(k));
      const harmed = names.filter((k) => wd.none.get(k) === reference.get(k) && c.get(k) !== reference.get(k));
      say(`  ${label}`, `${closed.length} of the ${gap.length} now answer as Node does, ${still.length} still differ; calls that were right and no longer are: ${harmed.length}`);
      const cut = (v?: string) => (v ?? "(no answer)").slice(0, 110);
      for (const k of still) console.log(c.get(k) === wd.none.get(k) ? `  | left as it was: ${k} | Node: ${cut(reference.get(k))} | workerd: ${cut(c.get(k))}` : `  | changed, and still not Node's answer: ${k}\n  |     Node: ${reference.get(k)}\n  |     workerd, no fix: ${wd.none.get(k)}\n  |     workerd, fixed: ${c.get(k)}`);
      for (const k of harmed) console.log(`  | HARMED: ${k}\n  |     before and in Node: ${wd.none.get(k)}\n  |     after: ${c.get(k)}`);
      say(`    what its probes found`, c.get(ACTED) ?? "?");
    }
  }
  console.log(`\nNode ${read("node.version").trim()}`);
  for (const [label, c] of [["the fixes as first measured", node.old], ["the fixes behind probes", node.fresh]] as const) {
    // the require() lines are left out here: in Node the unfixed bundle has no require() at all
    const changed = names.filter((k) => c.get(k) !== node.none.get(k) && !k.startsWith("require:"));
    say(`  ${label}: calls whose answer changed`, `${changed.length} of ${names.filter((k) => !k.startsWith("require:")).length}`);
    for (const k of changed) console.log(`  | CHANGED: ${k}\n  |     without: ${node.none.get(k)}\n  |     with: ${c.get(k)}`);
    say(`    what its probes found`, c.get(ACTED) ?? "?");
  }
  head("The opener, and the constructor written on it");
  for (const [who, label] of [[`workerd-${OLD}`, `workerd ${OLD}`], [`workerd-${NEW}`, `workerd ${NEW}`], ["node", "Node, where `fetch` opens no WebSocket"]] as const) {
    console.log("\n" + label); console.log(read(`${who}.callers-new.opener`).trimEnd().split("\n").filter((l) => !l.startsWith(ACTED)).map((l) => "  | " + l).join("\n"));
  }
  process.exit(0);
}
