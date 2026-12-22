// Builds each probe each way, asks it in workerd and sets the answers beside Node's, in the product's image.
// Phases, each its own container (see run.sh): "measure", then Node, then "report"; "load" times the start of a bundle.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { gzipSync } from "node:zlib";
import { ask, WORKERDS, type Asked } from "../build-preset/workerd.ts";
const WORK = "/work", RESULTS = WORK + "/results", OLD = "1.20261209.1", NEW = "1.20261214.1";
WORKERDS[OLD] = WORK + "/deps/workerd"; WORKERDS[NEW] = WORK + "/deps/workerd-newest";
const REPS = Number(process.env.REPS ?? 11);
const head = (s: string) => console.log("\n## " + s);
const keep = (name: string, text: string) => writeFileSync(`${RESULTS}/${name}.txt`, text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\ufffd]+/g, "·")); // an answer left squeezed is not text
const firstError = (a: Asked) => (a.err.split("\n").find((l) => /rror|refus|No such/.test(l)) ?? a.err.split("\n")[0] ?? "").trim().slice(0, 260);
type Build = { runtime?: string; aliases?: string; without?: string[]; typeError?: boolean; target?: string; minify?: boolean; fuller?: boolean };
type Built = { ok: boolean; logs: string[]; bytes: number; ms: number; runtimeBytes: number; runtimeMs: number; importAt: string; leftOut: string[]; report: string[]; file: string };
async function build(src: string, name: string, b: Build = {}): Promise<Built> {
  const out = `${WORK}/out/${name}`; rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const p = Bun.spawn([process.execPath, "/m/build-runtime-part/stage.ts", src, out], { cwd: out, env: { PATH: "/usr/bin:/bin", HOME: "/tmp", TMPDIR: "/tmp", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", PRESET_HOME: WORK + "/deps/preset", BUILD: JSON.stringify(b) }, stdout: "pipe", stderr: "pipe" });
  const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  try { const r = JSON.parse(o.trim().split("\n").pop()!); if (!r.ok) console.log(`build ${name} FAILED ${r.logs.join(" | ")}`); return { ...r, file: out + "/server.js" }; } catch { console.log(`build ${name} FAILED ${(e + o).slice(0, 600)}`); return { ok: false } as Built; }
}
async function pool<T>(n: number, jobs: (() => Promise<T>)[]) { const out: T[] = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) { const k = i++; out[k] = await jobs[k]!(); } })); return out; }
const P = (n: string) => `${WORK}/probes/${n}`, L = (n: string) => `${WORK}/apps/libs/${n}`, H = (n: string) => `${WORK}/apps/huge/${n}`;
const BESIDE = ["agenteschat-runtime.js"], NOCOOKIE = ["set-cookie"], RAWFIX = ["raw-headers", "set-cookie"];

if (process.argv[2] === "measure") {
  mkdirSync(RESULTS, { recursive: true }); for (const f of readdirSync(RESULTS)) rmSync(`${RESULTS}/${f}`);
  rmSync(WORK + "/node_modules", { recursive: true, force: true }); cpSync("/m/build-runtime-part/platform/@agenteschat", WORK + "/node_modules/@agenteschat", { recursive: true });
  rmSync(WORK + "/probes", { recursive: true, force: true }); cpSync("/m/build-runtime-part/probes", WORK + "/probes", { recursive: true });
  for (const p of ["calls", "small"]) cpSync(`/m/build-preset/probes/${p}`, P(p), { recursive: true });
  for (const p of ["probe-fetch", "probe-refused", "probe-url", "probe-more"]) { rmSync(L(p), { recursive: true, force: true }); cpSync(`/m/build-runtime-part/apps/libs/${p}`, L(p), { recursive: true }); }
  rmSync(H("probe-refused"), { recursive: true, force: true }); cpSync("/m/build-runtime-part/apps/huge/probe-refused", H("probe-refused"), { recursive: true });
  rmSync(H("probe-call"), { recursive: true, force: true }); cpSync("/m/build-preset/probes/call", H("probe-call"), { recursive: true });
  rmSync(H("probe-pipe"), { recursive: true, force: true }); cpSync("/m/build-runtime-part/apps/huge/probe-pipe", H("probe-pipe"), { recursive: true });
  cpSync("/m/build-preset/apps/huge/index.ts", H("index.ts"));
  // the program that copies bytes between the app's socket and the server, as the supervisor will
  // two ways: one passes the end on once everything is written, one drops the other side at once, with what waits
  for (const kind of ["ends", "drops"]) net.createServer((app) => { const s = net.connect(8789, "127.0.0.1"); app.pipe(s).pipe(app); for (const [x, y] of [[app, s], [s, app]] as const) { x.on("error", () => y.destroy()); x.on("close", () => (kind === "ends" ? y.end() : y.destroy())); } }).listen(`/tmp/copier-${kind}.sock`);

  const pkg = (n: string) => JSON.parse(readFileSync(`${L("node_modules")}/${n}/package.json`, "utf8")).version as string;
  head("Where this ran"); console.log(`kernel ${(await new Response(Bun.spawn(["uname", "-r"], { stdout: "pipe" }).stdout).text()).trim()}, ${process.arch}, ${navigator.hardwareConcurrency} CPUs, Bun ${Bun.version}, workerd ${OLD} and ${NEW}`);
  console.log(["node-fetch", "nf2", "node-fetch-native", "cross-fetch", "isomorphic-fetch", "inherits", "form-data", "whatwg-url", "whatwg-url-14", "whatwg-url-5", "axios", "ky", "ofetch", "p-retry", "is-network-error", "openai", "got", "ws", "undici", "chokidar"].map((n) => `${n} ${pkg(n)}`).join(", "));
  // name of the build → what is built and how
  const plans: Record<string, [string, Build]> = {
    "part": [P("part"), {}], "part-inside": [P("part"), { runtime: "inside" }], "part-twice": [P("part"), { runtime: "twice" }], "part-none": [P("part"), { runtime: "none" }], "part-minified": [P("part"), { minify: true }], "part-typeerror": [P("part"), { typeError: true }],
    "calls": [P("calls"), {}], "calls-none": [P("calls"), { runtime: "none" }],
    "http": [P("http"), { without: NOCOOKIE }], "http-cookie": [P("http"), {}], "http-none": [P("http"), { runtime: "none" }],
    "socket": [P("socket"), {}],
    "fetch-alias": [L("probe-fetch"), {}], "fetch-fuller": [L("probe-fetch"), { fuller: true }], "fetch-preset": [L("probe-fetch"), { aliases: "preset" }], "fetch-real": [L("probe-fetch"), { aliases: "off", without: RAWFIX }], "fetch-real-fixed": [L("probe-fetch"), { aliases: "off", without: NOCOOKIE }], "fetch-node": [L("probe-fetch"), { target: "node" }],
    "url": [L("probe-url"), {}], "url-node": [L("probe-url"), { target: "node" }],
    "refused": [L("probe-refused"), {}], "refused-typeerror": [L("probe-refused"), { typeError: true }],
    "more": [L("probe-more"), {}], "more-node": [L("probe-more"), { target: "node" }],
    "google-alias": [H("probe-call"), {}], "google-real": [H("probe-call"), { aliases: "off", without: RAWFIX }], "google-real-fixed": [H("probe-call"), { aliases: "off", without: NOCOOKIE }], "google-fuller": [H("probe-call"), { fuller: true }],
    "pipe-alias": [H("probe-pipe"), {}], "pipe-fuller": [H("probe-pipe"), { fuller: true }], "pipe-real-fixed": [H("probe-pipe"), { aliases: "off", without: NOCOOKIE }],
    "google-refused": [H("probe-refused"), {}],
  };
  const t0 = performance.now(); const names = Object.keys(plans); const built: Record<string, Built> = {};
  await pool(4, names.map((n) => async () => { built[n] = await build(plans[n]![0], n, plans[n]![1]); }));
  console.log(`${names.length} builds in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  head("The module beside the bundle");
  for (const n of ["part", "part-minified"]) { const f = readFileSync(`${WORK}/out/${n}/agenteschat-runtime.js`); console.log(`${n}: runtime part ${f.length} bytes, ${gzipSync(f).length} gzipped, built in ${built[n]!.runtimeMs} ms; the bundle ${built[n]!.bytes} bytes, it asks for the module at character ${built[n]!.importAt}`); }
  console.log(`the googleapis app asks for the module at character ${built["google-alias"]!.importAt}`);
  head("The build report's lines"); for (const n of ["google-alias", "fetch-alias"]) console.log(`${n}\n${built[n]!.report.map((l) => "  " + l).join("\n")}\n  left out: ${built[n]!.leftOut.join(", ") || "none"}`);

  const runs: [string, string, string, string, object][] = []; // build, path, name of the result, workerd, how
  for (const [w, tag] of [[OLD, "old"], [NEW, "new"]] as const) {
    const direct = { workerd: w, local: true, beside: BESIDE };
    for (const n of ["part", "part-inside", "part-twice", "part-none", "part-minified", "part-typeerror"]) runs.push([n, "/", `${n}.${tag}`, w, direct]);
    for (const n of ["calls", "calls-none"]) for (const p of ["calls", "gaps", "opener"]) runs.push([n, "/" + p, `${n}.${p}.${tag}`, w, direct]);
    for (const n of ["http", "http-cookie", "http-none"]) runs.push([n, "/", `${n}.${tag}`, w, direct]);
    for (const n of ["fetch-alias", "fetch-fuller", "fetch-preset", "fetch-real", "fetch-real-fixed"]) for (const p of ["v3", "v2", "others"]) runs.push([n, "/" + p, `${n}.${p}.${tag}`, w, direct]);
    for (const n of ["url", "refused", "refused-typeerror", "more"]) runs.push([n, "/", `${n}.${tag}`, w, direct]);
    for (const p of ["protocol", "broken"]) runs.push(["socket", "/" + p + "?direct", `socket-direct.${p}.${tag}`, w, direct]);
    for (const p of ["protocol", "ending", "send", "late", "cost?0", "cost?200"]) runs.push(["socket", "/" + p, `socket.${p}.${tag}`, w, { workerd: w, standin: "unix:/tmp/copier-ends.sock", beside: BESIDE }]);
    runs.push(["socket", "/ending", `socket.dropped.${tag}`, w, { workerd: w, standin: "unix:/tmp/copier-drops.sock", beside: BESIDE }]);
    for (const n of ["google-alias", "google-fuller", "google-real", "google-real-fixed", "pipe-alias", "pipe-fuller", "pipe-real-fixed"]) runs.push([n, "/", `${n}.${tag}`, w, { workerd: w, standin: "127.0.0.1:8787", beside: BESIDE }]);
    runs.push(["google-refused", "/", `google-refused.${tag}`, w, { workerd: w, standin: "127.0.0.1:8789", beside: BESIDE }]);
  }
  const only = process.env.ONLY ? new RegExp(process.env.ONLY) : /./;
  const go = (r: typeof runs[number]) => async () => { if (!built[r[0]]!.ok) return; const a = await ask(built[r[0]]!.file, r[1], { ...r[4], wait: 60_000 }); if (r[2].includes("cost")) a.body += `from start to answer => ${a.ms.toFixed(0)} ms\n`; keep(r[2], a.status === 200 ? a.body : `FAILED status ${a.status}\n${firstError(a)}\n${a.err.slice(0, 1500)}\n`); };
  const t1 = performance.now();
  // the runs that count what the stand-in saw go one at a time; the rest four at once
  const alone = /^(google|pipe|refused|socket.cost)/, pick = runs.filter((r) => only.test(r[2]));
  await pool(4, [async () => { for (const r of pick.filter((x) => alone.test(x[2]))) await go(r)(); }, ...pick.filter((x) => !alone.test(x[2])).map(go)]);
  console.log(`\n${pick.length} runs in workerd in ${((performance.now() - t1) / 1000).toFixed(1)} s`);
  // for Node: the packages as Node loads them, and the runtime part under Node, where it should change nothing
  const one = (name: string, b: string, path: string) => ({ name, argv: ["one", `${WORK}/out/${b}/server.js`, path] });
  writeFileSync(WORK + "/node-jobs.json", JSON.stringify([
    one("fetch-node.v3.node", "fetch-node", "/v3"), one("fetch-node.v2.node", "fetch-node", "/v2"), one("fetch-node.others.node", "fetch-node", "/others"), one("url-node.node", "url-node", "/"), one("more-node.node", "more-node", "/"),
    one("calls.calls.node", "calls", "/calls"), one("calls-none.calls.node", "calls-none", "/calls"), one("calls.gaps.node", "calls", "/gaps"), one("http.node", "http-cookie", "/"), one("http-none.node", "http-none", "/"), one("part.node", "part", "/"),
  ].filter((j) => only.test(j.name) || !process.env.ONLY)));
  process.exit(0);
}

if (process.argv[2] === "report") {
  const read = (n: string) => existsSync(`${RESULTS}/${n}.txt`) ? readFileSync(`${RESULTS}/${n}.txt`, "utf8").trimEnd() : "NOT RUN";
  const map = (n: string) => new Map(read(n).split("\n").map((l) => { const i = l.indexOf(" => "); return i < 0 ? [l, ""] as const : [l.slice(0, i), l.slice(i + 4)] as const; }).filter(([k]) => k !== "which fixes acted" && k !== "copies of the runtime part evaluated"));
  // against a reference: how many of `a` answer as `ref` does, and the lines that do not
  const against = (label: string, a: string, ref: string, show = false) => { const x = map(a), r = map(ref); const keys = [...r.keys()].filter((k) => k); const off = keys.filter((k) => x.get(k) !== r.get(k)); console.log(`${label}: ${keys.length - off.length} of ${keys.length} as the reference`); if (show) for (const k of off) console.log(`    ${k}\n        ${x.get(k) ?? "no answer"}\n        reference: ${r.get(k)}`); return off; };
  const moved = (label: string, without: string, with_: string, ref: string) => { const a = map(without), b = map(with_), r = map(ref); const keys = [...r.keys()]; const right = (m: Map<string, string>, k: string) => m.get(k) === r.get(k); const fixed = keys.filter((k) => !right(a, k) && right(b, k)), harmed = keys.filter((k) => right(a, k) && !right(b, k)), still = keys.filter((k) => !right(a, k) && !right(b, k)); console.log(`${label}: ${keys.length} calls; ${fixed.length} now as Node, ${harmed.length} right and no longer, ${still.length} still differ (${still.filter((k) => a.get(k) !== b.get(k)).length} of them answered another way than before)`); for (const k of harmed) console.log(`    HARMED ${k}: ${a.get(k)} → ${b.get(k)}`); return { still, b, r }; };
  head("The runtime part: one copy, and a refusal wherever a call is made from");
  for (const n of ["part.new", "part-twice.new", "part-none.new"]) console.log(`\n${n}\n${read(n).split("\n").map((l) => "  | " + l).join("\n")}`);
  for (const [a, b] of [["part.old", "part.new"], ["part-inside.new", "part.new"], ["part-minified.new", "part.new"], ["part-typeerror.new", "part.new"]] as const) against(`${a} against ${b}`, a, b, true);
  head("The earlier harness's calls, with and without the runtime part");
  for (const w of ["old", "new"]) moved(`workerd ${w}`, `calls-none.calls.${w}`, `calls.calls.${w}`, "calls-none.calls.node");
  against("Node, the runtime part against none", "calls.calls.node", "calls-none.calls.node", true);
  for (const n of ["calls.gaps.old", "calls.gaps.new", "calls-none.gaps.new", "calls.opener.new"]) console.log(`\n${n}\n${read(n).split("\n").map((l) => "  | " + l).join("\n")}`);
  head("node:http and rawHeaders");
  for (const w of ["old", "new"]) { moved(`workerd ${w}, with the fix for set-cookie as well`, `http-none.${w}`, `http-cookie.${w}`, "http-none.node"); const { still, b, r } = moved(`workerd ${w}, rawHeaders alone`, `http-none.${w}`, `http.${w}`, "http-none.node"); if (w === "new") for (const k of still) console.log(`    ${k}\n        ${b.get(k)}\n        Node: ${r.get(k)}`); }
  against("Node, the runtime part against none", "http.node", "http-none.node", true);
  head("node-fetch and its family, against the real packages in Node");
  for (const p of ["v3", "v2", "others"]) for (const w of ["old", "new"]) for (const n of ["fetch-alias", "fetch-fuller", "fetch-preset", "fetch-real", "fetch-real-fixed"]) against(`${n} ${p} ${w}`, `${n}.${p}.${w}`, `fetch-node.${p}.node`, w === "new" && n !== "fetch-preset");
  head("whatwg-url, against itself in Node"); for (const w of ["old", "new"]) against(`workerd ${w}`, `url.${w}`, "url-node.node", true);
  head("googleapis"); for (const n of ["google-alias", "google-fuller", "google-real", "google-real-fixed", "pipe-alias", "pipe-fuller", "pipe-real-fixed", "google-refused"]) { console.log(`\n${n}.new, the same on the older workerd: ${read(n + ".old") === read(n + ".new")}\n${read(n + ".new").split("\n").map((l) => "  | " + l).join("\n")}`); }
  head("A refused fetch under libraries: PlatformError extends Error, then TypeError"); for (const n of ["refused.new", "refused-typeerror.new"]) console.log(`\n${n}\n${read(n).split("\n").map((l) => "  | " + l).join("\n")}`);
  against("refused.old against refused.new", "refused.old", "refused.new", true);
  head("Packages with a way out of their own"); for (const n of ["more.new", "more.old", "more-node.node"]) console.log(`\n${n}\n${read(n).split("\n").map((l) => "  | " + l).join("\n")}`);
  head("The socket ctx.openSocket returns"); for (const p of ["protocol", "ending", "dropped", "send", "late", "cost?0", "cost?200"]) for (const w of ["old", "new"]) console.log(`\n${p}, workerd ${w}\n${read(`socket.${p}.${w}`).split("\n").map((l) => "  | " + l).join("\n")}`);
  for (const p of ["protocol", "broken"]) for (const w of ["old", "new"]) console.log(`\n${p}, straight to the service with no program between, workerd ${w}\n${read(`socket-direct.${p}.${w}`).split("\n").map((l) => "  | " + l).join("\n")}`);
  // every ending of the socket section, added up: an error heard after a close
  for (const kind of ["ending", "dropped"]) for (const w of ["old", "new"]) { const sum: Record<string, [after: number, all: number]> = {}; for (const [k, v] of map(`socket.${kind}.${w}`)) { const way = k.slice(k.indexOf(": ") + 2); const s = (sum[way] ??= [0, 0]); for (const m of v.matchAll(/(\d+)x ([^[]*)/g)) { s[1] += +m[1]!; if (/close .*> error/.test(m[2]!)) s[0] += +m[1]!; } } console.log(`\nerror after a close (${kind}), workerd ${w}: ${Object.entries(sum).map(([k, [a, n]]) => `${k} ${a} of ${n}`).join("; ")}`); }
}

if (process.argv[2] === "load") {
  // The computer may be busy, so the processor time of each start is taken as well as the time on the clock, and the
  // order of the ways turns from round to round.
  const { dlopen, ptr } = await import("bun:ffi"); const libc = dlopen("libc.so.6", { getrusage: { args: ["i32", "ptr"], returns: "i32" } });
  const usage = new BigInt64Array(18); const cpu = () => { libc.symbols.getrusage(-1, ptr(usage)); return Number(usage[0]! + usage[2]!) * 1000 + Number(usage[1]! + usage[3]!) / 1000; }; // of the children that have ended
  const reps = { small: Number(process.env.REPS ?? 21), huge: Number(process.env.REPS ?? 8) };
  head(`Start of workerd to the declaration: ${reps.small} starts of the small app each way, ${reps.huge} of the googleapis app`);
  const mid = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return `${s[s.length >> 1]!.toFixed(0)} (${s[0]!.toFixed(0)} to ${s.at(-1)!.toFixed(0)})`; };
  for (const [what, src, n] of [["the small app", P("small"), reps.small], ["the googleapis app", WORK + "/apps/huge", reps.huge]] as const) {
    const all: [string, Build][] = [["no runtime part", { runtime: "none" }], ["beside the bundle", {}], ["beside, minified", { minify: true }], ["inside the bundle", { runtime: "inside" }], ["beside, without the two fixes of node:http", { without: RAWFIX }], ["beside, with no fix at all", { without: ["buffer-write", "generate-key-pair", "websocket-headers", ...RAWFIX] }]];
    const ways = all.filter(([k]) => n === reps.small || !k.startsWith("beside,"));
    const b = await pool(3, ways.map(([k, x]) => () => build(src, `load-${what.replace(/\W/g, "")}-${k.replace(/\W/g, "")}`, x)));
    for (const w of [OLD, NEW]) {
      const ms: number[][] = ways.map(() => []), used: number[][] = ways.map(() => []), peak: number[] = ways.map(() => 0); let bad = "";
      await ask(b[0]!.file, "/__declaration", { workerd: w }); // the first start reads the program from the disk
      for (let i = 0; i < n; i++) for (let j = 0; j < ways.length; j++) { const k = (i + j) % ways.length, c = cpu(), a = await ask(b[k]!.file, "/__declaration", { workerd: w, beside: BESIDE }); if (a.status === 200) { ms[k]!.push(a.ms); used[k]!.push(cpu() - c); peak[k] = Math.max(peak[k]!, a.peak); } else bad = firstError(a); }
      console.log(`\n${what}, workerd ${w}${bad ? " FAILED " + bad : ""}`); ways.forEach(([k], i) => console.log(`  ${k.padEnd(42)} bundle ${b[i]!.bytes} bytes, module ${b[i]!.runtimeBytes || "none"}; processor ms ${mid(used[i]!)}; clock ms ${mid(ms[i]!)}; peak ${(peak[i]! / 2 ** 20).toFixed(0)} MB`));
    }
  }
}
