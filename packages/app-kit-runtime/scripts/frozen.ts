/**
 * The App kit's major before today's, which the pages built with it go on drawing with for 12 months (ADR 0410 §9). It is
 * kept as it was built: `frozen/<major>/`, its files named by their own hash beside the list `kit.json`. A new major
 * begins by freezing the one there is, before anything of the kit changes:
 *
 *     bun packages/app-kit-runtime/scripts/frozen.ts
 *
 * A security fix is built from the commit that froze it, and frozen again over it. The product's colors and sizes aren't
 * in it for good: today's are written after its own, so that a page of either major looks like the app around it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_KITS } from "@agenteschat/adapters/app-guards";
import { buildKit } from "./build";
import { parseCss, printCss } from "./css";
import { fileNamed, KIT_LIST, KIT_MAJOR, type KitFiles, type KitOfMajor, kitFiles } from "./files";

const FROZEN = join(import.meta.dir, "../frozen");
const TOKENS = join(import.meta.dir, "../../ui/src/styles/tokens.css");
const TOPICS = join(import.meta.dir, "../../app/skills");

export function freeze({ list, files }: KitFiles, folder = join(FROZEN, `${list.major}`)): void {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of files) writeFileSync(join(folder, name), text);
  writeFileSync(join(folder, KIT_LIST), `${JSON.stringify(list, null, 2)}\n`);
}

const listOf = (folder: string) => JSON.parse(readFileSync(join(folder, KIT_LIST), "utf8")) as KitOfMajor;
/** `core.js` of `core.0123456789abcdef.js`: a file's name without its hash. */
const plain = (file: string) => file.replace(/\.[0-9a-f]{16}\./, ".");

/** A frozen major as it is served: its scripts as they were, and today's tokens after its styles. */
export function thawed(folder: string): KitFiles {
  const { major, parts } = listOf(folder);
  const tokens = `@layer kit{${printCss(parseCss(readFileSync(TOKENS, "utf8")))}}`;
  const files = new Map<string, string>();
  const read = (file: string, after = "") => {
    const text = readFileSync(join(folder, file), "utf8") + after;
    const [name, ending] = plain(file).split(".") as [string, "js" | "css"];
    const named = fileNamed(name, text, ending);
    files.set(named, text);
    return named;
  };
  const served = Object.entries(parts).map(([name, { script, styles }]) => [
    name,
    { script: read(script), styles: read(styles, name === "core" ? tokens : "") },
  ]);
  return { list: { major, parts: Object.fromEntries(served) }, files };
}

/** The major before today's, while the release still serves it. */
export function kitBefore(kits: readonly number[] = APP_KITS, frozen = FROZEN): KitFiles | undefined {
  const before = kits.at(-2);
  return before === undefined ? undefined : thawed(join(frozen, `${before}`));
}

/** What is wrong with the majors a release says it serves, in words. */
export function frozenWrong(
  { kits = APP_KITS, today = KIT_MAJOR, frozen = FROZEN, topics = TOPICS } = {} as {
    kits?: readonly number[];
    today?: number;
    frozen?: string;
    topics?: string;
  },
): string[] {
  const wrong: string[] = [];
  if (kits.at(-1) !== today)
    wrong.push(`The App kit is of major ${today}, and the newest of APP_KITS (app-guards.ts) is ${kits.at(-1)}.`);
  if (kits.length > 2)
    wrong.push(`APP_KITS names ${kits.length} majors: a server serves today's and the one before (ADR 0410 §9).`);
  if (today > 1 && !existsSync(join(topics, `kit-${today}.md`)))
    wrong.push(`The Building guide has no kit-${today}.md: say there how a page moves to this major (ADR 0412 §13).`);
  for (const major of kits.slice(0, -1)) {
    const folder = join(frozen, `${major}`);
    if (!existsSync(join(folder, KIT_LIST))) {
      wrong.push(`The App kit ${major} is served and isn't in ${folder}: see frozen.ts.`);
      continue;
    }
    const there = new Set(readdirSync(folder));
    for (const file of Object.values(listOf(folder).parts).flatMap(({ script, styles }) => [script, styles])) {
      const [name, , ending] = file.split(".") as [string, string, "js" | "css"];
      if (!there.has(file)) wrong.push(`The App kit ${major} lost ${file}.`);
      else if (fileNamed(name, readFileSync(join(folder, file), "utf8"), ending) !== file)
        wrong.push(`${file} of the App kit ${major} was changed: it is frozen as it was built (ADR 0410 §9).`);
    }
  }
  return wrong;
}

if (import.meta.main) {
  freeze(kitFiles(await buildKit()));
  console.log(`the App kit ${KIT_MAJOR} is in ${join(FROZEN, `${KIT_MAJOR}`)}`);
}
