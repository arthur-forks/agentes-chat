/**
 * Builds what the host writes into a frame before an app's page (ADR 0410 §1, §10): the core, as one script and one
 * stylesheet, the font inside it, and each opt-in piece's own. Nothing in it is a file the frame fetches.
 *
 *     bun packages/app-kit-runtime/scripts/build.ts <folder>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { BunPlugin } from "bun";
import { classesIn, cutCss, dropUnplayed, parseCss, printCss, type Rule, without } from "./css";

const ROOT = join(import.meta.dir, "..");
const REPO = join(ROOT, "../..");
const UI = join(REPO, "packages/ui");
const FRAME = join(ROOT, "src/frame");

export const PIECES = ["table", "chart", "date", "files", "things"] as const;
export type PieceName = (typeof PIECES)[number];

export interface Built {
  script: string;
  styles: string;
  /** Each module in the script and the bytes it takes there, the heaviest first. */
  modules: [path: string, bytes: number][];
}

export interface BuiltKit {
  core: Built;
  pieces: Record<PieceName, Built>;
  /** What lets a person mark an element: for a host to add, and never a page's to import. */
  marks: Built;
  /** The font as it stands in the core's styles, in base64: it has a budget of its own. */
  font: string;
}

async function bundle(entry: string, plugins: BunPlugin[] = []): Promise<Omit<Built, "styles">> {
  const out = await Bun.build({
    entrypoints: [join(FRAME, `${entry}.ts`)],
    target: "browser",
    format: "iife",
    minify: true,
    metafile: true,
    define: { "process.env.NODE_ENV": '"production"' },
    plugins,
  });
  const [script] = out.outputs;
  const output = Object.values(out.metafile?.outputs ?? {})[0];
  if (!script || !output) throw new Error(`Nothing was built of ${entry}.`);
  // Written into a page between script tags: nothing in it may close them.
  const text = (await script.text()).replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  const modules = Object.entries(output.inputs)
    .map(([path, { bytesInOutput }]): [string, number] => [relative(REPO, join(process.cwd(), path)), bytesInOutput])
    .filter(([, bytes]) => bytes > 0)
    .sort((a, b) => b[1] - a[1]);
  return { script: text, modules };
}

/**
 * Hands a piece the core's own modules in place of a second copy: whatever the core already carries comes off the
 * global it left. Two copies would be two React contexts, and a piece would find no page around it. A name a piece
 * takes that isn't there stops the build: add it to `src/frame/inner.ts`.
 */
async function fromCore(core: Omit<Built, "styles">): Promise<BunPlugin> {
  const carried = new Set(core.modules.map(([path]) => join(REPO, path)));
  const taking = async (place: string, module: string) => {
    const names = Object.keys(await import(module)).filter((name) => name !== "default");
    return `export const {${names.join(",")}} = globalThis.agentesKit.${place};`;
  };
  const sources: Record<string, string> = {
    react: await taking('modules["react"]', "react"),
    "react/jsx-runtime": await taking('modules["react/jsx-runtime"]', "react/jsx-runtime"),
    inner: await taking("inner", join(FRAME, "inner.ts")),
  };
  return {
    name: "from-core",
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
        if (path in sources) return { path, namespace: "core" };
        // Its parts are packages of their own, each taken whole: the core shares the ones the pieces use by name.
        if (path === "radix-ui") return { path: "inner", namespace: "core" };
        if (!importer) return undefined;
        return carried.has(Bun.resolveSync(path, dirname(importer))) ? { path: "inner", namespace: "core" } : undefined;
      });
      build.onLoad({ filter: /.*/, namespace: "core" }, ({ path }) => ({
        contents: sources[path] ?? "",
        loader: "js",
      }));
    },
  };
}

const read = (path: string) => readFileSync(path, "utf8");

/** The product's sheets in their own order, then the kit's: one list of rules. */
function sheets(): { frame: Rule[]; rules: Rule[] } {
  const styles = join(UI, "src/styles");
  const imported = [...read(join(styles, "index.css")).matchAll(/@import "\.\/([\w-]+\.css)"/g)].map((m) => m[1] ?? "");
  return {
    frame: parseCss(read(join(FRAME, "frame.css"))),
    rules: [...imported.map((name) => join(styles, name)), join(ROOT, "src/kit.css")].flatMap((p) => parseCss(read(p))),
  };
}

/** The Latin letters of the product's face. Every other script reads in the system's own. */
function latinFont(): string {
  const path = Bun.resolveSync("@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-normal.woff2", ROOT);
  return readFileSync(path).toString("base64");
}

/** In a layer, so that a page's own classes win over the kit's whatever their weight. */
const layered = (rules: readonly Rule[]) => `@layer kit{${printCss(rules)}}`;

export async function buildKit(): Promise<BuiltKit> {
  const core = await bundle("core");
  const plugin = await fromCore(core);
  const pieces = await Promise.all(PIECES.map(async (name) => [name, await bundle(name, [plugin])] as const));

  const marks = { ...(await bundle("marking")), styles: printCss(parseCss(read(join(FRAME, "marking.css")))) };

  const { frame, rules } = sheets();
  const font = latinFont();
  const cut = (script: string) => dropUnplayed(cutCss(rules, classesIn(script)));
  const own = cut(core.script);
  const styles = `${printCss(frame).replace("data:font/woff2;base64,", `$&${font}`)}${layered(own)}`;
  return {
    core: { ...core, styles },
    pieces: Object.fromEntries(
      // Its rules may name the core's classes beside its own.
      pieces.map(([name, piece]) => [
        name,
        { ...piece, styles: layered(without(cut(core.script + piece.script), own)) },
      ]),
    ) as BuiltKit["pieces"],
    marks,
    font,
  };
}

if (import.meta.main) {
  const folder = process.argv[2];
  if (!folder) throw new Error("Say which folder to write the kit in.");
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const { core, pieces, marks } = await buildKit();
  for (const [name, { script, styles, modules }] of Object.entries({ core, ...pieces, marks })) {
    writeFileSync(join(folder, `${name}.js`), script);
    writeFileSync(join(folder, `${name}.css`), styles);
    writeFileSync(join(folder, `${name}.modules.txt`), modules.map(([path, bytes]) => `${bytes}\t${path}`).join("\n"));
  }
}
