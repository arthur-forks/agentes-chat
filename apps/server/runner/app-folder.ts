import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, opendir, readdir, realpath, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import {
  APP_FOLDER_LIMITS,
  APP_FOLDER_NAME,
  APP_FOLDERS,
  type AppFolderFile,
  type AppFolderOther,
  type AppFolderReply,
  type AppFolderRequest,
} from "@agenteschat/adapters/app-folder";
import { errnoCode, RunnerError } from "./errors";

/**
 * The folder an agent edits a Workspace app's source in (ADR 0412 §2), in the agent's own folder. Whatever stands in it
 * is hostile, and may be changed by another program while it is read: nothing here follows a link, and a file is read
 * only as the plain file it is, checked on the descriptor it was opened with.
 */

const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes(errnoCode(error) ?? "");
/** The app's files are the ones the types' packages are among, so only those `node_modules` are listed. */
const leftOut = (rel: string, name: string) =>
  name === ".git" || name === ".DS_Store" || (name === "node_modules" && !rel.startsWith("reference/"));

/** Where `rel` is under `root`. It names a place inside it, or it is refused. */
function inFolder(root: string, rel: unknown): string {
  const parts = typeof rel === "string" ? rel.split("/") : [""];
  const odd = (part: string) =>
    part === "" ||
    part === "." ||
    part === ".." ||
    part.includes("\0") ||
    (process.platform === "win32" && /[\\:]/.test(part));
  if (parts.some(odd)) throw new RunnerError("bad_request", `${String(rel)} is no path in an app's folder`);
  return path.join(root, ...parts);
}

/** The app's folder, by its name or by the app's id at the end of it: the app may have had another handle. */
async function findFolder(workspaceReal: string, name: unknown): Promise<{ root: string; exists: boolean }> {
  if (typeof name !== "string" || !APP_FOLDER_NAME.test(name))
    throw new RunnerError("bad_request", "That is no app's folder");
  const all = path.join(workspaceReal, APP_FOLDERS);
  const own = async (dir: string) => {
    if ((await lstat(dir)).isDirectory() && (await realpath(dir)) === dir) return;
    throw new RunnerError("outside_workspace", `${dir} has to be a plain folder, and it isn't one. Nothing was read.`);
  };
  try {
    await own(all);
  } catch (error) {
    if (missing(error)) return { root: path.join(all, name), exists: false };
    throw error;
  }
  const there = await readdir(all);
  const suffix = name.slice(-9);
  const found = there.includes(name)
    ? name
    : there.find((other) => other.endsWith(suffix) && APP_FOLDER_NAME.test(other));
  if (!found) return { root: path.join(all, name), exists: false };
  await own(path.join(all, found));
  return { root: path.join(all, found), exists: true };
}

/**
 * What a plain file inside the folder holds; null for anything else, a file larger than `max` and one that was swapped
 * meanwhile. It is opened first and checked after: its path, with no link in it, still names the very file opened.
 */
async function readPlain(abs: string, max: number = APP_FOLDER_LIMITS.fileBytes): Promise<Buffer | null> {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const file = await open(abs, flags).catch(() => null);
  if (!file) return null;
  try {
    const opened = await file.stat({ bigint: true });
    if (!opened.isFile() || opened.nlink > 1n || opened.size > BigInt(max)) return null;
    const [real, now] = await Promise.all([realpath(abs), lstat(abs, { bigint: true })]);
    if (real !== abs || now.dev !== opened.dev || now.ino !== opened.ino) return null;
    // One byte more than it had: a file that grows meanwhile is no longer the one that was listed.
    const data = Buffer.alloc(Number(opened.size) + 1);
    let filled = 0;
    while (filled < data.byteLength) {
      const { bytesRead } = await file.read(data, filled, data.byteLength - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return filled > Number(opened.size) ? null : data.subarray(0, filled);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  } finally {
    await file.close();
  }
}

async function list(root: string, signal: AbortSignal): Promise<Pick<AppFolderReply, "files" | "others" | "full">> {
  const files: AppFolderFile[] = [];
  const others: AppFolderOther[] = [];
  let [entries, pathBytes, readBytes] = [0, 0, 0];
  /** False once it holds more than a listing tells. */
  const walk = async (abs: string, rel: string): Promise<boolean> => {
    try {
      // It may have become a link since it was seen.
      if ((await realpath(abs)) === abs) return await enter(abs, rel);
    } catch (error) {
      // Told as the folder is opened, or as its first entry is read.
      if (!missing(error) && !["EACCES", "EPERM"].includes(errnoCode(error) ?? "")) throw error;
    }
    others.push({ path: rel, is: "unreadable" });
    return true;
  };
  const enter = async (abs: string, rel: string): Promise<boolean> => {
    for await (const { name } of await opendir(abs)) {
      signal.throwIfAborted();
      const [at, its] = [path.join(abs, name), rel ? `${rel}/${name}` : name];
      if (leftOut(its, name)) continue;
      entries++;
      pathBytes += Buffer.byteLength(its);
      if (entries > APP_FOLDER_LIMITS.entries || pathBytes > APP_FOLDER_LIMITS.pathBytes) return false;
      const stat = await lstat(at).catch(() => null);
      if (!stat) {
        // Its name isn't text, or it went as the folder was read.
        others.push({ path: its, is: "unreadable" });
      } else if (stat.isDirectory()) {
        if (!(await walk(at, its))) return false;
      } else if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) {
        others.push({ path: its, is: "link" });
      } else if (!stat.isFile()) {
        others.push({ path: its, is: "special" });
      } else if (stat.size > APP_FOLDER_LIMITS.fileBytes) {
        files.push({ path: its, size: stat.size, sha256: null });
      } else {
        readBytes += stat.size;
        if (readBytes > APP_FOLDER_LIMITS.readBytes) return false;
        const data = await readPlain(at);
        if (data) files.push({ path: its, size: data.byteLength, sha256: digest(data) });
        else others.push({ path: its, is: "unreadable" });
      }
    }
    return true;
  };
  const whole = await walk(root, "");
  return { files, others, ...(whole ? {} : { full: true }) };
}

async function read(
  root: string,
  paths: unknown,
  redact: ((text: string) => string) | undefined,
): Promise<NonNullable<AppFolderReply["read"]>> {
  if (!Array.isArray(paths)) throw new RunnerError("bad_request", "paths is required");
  const places = paths.map((one) => [String(one), inFolder(root, one)] as const);
  const out: NonNullable<AppFolderReply["read"]> = [];
  let sum = 0;
  for (const [rel, abs] of places) {
    const data = await readPlain(abs);
    sum += data?.byteLength ?? 0;
    if (sum > APP_FOLDER_LIMITS.batchBytes) throw new RunnerError("too_large", "Too many files to read at once");
    const text = data?.toString("utf8");
    if (!data) out.push({ path: rel, why: "changed" });
    else if (redact && text !== undefined && redact(text) !== text) out.push({ path: rel, why: "secret" });
    else out.push({ path: rel, base64: data.toString("base64") });
  }
  return out;
}

/** The hash of what is at a path now: null where nothing is, `other` where it is no plain file we would read. */
async function standsAt(abs: string): Promise<string | null | "other"> {
  try {
    await lstat(abs);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
  const data = await readPlain(abs);
  return data ? digest(data) : "other";
}

/** Whether every folder above `abs`, down from the root, is a plain one. `make`: the ones that aren't there are made. */
async function plainAbove(root: string, abs: string, make: boolean): Promise<boolean> {
  let at = root;
  for (const part of path.relative(root, path.dirname(abs)).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    const stat = await lstat(at).catch((error) => {
      if (missing(error)) return null;
      throw error;
    });
    if (stat && !stat.isDirectory()) return false;
    if (!stat && make) await mkdir(at, { mode: 0o755 });
    else if (!stat) return true;
  }
  return (await realpath(at)) === at;
}

async function write(
  root: string,
  { remove, files }: Extract<AppFolderRequest, { action: "write" }>,
): Promise<string[]> {
  if (!Array.isArray(remove) || !Array.isArray(files))
    throw new RunnerError("bad_request", "remove and files are required");
  const gone = remove.map((one) => ({ ...one, abs: inFolder(root, one.path) }));
  const come = files.map((one) => ({ ...one, abs: inFolder(root, one.path), data: Buffer.from(one.base64, "base64") }));
  if (come.reduce((sum, { data }) => sum + data.byteLength, 0) > APP_FOLDER_LIMITS.batchBytes)
    throw new RunnerError("too_large", "Too much to write at once");
  const kept = new Set<string>();
  await mkdir(root, { recursive: true });
  for (const { path: rel, over, abs } of gone) {
    const now = (await plainAbove(root, abs, false)) ? await standsAt(abs) : "other";
    if (now === null) continue;
    if (now !== over) {
      kept.add(rel);
      continue;
    }
    await rm(abs);
    // The folders it leaves empty go with it.
    for (let up = path.dirname(abs); up !== root; up = path.dirname(up)) {
      if (
        !(await rmdir(up).then(
          () => true,
          () => false,
        ))
      )
        break;
    }
  }
  for (const { path: rel, over, abs, data } of come) {
    const now = (await plainAbove(root, abs, true)) ? await standsAt(abs) : "other";
    if (now === digest(data)) continue;
    if (now !== (over ?? null)) {
      kept.add(rel);
      continue;
    }
    // Whole or not at all, and in place of what is there: a rename follows no link.
    const half = path.join(root, `.${randomUUID()}.tmp`);
    try {
      const file = await open(half, "wx", 0o644);
      await file.writeFile(data).finally(() => file.close());
      if ((await realpath(path.dirname(abs))) !== path.dirname(abs)) kept.add(rel);
      else await rename(half, abs);
    } finally {
      await rm(half, { force: true });
    }
  }
  return [...kept];
}

async function aside(root: string): Promise<string> {
  const taken = new Set(await readdir(path.dirname(root)));
  for (let n = 1; ; n++) {
    // The dot keeps it from ever being an app's folder again (`APP_FOLDER_NAME`).
    const name = `${path.basename(root)}.aside-${n}`;
    if (taken.has(name)) continue;
    const to = path.join(path.dirname(root), name);
    await rename(root, to);
    return to;
  }
}

export async function handleAppFolder(
  { workspaceReal, redact }: { workspaceReal: string; redact?: (text: string) => string },
  request: { folder: string } & AppFolderRequest,
  signal: AbortSignal,
): Promise<AppFolderReply> {
  const { root, exists } = await findFolder(workspaceReal, request.folder);
  if (request.action === "list") return { path: root, exists, ...(exists ? await list(root, signal) : { files: [] }) };
  if (request.action === "write") return { path: root, kept: await write(root, request) };
  if (request.action !== "read" && request.action !== "aside")
    throw new RunnerError("bad_request", "Unknown action on an app's folder");
  if (!exists) throw new RunnerError("not_found", "The app has no folder on this computer");
  if (request.action === "aside") return { path: await aside(root) };
  return { path: root, read: await read(root, request.paths, redact) };
}
