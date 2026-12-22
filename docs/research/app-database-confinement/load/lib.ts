// Throwaway measuring code: what the three probes of this folder share. The design (an app's schema, role and functions,
// a call, the reset) is the earlier rounds', imported from there. Nothing here is product code.
import { appendFileSync, readFileSync } from "node:fs";
import { host, median, ms, pct, PREFIX, row } from "../remedies-2/lib";

export * from "../remedies-2/lib";
/** SMALL=1: a small run, to see that a probe works. Its numbers mean nothing. */
export const SMALL = process.env.SMALL === "1";
/** REP=2 runs only that repeat: the long ones have a machine for each. */
export const repeats = (n: number) => (process.env.REP ? [Number(process.env.REP)] : Array.from({ length: n }, (_, i) => i + 1));
export const GROUP = process.env.GROUP ?? "";
export const PG = `${PREFIX}pg-super`;

/** Every run's figures, one JSON line each; the tables are made from these. */
const JSONL = process.env.JSONL;
const results: Record<string, unknown>[] = [];
export function result(r: Record<string, unknown>) {
  results.push(r);
  if (JSONL) appendFileSync(JSONL, `${JSON.stringify(r)}\n`);
}
/** Other results in place of this run's own. */
export const load = (rs: Record<string, unknown>[]) => void results.splice(0, results.length, ...rs);
/** Ends the probe with an error unless every case gave as many results as it was to run. */
export function complete(expected: number) {
  if (results.length !== expected) throw new Error(`${results.length} results where ${expected} were to come`);
}
export const spread = (xs: number[], unit = "ms") => {
  const ok = xs.filter((x) => Number.isFinite(x));
  return ok.length === 0 ? "none" : `${ms(median(ok))} (${ms(Math.min(...ok))} to ${ms(Math.max(...ok))}) ${unit}`;
};
export const numbers = (xs: number[]) => ({ n: xs.length, median: round(median(xs)), p90: round(pct(xs, 90)), p99: round(pct(xs, 99)), max: round(Math.max(0, ...xs)) });
export const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
export const shuffled = <T>(xs: T[]) => xs.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
/** The results grouped by a name, one line each, a column per figure: the median of the runs and their spread. */
export function table(title: string, name: (r: any) => string, cols: Record<string, (r: any) => number | undefined>, only: (r: any) => boolean = () => true) {
  console.log(`\n## ${title}`);
  row("case", "runs", ...Object.keys(cols));
  const groups = new Map<string, any[]>();
  for (const r of results.filter(only)) groups.set(name(r), [...(groups.get(name(r)) ?? []), r]);
  for (const [k, rs] of groups) row(k, rs.length, ...Object.values(cols).map((f) => spread(rs.map((r) => f(r) ?? Number.NaN), "").trim()));
}

let cgroup: string | null = null;
/** CPU seconds the database's container has used. Read from the host's cgroup, or asked of the container. */
export function pgCpu(): number {
  if (cgroup === null) {
    const id = host(`docker inspect -f '{{.Id}}' ${PG}`).out.trim();
    cgroup = [`/sys/fs/cgroup/system.slice/docker-${id}.scope`, `/sys/fs/cgroup/docker/${id}`].find((p) => host(`test -r ${p}/cpu.stat`).code === 0) ?? "";
  }
  const text = cgroup ? readFileSync(`${cgroup}/cpu.stat`, "utf8") : host(`docker exec ${PG} cat /sys/fs/cgroup/cpu.stat`).out;
  return Number(/usage_usec (\d+)/.exec(text)![1]) / 1e6;
}
/** The database's own memory (without the file cache), its shared memory apart, in bytes. */
export function pgMemory(): { anon: number; shmem: number } {
  if (cgroup === null) pgCpu();
  const text = cgroup ? readFileSync(`${cgroup}/memory.stat`, "utf8") : host(`docker exec ${PG} cat /sys/fs/cgroup/memory.stat`).out;
  const of = (k: string) => Number(new RegExp(`^${k} (\\d+)`, "m").exec(text)?.[1] ?? 0);
  return { anon: of("anon"), shmem: of("shmem") };
}
/** CPU seconds and resident bytes of a process here. */
export function proc(pid: number): { cpu: number; rss: number } {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ");
  return { cpu: (Number(stat[11]) + Number(stat[12])) / 100, rss: Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) * 1024 };
}
/** How busy the whole machine was, 0 to 1 of all its CPUs, between two readings. */
export function machineCpu() {
  const read = () => {
    const xs = readFileSync("/proc/stat", "utf8").split("\n")[0]!.trim().split(/\s+/).slice(1).map(Number);
    return { idle: xs[3]! + xs[4]!, all: xs.slice(0, 8).reduce((a, b) => a + b, 0) };
  };
  const a = read();
  return () => {
    const b = read();
    return round(1 - (b.idle - a.idle) / Math.max(1, b.all - a.all), 3);
  };
}
