import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, statSync, mkdirSync, copyFileSync } from "node:fs";
import { getQuickJS } from "quickjs-emscripten";
import { kb, pss, mb, ms, med, out, sleep } from "./lib";
// the build, inside the container
const es = "/bench/node_modules/@esbuild/linux-x64/bin/esbuild";
const t: number[] = []; for (let i = 0; i < 5; i++) { const s = performance.now(); const r = spawnSync(es, ["/bench/app/app.ts", "--bundle", "--format=iife", "--global-name=App", "--minify", "--outfile=/tmp/esb.js"], { encoding: "utf8" }); t.push(performance.now() - s); if (r.status !== 0) out("esbuild failed", r.stderr.slice(0, 200)); }
out("esbuild (native binary) bundles the app in the container", ms(med(t)) + ", " + (statSync("/tmp/esb.js").size / 1024).toFixed(0) + " kB");
const tb: number[] = []; let bb = ""; for (let i = 0; i < 5; i++) { const s = performance.now(); const r = await Bun.build({ entrypoints: ["/bench/app/app.ts"], format: "iife", minify: true, target: "browser" }); tb.push(performance.now() - s); if (!r.success) out("Bun.build failed", String(r.logs[0]).slice(0, 200)); else bb = await r.outputs[0].text(); }
out("Bun's own bundler (Bun.build, in process) bundles it", ms(med(tb)) + ", " + (bb.length / 1024).toFixed(0) + " kB");
{ const Q = await getQuickJS(); const vm = Q.newContext(); const src = readFileSync("/tmp/esb.js", "utf8"); const r = vm.evalCode(src + ";JSON.stringify(App.handle({name:'ana',n:21}))"); out("esbuild's output loaded in QuickJS", r.error ? "ERROR " + JSON.stringify(vm.dump(r.error)).slice(0, 120) : String(vm.dump(r.value))); (r.error ?? r.value).dispose();
  const esm = await Bun.build({ entrypoints: ["/bench/app/app.ts"], format: "esm", minify: true, target: "browser" }); const code = await esm.outputs[0].text(); const r2 = vm.evalCode(code, "app.js", { type: "module" });
  if (r2.error) out("Bun.build's ESM output loaded in QuickJS as a module", "ERROR " + JSON.stringify(vm.dump(r2.error)).slice(0, 160)); else { const h = vm.getProp(r2.value, "handle"); const arg = vm.evalCode("({name:'ana',n:21})"); const res = vm.callFunction(h, vm.undefined, vm.unwrapResult(arg)); out("Bun.build's ESM output (86 kB) loaded in QuickJS as a module", res.error ? "call failed" : JSON.stringify(vm.dump(res.value))); }
  process.stdout.write(""); }
// one workerd process per app: what ten cost
const W = "/bench/node_modules/@cloudflare/workerd-linux-64/bin/workerd"; const cfg = readFileSync("/bench/workerd/config.capnp", "utf8");
const ps = []; const t0 = performance.now();
for (let i = 0; i < 10; i++) { const d = `/tmp/w${i}`; mkdirSync(d, { recursive: true }); for (const f of ["host.js", "app.js", "bundle.js", "egress.js"]) copyFileSync("/bench/workerd/" + f, d + "/" + f); writeFileSync(d + "/config.capnp", cfg.replace("127.0.0.1:8787", "127.0.0.1:" + (8800 + i))); const p = spawn(W, ["serve", "--experimental", d + "/config.capnp"], { stdio: ["ignore", "ignore", "inherit"] }); ps.push(p); }
const until = async (port: number) => { const end = Date.now() + 15000; for (;;) { try { if ((await fetch(`http://127.0.0.1:${port}/?id=a&mode=hello`)).ok) return; } catch {} if (Date.now() > end) throw new Error("workerd on " + port + " never answered"); await sleep(5); } };
for (let i = 0; i < 10; i++) await until(8800 + i);
out("ten workerd processes up and each answered from a loaded worker", ms(performance.now() - t0)); await sleep(800);
out("ten workerd processes: RSS each / PSS each", mb(ps.reduce((a, p) => a + kb(p.pid!), 0) / 10) + " / " + mb(ps.reduce((a, p) => a + pss(p.pid!), 0) / 10));
// a stalled one does not stall its neighbours, and can be killed and replaced
fetch("http://127.0.0.1:8800/?id=r&mode=forever").catch(() => {}); await sleep(300);
const s1 = performance.now(); const ok = await fetch("http://127.0.0.1:8801/?id=a&mode=hello").then((r) => r.text()); out("neighbour process answers while one spins forever", ms(performance.now() - s1) + " -> " + ok);
const s2 = performance.now(); ps[0].kill("SIGKILL"); const np = spawn(W, ["serve", "--experimental", "/tmp/w0/config.capnp"], { stdio: "ignore" }); await until(8800); out("kill the spinning process and have a new one answering", ms(performance.now() - s2));
ps.forEach((p) => p.kill("SIGKILL")); np.kill("SIGKILL"); process.exit(0);
