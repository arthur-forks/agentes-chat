import { readFileSync } from "node:fs";
export const kb = (pid: number, key = "VmRSS") => { const m = readFileSync(`/proc/${pid}/status`, "utf8").match(new RegExp(key + ":\\s+(\\d+) kB")); return m ? +m[1] : -1; };
export const pss = (pid: number) => { try { const m = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8").match(/Pss:\s+(\d+) kB/); return m ? +m[1] : -1; } catch { return -1; } };
export const mb = (k: number) => (k / 1024).toFixed(1) + " MB";
export const ms = (n: number) => n.toFixed(1) + " ms";
export const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
export const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
export const out = (k: string, v: unknown) => console.log(k.padEnd(58, " ") + " " + (typeof v === "string" ? v : JSON.stringify(v)));
export async function timed<T>(f: () => Promise<T>): Promise<[number, T]> { const t = performance.now(); const v = await f(); return [performance.now() - t, v]; }
