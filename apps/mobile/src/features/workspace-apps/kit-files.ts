import type { ApiClient } from "@agenteschat/client";
import { Directory, File, Paths } from "expo-file-system";
import { serverUrl } from "@/lib/server";
import { safeFileName } from "../files/logic";

/**
 * The App kit's files kept on this phone (ADR 0410 §9): each is downloaded once, since its name holds its hash, and one
 * that comes takes the place of its older self. A folder for each server: one can't write what another's pages run.
 */
export async function keptKitFile(api: Pick<ApiClient, "workspaceApps">, path: string): Promise<string> {
  const name = safeFileName(path.slice(path.lastIndexOf("/") + 1));
  const folder = new Directory(Paths.cache, "app-kit", safeFileName(serverUrl()));
  const file = new File(folder, name);
  try {
    if (file.exists) return await file.text();
  } catch {
    // Unreadable: it comes again.
  }
  const text = await api.workspaceApps.kitFile(path);
  try {
    folder.create({ intermediates: true, idempotent: true });
    const [part, , type] = name.split(".");
    for (const old of folder.list())
      if (old instanceof File && old.name.startsWith(`${part}.`) && old.name.endsWith(`.${type}`)) old.delete();
    // Written beside it and then named: the phone may end the app halfway, and half a script would be kept for good.
    const whole = new File(folder, `${name}.part`);
    await whole.write(text);
    await whole.move(file);
  } catch {
    // No room on the phone: the page opens all the same.
  }
  return text;
}
