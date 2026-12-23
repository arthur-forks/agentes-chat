import type { TFunction } from "i18next";
import type { ServerWorkspaceApps } from "../api/types";

/** The card of Settings › General on whether this server runs Workspace apps: which part says so, and what it says. */
export function serverWorkspaceApps(t: TFunction, { state, database, kernel }: ServerWorkspaceApps) {
  if (state === "database" && database)
    return {
      state: t("settings.workspaceApps.state.off"),
      wrong: true,
      part: t("settings.workspaceApps.database"),
      line: t(`settings.workspaceApps.databaseLine.${database}` as const),
    };
  const of = state === "database" ? "off" : state;
  return {
    state: t(`settings.workspaceApps.state.${of}` as const),
    wrong: of === "unreachable" || of === "unsupported",
    part: t("settings.workspaceApps.sandbox"),
    line: t(`settings.workspaceApps.line.${of}` as const, { kernel: kernel ?? "" }),
  };
}
