/** A build as the server asks for one, and what is the same whoever makes it: the App sandbox or the tests' fake. */
import { APP_BUILD_MS, APP_BUILD_WAIT_MS } from "../../app-guards";
import { appProgram } from "../program";
import type { AppBuildProblem, AppFailure, AppMadeWith, AppProgram, BuildReply, ReplacedPackage } from "../protocol";
import type { AppDeclaration } from "./declaration";
import { NpmMirror } from "./npm";
import { askedPackages } from "./packages";
import { type AppSourceFile, sourceProblems } from "./source";
import { BUNDLE_LIMITS, type Incoming, type NamedFile } from "./wire";

export interface AppBuild {
  orgId: string;
  appId: string;
  /** A rebuild the platform begins by itself: its computing isn't the app's (ADR 0413 §2). */
  byPlatform?: boolean;
  /** There is no such app yet, and there may never be one: an App package that somebody brings in (ADR 0403 §11). */
  isUnmade?: true;
  files: readonly AppSourceFile[];
  /** Gives the build up: `build` throws the signal's reason. */
  signal?: AbortSignal;
}

export interface BuiltApp {
  declaration: AppDeclaration;
  /** The opt-in pieces of the App kit its page imports. */
  pieces: string[];
  /** Its npm packages that the platform's own modules stand in for (`replacedLine` says one in words). */
  replaced: ReplacedPackage[];
  madeWith: AppMadeWith;
  /** What a process of it runs. */
  program: AppProgram;
  /** The page's one script. Null: it has no page. */
  page: Uint8Array | null;
  /** The source maps of the program's `app.js` and of the page's script. */
  maps: { app: Uint8Array; page: Uint8Array | null };
  /** The `bun.lock` its packages were installed by, which is the source's from now on. Null: it brings none. */
  lockfile: Uint8Array | null;
  /** The npm packages as the registry gave them, `<name>/-/<file>.tgz` each. */
  packages: NamedFile[];
  /** The most the build's processes held at any one time. */
  peakBytes: number;
}

/**
 * `problems`: what in the source has to change, each in words for whoever wrote it. `error`: no build was made and the
 * source is not at fault. `unreachable` with the reason `server_memory`: no memory came free for it in 5 minutes.
 */
export type AppBuildAnswer =
  | { ok: true; built: BuiltApp }
  | { ok: false; problems: AppBuildProblem[] }
  | { ok: false; error: AppFailure };

/** Past what a build may wait and take, how long the App sandbox gets to say so itself. */
export const BUILD_ANSWER_MS = APP_BUILD_WAIT_MS + APP_BUILD_MS + 30_000;

/** The files a build may give, by name, and the most of each. */
const FILES: Record<string, number> = { "bun.lock": 16 * 1024 * 1024, ...BUNDLE_LIMITS };

/** Reads a build's answer, no more of it than a build may give. */
export async function readBuilt(incoming: Incoming): Promise<{ reply: BuildReply; files: Map<string, Uint8Array> }> {
  const reply = await incoming.head<BuildReply>();
  const files = new Map<string, Uint8Array>();
  for (const { name, size } of reply.ok ? reply.files : []) {
    if (!(size <= (FILES[name] ?? -1))) throw new Error(`the App sandbox sent ${name}, of ${size} bytes`);
    files.set(name, await incoming.whole(size));
  }
  return { reply, files };
}

export async function withBuildChecks(
  { files, signal, byPlatform }: AppBuild,
  registry: string | null,
  run: (mirror: NpmMirror) => Promise<{ reply: BuildReply; files: Map<string, Uint8Array> }>,
): Promise<AppBuildAnswer> {
  signal?.throwIfAborted();
  const problems = sourceProblems(files);
  const text = (path: string) => {
    const file = files.find((one) => one.path === path);
    return file && new TextDecoder().decode(file.data);
  };
  const packages = askedPackages(text("package.json"), text("bun.lock"));
  if ("problems" in packages) problems.push(...packages.problems);
  else if (packages.asked && registry === null)
    problems.push({
      kind: "packages",
      file: "package.json",
      text: "This server takes no npm packages: whoever runs it has turned them off.",
    });
  if (problems.length > 0) return { ok: false, problems };

  const over = new AbortController();
  const mirror = new NpmMirror(registry?.replace(/\/+$/, "") ?? null, over.signal);
  try {
    const { reply, files: made } = await run(mirror);
    signal?.throwIfAborted();
    // The installer knows only that a package didn't come. Why, only the mirror does.
    if (!reply.ok && "problems" in reply && !mirror.problem && mirror.isAway && byPlatform)
      // Whoever asked for one tries again. The platform would hold it against the app (ADR 0403 §10).
      return { ok: false, error: { code: "unreachable", reason: "npm_registry", retryable: true } };
    if (!reply.ok) return "problems" in reply && mirror.problem ? { ok: false, problems: [mirror.problem] } : reply;
    const { checkDeclaration } = await import("./declaration");
    const checked = checkDeclaration(reply.facts.declaration);
    if ("problems" in checked) return { ok: false, problems: checked.problems };
    const [app, map] = [made.get("app.js"), made.get("app.js.map")];
    if (!app || !map) throw new Error("the App sandbox sent a build without its bundle");
    return {
      ok: true,
      built: {
        declaration: checked.declaration,
        pieces: reply.facts.pieces,
        replaced: reply.facts.replaced,
        madeWith: reply.facts.madeWith,
        program: appProgram(new TextDecoder("latin1").decode(app)),
        page: made.get("page.js") ?? null,
        maps: { app: map, page: made.get("page.js.map") ?? null },
        lockfile: made.get("bun.lock") ?? null,
        packages: mirror.packages,
        peakBytes: reply.facts.peakBytes,
      },
    };
  } finally {
    over.abort();
  }
}
