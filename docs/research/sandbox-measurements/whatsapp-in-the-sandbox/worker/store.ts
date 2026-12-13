// The library's state store, as the app's side sees it: every method of every store is one call to the server's
// side over the app's only socket. A real app would write these methods as statements on its App database.
import { enc, dec } from "./codec";
type Fn = (...a: unknown[]) => unknown;
export const storeStats = { calls: 0, ms: 0, turns: 0 };
let n = 0;
async function call(domain: string, method: string, args: unknown[]) {
  const id = `c${++n}`; const fns = new Map<string, Fn>(); let fnN = 0; const at = Date.now(); storeStats.calls++;
  let body: object = { id, domain, method, args: enc(args, (f) => { const k = `f${fnN++}`; fns.set(k, f); return k; }) };
  for (;;) {
    storeStats.turns++;
    const res = await fetch("http://store.internal/rpc", { method: "POST", body: JSON.stringify(body) });
    const r = (await res.json()) as { error?: string; cb?: { id: string; fn: string; args: unknown }; done?: unknown };
    if (r.error) throw new Error(`store ${domain}.${method}: ${r.error}`);
    // the server's side asks for a function that was passed in (the pre-key generator) to be run here
    if (r.cb) { const v = await fns.get(r.cb.fn)!(...(dec(r.cb.args) as unknown[])); body = { id, cb: r.cb.id, value: enc(v) }; continue; }
    storeStats.ms += Date.now() - at;
    return dec(r.done);
  }
}
/** `methods`: the names each store really has, read from the server's side once, so an optional method stays absent. */
export function remoteBackend(methods: Record<string, string[]>) {
  const make = (domain: string) => () => Object.fromEntries((methods[domain] ?? []).map((m) => [m, m === "destroy" ? async () => {} : (...args: unknown[]) => call(domain, m, args)]));
  return { stores: Object.fromEntries(Object.keys(methods).map((d) => [d, make(d)])), caches: {} };
}
