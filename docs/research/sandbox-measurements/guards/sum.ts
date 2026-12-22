// bun sum.ts <raw file>   Each case's rounds as median [least..most]; words are counted.
const [file] = process.argv.slice(2), BY: Record<string, string> = { // the fields that name a case
  bomb: "app,cap,heap,shape", honest: "app,cap,heap,shape", churn: "app,cap,heap,kept", clients: "heap,clients", many: "app,heap,kind,n", limit: "how", computing: "n,ms,times", ceiling: "limit,gvisor,mix,back,by,act,grow", workspaces: "limit,case,order,back", builds: "limit,builds,apps,files,act,back,room,bomb", long: "app,filter", "long-starts": "", relay: "kind,sum" };
const cases = new Map<string, Record<string, any[]>>(); let ended: Record<string, number> = {}; let last: Record<string, any[]> | null = null;
for (const l of (await Bun.file(file).text()).split("\n")) {
  if (l.startsWith("ENDED ")) { const e = JSON.parse(l.slice(6)); const k = `the container ended (${e.code}): ${e.case}`; ended[k] = (ended[k] ?? 0) + 1; }
  if (l.startsWith("CASE ")) last = null;
  if (l.startsWith("HOST ") && last) { const h = JSON.parse(l.slice(5)); (last.hostPeak ??= []).push(h.peak); (last.hostKills ??= []).push(h.oom_kill); } // what the machine outside read of the container
  if (!l.startsWith("RAW ")) continue; const o = JSON.parse(l.slice(4)), flat: Record<string, any> = {};
  const walk = (p: string, v: any) => { if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) walk(p ? p + "." + k : k, x); else flat[p] = Array.isArray(v) && v.length && v.every((x) => typeof x === "number") ? Math.max(...v) : v; }; if (o.what === "builds") { // two builds: the slower, and the higher of the two peaks a stage
    const runs = o.runs as any[]; delete o.runs; flat.tookMs = Math.max(...runs.map((x) => x.total)); flat.ended = runs.map((x) => Object.entries(x.stages).filter(([, v]: any) => v.by !== "ok").map(([k, v]: any) => k + ": " + v.by.replace(/\d+/, "…")).join() || "ok").sort().join(" + ");
    for (const st of ["install", "bundle", "declare", "check"]) { const p = runs.map((x) => x.stages[st]?.peak).filter(Boolean); if (p.length) flat[st] = Math.max(...p); }
  }
  walk("", o);
  const KEYS = ("what," + (BY[flat.what] ?? "")).split(","), key = KEYS.filter((k) => flat[k] !== undefined && flat[k] !== null).map((k) => `${k}=${flat[k]}`).join(" "), into = cases.get(key) ?? cases.set(key, {}).get(key)!;
  last = into; for (const [k, v] of Object.entries(flat)) if (!KEYS.includes(k) && k !== "round") (into[k] ??= []).push(v);
}
const r = (n: number) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10), tell = (v: any[]) => {
  const nums = v.map((x) => (typeof x === "string" && x !== "" && !isNaN(+x) ? +x : x)); if (nums.every((x) => typeof x === "number")) { const s = nums.sort((a, b) => a - b); return s[0] === s.at(-1) ? `${r(s[0])}` : `${r(s[s.length >> 1])} [${r(s[0])}..${r(s.at(-1)!)}]`; }
  const c: Record<string, number> = {}; for (const x of v) { const t = typeof x === "string" ? x : JSON.stringify(x); c[t.slice(0, 60)] = (c[t.slice(0, 60)] ?? 0) + 1; } return Object.entries(c).slice(0, 4).map(([k, n]) => `${k}×${n}`).join(", ") + (Object.keys(c).length > 4 ? ` and ${Object.keys(c).length - 4} more` : ""); };
for (const [k, o] of cases) { const n = Math.max(...Object.values(o).map((x) => x.length)); console.log(`${k} (${n})  ` + Object.entries(o).filter(([, v]) => !v.every((x) => x === null || x === "")).map(([f, v]) => `${f} ${tell(v)}`).join(" · ")); }
for (const [k, n] of Object.entries(ended)) console.log(`${k} ×${n}`);
