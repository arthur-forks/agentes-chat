import type { AppSandbox, AppSandboxStatus } from "@agenteschat/adapters/app-sandbox";
import type { Logger } from "./logger";

const EVERY_MS = 30_000;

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
 * went down or came back, and which case of the kernel floor it runs under. One reading without an answer is no news
 * yet: it is how a restart looks.
 */
export function watchAppSandbox(
  sandbox: Pick<AppSandbox, "status">,
  log: Pick<Logger, "info" | "error">,
  everyMs = EVERY_MS,
): AppSandboxWatch {
  let latest: AppSandboxReading | null = null;
  let told: AppSandboxStatus["state"] | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const read = async () => {
    const status = await sandbox.status();
    if (stopped) return;
    const again = latest?.status.state === status.state;
    latest = { status, at: new Date() };
    if (status.state !== told && (status.state !== "unreachable" || again)) {
      told = status.state;
      if (status.state === "unreachable") {
        log.error("the App sandbox doesn't answer: Workspace apps don't run until it does");
      } else if (status.state === "unsupported") {
        log.error("the App sandbox runs no apps: its Linux is older than 6.7 or has no Landlock", { ...status });
      } else {
        log.info("the App sandbox runs Workspace apps", { ...status });
      }
    }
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
