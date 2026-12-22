// The calls of ../guards/apps/work.js with each call's id on everything it asks for, as in ../guards-together/apps/work.js,
// and the calls this round needs: a Listener that can be told to stop, an app that keeps what it loaded, pictures, Steps.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { serve as before } from "/g/apps/work.js";
const here = new AsyncLocalStorage(), native = globalThis.fetch, OUT = "https://service.example", MB = 2 ** 20;
globalThis.fetch = async (to, init) => {
  const r0 = new Request(to, init), h = new Headers(r0.headers); h.set("x-call", here.getStore() ?? "");
  const r = await native(new Request(r0, { headers: h })); if (r.status === 429) throw new Error("limit_reached"); return r;
};
const wait = async (ms) => { await (await fetch(`${OUT}/wait?ms=${ms}`)).text(); }, rows = async (kb) => (await fetch(`${OUT}/rows?kb=${kb}`)).json();
const spin = (n) => { let x = 1; for (let i = 0; i < n; i++) x = (Math.imul(x, 31) + i) | 0; return x; };
const hash = (b) => createHash("sha256").update(new Uint8Array(b)).digest("hex").slice(0, 8);
let stop = null, cache = null; const grown = [];
const own = (more) => ({
  // the Listener: one socket to its service, held until it is told to stop; then it says goodbye and returns.
  // client=1: with a WhatsApp client that dials. deaf=1: it does not heed the signal.
  async listen(q) {
    if (stop) throw new Error("a second Listener in one process");
    const told = new Promise((ok) => (stop = ok));
    try {
      const ws = new WebSocket("wss://service.example/listen"); await new Promise((ok, no) => { ws.addEventListener("open", ok); ws.addEventListener("error", () => no(new Error("the Listener's socket did not open"))); });
      if (q.client && more.clients) await more.clients({ n: 1, ms: 0 });
      await Promise.race(q.deaf ? [wait(864e5)] : [told, wait(864e5)]);
      if (q.client && more.leave) await more.leave(); ws.close(1000); return "stopped";
    } finally { stop = null; }
  },
  async unlisten() { stop?.(); return "told"; },
  // an honest app that keeps `mb` MB it read from the database, 4 MB at a time, and reads it again when its process is new
  async cached(q) {
    cache ??= (async () => { const all = []; for (let i = 0; i < +q.mb / 4; i++) all.push(new Uint8Array(await (await fetch(`${OUT}/rows?kb=4096`)).arrayBuffer())); return all; })().catch((e) => { cache = null; throw e; });
    const all = await cache; let x = 0; for (const b of all) x += b[+q.id % b.length]; await wait(5); return "kept " + all.length * 4 + " sum " + x;
  },
  // a picture: fetched as a file, or sent in with the call; read whole, hashed, copied once, sent on. Not decoded.
  async picture(q, req) {
    const b = q.kb ? await (await fetch(`${OUT}/blob?kb=${q.kb}`)).arrayBuffer() : await req.arrayBuffer(), h = hash(b), copy = new Uint8Array(b.slice(0));
    await wait(200); const r = await (await fetch(`${OUT}/take`, { method: "POST", body: copy })).text(); if (+r !== b.byteLength) throw new Error("the picture came out short"); return "picture " + h;
  },
  // a Step: n answers of `kb` one after the other, none kept, some computing after each
  async turn(q) { let sum = 0; for (let i = 0; i < +q.n; i++) { for (const r of await rows(q.kb)) sum += r.c0 ?? 0; if (q.spin) sum += spin(+q.spin) & 1; } return "turned " + sum; },
  // several statements in one call, all their answers kept until it ends
  async pages(q) { const all = []; for (let i = 0; i < +q.n; i++) all.push(await rows(q.kb)); await wait(q.ms); return "pages " + all.length; },
  // grows without end, `step` MB every `gap` ms
  async climb(q) { for (;;) { grown.push(new Uint8Array(+q.step * MB).fill(1)); await wait(+q.gap); } },
});
export const serve = (more) => { const app = before({ ...own(more), ...more }); return { fetch: (req) => here.run(req.headers.get("x-call") ?? "", () => app.fetch(req)) }; };
