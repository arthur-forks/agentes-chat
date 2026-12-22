// What the arm64 scripts share: the confinement folder's helpers, and the rules exactly as the decision states them.
import { existsSync, readFileSync } from "node:fs";
import { CAGE, W, PROFILES } from "/bench/sbx";
const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
const FILES = (d: string) => [...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", d];
// Every Landlock right the kernel has, execute on workerd and the system's libraries alone, no /proc, the strict filter.
PROFILES.rules = (d) => [CAGE, "--best", ...FILES(d), "--seccomp", "strict", "--"];
// The same on a kernel without Landlock's scopes (below 6.12) or its Unix-socket right: those two left unasked.
PROFILES.noscope = (d) => [CAGE, "--net", ...FILES(d), "--seccomp", "strict", "--"];
// The same two with the filter closing a descriptor's owner and io_uring as well.
PROFILES["rules+"] = (d) => [CAGE, "--best", "--more", ...FILES(d), "--seccomp", "strict", "--"];
PROFILES["noscope+"] = (d) => [CAGE, "--net", "--more", ...FILES(d), "--seccomp", "strict", "--"];
export const status = (pid: number, key: string) => { try { return +(readFileSync(`/proc/${pid}/status`, "utf8").match(new RegExp(key + ":\\s+(\\d+) kB"))?.[1] ?? 0) / 1024; } catch { return 0; } };
export const REPS = +(process.env.REPS ?? 20);
