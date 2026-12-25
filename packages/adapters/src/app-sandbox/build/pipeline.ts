/**
 * A build, stage by stage (ADR 0403 §7): install, bundle, run once, type check. What confines a stage and watches its
 * memory is the App sandbox's (`BuildPlace`, `apps/server/app-sandbox/builds.ts`); the tests' fake runs the same stages
 * with nothing around them. Everything a stage left is read as an app's own words.
 */
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { lstat, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { PROTOCOL } from "@agenteschat/app/serve";
import { nonPrefixedNodeModules } from "@cloudflare/unenv-preset";
import { APP_BUILD_WORDS, APP_TYPESCRIPT_BYTES } from "../../app-guards";
import { appProgram } from "../program";
import type { AppAnswer, AppBuildProblem, AppProgram, BuildFacts, ReplacedPackage } from "../protocol";
import { isAscii } from "./ascii";
import { BUNDLE_FILES, type BundleJob, type BundleReport } from "./bundle";
import { type AppDeclaration, checkDeclaration } from "./declaration";
import {
  askedPackages,
  elsewhereProblems,
  installedProblems,
  lockProblems,
  readInstalled,
  withoutAddress,
} from "./packages";
import { REPLACED } from "./replaced";
import { megabytes } from "./source";
import { appTypes, TypesTooLarge } from "./types";
import { BUNDLE_LIMITS } from "./wire";

/** One program of a build, and all it is let do. */
export interface Stage {
  name: "install" | "bundle" | "types";
  /** The program first. It and the system's libraries are all it may execute. */
  command: string[];
  cwd: string;
  env?: Record<string, string>;
  /** Files and folders it may read. */
  reads: string[];
  /** A folder it may fill. No other stage writes anywhere but in the files it is handed open. */
  fills?: string;
  /** The one TCP port it may connect to. */
  port?: number;
  /** Files handed to it open for writing, from descriptor 3 on. */
  files?: string[];
  /** Where all it prints goes. */
  prints: string;
}
/** How a stage came out: its code or its signal, or what it was stopped for. */
export interface StageEnd {
  code: number | string | null;
  /** The bytes it could have held, which it passed. */
  memory?: number;
  outOfTime?: boolean;
}
/** Where a build runs. */
export interface BuildPlace {
  /** An empty folder of this build's own, on a disk. */
  dir: string;
  run(stage: Stage): Promise<StageEnd>;
  /** Starts the program with no way out, asks it what it declares, and ends it. */
  declare(program: AppProgram): Promise<AppAnswer>;
}

export class BuildRefused extends Error {
  constructor(readonly problems: AppBuildProblem[]) {
    super(problems.map(({ text }) => text).join("\n"));
  }
}

const resolved = (name: string, from = import.meta.dir) => realpathSync(Bun.resolveSync(name, from));
const folderOf = (name: string, from?: string) => dirname(resolved(`${name}/package.json`, from));
const versionOf = (folder: string): string => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version;

/** What the platform puts into every build, wherever its image keeps it. */
function toolchain() {
  const app = folderOf("@agenteschat/app");
  const kit = folderOf("@agenteschat/app-kit");
  const [react, node, typescript] = ["@types/react", "@types/node", "typescript"].map((name) => folderOf(name)) as [
    string,
    string,
    string,
  ];
  const compiler = join(folderOf(`@typescript/typescript-${process.platform}-${process.arch}`, typescript), "lib");
  return {
    app: {
      entry: join(app, "src/index.ts"),
      serve: join(app, "src/serve.ts"),
      runtime: join(app, "src/runtime.js"),
      replaced: join(app, "src/replaced"),
    },
    react,
    node,
    kit,
    compiler: join(compiler, "tsc"),
    bundler: join(import.meta.dir, "bundle.ts"),
    versions: { app: versionOf(app), kit: Number.parseInt(versionOf(kit), 10) },
    names: [
      ["@agenteschat/app", app],
      ["@agenteschat/app-kit", kit],
      ["@types/react", react],
      ["@types/node", node],
      ["zod", folderOf("zod", app)],
    ] as const,
    /** What the bundler reads beside the app, and what the compiler does. */
    bundles: [import.meta.dir, app, folderOf("zod", app)],
    types: [
      compiler,
      app,
      kit,
      folderOf("zod", app),
      react,
      node,
      folderOf("csstype", react),
      folderOf("undici-types", node),
    ],
  };
}
let found: ReturnType<typeof toolchain> | undefined;

const limitProblem = (limit: string, text: string): AppBuildProblem => ({ kind: "limit", limit, text });

export interface BuildInput {
  /** The folder the source was written to. Taken: the build moves it. */
  source: string;
  /** The names of its files. */
  files: ReadonlySet<string>;
  /** Where its npm packages come from. */
  registry: URL;
}

/** Builds the source in `place`, or throws `BuildRefused`. What it made is on the disk, by its names for the server. */
export async function buildApp(
  place: BuildPlace,
  { source: from, files, registry }: BuildInput,
): Promise<{ facts: Omit<BuildFacts, "peakBytes">; files: { name: string; path: string }[] }> {
  found ??= toolchain();
  const tools = found;
  const [install, work, out] = [join(place.dir, "install"), join(place.dir, "work"), join(place.dir, "out")];
  const source = join(work, "source");
  for (const dir of [work, out]) mkdirSync(dir);
  const read = (file: string) => (files.has(file) ? readFile(join(from, file), "utf8") : undefined);
  const made: { name: string; path: string }[] = [];

  /** Runs a stage, and gives what it printed where it failed. */
  const run = async (stage: Omit<Stage, "prints">): Promise<string | null> => {
    const prints = join(out, `${stage.name}.txt`);
    const { code, memory, outOfTime } = await place.run({ ...stage, prints });
    if (memory !== undefined) {
      const of = { install: "The install of its npm packages", bundle: "The bundler", types: "The type check" }[
        stage.name
      ];
      const text = `${of} needed more memory than the ${Math.floor(memory / 1024 / 1024)} MB there was for it: the app has too much source, or a package with too many types.`;
      throw new BuildRefused([limitProblem("memory", text)]);
    }
    if (outOfTime) throw new BuildRefused([limitProblem("time", "The build took longer than 120 seconds.")]);
    if (code === 0) return null;
    // More of it than is told, for the colours in it.
    const words = stripVTControlCharacters(
      await Bun.file(prints)
        .slice(0, 4 * APP_BUILD_WORDS)
        .text(),
    ).trim();
    return words.length > APP_BUILD_WORDS
      ? `${words.slice(0, APP_BUILD_WORDS)}\n… and more`
      : words || `it ended with ${code}`;
  };

  // 1. Install, in a folder that is its alone: of what it leaves there, only the lockfile and the packages go on.
  const packages = askedPackages(await read("package.json"), await read("bun.lock"));
  if ("problems" in packages) throw new BuildRefused(packages.problems);
  if (packages.asked) {
    const { manifest, lockfile } = packages.asked;
    mkdirSync(install);
    writeFileSync(join(install, "package.json"), manifest);
    if (lockfile !== null) writeFileSync(join(install, "bun.lock"), lockfile);
    writeFileSync(
      join(install, "bunfig.toml"),
      `[install]\nregistry = ${JSON.stringify(registry.href)}\nlinker = "hoisted"\n`,
    );
    const failed = await run({
      name: "install",
      command: [process.execPath, "install", "--ignore-scripts", "--no-progress", "--no-summary"],
      cwd: install,
      env: { HOME: install, TMPDIR: install, BUN_INSTALL_CACHE_DIR: join(install, ".cache"), DO_NOT_TRACK: "1" },
      reads: [],
      fills: install,
      port: Number(registry.port || 80),
    });
    if (failed !== null) {
      const elsewhere = elsewhereProblems(failed);
      if (elsewhere.length > 0) throw new BuildRefused(elsewhere);
      const text = failed.replaceAll(registry.href, "");
      throw new BuildRefused([{ kind: "packages", file: "package.json", text }]);
    }
    const modules = join(install, "node_modules");
    if (!(await lstat(modules)).isDirectory()) throw new Error("the install left no folder of packages");
    const locked = withoutAddress(await readInstalled(join(install, "bun.lock")), registry.href);
    const problems = [...(await installedProblems(modules)), ...lockProblems(locked)];
    if (problems.length > 0) throw new BuildRefused(problems);
    await writeFile(join(out, "bun.lock"), locked);
    made.push({ name: "bun.lock", path: join(out, "bun.lock") });
    await rename(modules, join(work, "node_modules"));
    rmSync(install, { recursive: true, force: true });
  }
  await rename(from, source);

  // 2. Bundle.
  const page = files.has("page.tsx");
  const job: BundleJob = {
    source,
    page,
    app: tools.app,
    // The list the runtime's makers keep, and not Bun's: that one has names of its own, such as `ws`.
    builtins: nonPrefixedNodeModules,
    limits: BUNDLE_LIMITS,
  };
  const bundled = await run({
    name: "bundle",
    command: [process.execPath, tools.bundler, JSON.stringify(job)],
    cwd: work,
    reads: [work, ...tools.bundles],
    files: BUNDLE_FILES.map((name) => join(out, name)),
  });
  if (bundled !== null) throw new BuildRefused([{ kind: "bundle", text: bundled }]);
  // The bundler wrote these, and whatever of the app's ran inside it.
  const report = await readReport(join(out, "report.json"));
  if (!report)
    throw new BuildRefused([
      { kind: "bundle", text: "The bundler was ended before it was done. A macro may not end the process it runs in." },
    ]);
  // It writes no file it says is over a limit, and what it says is not taken for the size of one it wrote.
  const sizeOf = (file: keyof typeof BUNDLE_LIMITS) => Math.max(report.sizes[file], statSync(join(out, file)).size);
  for (const [file, what, of] of [
    ["app.js", "server bundle", report.packages.app],
    ["page.js", "page's script", report.packages.page],
  ] as const) {
    const [size, most] = [sizeOf(file), BUNDLE_LIMITS[file]];
    if (size <= most) continue;
    const largest = of.map(([name, bytes]) => `${name} (${megabytes(bytes)})`).join(", ");
    const why = largest ? `The largest npm packages in it: ${largest}.` : "None of it is an npm package's.";
    const text = `The ${what} is ${megabytes(size)}. It may be ${megabytes(most)}. ${why}`;
    throw new BuildRefused([limitProblem(file === "app.js" ? "bundle_bytes" : "page_bytes", text)]);
  }
  for (const file of ["app.js.map", "page.js.map"] as const)
    if (sizeOf(file) > BUNDLE_LIMITS[file]) {
      const text = `A source map is ${megabytes(sizeOf(file))}. It may be ${megabytes(BUNDLE_LIMITS[file])}.`;
      throw new BuildRefused([limitProblem("map_bytes", text)]);
    }
  const bundle = await readFile(join(out, "app.js"));
  if (!isAscii(bundle))
    throw new BuildRefused([{ kind: "bundle", text: "The bundle holds letters that are not ASCII." }]);

  // 3. Run once.
  const program = appProgram(bundle.toString("latin1"));
  const answer = await place.declare(program);
  const said = answer.logs.map(({ text }) => text).join("\n");
  if (!answer.ok) {
    const { code, reason } = answer.error;
    if (code === "timed_out")
      throw new BuildRefused([
        limitProblem("declaration_time", "The app took longer than 5 seconds to say what it declares."),
      ]);
    if (reason === "memory")
      throw new BuildRefused([limitProblem("memory", "The app passed an app's memory limit as it loaded.")]);
    const text = said.replaceAll(`${place.dir}/`, "").slice(0, APP_BUILD_WORDS);
    throw new BuildRefused([{ kind: "load", text: `The app was built and did not load.\n${text}` }]);
  }
  const given = answer.value as { declaration?: unknown; problems?: unknown } | null;
  if (Array.isArray(given?.problems))
    throw new BuildRefused(given.problems.slice(0, 200).map((text) => ({ kind: "declaration", text: String(text) })));
  const checked = checkDeclaration(given?.declaration ?? {});
  if ("problems" in checked) throw new BuildRefused(checked.problems);
  const { declaration } = checked;

  // 4. The type check: the app's code and its page apart, each with the names of the place it runs in.
  const types = typesOf(declaration);
  const paths = { "@agenteschat/app": [tools.app.entry], "@agenteschat/app-kit": [join(tools.kit, "index.d.ts")] };
  const checks: [name: string, text: string, entry: string, options: object][] = [
    ["code", types.code, "index.ts", { lib: ["es2024", "webworker"], paths }],
    ...(page
      ? [
          [
            "page",
            types.page,
            "page.tsx",
            {
              lib: ["es2023", "dom", "dom.iterable"],
              jsx: "react-jsx",
              paths: {
                ...paths,
                "@agenteschat/app-kit/*": [join(tools.kit, "*.d.ts")],
                react: [join(tools.react, "index.d.ts")],
                "react/*": [join(tools.react, "*.d.ts")],
              },
            },
          ] satisfies [string, string, string, object],
        ]
      : []),
  ];
  const wrong: AppBuildProblem[] = [];
  for (const [name, text, entry, options] of checks) {
    const beside = name === "code" ? [join(tools.node, "index.d.ts")] : [];
    writeFileSync(join(work, `declared-${name}.ts`), text);
    writeFileSync(
      join(work, `tsconfig-${name}.json`),
      JSON.stringify({
        compilerOptions: { ...COMPILER, ...options },
        files: [...beside, `declared-${name}.ts`, `source/${entry}`],
      }),
    );
    const failed = await run({
      name: "types",
      command: [tools.compiler, "-p", `../tsconfig-${name}.json`, "--singleThreaded", "--pretty"],
      cwd: source,
      reads: [work, ...tools.types],
    });
    // The place first, as an editor's problem list has it: `index.ts(5,127): error`.
    if (failed === null) continue;
    let words = failed.replaceAll(/^(\S+):(\d+):(\d+) - error /gm, "$1($2,$3): error ");
    // The platform's own types, wherever its image has them, by the name the source imports them as.
    for (const [name, folder] of tools.names) words = words.replaceAll(relative(source, folder), name);
    wrong.push({ kind: "types", text: words });
  }
  if (wrong.length > 0) throw new BuildRefused(wrong);
  const kept = page ? BUNDLE_FILES.slice(1) : BUNDLE_FILES.slice(1, 3);
  for (const name of kept) made.push({ name, path: join(out, name) });
  const madeWith = { protocol: PROTOCOL, app: tools.versions.app, kit: page ? tools.versions.kit : null };
  return { facts: { declaration, pieces: report.pieces, replaced: report.replaced, madeWith }, files: made };
}

function typesOf(declaration: AppDeclaration) {
  try {
    return appTypes(declaration);
  } catch (error) {
    if (!(error instanceof TypesTooLarge)) throw error;
    const text = `The schemas of the app's tools and Durable functions come to more than ${megabytes(APP_TYPESCRIPT_BYTES)} of types: make them smaller, or take z.unknown() where the shape doesn't matter.`;
    throw new BuildRefused([limitProblem("typescript_bytes", text)]);
  }
}

/** Null: the bundler never got to it, or something else of the app's wrote there. */
async function readReport(path: string): Promise<BundleReport | null> {
  if (statSync(path).size > 64 * 1024) return null;
  try {
    const report: unknown = JSON.parse(await readFile(path, "utf8"));
    return isReport(report) ? report : null;
  } catch {
    return null;
  }
}

const isReport = (given: unknown): given is BundleReport => {
  const { sizes, pieces, packages, replaced } = (given ?? {}) as Partial<BundleReport>;
  const isList = (list: unknown) =>
    Array.isArray(list) && list.every((one) => typeof one?.[0] === "string" && typeof one[1] === "number");
  return (
    Object.keys(BUNDLE_LIMITS).every((file) => typeof sizes?.[file as keyof typeof BUNDLE_LIMITS] === "number") &&
    Array.isArray(pieces) &&
    pieces.every((piece) => ["table", "chart", "date", "files", "things"].includes(piece)) &&
    isList(packages?.app) &&
    isList(packages?.page) &&
    Array.isArray(replaced) &&
    replaced.every(isReplaced)
  );
};

/** A package's name, with its version after a space or the end. People and agents read it, so it holds no other text. */
const NAMED = /^(@[\w.-]{1,214}\/)?[\w.-]{1,214}( [\w.+-]{1,256})?$/;
const isReplaced = (given: unknown): given is ReplacedPackage => {
  const { name, version, askedBy } = (given ?? {}) as Partial<ReplacedPackage>;
  return (
    typeof name === "string" &&
    Object.hasOwn(REPLACED, name) &&
    (version === null || (typeof version === "string" && /^[\w.+-]{1,256}$/.test(version))) &&
    Array.isArray(askedBy) &&
    askedBy.every((by) => typeof by === "string" && (by === "the app" || NAMED.test(by)))
  );
};

/** The compiler's settings, the build's own: a source brings none. */
const COMPILER = {
  noEmit: true,
  strict: true,
  noUncheckedIndexedAccess: true,
  skipLibCheck: true,
  isolatedModules: true,
  resolveJsonModule: true,
  allowImportingTsExtensions: true,
  target: "es2023",
  module: "esnext",
  moduleResolution: "bundler",
  types: [],
};

/** The stage's files opened, and its command's standard streams with them: `Bun.spawn`'s `stdio`. */
export function openFiles({ prints, files = [] }: Stage): { stdio: (number | "ignore")[]; close: () => void } {
  const open = [prints, ...files].map((path) => openSync(path, "w", 0o600));
  const [printed, ...rest] = open as [number, ...number[]];
  return { stdio: ["ignore", printed, printed, ...rest], close: () => open.forEach((fd) => void closeSync(fd)) };
}
