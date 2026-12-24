/** The one place that weighs what an app calls its files by (ADR 0415 §2). */
import { APP_FILE_PATH_BYTES } from "@agenteschat/adapters/app-guards";

/** Why the app's own code can't have what it asked, in words for its author: no refusal of the platform's. */
export class NotTaken extends Error {
  override name = "NotTaken";
}
/** No file is at the path. */
export class NoSuchFile extends Error {
  override name = "NoSuchFile";
  constructor(readonly path: string) {
    super(`no file at ${path}`);
  }
}

/** What a prefix may be too: the beginning of a path, cut anywhere. Null: nothing is wrong with it. */
function wrongInAnyOf(text: string): string | null {
  if (Buffer.byteLength(text) > APP_FILE_PATH_BYTES) return `is longer than ${APP_FILE_PATH_BYTES} bytes`;
  if (text.startsWith("/")) return "starts with a slash";
  if (/\p{Cc}/u.test(text)) return "holds a control character";
  // Half of a pair is no letter, and would be kept as another.
  if (/\p{Cs}/u.test(text)) return "holds a letter that is cut in half";
  return null;
}

/** The path as it was given: case counts, and nothing in it is mended. */
export function weighPath(path: unknown): string {
  if (typeof path !== "string" || path === "") throw new NotTaken("a file's path is a text, and not an empty one");
  const parts = path.split("/");
  const wrong =
    wrongInAnyOf(path) ??
    (parts.includes("") ? "has an empty part" : null) ??
    (parts.some((part) => part === "." || part === "..") ? 'has a part that is "." or ".."' : null);
  if (wrong) throw new NotTaken(`the path ${JSON.stringify(path.slice(0, 80))} ${wrong}`);
  return path;
}

/** The beginning of a path. Empty: every file. */
export function weighPrefix(prefix: unknown): string {
  if (typeof prefix !== "string") throw new NotTaken("a prefix is a text");
  const wrong = wrongInAnyOf(prefix);
  if (wrong) throw new NotTaken(`the prefix ${JSON.stringify(prefix.slice(0, 80))} ${wrong}`);
  return prefix;
}

/**
 * The first text after every one that begins with `prefix`, letter by letter as `collate "C"` has them, so that a prefix is
 * a range and no pattern: `%` and `_` are letters like any other. Null: there is none.
 */
export function afterPrefix(prefix: string): string | null {
  const letters = [...prefix];
  while (letters.length > 0) {
    const last = (letters.pop() as string).codePointAt(0) as number;
    // The halves of pairs aren't letters.
    if (last < 0x10ffff) return letters.join("") + String.fromCodePoint(last === 0xd7ff ? 0xe000 : last + 1);
  }
  return null;
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * The path with a mark to its name, "plan (2).pdf", whose end is cut where a path may be no longer. Null: its folder leaves
 * the name no room.
 */
export function markedPath(path: string, mark: string | number): string | null {
  const name = nameOf(path);
  const dot = name.lastIndexOf(".") > 0 ? name.lastIndexOf(".") : name.length;
  const [folder, end] = [path.slice(0, path.length - name.length), ` (${mark})${name.slice(dot)}`];
  const letters = [...name.slice(0, dot)];
  let over = Buffer.byteLength(folder + letters.join("") + end) - APP_FILE_PATH_BYTES;
  while (over > 0) {
    const last = letters.pop();
    if (last === undefined) return null;
    over -= Buffer.byteLength(last);
  }
  return letters.length > 0 ? folder + letters.join("") + end : null;
}
