/**
 * The kit as files the server hands to the hosts (ADR 0410 §10): each named by its own hash, so a host fetches it once
 * and keeps it, and one list of which file is what.
 *
 *     bun packages/app-kit-runtime/scripts/files.ts <the web app's folder>
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import kitPackage from "@agenteschat/app-kit/package.json";
import { type BuiltKit, buildKit } from "./build";

/** The major these files are of: the one a page's build recorded has to be the same (ADR 0410 §9). */
export const KIT_MAJOR = Number.parseInt(kitPackage.version, 10);

/** Where the web app's build puts them, beside its own. */
export const KIT_FOLDER = "app-kit";
export const KIT_LIST = "kit.json";

export interface KitOfMajor {
  major: number;
  /** The files of the core, of each piece by the name a build records for it, and of the marks. */
  parts: Record<string, { script: string; styles: string }>;
}
/** Today's major, and the one before it while pages still draw with it (`frozen.ts`). */
export interface KitList extends KitOfMajor {
  before?: KitOfMajor;
}
export interface KitFiles<List = KitOfMajor> {
  list: List;
  files: Map<string, string>;
}

export const fileNamed = (name: string, text: string, ending: "js" | "css") =>
  `${name}.${createHash("sha256").update(text).digest("hex").slice(0, 16)}.${ending}`;

export function kitFiles({ core, pieces, marks }: BuiltKit, before?: KitFiles): KitFiles<KitList> {
  const files = new Map<string, string>(before?.files);
  const named = (name: string, text: string, ending: "js" | "css") => {
    const file = fileNamed(name, text, ending);
    files.set(file, text);
    return file;
  };
  const parts = Object.entries({ core, ...pieces, marks }).map(([name, { script, styles }]) => [
    name,
    { script: named(name, script, "js"), styles: named(name, styles, "css") },
  ]);
  return { list: { major: KIT_MAJOR, parts: Object.fromEntries(parts), before: before?.list }, files };
}

if (import.meta.main) {
  const web = process.argv[2];
  if (!web) throw new Error("Say which folder the web app was built in.");
  const folder = join(web, KIT_FOLDER);
  mkdirSync(folder, { recursive: true });
  // By a name of its own: it reads this file's.
  const { kitBefore } = await import("./frozen");
  const { list, files } = kitFiles(await buildKit(), kitBefore());
  for (const [name, text] of files) writeFileSync(join(folder, name), text);
  writeFileSync(join(folder, KIT_LIST), JSON.stringify(list));
  console.log(
    `the App kit ${[list.before?.major, list.major].filter(Boolean).join(" and ")}: ${files.size} files in ${folder}`,
  );
}
