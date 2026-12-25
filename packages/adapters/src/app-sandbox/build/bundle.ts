/**
 * The bundling stage (ADR 0403 §7), a program of its own: Bun's bundler makes the server bundle for the runtime and the
 * page's one script. A macro in the source runs in here, so this process is closed like an app's, writes only to the
 * files it was handed open, and is believed in nothing (`pipeline.ts`).
 *
 *     bun bundle.ts '<BundleJob>'
 */
import { readFileSync, writeSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { BuildArtifact, BunPlugin } from "bun";
import type { ReplacedPackage } from "../protocol";
import { inAscii, NOT_ASCII } from "./ascii";
import { REPLACED } from "./replaced";
import { rewritten } from "./source-map";
import type { BUNDLE_LIMITS } from "./wire";

export interface BundleJob {
  /** The app's source, its npm packages in a `node_modules` above it. */
  source: string;
  page: boolean;
  /** The Authoring package's own files, by what a source imports them as. */
  app: { entry: string; serve: string; runtime: string; replaced: string };
  /** The names of Node's modules that a package may ask for without `node:`. */
  builtins: string[];
  /** The most of each file: this process may read no module outside its own folder, where they are. */
  limits: typeof BUNDLE_LIMITS;
}
/** The files this program is handed open, in this order. */
export const BUNDLE_FILES = ["report.json", "app.js", "app.js.map", "page.js", "page.js.map"] as const;
export interface BundleReport {
  /** The bytes of each. */
  sizes: Record<keyof typeof BUNDLE_LIMITS, number>;
  /** The opt-in pieces of the App kit the page imports. */
  pieces: string[];
  /** The npm packages in the server bundle, or the page's script, by the bytes they take there. */
  packages: { app: [name: string, bytes: number][]; page: [name: string, bytes: number][] };
  /** The npm packages the platform's own modules stand in for in the server bundle, by name. */
  replaced: ReplacedPackage[];
}

const KIT = "@agenteschat/app-kit";
/** What the platform puts in a page's frame before its script, by the name a page imports it as. */
const FRAME = /^(react|react\/jsx-(dev-)?runtime|@agenteschat\/app-kit(\/(table|chart|date|files|things))?)$/;
const PACKAGE = /^.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//;

/** A package's version by its folder, null where there is none. */
function versionIn(folder: string): string | null {
  try {
    return String(JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version);
  } catch {
    return null;
  }
}
/** The version of `name` that a file gets, found as Node finds it. */
function versionFor(file: string, name: string): string | null {
  for (let at = dirname(file); ; at = dirname(at)) {
    const version = versionIn(join(at, "node_modules", name));
    if (version !== null || at === dirname(at)) return version;
  }
}
/** Who a file belongs to: a package with its version, or the app itself. */
function ownerOf(file: string): string {
  const [inside, name] = PACKAGE.exec(file) ?? [];
  return inside && name ? `${name} ${versionIn(inside) ?? ""}`.trim() : "the app";
}

/** What the runtime has by itself, what the platform has a module of its own for, and what no bundle may ask for. */
const forRuntime = ({ app, builtins }: BundleJob, replaced: Map<string, ReplacedPackage>): BunPlugin => ({
  name: "for-the-runtime",
  setup(build) {
    build.onResolve({ filter: /^@agenteschat\/app$/ }, () => ({ path: app.entry }));
    build.onResolve({ filter: /runtime\.js$/ }, ({ path, importer }) =>
      join(importer, "..", path) === app.runtime ? { path: "./runtime.js", external: true } : undefined,
    );
    build.onResolve({ filter: /^bun(:|$)/ }, ({ path }) => {
      throw new Error(`${path} is Bun's own, and an app doesn't run on Bun`);
    });
    build.onResolve({ filter: /^cloudflare:/ }, ({ path }) => ({ path, external: true }));
    build.onResolve({ filter: /^[^./]/ }, ({ path, kind, importer }) => {
      const ours = Object.hasOwn(REPLACED, path) ? REPLACED[path] : undefined;
      if (ours) {
        const name = path.replace(/\/polyfill$/, "");
        const known = replaced.get(name) ?? { name, version: versionFor(importer, name), askedBy: [] };
        replaced.set(name, { ...known, askedBy: [...new Set([...known.askedBy, ownerOf(importer)])].sort() });
        const module = join(app.replaced, ours.module);
        // By one path Bun takes the two for one module, and a package gets an object where it calls a function.
        return kind === "require-call" ? { path: `required:${module}`, namespace: "replaced" } : { path: module };
      }
      // What it brings for browsers is their own FormData, which takes no Buffer for a file and has no `getHeaders()`.
      if (path === "form-data")
        try {
          return { path: Bun.resolveSync(path, dirname(importer)) };
        } catch {
          // Not installed: the bundler says so, or leaves it to the package that asks for it in a `try`.
          return undefined;
        }
      if (!path.startsWith("node:") && !builtins.includes(path)) return undefined;
      const name = path.startsWith("node:") ? path : `node:${path}`;
      // The runtime refuses a `require()` it finds in a bundle, and answers this one.
      return kind === "require-call" ? { path: name, namespace: "builtin" } : { path: name, external: true };
    });
    // As a CommonJS package hands itself out: its main thing, with every other name on it and itself as `default`.
    build.onLoad({ filter: /.*/, namespace: "replaced" }, ({ path }) => ({
      contents: `import * as all from ${JSON.stringify(path.replace("required:", ""))};\nmodule.exports = Object.assign(all.default ?? {}, all);`,
      loader: "js",
    }));
    build.onLoad({ filter: /.*/, namespace: "builtin" }, ({ path }) => ({
      contents: `module.exports = process.getBuiltinModule(${JSON.stringify(path)});`,
      loader: "js",
    }));
  },
});

const forFrame = (pieces: Set<string>): BunPlugin => ({
  name: "for-the-frame",
  setup(build) {
    build.onResolve({ filter: FRAME }, ({ path }) => {
      if (path.startsWith(`${KIT}/`)) pieces.add(path.slice(KIT.length + 1));
      return { path, namespace: "frame" };
    });
    build.onLoad({ filter: /.*/, namespace: "frame" }, ({ path }) => ({
      contents: `module.exports = globalThis.agentesKit.modules[${JSON.stringify(path)}];`,
      loader: "js",
    }));
    build.onResolve({ filter: /^react-dom(\/|$)/ }, () => {
      throw new Error(
        "a page can't import react-dom: the platform draws it, so export its component and leave it there",
      );
    });
    build.onResolve({ filter: /^@agenteschat\/app(\/|$)/ }, () => {
      throw new Error("a page can't import @agenteschat/app: it calls the app's tools through @agenteschat/app-kit");
    });
  },
});

type Message = { message?: string; position?: { file: string; line: number; column: number; lineText: string } | null };

/** The bundler's errors, each with its place and its line of source. */
function errorsOf(logs: readonly unknown[], source: string): string {
  return logs
    .map((log) => {
      const { message = String(log), position } = log as Message;
      if (!position?.file) return `error: ${message}`;
      const { file, line, column, lineText } = position;
      return `${relative(source, file)}(${line},${column}): error: ${message}\n\n${lineText}`;
    })
    .join("\n\n");
}

/** The names of the packages in an output, the largest first. */
function weigh(inputs: Record<string, { bytesInOutput: number }>): [string, number][] {
  const bytes = new Map<string, number>();
  for (const [path, { bytesInOutput }] of Object.entries(inputs)) {
    const name = PACKAGE.exec(`/${path}`)?.[1];
    if (name) bytes.set(name, (bytes.get(name) ?? 0) + bytesInOutput);
  }
  return [...bytes].sort((a, b) => b[1] - a[1]).slice(0, 5);
}

/** A bundle and its map. `last`: what is written another way in what the bundler printed, which its map is to know of. */
async function bundle(
  job: BundleJob,
  code: string,
  options: Partial<Bun.BuildConfig>,
  plugin: BunPlugin,
  last: [pattern: RegExp, by: (found: string) => string],
) {
  const entry = join(job.source, "..", "entry.ts");
  const result = await Bun.build({
    entrypoints: [entry],
    files: { [entry]: code },
    target: "browser",
    sourcemap: "external",
    metafile: true,
    throw: false,
    plugins: [plugin],
    ...options,
  } as Bun.BuildConfig);
  if (!result.success) {
    console.error(errorsOf(result.logs, job.source));
    process.exit(1);
  }
  const of = (kind: BuildArtifact["kind"]) => result.outputs.find((output) => output.kind === kind)?.text() ?? "";
  const map = JSON.parse(await of("sourcemap"));
  // The source is kept with the Version, so its map doesn't carry it again.
  delete map.sourcesContent;
  map.sources = map.sources.map((path: string) => relative(job.source, join(job.source, "..", path)));
  const [output] = Object.values(result.metafile?.outputs ?? {});
  const { text, mappings } = rewritten(await of("entry-point"), map.mappings, ...last);
  return { text, map: JSON.stringify({ ...map, mappings }), packages: weigh(output?.inputs ?? {}) };
}

if (import.meta.main) {
  const job = JSON.parse(process.argv[2] as string) as BundleJob;
  const { source, app } = job;
  const at = (file: string) => JSON.stringify(join(source, file));

  const replaced = new Map<string, ReplacedPackage>();
  const server = await bundle(
    job,
    `import app from ${at("index.ts")};\nimport { serve } from ${JSON.stringify(app.serve)};\nexport default serve(app);\n`,
    {
      format: "esm",
      // A bundle has no address of its own in the runtime, and libraries take one from it as they load.
      define: { "import.meta.url": '"file:///app/app.js"' },
    },
    forRuntime(job, replaced),
    [NOT_ASCII, inAscii],
  );
  const pieces = new Set<string>();
  const page = job.page
    ? await bundle(
        job,
        `import Page from ${at("page.tsx")};\nglobalThis.agentesPage = Page;\n`,
        { format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' } },
        forFrame(pieces),
        // Written into a page between script tags: nothing in it may close them.
        [/<\/script|<!--/gi, (found) => `<\\${found.slice(1)}`],
      )
    : null;

  const made = {
    "app.js": server.text,
    "app.js.map": server.map,
    "page.js": page?.text ?? "",
    "page.js.map": page?.map ?? "",
  };
  const names = Object.keys(made) as (keyof typeof made)[];
  const files = names.map((name) => Buffer.from(made[name]));
  const report: BundleReport = {
    sizes: Object.fromEntries(names.map((name, i) => [name, files[i]?.byteLength])) as BundleReport["sizes"],
    pieces: [...pieces].sort(),
    packages: { app: server.packages, page: page?.packages ?? [] },
    replaced: [...replaced.values()].sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
  const isOver = names.some((name) => report.sizes[name] > job.limits[name]);
  for (const [i, data] of [Buffer.from(JSON.stringify(report)), ...(isOver ? [] : files)].entries())
    for (let done = 0; done < data.byteLength; ) done += writeSync(3 + i, data, done);
}
