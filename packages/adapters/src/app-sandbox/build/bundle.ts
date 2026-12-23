/**
 * The bundling stage (ADR 0403 §7), a program of its own: Bun's bundler makes the server bundle for the runtime and the
 * page's one script. A macro in the source runs in here, so this process is closed like an app's, writes only to the
 * files it was handed open, and is believed in nothing (`pipeline.ts`).
 *
 *     bun bundle.ts '<BundleJob>'
 */
import { writeSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, relative } from "node:path";
import type { BuildArtifact, BunPlugin } from "bun";
import { toAscii } from "./ascii";

export interface BundleJob {
  /** The app's source, its npm packages in a `node_modules` above it. */
  source: string;
  page: boolean;
  /** The Authoring package's own files, by what a source imports them as. */
  app: { entry: string; serve: string; runtime: string };
}
/** The files this program is handed open, in this order. */
export const BUNDLE_FILES = ["report.json", "app.js", "app.js.map", "page.js", "page.js.map"] as const;
export interface BundleReport {
  /** The opt-in pieces of the App kit the page imports. */
  pieces: string[];
  /** The npm packages in the server bundle, or the page's script, by the bytes they take there. */
  packages: { app: [name: string, bytes: number][]; page: [name: string, bytes: number][] };
}

const KIT = "@agenteschat/app-kit";
/** What the platform puts in a page's frame before its script, by the name a page imports it as. */
const FRAME = /^(react|react\/jsx-(dev-)?runtime|@agenteschat\/app-kit(\/(table|chart|date))?)$/;
const PACKAGE = /^.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//;

/** What the runtime has by itself, and what no bundle may ask for. */
const forRuntime = ({ app }: BundleJob): BunPlugin => ({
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
    build.onResolve({ filter: /^[^./]/ }, ({ path, kind }) => {
      if (!isBuiltin(path)) return undefined;
      const name = path.startsWith("node:") ? path : `node:${path}`;
      // The runtime refuses a `require()` it finds in a bundle, and answers this one.
      return kind === "require-call" ? { path: name, namespace: "builtin" } : { path: name, external: true };
    });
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

async function bundle(job: BundleJob, code: string, options: Partial<Bun.BuildConfig>, plugin: BunPlugin) {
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
  return { text: await of("entry-point"), map: JSON.stringify(map), packages: weigh(output?.inputs ?? {}) };
}

if (import.meta.main) {
  const job = JSON.parse(process.argv[2] as string) as BundleJob;
  const { source, app } = job;
  const at = (file: string) => JSON.stringify(join(source, file));

  const server = await bundle(
    job,
    `import app from ${at("index.ts")};\nimport { serve } from ${JSON.stringify(app.serve)};\nexport default serve(app);\n`,
    {
      format: "esm",
      // A bundle has no address of its own in the runtime, and libraries take one from it as they load.
      define: { "import.meta.url": '"file:///app/app.js"' },
    },
    forRuntime(job),
  );
  const pieces = new Set<string>();
  const page = job.page
    ? await bundle(
        job,
        `import Page from ${at("page.tsx")};\nglobalThis.agentesPage = Page;\n`,
        { format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' } },
        forFrame(pieces),
      )
    : null;

  const report: BundleReport = {
    pieces: [...pieces].sort(),
    packages: { app: server.packages, page: page?.packages ?? [] },
  };
  const made = [
    JSON.stringify(report),
    toAscii(server.text),
    server.map,
    // Written into a page between script tags: nothing in it may close them.
    page?.text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--") ?? "",
    page?.map ?? "",
  ];
  for (const [i, text] of made.entries()) {
    const data = Buffer.from(text);
    for (let done = 0; done < data.byteLength; ) done += writeSync(3 + i, data, done);
  }
}
