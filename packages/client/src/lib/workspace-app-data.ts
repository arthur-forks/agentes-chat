import type { TFunction } from "i18next";
import type { WorkspaceAppDownload, WorkspaceAppZip } from "../api/types";
import { formatBytes } from "./files";
import { clockAt } from "./format";

/** Where a zip of an app's data stands, in a line (ADR 0404, ADR 0415). None while it was never asked for or is on its way. */
export function appDataLine(t: TFunction, locale: string, download: WorkspaceAppDownload | null): string | undefined {
  if (download?.state === "failed") return t("settings.import.apps.failed");
  if (download?.state !== "ready") return undefined;
  const size = formatBytes(locale, download.size ?? 0);
  const ready = t("settings.import.apps.ready", { size, date: clockAt(locale, download.expiresAt) });
  if (!download.leftOut) return ready;
  const files = new Intl.NumberFormat(locale).format(download.leftOut);
  return `${ready} ${t("workspaceApps.manage.takeFiles.leftOut", { count: download.leftOut, files })}`;
}

/** The folder above another, null where it is of the first level. Both end in a slash. */
export const folderAbove = (folder: string): string | null => {
  const at = folder.lastIndexOf("/", folder.length - 2);
  return at < 0 ? null : folder.slice(0, at + 1);
};
/** What a folder is called, without those it is in. */
export const folderName = (folder: string): string => folder.slice((folderAbove(folder) ?? "").length, -1);

/** What a zip of an app's data is saved as. */
export const appZipName = (handle: string, what: WorkspaceAppZip["what"]): string =>
  `${handle}${what === "files" ? "-files" : ""}.zip`;
