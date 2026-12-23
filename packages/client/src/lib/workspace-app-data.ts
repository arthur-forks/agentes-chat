import type { TFunction } from "i18next";
import type { WorkspaceAppDownload } from "../api/types";
import { formatBytes } from "./files";
import { clockAt } from "./format";

/** Where the file of an app's tables stands, in a line (ADR 0404). None while it was never asked for or is on its way. */
export function appDataLine(t: TFunction, locale: string, download: WorkspaceAppDownload | null): string | undefined {
  if (download?.state === "failed") return t("settings.import.apps.failed");
  if (download?.state !== "ready") return undefined;
  const size = formatBytes(locale, download.size ?? 0);
  return t("settings.import.apps.ready", { size, date: clockAt(locale, download.expiresAt) });
}
