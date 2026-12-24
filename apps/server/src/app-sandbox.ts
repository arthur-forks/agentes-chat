import type { AppKills, AppSandbox, AppSandboxStatus } from "@agenteschat/adapters/app-sandbox";
import type { Logger } from "./logger";

const EVERY_MS = 30_000;

/** What the installation's owner and the operator read: `off` is a server with no App sandbox set. */
export const APP_SANDBOX_STATES = ["off", "on", "unsupported", "unreachable"] as const;

export interface AppSandboxReading {
  status: AppSandboxStatus;
  at: Date;
}

export interface AppSandboxWatch {
  /** This process's last reading; null before the first. */
  latest(): AppSandboxReading | null;
  stop(): void;
}

/**
 * Asks the App sandbox how it is, now and every half minute, for the log and the operator (ADR 0402 §4, §14): that it
 * went down or came back, which case of the kernel floor it runs under, and that apps' processes ended with nobody ending
 * them (§8). One reading without an answer is no news yet: it is how a restart looks. `onKilled` hears which apps' code
 * it ended at a limit, at every reading where some was, for the ones that are to be Paused.
 */
export function watchAppSandbox(
  sandbox: Pick<AppSandbox, "status">,
  log: Pick<Logger, "info" | "error">,
  onKilled?: (killed: AppKills[]) => Promise<void>,
  everyMs = EVERY_MS,
): AppSandboxWatch {
  let latest: AppSandboxReading | null = null;
  let told: AppSandboxStatus["state"] | null = null;
  let vanished = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const read = async () => {
    const status = await sandbox.status();
    if (stopped) return;
    const again = latest?.status.state === status.state;
    latest = { status, at: new Date() };
    const { killed: _, ...facts } = { killed: null, ...status };
    if (status.state !== told && (status.state !== "unreachable" || again)) {
      told = status.state;
      if (status.state === "unreachable") {
        log.error("the App sandbox doesn't answer: Workspace apps don't run until it does");
      } else if (status.state === "unsupported") {
        log.error("the App sandbox runs no apps: its Linux is older than 6.7 or has no Landlock", facts);
      } else {
        log.info("the App sandbox runs Workspace apps", facts);
      }
    }
    if (status.state !== "unreachable") {
      // Counted from its start: fewer than before is another one's count.
      const more = status.vanished < vanished ? status.vanished : status.vanished - vanished;
      if (more > 0) log.error("apps' processes in the App sandbox ended by themselves", { processes: more });
      vanished = status.vanished;
      if (status.killed.length > 0)
        await onKilled?.(status.killed).catch((error) =>
          log.error("an app whose code keeps being ended could not be Paused", { error: String(error) }),
        );
    }
    if (stopped) return;
    timer = setTimeout(read, everyMs);
    timer.unref();
  };
  void read();

  return {
    latest: () => latest,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
