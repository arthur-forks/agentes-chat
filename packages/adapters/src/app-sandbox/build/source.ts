/** What an app's source has to be before anything of it is built (ADR 0403 §1, §7, §14). */
import { APP_SOURCE_BYTES, APP_SOURCE_FILE_BYTES, APP_SOURCE_FILES, APP_TYPESCRIPT_BYTES } from "../../app-guards";
import type { AppBuildProblem } from "../protocol";

/** One file of an app's source. */
export interface AppSourceFile {
  /** Under the source's root, split by `/`: `tools/orders.ts`. */
  path: string;
  data: Uint8Array;
}

export const isTypeScript = (path: string) => /\.[cm]?tsx?$/i.test(path);
const isDeclarations = (path: string) => /\.d\.([^/]+\.)?[cm]?ts$/i.test(path);

/** Names that Windows keeps for itself, whatever follows their first dot. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
/** What an App package says of itself lies there, beside the source it carries (ADR 0403 §11): no source may hold one. */
export const APP_PACKAGE_FILE = "agentes-app.json";
const PATH_BYTES = 512;
const NAME_BYTES = 255;

/** Why a path can't be written on every computer the source may be opened on, null where it can. */
export function pathProblem(path: string): string | null {
  if (path.toLowerCase() === APP_PACKAGE_FILE) return "an App package says there what app it carries";
  if (Buffer.byteLength(path) > PATH_BYTES) return `a path is at most ${PATH_BYTES} bytes`;
  if (path !== path.normalize("NFC")) return "its letters are not in their composed form (Unicode NFC)";
  for (const name of path.split("/")) {
    if (name === "" || name === "." || name === "..") return "a path is names split by single slashes, none . or ..";
    if (Buffer.byteLength(name) > NAME_BYTES) return `a name is at most ${NAME_BYTES} bytes`;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
    if (/[\x00-\x1f\x7f<>:"\\|?*]/.test(name)) return 'a name holds none of < > : " \\ | ? * and no control character';
    if (/[. ]$/.test(name)) return "a name doesn't end in a dot or a space";
    if (DEVICE.test(name)) return "Windows keeps that name for itself";
    if (name === "node_modules") return "node_modules is the build's own folder";
  }
  return null;
}

/** Rounded up, so that what is over a limit never reads as the limit. */
export const megabytes = (bytes: number) => `${Math.ceil((bytes / 1024 / 1024) * 10) / 10} MiB`;
const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;

/** What a source is refused for by how much it is, which can be told before any of it is read. */
export function sizeProblems(files: readonly { path: string; size: number }[]): AppBuildProblem[] {
  const problems: AppBuildProblem[] = [];
  const limit = (what: string, text: string, file?: string) =>
    problems.push({ kind: "limit", limit: what, text, file });
  if (files.length > APP_SOURCE_FILES)
    limit("source_files", `The source has ${files.length} files. An app may have ${APP_SOURCE_FILES}.`);
  const bytes = files.reduce((all, { size }) => all + size, 0);
  if (bytes > APP_SOURCE_BYTES)
    limit("source_bytes", `The source has ${megabytes(bytes)}. An app may have ${megabytes(APP_SOURCE_BYTES)}.`);
  for (const { path, size } of files)
    if (size > APP_SOURCE_FILE_BYTES)
      limit("file_bytes", `${path} has ${megabytes(size)}. One file may have 2,000,000 bytes.`, path);
  return problems;
}

/** Everything the source is refused for by its files alone. */
export function sourceProblems(files: readonly AppSourceFile[]): AppBuildProblem[] {
  const problems = sizeProblems(files.map(({ path, data }) => ({ path, size: data.byteLength })));
  const limit = (what: string, text: string, file?: string) =>
    problems.push({ kind: "limit", limit: what, text, file });
  const sum = (of: readonly AppSourceFile[]) => of.reduce((all, { data }) => all + data.byteLength, 0);
  const typed = sum(files.filter(({ path }) => isTypeScript(path)));
  if (typed > APP_TYPESCRIPT_BYTES)
    limit(
      "typescript_bytes",
      `The source has ${megabytes(typed)} of TypeScript. An app may have ${megabytes(APP_TYPESCRIPT_BYTES)}: keep data in the App database or in a file that isn't TypeScript.`,
    );

  /** Every file and every folder above one, by its name in small letters. */
  const taken = new Map<string, { at: string; isFile: boolean }>();
  for (const { path, data } of files) {
    const why = pathProblem(path);
    if (why) problems.push({ kind: "path", file: path, text: `${path} can't be a path of the source: ${why}.` });
    const names = path.split("/");
    const clash = names.map((_, i) => {
      const [at, isFile] = [names.slice(0, i + 1).join("/"), i === names.length - 1];
      const other = taken.get(at.toLowerCase());
      if (!other) taken.set(at.toLowerCase(), { at, isFile });
      return other && (other.at !== at || other.isFile || isFile) ? other.at : null;
    });
    const other = clash.find((at) => at !== null);
    if (other) {
      const text = `${path} and ${other} are one path on some computers: capital letters alone tell no two apart.`;
      problems.push({ kind: "path", file: path, text });
    }
    if (isDeclarations(path))
      problems.push({
        kind: "types",
        file: path,
        text: `${path} is a type declaration file. The compiler doesn't check one, so a mistake in it hides others: write its types in a .ts file.`,
      });
    else if (isTypeScript(path)) {
      const text = new TextDecoder().decode(data);
      const at = text.search(/@ts-nocheck/i);
      if (at >= 0)
        problems.push({
          kind: "types",
          file: path,
          line: lineOf(text, at),
          text: `${path}, line ${lineOf(text, at)}: @ts-nocheck turns the type check off. Take it out and mend what the compiler finds.`,
        });
    }
  }
  if (!files.some(({ path }) => path === "index.ts"))
    problems.push({
      kind: "source",
      text: "There is no index.ts: an app is one, with defineApp({ … }) as its default export.",
    });
  return problems;
}
