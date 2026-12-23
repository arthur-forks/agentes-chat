import { APP_DATABASE_REASONS, type AppDatabases } from "@agenteschat/engine";
import type { Logger } from "./logger";
import type { AppExtras } from "./routes/app/extras";

export { APP_DATABASE_REASONS };

/** What each of them means, for whoever runs the server. */
export const APP_DATABASE_WHY =
  "`built_in`: the database built into the server keeps no apps. `version`: older than PostgreSQL 17. `roles`: the server's user may not create roles or schemas. `open`: it can't close the schema `public` and temporary tables to everyone. `pooler`: the address goes through a pooler that keeps no session. `pooler_small`: a pooler there gave three callers at once no connection. `unreachable`: the apps' login couldn't connect. `unsafe`: a check found that what keeps apps apart was changed; the log says what.";

const RETRY_MS = 60_000;
const CHECK_MS = 60 * 60_000;

/**
 * Has the apps' databases ready, and keeps the standing check going (ADR 0404 §5): every hour while they serve apps, and
 * every minute from the start while something keeps them from it, so that apps come back by themselves.
 */
export function watchAppDatabases(
  databases: Pick<AppDatabases, "start" | "check" | "status">,
  log: Pick<Logger, "error">,
  { retryMs = RETRY_MS, checkMs = CHECK_MS } = {},
): { stop(): void } {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const again = () => {
    if (stopped) return;
    timer = setTimeout(look, databases.status().state === "on" ? checkMs : retryMs);
    timer.unref();
  };
  const look = () =>
    (databases.status().state === "on" ? databases.check() : databases.start())
      .catch((error) => log.error("the apps' databases couldn't be checked", { error: String(error) }))
      .finally(again);
  void look();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/** Why this server's database keeps no apps, for its screens. Null: it does, or it is only starting. */
export function databaseFault(databases: AppExtras["appDatabases"]) {
  const status = databases?.status();
  return status?.state === "off" ? status.reason : null;
}
