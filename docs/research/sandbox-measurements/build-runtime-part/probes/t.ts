// What every probe here writes with: one line per call, `name => answer`, a throw written as what was thrown.
export const lines: string[] = [];
export const thrown = (e: any) => `THREW ${e?.name ?? typeof e}${e?.code ? " " + e.code : ""}${e?.type ? " type " + e.type : ""}: ${String(e?.message).slice(0, 110)}`;
export const t = async (name: string, f: () => unknown) => {
  let end: ReturnType<typeof setTimeout>; const late = new Promise((ok) => { end = setTimeout(() => ok("NOTHING after 6 s"), 6000); });
  try { const r = await Promise.race([Promise.resolve(f()), late]); lines.push(`${name} => ${typeof r === "string" ? r : JSON.stringify(r)}`); } catch (e) { lines.push(`${name} => ${thrown(e)}`); } finally { clearTimeout(end!); }
};
export const answer = () => { const text = lines.join("\n") + "\n"; lines.length = 0; return new Response(text); };
export const S = "http://127.0.0.1:8789", RAW = "http://127.0.0.1:8788";
