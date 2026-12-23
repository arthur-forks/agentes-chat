import { existsSync, realpathSync } from "node:fs";
import { release } from "node:os";
import { APP_STAGE_FILE_BYTES } from "@agenteschat/adapters/app-guards";
import type { Stage } from "@agenteschat/adapters/app-sandbox/build/pipeline";
import type { SandboxFacts } from "@agenteschat/adapters/app-sandbox/protocol";

/** The launcher built from `launcher.c`, where the image has it. */
export const LAUNCHER = "/usr/local/bin/agentes-app-launcher";

const PACKAGE = `@cloudflare/workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}`;
/** workerd itself, and no link to it: the kernel's rule is on the file. */
export const WORKERD = realpathSync(Bun.resolveSync(`${PACKAGE}/bin/workerd`, import.meta.dir));

/** Landlock's first version with a rule for a TCP port (Linux 6.7) and with a right over Unix sockets (7.1). */
const ABI_FLOOR = 4;
const ABI_SOCKETS = 9;

export interface Confinement {
  /** What the server and the operator are told of it. */
  facts: Omit<SandboxFacts, "processes" | "vanished" | "killed">;
  /**
   * What a program's command line starts with to run closed, able to write only in `dir`. `dataBytes`: the most data it
   * may ask the kernel for, whatever it uses of it (ADR 0402 §9).
   */
  closed(dir: string, limits?: { dataBytes?: number }): string[];
  /** The same for a stage of a build (ADR 0402 §11): it may execute its own program alone, and reach what it names. */
  stage(stage: Pick<Stage, "command" | "reads" | "fills" | "port">): string[];
}

/**
 * How this kernel closes an app's process (ADR 0402 §3, §4). `abi`: use no more of Landlock than that version, so the
 * tests can run an older kernel's case on a newer one.
 */
export async function confinement(abi = Number.POSITIVE_INFINITY): Promise<Confinement> {
  const probe = Bun.spawn([LAUNCHER, "--probe"], { stdout: "pipe", stderr: "inherit" });
  const landlockAbi = Math.min(Number(await new Response(probe.stdout).text()), abi);
  const { version } = await Bun.file(Bun.resolveSync(`${PACKAGE}/package.json`, import.meta.dir)).json();
  const libraries = ["/usr/lib", "/lib64"].filter((path) => existsSync(path));
  const launcher = [LAUNCHER, ...(Number.isFinite(abi) ? ["--abi", String(abi)] : [])];
  const system = libraries.flatMap((path) => ["--rx", path]);
  return {
    facts: {
      kernel: release(),
      landlockAbi,
      sockets: landlockAbi >= ABI_SOCKETS ? "landlock" : landlockAbi >= ABI_FLOOR ? "key" : "none",
      runtime: version,
    },
    // The smallest file rules workerd starts under: it doesn't with any one of them left out.
    closed: (dir, { dataBytes } = {}) => [
      ...launcher,
      ...(dataBytes ? ["--data", String(dataBytes)] : []),
      ...system,
      ...["--rx", WORKERD, "--ro", "/dev/urandom", "--ro", "/etc/ssl", "--rw", dir, "--"],
    ],
    stage: ({ command: [program = ""], reads, fills, port }) => [
      ...launcher,
      ...["--file", String(APP_STAGE_FILE_BYTES)],
      ...(port ? ["--tcp", String(port)] : []),
      ...system,
      // Bun asks where its own stack is as it starts, and crashes without an answer. It is the launcher's own process.
      ...["--rx", program, "--ro", "/dev/urandom", "--ro", "/dev/null", "--ro", "/proc/self/maps"],
      ...reads.flatMap((path) => ["--ro", path]),
      ...(fills ? ["--fill", fills] : []),
      "--",
    ],
  };
}
