import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
declare const self: Worker;
const Q = await getQuickJS();
self.onmessage = (e: MessageEvent) => {
  const rt = Q.newRuntime(); if (e.data.deadline) rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + e.data.deadline));
  const vm = rt.newContext(); const r = vm.evalCode(e.data.code);
  const outp = r.error ? "ERROR " + JSON.stringify(vm.dump(r.error)) : JSON.stringify(vm.dump(r.value)); (r.error ?? r.value).dispose(); vm.dispose(); rt.dispose(); self.postMessage(outp);
};
self.postMessage("ready");
