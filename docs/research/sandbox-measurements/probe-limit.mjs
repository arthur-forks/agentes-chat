import { newQuickJSWASMModule } from "quickjs-emscripten";
const Q = await newQuickJSWASMModule();
for (const lim of [1, 8, 32, 64, 256]) for (const [name, code] of [["objects", "const a=[]; for(;;) a.push({v:[1,2,3,4,5,6,7,8]})"], ["typed 1MB", "const a=[]; for(;;) a.push(new Uint8Array(1<<20))"], ["strings", "const a=[]; let i=0; for(;;) a.push('x'.repeat(1000)+(i++))"]]) {
  const rt = Q.newRuntime(); rt.setMemoryLimit(lim * 1024 * 1024); const vm = rt.newContext();
  const end = Date.now() + 10000; rt.setInterruptHandler(() => Date.now() > end);
  const t = performance.now(); const r = vm.evalCode(code); const d = performance.now() - t;
  let msg = "ok"; if (r.error) { try { msg = vm.dump(r.error)?.message ?? "error, no object"; } catch (e) { msg = "dump trapped"; } } (r.error ?? r.value).dispose();
  let used = "?"; try { const h = rt.computeMemoryUsage(); const u = vm.dump(h); h.dispose(); used = (u.memory_used_size / 1048576).toFixed(1); } catch (e) { used = "trap"; }
  console.log(`limit ${String(lim).padStart(3)} MB  ${name.padEnd(10)} -> ${msg.padEnd(14)} after ${d.toFixed(0).padStart(5)} ms, QuickJS counts ${used} MB in use`);
  try { vm.dispose(); rt.dispose(); } catch (e) { console.log("   dispose failed: " + String(e.message).slice(0, 80)); }
}
