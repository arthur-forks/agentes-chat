// What a store call carries across the socket: JSON, with tags for the values JSON has no word for.
// Shared by the app's side (inside workerd) and the server's stand-in.
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
type Fn = (...a: unknown[]) => unknown;
/** `fnId` names a function argument so the other side can ask for it to be called. */
export function enc(v: unknown, fnId?: (f: Fn) => string): unknown {
  if (v === undefined) return { $: "u" };
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : { $: "n", v: String(v) };
  if (typeof v === "bigint") return { $: "i", v: String(v) };
  if (typeof v === "function") { if (!fnId) throw new Error("a function cannot cross here"); return { $: "f", v: fnId(v as Fn) }; }
  if (v instanceof Uint8Array) return { $: "b", v: b64(v) };
  if (v instanceof ArrayBuffer) return { $: "b", v: b64(new Uint8Array(v)) };
  if (v instanceof Date) return { $: "d", v: v.getTime() };
  if (v instanceof Map) return { $: "m", v: [...v].map(([k, x]) => [enc(k, fnId), enc(x, fnId)]) };
  if (v instanceof Set) return { $: "s", v: [...v].map((x) => enc(x, fnId)) };
  if (Array.isArray(v)) return v.map((x) => enc(x, fnId));
  const o: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v as object)) o[k] = enc(x, fnId);
  return "$" in o ? { $: "o", v: o } : o;
}
export function dec(v: unknown, fn?: (id: string) => Fn): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => dec(x, fn));
  const o = v as Record<string, unknown>;
  if (typeof o.$ === "string") {
    switch (o.$) {
      case "u": return undefined;
      case "n": return Number(o.v);
      case "i": return BigInt(o.v as string);
      case "f": if (!fn) throw new Error("a function cannot cross here"); return fn(o.v as string);
      case "b": return unb64(o.v as string);
      case "d": return new Date(o.v as number);
      case "m": return new Map((o.v as [unknown, unknown][]).map(([k, x]) => [dec(k, fn), dec(x, fn)]));
      case "s": return new Set((o.v as unknown[]).map((x) => dec(x, fn)));
      case "o": { const r: Record<string, unknown> = {}; for (const [k, x] of Object.entries(o.v as object)) r[k] = dec(x, fn); return r; }
    }
  }
  const r: Record<string, unknown> = {}; for (const [k, x] of Object.entries(o)) r[k] = dec(x, fn);
  return r;
}
