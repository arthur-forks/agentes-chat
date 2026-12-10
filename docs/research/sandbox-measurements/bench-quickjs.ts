import { getQuickJS, newQuickJSWASMModule, shouldInterruptAfterDeadline, type QuickJSContext, type QuickJSRuntime } from "quickjs-emscripten";
import { readFileSync } from "node:fs";
import { kb, mb, ms, med, out, sleep } from "./lib";
const pid = process.pid;
const t0 = performance.now(); const QuickJS = await getQuickJS(); out("quickjs: WebAssembly module ready (first)", ms(performance.now() - t0));
const t1 = performance.now(); const second = await newQuickJSWASMModule(); out("quickjs: a second, separate WebAssembly module", ms(performance.now() - t1));
const str = (vm: QuickJSContext, code: string) => { const r = vm.evalCode(code); if (r.error) { const e = vm.dump(r.error); r.error.dispose(); return "ERROR " + JSON.stringify(e).slice(0, 200); } const v = vm.dump(r.value); r.value.dispose(); return v; };
const fresh = (mod = QuickJS) => { const rt = mod.newRuntime(); const vm = rt.newContext(); return { rt, vm }; };
const drop = (x: { rt: QuickJSRuntime; vm: QuickJSContext }) => { x.vm.dispose(); x.rt.dispose(); };

// start-up of a runtime + context
const mk: number[] = []; for (let i = 0; i < 300; i++) { const t = performance.now(); const x = fresh(); str(x.vm, "1+1"); mk.push(performance.now() - t); drop(x); }
out("new runtime + context + first eval (median of 300)", ms(med(mk)));

// memory per context
Bun.gc(true); await sleep(200); const base = kb(pid);
const held = Array.from({ length: 50 }, () => { const x = fresh(); str(x.vm, "globalThis.x = 1"); return x; });
Bun.gc(true); await sleep(200); const r50 = kb(pid); out("RSS: 50 idle runtimes in one module", mb(r50 - base) + " more  (" + ((r50 - base) / 50).toFixed(0) + " kB each)");
for (let i = 0; i < 450; i++) { const x = fresh(); str(x.vm, "globalThis.x = 1"); held.push(x); }
Bun.gc(true); await sleep(200); const r500 = kb(pid); out("RSS: 500 idle runtimes in one module", mb(r500 - base) + " more  (" + ((r500 - base) / 500).toFixed(0) + " kB each)");
held.forEach(drop);
const b2 = kb(pid); const mods = []; const tm = performance.now(); for (let i = 0; i < 20; i++) mods.push(await newQuickJSWASMModule());
out("20 separate WebAssembly modules: time each / RSS each", ms((performance.now() - tm) / 20) + " / " + mb((kb(pid) - b2) / 20));

// the bundled TypeScript app (zod inside)
const src = readFileSync("/bench/app/app.iife.js", "utf8");
const loads: number[] = []; let app = fresh();
for (let i = 0; i < 5; i++) { drop(app); app = fresh(); const t = performance.now(); const r = str(app.vm, src + "\n;globalThis.handle = App.handle; 'ok'"); loads.push(performance.now() - t); if (r !== "ok") out("bundle load said", r); }
out("load the 444 kB bundle (TS app + zod) into a new context", loads.map(ms).join(", "));
{ const h = app.rt.computeMemoryUsage(); const u = app.vm.dump(h); h.dispose(); out("its memory by QuickJS's own count", ((u.memory_used_size ?? 0) / 1048576).toFixed(1) + " MB"); }
out("call it, valid input", JSON.stringify(str(app.vm, "JSON.stringify(handle({name:'ana', n:21}))")));
out("call it, invalid input", String(str(app.vm, "try { handle({name:'', n:1.5}) } catch (e) { 'threw ' + e.name }")));
const calls: number[] = []; for (let i = 0; i < 200; i++) { const t = performance.now(); str(app.vm, "JSON.stringify(handle({name:'ana', n:21}))"); calls.push(performance.now() - t); }
out("one call into the loaded app (median of 200)", ms(med(calls)));
out("globals it sees", JSON.stringify(str(app.vm, "JSON.stringify(Object.getOwnPropertyNames(globalThis).filter(k => !/^(Object|Function|Error|.*Error|Array|Number|Boolean|String|Symbol|Promise|Map|Set|Weak.*|.*Array|Date|RegExp|JSON|Math|Reflect|Proxy|BigInt|DataView|ArrayBuffer|SharedArrayBuffer|Atomics|globalThis|undefined|NaN|Infinity|parse.*|is.*|decode.*|encode.*|escape|unescape|eval|Iterator|handle|App|x)$/.test(k)))")));
drop(app);

// runaway loop
for (const limit of [50, 500]) { const x = fresh(); x.rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + limit)); const t = performance.now(); const r = str(x.vm, "for(;;){}"); out(`runaway loop with a ${limit} ms deadline: stopped after`, ms(performance.now() - t) + " -> " + String(r).slice(0, 80)); out("  the same context afterwards", String(str(x.vm, "1+1"))); drop(x); }
{ const x = fresh(); x.rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 100)); const t = performance.now(); const r = str(x.vm, "for(;;){ try { for(;;){} } catch (e) {} }"); out("runaway loop that catches its own interruption", ms(performance.now() - t) + " -> " + String(r).slice(0, 80)); drop(x); }

// allocation bombs with a 32 MB limit
for (const [name, code] of [["objects", "const a=[]; for(;;) a.push({v:[1,2,3,4,5,6,7,8]})"], ["strings", "let s='x'; for(;;) s+=s"], ["typed arrays", "const a=[]; for(;;) a.push(new Uint8Array(1<<20))"], ["deep recursion", "function f(){ return f()+1 } f()"]] as const) {
  const x = fresh(); x.rt.setMemoryLimit(32 * 1024 * 1024); x.rt.setMaxStackSize(512 * 1024); x.rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 5000));
  const before = kb(pid); const t = performance.now(); const r = str(x.vm, code);
  out(`bomb (${name}), 32 MB limit`, ms(performance.now() - t) + " -> " + String(r).slice(0, 90) + "  | RSS +" + mb(kb(pid) - before)); drop(x);
}
out("process RSS at this point", mb(kb(pid)));
{ const x = fresh(); x.rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 20000)); const before = kb(pid); const t = performance.now(); const r = str(x.vm, "const a=[]; for(;;) a.push(new Uint8Array(1<<24))"); out("bomb (typed arrays), NO limit", ms(performance.now() - t) + " -> " + String(r).slice(0, 90) + "  | RSS +" + mb(kb(pid) - before)); drop(x); }

// host function calls
{ const x = fresh(); let n = 0; const fn = x.vm.newFunction("host", (a) => { n += x.vm.getNumber(a); return x.vm.newNumber(n); }); x.vm.setProp(x.vm.global, "host", fn); fn.dispose();
  const N = 200_000; const t = performance.now(); str(x.vm, `for (let i=0;i<${N};i++) host(1)`); const d = performance.now() - t; out("guest -> host function call", ((d * 1e6) / N).toFixed(0) + " ns each (" + N + " calls, " + ms(d) + ")");
  const sfn = x.vm.newFunction("hostStr", (a) => x.vm.newString(x.vm.getString(a).toUpperCase())); x.vm.setProp(x.vm.global, "hostStr", sfn); sfn.dispose();
  const t2 = performance.now(); str(x.vm, `const p=JSON.stringify({a:'x'.repeat(1000)}); for (let i=0;i<20000;i++) hostStr(p)`); const d2 = performance.now() - t2; out("guest -> host with a 1 kB string each way", ((d2 * 1e3) / 20000).toFixed(1) + " us each");
  str(x.vm, "globalThis.g = (a) => a + 1"); const g = x.vm.getProp(x.vm.global, "g"); const M = 100_000; const t3 = performance.now(); for (let i = 0; i < M; i++) { const a = x.vm.newNumber(i); const r = x.vm.callFunction(g, x.vm.undefined, a); a.dispose(); x.vm.unwrapResult(r).dispose(); } const d3 = performance.now() - t3; g.dispose(); out("host -> guest function call", ((d3 * 1e6) / M).toFixed(0) + " ns each"); drop(x); }

// speed against Bun itself
{ const code = "let x=0; for (let i=0;i<20000000;i++) x=(x+i)%7; x"; const x = fresh(); const t = performance.now(); str(x.vm, code); const q = performance.now() - t; drop(x); const t2 = performance.now(); (0, eval)(code); const b = performance.now() - t2; out("2e7-step loop: QuickJS vs Bun's own engine", ms(q) + " vs " + ms(b) + "  (" + (q / b).toFixed(0) + "x)"); }
{ const x = fresh(); const t = performance.now(); str(x.vm, "const o=[]; for(let i=0;i<200000;i++) o.push({id:i,name:'n'+i}); JSON.stringify(o.filter(r=>r.id%3==0).map(r=>r.name)).length"); const q = performance.now() - t; drop(x); out("build, filter and JSON 200k records in QuickJS", ms(q)); }

// does the host's event loop keep running while the guest runs?
{ let ticks = 0; const iv = setInterval(() => ticks++, 10); const x = fresh(); x.rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 500)); str(x.vm, "for(;;){}"); drop(x); clearInterval(iv); out("host timer ticks during a 500 ms guest loop (10 ms timer)", String(ticks)); }
// in a worker thread
{ const t = performance.now(); const w = new Worker(new URL("./quickjs-worker.ts", import.meta.url).href); const ready = await new Promise<number>((r) => { w.onmessage = (e) => { if (e.data === "ready") r(performance.now() - t); }; });
  out("a Bun worker thread with its own QuickJS ready", ms(ready)); const before = kb(pid);
  let ticks = 0; const iv = setInterval(() => ticks++, 10); const done = new Promise<string>((r) => { w.onmessage = (e) => r(String(e.data)); }); w.postMessage({ code: "for(;;){}", deadline: 500 }); const res = await done; clearInterval(iv);
  out("host timer ticks while the worker's guest loops 500 ms", ticks + "  -> " + res.slice(0, 60));
  const t2 = performance.now(); const hung = new Promise<string>((r) => { w.onmessage = (e) => r(String(e.data)); setTimeout(() => r("no answer"), 1500); }); w.postMessage({ code: "for(;;){}", deadline: 0 }); const r2 = await hung; const t3 = performance.now(); w.terminate(); await sleep(200);
  out("guest loop with NO interrupt handler in a worker", r2 + " after " + ms(t3 - t2) + "; worker.terminate() returned, host alive"); out("RSS the worker thread added", mb(before - base > 0 ? kb(pid) - before : 0) + " (now " + mb(kb(pid)) + ")"); }
process.exit(0);
