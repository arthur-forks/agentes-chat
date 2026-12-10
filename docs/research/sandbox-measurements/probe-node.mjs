import { newQuickJSWASMModule } from "quickjs-emscripten";
const which = process.argv[2];
const codes = { typed: "const a=[]; for(;;) a.push(new Uint8Array(1<<20))", objects: "const a=[]; for(;;) a.push({v:[1,2,3,4,5,6,7,8]})", strings: "const a=[]; for(;;) a.push('x'.repeat(100000)+a.length)" };
const Q = await newQuickJSWASMModule(); const rt = Q.newRuntime(); rt.setMemoryLimit(32 * 1024 * 1024); const vm = rt.newContext();
let calls = 0; rt.setInterruptHandler(() => { calls++; return false; });
const t = performance.now(); const r = vm.evalCode(codes[which]); const d = performance.now() - t;
const msg = r.error ? JSON.stringify(vm.dump(r.error)).slice(0, 60) : "ok"; (r.error ?? r.value).dispose();
let used = "?"; try { const h = rt.computeMemoryUsage(); const u = vm.dump(h); h.dispose(); used = (u.memory_used_size / 1048576).toFixed(1) + " MB of " + (u.malloc_limit / 1048576).toFixed(1); } catch (e) { used = "trap: " + e.message; }
console.log(`${process.release.name} ${process.version} ${which}: ${d.toFixed(0)} ms ${msg} | used ${used} | RSS ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB | interrupt handler calls ${calls}`);
