// Throwaway measuring code: the tables of each probe's results. A probe prints its own at its end; `bun tables.ts` reads
// every out/*.jsonl again and prints them all, the repeats that ran on machines of their own put together.
import { readdirSync, readFileSync } from "node:fs";
import { load, section, table } from "./lib";

export function burstTables() {
  const name = (r: any) => r.shape;
  table("The burst: median of the runs (lowest to highest)", name, {
    "a start call, ms": (r) => r.startMs.median, "its 99th": (r) => r.startMs.p99, "all ended after, s": (r) => (r.drained ? r.allS : undefined), "the last one began after, s": (r) => (r.drained ? r.lastWaitS : undefined), "half began within, s": (r) => r.midWaitS,
    "Steps ended a second": (r) => r.stepsPerS, "Steps at once, mean": (r) => r.atOnce, "in flight when the starts ended": (r) => r.inFlightAfterStarts,
  });
  table("What it costs", name, {
    "database CPU a start, ms": (r) => r.cpuPerStartMs.pg, "WAL a start, bytes": (r) => r.walPerStart, "database CPU in all, s": (r) => r.cpuS.pg, "server CPU in all, s": (r) => r.cpuS.server, "database CPUs": (r) => r.pgCpus, "machine busy": (r) => r.machine, "WAL, MB": (r) => r.walMB,
    "outbox grew, MB": (r) => r.growthMB.outbox, "executions grew, MB": (r) => r.growthMB.app_executions, "Steps grew, MB": (r) => r.growthMB.app_execution_steps, "receipts grew, MB": (r) => r.growthMB.app_step_writes, "dead rows at most": (r) => r.dead, "connections at most": (r) => r.connections, "server memory at most, MB": (r) => r.serverRssMB, "database memory at most, MB": (r) => r.pgAnonMB,
  });
  for (const phase of ["alone", "whileStarting", "whileDraining"] as const)
    for (const at of ["median", "p99", "max"] as const)
      table(`Everyone else, ${{ alone: "before the burst", whileStarting: "while the starts come", whileDraining: "while the rest drains" }[phase]}: the ${at} of each run, ms`, name, Object.fromEntries((["post", "read", "query", "jobs", "routines", "nearApp", "otherApp"] as const).map((k) => [{ post: "a person posts", read: "a person reads", query: "a plain query", jobs: "the outbox's quick jobs", routines: "routines' jobs", nearApp: "another app, same workspace", otherApp: "another app, another workspace" }[k], (r: any) => (r[phase][k].n ? r[phase][k][at] : undefined)])));
}
export function keptTables() {
  const name = (r: any) => r.shape;
  table("Keeping them: median of the runs (lowest to highest)", name, {
    "a call answered, ms": (r) => r.accept.median, "its 99th": (r) => r.accept.p99, "all kept in, s": (r) => r.keeping.s, "bodies, MB": (r) => r.keptMB, "table grew, MB": (r) => r.tableMB, "WAL, MB": (r) => r.keeping.walMB, "database CPU a call, ms": (r) => r.keeping.pgCpuMs, "server CPU a call, ms": (r) => r.keeping.serverCpuMs,
    "server memory before, MB": (r) => r.baseRssMB, "at most": (r) => r.keeping.serverRssMB, "database memory before, MB": (r) => r.basePgAnonMB, "its most": (r) => r.keeping.pgAnonMB, "dump before, MB": (r) => r.dumpBefore.MB, "with them": (r) => r.dumpKept.MB, "dump before, ms": (r) => r.dumpBefore.ms, "the dump with them, ms": (r) => r.dumpKept.ms,
  });
  table("The catch-up", name, {
    "caught up in, s": (r) => (r.undone ? undefined : r.catchUpS), "handled a second": (r) => r.perS, "database CPU, s": (r) => r.catching.pg, "server CPU, s": (r) => r.catching.server, "WAL, MB": (r) => r.catching.walMB, "machine busy": (r) => r.catching.machine, "server memory at most, MB": (r) => r.catching.serverRssMB, "database memory at most, MB": (r) => r.catching.pgAnonMB,
    "table after, MB": (r) => r.afterMB, "after a vacuum, MB": (r) => r.vacuumedMB,
  });
  table("Live calls meanwhile, from received to handled, ms", name, {
    "the same app, median": (r) => (r.liveSame.n ? r.liveSame.median : undefined), "longest": (r) => (r.liveSame.n ? r.liveSame.max : undefined), "another app, same workspace, median": (r) => r.liveNear.median, "its longest": (r) => r.liveNear.max, "another workspace's app, median": (r) => r.liveOther.median, "the longest": (r) => r.liveOther.max,
  });
  for (const phase of ["alone", "whileKeeping", "whileDumping", "whileCatching"] as const)
    for (const at of ["median", "p99", "max"] as const)
      table(`Everyone else, ${{ alone: "before", whileKeeping: "while calls are kept", whileDumping: "during a dump with them", whileCatching: "during the catch-up" }[phase]}: the ${at} of each run, ms`, name, Object.fromEntries((["post", "read", "query", "jobs", "routines", "nearApp", "otherApp"] as const).map((k) => [{ post: "a person posts", read: "a person reads", query: "a plain query", jobs: "the outbox's quick jobs", routines: "routines' jobs", nearApp: "another app's executions, same workspace", otherApp: "another workspace's app's" }[k], (r: any) => (r[phase][k].n ? r[phase][k][at] : undefined)])));
}
export function poolTables() {
  table(`A quiet app's wait for a connection, ms: median of the runs (the lowest and highest run)`, (r) => `${r.busy} busy | ${r.rule}`, {
    "median wait": (r) => r.wait.median, "90th": (r) => r.wait.p90, "longest wait": (r) => r.wait.max, "five statements in a row, median": (r) => r.five.median, "five, longest": (r) => r.five.max, "share over 2 s": (r) => r.over2s, "over 5 s": (r) => r.over5s, "over 10 s": (r) => r.over10s, "share refused": (r) => r.refusedShare, "busy calls ended a second": (r) => r.busyPerS, "machine busy": (r) => r.machine,
  });
}

if (import.meta.main) {
  const dir = `${import.meta.dir}/out`;
  const groups = new Map<string, unknown[]>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".jsonl")).sort())
    for (const l of readFileSync(`${dir}/${f}`, "utf8").split("\n").filter(Boolean)) {
      const r = JSON.parse(l);
      const key = `${f.slice(0, 2)} ${r.group}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
  for (const [key, rs] of groups) {
    if (key.endsWith(" claim")) continue; // it has all of its own on one machine
    section(`${key}: ${rs.length} runs`);
    load(rs as Record<string, unknown>[]);
    ({ p1: burstTables, p2: keptTables, p3: poolTables })[key.slice(0, 2) as "p1" | "p2" | "p3"]();
  }
}
