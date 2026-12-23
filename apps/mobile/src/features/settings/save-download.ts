import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import { appHeaders, readCookie } from "@/lib/auth";
import { successHaptic } from "../shared/parts";

/** A file of the server's into the cache, then the share sheet, which saves it to Arquivos or sends it on. */
export async function saveDownload(url: string, name: string, mimeType: string) {
  if (!(await Sharing.isAvailableAsync())) throw new Error("sharing unavailable");
  const dir = new Directory(Paths.cache, "export");
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, name);
  if (file.exists) file.delete();
  const done = await File.downloadFileAsync(url, file, { headers: appHeaders(await readCookie()), idempotent: true });
  successHaptic();
  // On iOS the name already carries the extension; a MIME type there would add a second one.
  await Sharing.shareAsync(done.uri, Platform.OS === "android" ? { mimeType, dialogTitle: name } : {});
}
