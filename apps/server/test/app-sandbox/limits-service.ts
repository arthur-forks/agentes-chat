/**
 * The App sandbox's service as `main.ts` starts it, with a second port for the tests of its limits: what its container
 * went through, as the kernel counts it, what the service logged, and a stand-in for a build, which holds the memory one
 * reserves (ADR 0402 §11). No app can reach that port: none has a network. Its one argument is the version of Landlock it
 * uses no more than, and a second one how long a build waits for its memory, in milliseconds.
 */
import { readdirSync, readFileSync } from "node:fs";
import { confinement } from "../../app-sandbox/confine";
import { container, kernelKills, ownMemory, processors } from "../../app-sandbox/kernel";
import type { BuildRoom } from "../../app-sandbox/memory";
import { type Say, startSupervisor } from "../../app-sandbox/supervisor";

export const SEEN_PORT = 3201;

export interface Seen {
  /** The container's memory limit, and the most it held since the last reset, in bytes. */
  limit: number;
  most: number;
  held: number;
  kernelKills: number;
  cpus: number;
  /** Milliseconds of its processors that the container has used. */
  computed: number;
  /** The supervisor's own memory, in bytes. */
  supervisor: number;
  /** What the app's process that holds the most has of its own, in bytes. */
  largest: number;
  /** What is left of builds on the disk, and the processes there are. */
  builds: string[];
  processes: string[];
  logs: { at: number; msg: string; appId?: string; bytes?: number; limit?: string }[];
}

/** Each process's name and state, a zombie's too. */
const processes = () =>
  readdirSync("/proc").flatMap((pid) => {
    try {
      return /^\d+$/.test(pid)
        ? (/\((.*)\) (\w)/
            .exec(readFileSync(`/proc/${pid}/stat`, "utf8"))
            ?.slice(1)
            .join(" ") ?? [])
        : [];
    } catch {
      return [];
    }
  });

const largest = () =>
  Math.max(
    0,
    ...readdirSync("/proc")
      .filter((name) => {
        try {
          return readFileSync(`/proc/${name}/comm`, "utf8").startsWith("workerd");
        } catch {
          return false;
        }
      })
      .map((pid) => ownMemory(Number(pid)) ?? 0),
  );

if (import.meta.main) {
  const logs: Seen["logs"] = [];
  const say: Say = (level, msg, fields) => {
    logs.push({ at: performance.now(), msg, ...fields });
    console.log(JSON.stringify({ level, msg, ...fields }));
  };
  const supervisor = startSupervisor(
    await confinement(Number(process.argv[2])),
    say,
    undefined,
    process.argv[3] ? Number(process.argv[3]) : undefined,
  );

  const memory = container();
  let most = 0;
  setInterval(() => {
    most = Math.max(most, memory.held());
  }, 10);

  let build: { room: BuildRoom; child?: Bun.Subprocess } | undefined;
  Bun.serve({
    port: SEEN_PORT,
    idleTimeout: 0,
    async fetch(req) {
      const { pathname, searchParams } = new URL(req.url);
      if (pathname === "/seen") {
        const usage = /usage_usec (\d+)/.exec(readFileSync("/sys/fs/cgroup/cpu.stat", "utf8"))?.[1];
        const seen: Seen = {
          ...{ limit: memory.limit, most, held: memory.held(), kernelKills: kernelKills(), cpus: processors() },
          ...{ computed: Number(usage) / 1000, supervisor: process.memoryUsage().rss, largest: largest(), logs },
          ...{ builds: readdirSync("/builds"), processes: processes() },
        };
        most = 0;
        return Response.json(seen);
      }
      // Waits as a build does, then holds `mb` until it ends.
      if (pathname === "/build") {
        const room = await supervisor.build(req.signal);
        build = { room };
        const child = Bun.spawn(
          [
            process.execPath,
            "-e",
            `const all = Buffer.alloc(${searchParams.get("mb")} * 2 ** 20, 1); setInterval(() => all[0]++, 1e3)`,
          ],
          { env: {} },
        );
        room.holds(child.pid);
        build.child = child;
        return new Response("building");
      }
      if (pathname === "/build/end") {
        const last = build;
        build = undefined;
        last?.child?.kill("SIGKILL");
        await last?.child?.exited;
        last?.room.done();
        return new Response("ended");
      }
      return new Response(null, { status: 404 });
    },
  });
}
