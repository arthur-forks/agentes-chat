// bun sum.ts <raw file ...>   Each case's rounds as median [least..most], words counted (after ../guards-together/sum.ts).
const BY: Record<string, string> = { replace: "app,work,keep,listener,deaf,set,at,settle,secs,limit", full: "limit,mix,grow,set,lastfix", build: "limit,wa,busy,idle,grow,when,builds,app,probe,set,lastfix,lastwait,floor", fit: "limit,mix,set", calls: "app,kind,callers,secs", all: "limit,day,solo,set,at,lastfix,lastwait,floor,settle,buildswap,minutes", "all-app": "limit,day,solo,app,set,at,lastfix,lastwait,floor,settle,buildswap,minutes", ascii: "name", "ascii-bundle": "bundle", "ascii-all": "" };
const SKIP = new Set(["load", "lastfix", "lastwait", "floor", "settle", "solo", "buildswap", "wait", "cap", "back", "last", "at"]);
const r = (n: number) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
const tell = (v: any[]) => {
  if (v.every((x) => typeof x === "number" || x === null)) { const s = v.filter((x) => x !== null).sort((a, b) => a - b), none = v.length - s.length, t = s[0] === s.at(-1) ? `${r(s[0])}` : `${r(s[s.length >> 1])} [${r(s[0])}..${r(s.at(-1)!)}]`; return t + (none ? ` (none in ${none})` : ""); }
  const c: Record<string, number> = {}; for (const x of v) { const t = (typeof x === "string" ? x : JSON.stringify(x)).slice(0, 70); c[t] = (c[t] ?? 0) + 1; } const e = Object.entries(c); return e.slice(0, 5).map(([k, n]) => `${k}×${n}`).join(", ") + (e.length > 5 ? ` and ${e.length - 5} more` : ""); };
const cases = new Map<string, Record<string, any[]>>(), ended: string[] = []; let last: Record<string, any[]> | null = null;
for (const file of process.argv.slice(2)) { const arch = /arm64/.test(file) ? " arm64" : ""; for (const l of (await Bun.file(file).text()).split("\n")) {
  if (l.startsWith("ENDED ") || l.startsWith("HARNESS ")) ended.push(l); if (l.startsWith("CASE ")) last = null;
  if (l.startsWith("HOST ") && last) { const h = JSON.parse(l.slice(5)); (last.hostKills ??= []).push(h.oom_kill); }
  if (!l.startsWith("RAW ")) continue; const o = JSON.parse(l.slice(4)), flat: Record<string, any> = {};
  const walk = (p: string, v: any) => { if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length) for (const [k, x] of Object.entries(v)) walk(p ? p + "." + k : k, x); else flat[p] = Array.isArray(v) && v.length && v.every((x) => typeof x === "number") ? Math.max(...v) : v; }; walk("", o);
  const KEYS = ("what," + (BY[flat.what] ?? "")).split(","), key = KEYS.filter((k) => flat[k] !== undefined && flat[k] !== false && flat[k] !== 0).map((k) => `${k}=${flat[k]}`).join(" ") + arch, into = cases.get(key) ?? cases.set(key, {}).get(key)!; last = into;
  for (const [k, v] of Object.entries(flat)) if (!KEYS.includes(k) && k !== "round" && !SKIP.has(k)) (into[k] ??= []).push(v);
} }
for (const [k, o] of cases) { const n = Math.max(...Object.values(o).map((x) => x.length)); console.log(`**${k}** (${n}) ` + Object.entries(o).filter(([, v]) => !v.every((x) => x === null || x === "" || x === 0 || (Array.isArray(x) && !x.length))).map(([f, v]) => `${f} ${tell(v)}${v.length < n ? ` in ${v.length}` : ""}`).join(" · ") + "\n"); }
for (const e of ended) console.log(e + "\n");
