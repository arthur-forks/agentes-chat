// The app every measurement loads: one worker with a mode per question.
let big = null, bigMb = 0;
// A JSON text of about `mb` MB shaped like a bundler's list of modules: objects of short strings, numbers and lists.
function jsonText(mb) {
  if (big && bigMb === mb) return big;
  const parts = []; let size = 0, i = 0;
  while (size < mb * 1024 * 1024) {
    const o = JSON.stringify({ id: i, path: "src/features/part-" + (i % 977) + "/module-" + i + ".ts", bytes: (i * 7919) % 65536, hash: (i * 2654435761 >>> 0).toString(16), imports: [i + 1, i + 2, i + 3].map((k) => "module-" + k), exports: ["default", "helper" + (i % 13)], sideEffects: i % 5 === 0 });
    parts.push(o); size += o.length + 1; i++;
  }
  big = "[" + parts.join(",") + "]"; bigMb = mb; return big;
}
export default {
  async fetch(req, env, ctx) {
    const q = new URL(req.url).searchParams, mode = q.get("mode") ?? "hello";
    try {
      if (mode === "hello") return new Response("hi " + q.get("id"));
      // compute until the clock says `ms` have passed
      if (mode === "spin") { const until = Date.now() + +q.get("ms"); let x = 0; while (Date.now() < until) x++; return new Response("spun " + x); }
      // compute a fixed amount of work: n rounds of arithmetic, whatever the clock says
      if (mode === "work") { let x = 1; const n = +q.get("n"); for (let i = 0; i < n; i++) x = (Math.imul(x, 31) + i) | 0; return new Response("worked " + x); }
      if (mode === "forever") { for (;;) {} }
      // answer, then hold the thread with no call in flight
      if (mode === "late") { setTimeout(() => { for (;;) {} }, +q.get("ms") || 50); ctx.waitUntil(scheduler.wait(600_000)); return new Response("answered"); }
      // wait without computing
      if (mode === "wait") { await scheduler.wait(+q.get("ms")); return new Response("waited"); }
      // compute and wait in turn, `busy` ms of each `every`, for `ms` in all
      if (mode === "half") { const end = Date.now() + +q.get("ms"), busy = +q.get("busy"), every = +q.get("every"); while (Date.now() < end) { const u = Date.now() + busy; while (Date.now() < u); await scheduler.wait(every - busy); } return new Response("done"); }
      if (mode === "jsonprep") { const t = Date.now(); const s = jsonText(+q.get("mb")); return new Response("made " + s.length + " chars in " + (Date.now() - t) + " ms"); }
      if (mode === "json") { const s = jsonText(+q.get("mb")); const t = Date.now(); const v = JSON.parse(s); return new Response("parsed " + v.length + " objects in " + (Date.now() - t) + " ms"); }
      return new Response("?", { status: 400 });
    } catch (e) { return new Response("APPCAUGHT " + e, { status: 500 }); }
  },
};
