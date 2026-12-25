/**
 * The folder an agent edits a Workspace app's source in, on its own computer (ADR 0412 §2): what the server and the
 * runner say to each other of it (`app.folder`). The runner keeps each in `workspace-apps/` of the agent's own folder,
 * and reads and writes nothing outside it. What it says of one is whatever stands there: the server checks it as it
 * checks any source.
 */

/** Where they are, in the agent's own folder. */
export const APP_FOLDERS = "workspace-apps";
/** `<handle>-<8 of the app's id>`: the last part finds the folder again once the app has another handle. */
export const APP_FOLDER_NAME = /^[a-z0-9][a-z0-9-]{0,63}-[0-9a-f]{8}$/;

/** What one listing tells and one request carries. The server's own limits on a source come below these. */
export const APP_FOLDER_LIMITS = {
  /** Files, folders and whatever else, before the listing stops (`full`). */
  entries: 6000,
  /** What all their paths take. */
  pathBytes: 1024 * 1024,
  /** The largest file that is read at all. */
  fileBytes: 2_000_000,
  /** What is read to tell the files apart, together. */
  readBytes: 64 * 1024 * 1024,
  /** What the files of one `read` or one `write` come to: a frame takes 8 MiB, and base64 a third more than the file. */
  batchBytes: 4 * 1024 * 1024,
} as const;

/** A plain file of the folder. */
export interface AppFolderFile {
  /** Under the folder, split by `/`. */
  path: string;
  size: number;
  /** Of what it holds. Null: larger than any file that is read. */
  sha256: string | null;
}
/** What is in the folder and is no plain file of it: nothing of it was read. */
export interface AppFolderOther {
  path: string;
  /** `link`: it, or its other name, may be a file somewhere else. `special`: a device, a pipe, a socket. */
  is: "link" | "special" | "unreadable";
}
/** One file to write. `over`: the hash of the file it takes the place of, null where there has to be none. */
export interface AppFolderWrite {
  path: string;
  base64: string;
  over: string | null;
}

export type AppFolderRequest =
  | { action: "list" }
  | { action: "read"; paths: string[] }
  /** First what goes, then what comes. A file that isn't the one it says it takes the place of stays as it is. */
  | { action: "write"; remove: { path: string; over: string }[]; files: AppFolderWrite[] }
  /** Gives the whole folder another name, by which no app is found, with all that is in it. */
  | { action: "aside" };

export interface AppFolderReply {
  /** The folder on that computer, in full. Of `aside`: where it is now. */
  path: string;
  /** `list`: whether it is there. */
  exists?: boolean;
  /** `list`. `node_modules` (but in `reference/`), `.git` and the system's own files are left out. */
  files?: AppFolderFile[];
  others?: AppFolderOther[];
  /** `list`: it holds more than a listing tells. */
  full?: boolean;
  /** `read`, in the order asked for. Without `base64`: it isn't the plain file it was, or it holds a secret kept there. */
  read?: { path: string; base64?: string; why?: "changed" | "secret" }[];
  /** `write`: the files left as they were. */
  kept?: string[];
}
