// The calls of ../guards/apps/work.js, with each call's id put on everything it asks for, as the platform's own library
// would do it, and one more call: `pages` reads several answers and keeps them all until it ends.
import { AsyncLocalStorage } from "node:async_hooks";
import { serve as before } from "/g/apps/work.js";
const here = new AsyncLocalStorage(), native = globalThis.fetch;
globalThis.fetch = async (to, init) => {
  const r0 = new Request(to, init), h = new Headers(r0.headers); h.set("x-call", here.getStore() ?? "");
  const r = await native(new Request(r0, { headers: h })); if (r.status === 429) throw new Error("limit_reached"); return r;
};
const pages = async (q) => { const all = []; for (let i = 0; i < +q.n; i++) all.push(await (await fetch(`https://service.example/rows?kb=${q.kb}`)).json()); await (await fetch(`https://service.example/wait?ms=${q.ms}`)).text(); return "pages " + all.length; };
export const serve = (more) => { const app = before({ pages, ...more }); return { fetch: (req) => here.run(req.headers.get("x-call") ?? "", () => app.fetch(req)) }; };
