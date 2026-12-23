/** The npm packages an app brings (ADR 0403 §8): what may be asked for, and what an install may leave behind. */
import type { Dirent } from "node:fs";
import { constants } from "node:fs";
import { lstat, opendir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AppBuildProblem } from "../protocol";

const problem = (text: string, file: string): AppBuildProblem => ({ kind: "packages", text, file });
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A version or a range of one, a tag, or another package of the registry's under this name. */
const FROM_REGISTRY = /^(npm:(@[\w.-]+\/)?[\w.-]+(@|$))?[\w.+~^<>=|*\s-]*$/;
/** The parts of a `package.json` that name packages. The build takes nothing else of it. */
const PARTS = ["dependencies", "devDependencies", "overrides"] as const;

export interface AskedPackages {
  /** The `package.json` the install runs on. */
  manifest: string;
  lockfile: string | null;
}

/** What the source asks to install, null where it is nothing. */
export function askedPackages(
  packageJson: string | undefined,
  lockfile: string | undefined,
): { asked: AskedPackages | null } | { problems: AppBuildProblem[] } {
  if (packageJson === undefined) return { asked: null };
  let manifest: unknown;
  try {
    manifest = JSON.parse(packageJson);
  } catch (error) {
    return { problems: [problem(`package.json is no JSON: ${(error as Error).message}`, "package.json")] };
  }
  if (!isObject(manifest)) return { problems: [problem("package.json holds no object.", "package.json")] };
  const problems: AppBuildProblem[] = [];
  const kept: Record<string, Record<string, string>> = {};
  for (const part of PARTS) {
    const of = manifest[part] ?? {};
    if (!isObject(of)) {
      problems.push(problem(`package.json: ${part} holds no object.`, "package.json"));
      continue;
    }
    for (const [name, from] of Object.entries(of)) {
      // The build brings the server's own copy, whatever an editor's folder has them at (ADR 0403 §13).
      if (name.startsWith("@agenteschat/")) continue;
      if (typeof from === "string" && FROM_REGISTRY.test(from)) kept[part] = { ...kept[part], [name]: from };
      else
        problems.push(
          problem(
            `package.json asks for ${name} from ${JSON.stringify(from)}. An app's packages come from the npm registry alone: name a version.`,
            "package.json",
          ),
        );
    }
  }
  if (lockfile !== undefined) problems.push(...lockProblems(lockfile));
  if (problems.length > 0) return { problems };
  if (!kept.dependencies && !kept.devDependencies) return { asked: null };
  return { asked: { manifest: JSON.stringify({ name: "app", private: true, ...kept }), lockfile: lockfile ?? null } };
}

/** What of a failed install's words is about a package that one of the app's packages asks for from elsewhere. */
export function elsewhereProblems(said: string): AppBuildProblem[] {
  return [...said.matchAll(/^error: (.[^@\s]*)@(\S+) failed to resolve$/gm)]
    .filter(([, , from]) => !FROM_REGISTRY.test(from as string))
    .map(([, name, from]) =>
      problem(
        `One of the app's npm packages asks for ${name} from ${JSON.stringify(from)}. An app's packages come from the npm registry alone, those its own packages need among them.`,
        "package.json",
      ),
    );
}

/** A lockfile names no server: an entry is a package's name and version, an empty address and a hash. */
export function lockProblems(text: string): AppBuildProblem[] {
  let packages: unknown;
  try {
    packages = (Bun.JSONC.parse(text) as Record<string, unknown>).packages ?? {};
  } catch (error) {
    return [problem(`bun.lock can't be read: ${(error as Error).message}`, "bun.lock")];
  }
  if (!isObject(packages)) return [problem("bun.lock holds no packages.", "bun.lock")];
  return Object.entries(packages).flatMap(([name, entry]) => {
    const [is, address, , hash] = Array.isArray(entry) ? entry : [];
    const version = typeof is === "string" ? is.slice(is.lastIndexOf("@") + 1) : "";
    if (!/^\d[\w.+-]*$/.test(version) || String(is).includes(":") || address !== "")
      return problem(
        `bun.lock takes ${name} from somewhere else than the npm registry: ${String(address || is)}.`,
        "bun.lock",
      );
    if (typeof hash !== "string" || !hash.startsWith("sha512-"))
      return problem(`bun.lock has no sha512 hash for ${name}.`, "bun.lock");
    return [];
  });
}

/** The lockfile with the address it was installed through taken out, so that it brings the same packages anywhere. */
export const withoutAddress = (lockfile: string, registry: string): string =>
  lockfile.replaceAll(new RegExp(`"${RegExp.escape(registry)}[^"]*"`, "g"), '""');

/** Reads a file an install left, where it is one: a link would be followed with this process's own rights. */
export async function readInstalled(path: string): Promise<string> {
  if (!(await lstat(path)).isFile()) throw new Error(`${path} is no file`);
  return readFile(path, { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW });
}

/** The native addons an install left, which no app may bring. */
export async function installedProblems(modules: string): Promise<AppBuildProblem[]> {
  const native = new Set<string>();
  const walk = async (dir: string, owner: string): Promise<void> => {
    let folder: AsyncIterable<Dirent>;
    try {
      folder = await opendir(dir);
    } catch {
      return;
    }
    for await (const one of folder) {
      const at = join(dir, one.name);
      if (one.isFile() && (one.name.endsWith(".node") || one.name === "binding.gyp")) native.add(owner);
      if (!one.isDirectory()) continue;
      const inModules = dir.endsWith("/node_modules");
      const isPackage =
        (inModules && !one.name.startsWith("@") && !one.name.startsWith(".")) || /\/node_modules\/@[^/]+$/.test(dir);
      await walk(at, isPackage ? await nameOf(at, one.name) : owner);
    }
  };
  await walk(modules, "");
  return [...native].map((name) =>
    problem(
      `${name} is a native addon, which no app can run: bring a package that is JavaScript alone.`,
      "package.json",
    ),
  );
}

async function nameOf(dir: string, fallback: string): Promise<string> {
  try {
    const { name, version } = JSON.parse(await readInstalled(join(dir, "package.json")));
    return `${name} ${version}`;
  } catch {
    return fallback;
  }
}
