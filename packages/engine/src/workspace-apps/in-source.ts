/**
 * What an app's code logged and what its page broke on, with each place of the built bundle named as a file and a line of
 * its source (ADR 0412 §7). Done as somebody reads it: an app that fails a thousand times has its map read by whoever looks,
 * and what was kept of it stays as its code wrote it. The map itself goes nowhere.
 */
import type { BlobStoreResolver } from "@agenteschat/adapters";
import { type PlaceInBundle, placesInSource } from "@agenteschat/adapters/app-sandbox/build/source-map";
import { and, type Database, eq, inArray, schema } from "@agenteschat/db";
import { AppFilesLostError, readAppFile } from "./files";
import type { AppVersion } from "./versions";

const { workspaceAppFiles, workspaceAppVersionFiles } = schema;

export interface InSourceDeps {
  db: Database;
  blobs: BlobStoreResolver;
}

/** As the runtime names a file of the bundle, and each browser the page's script (`appPageParts`): `app.js:12:34`. */
const PLACE = /(?<![\w./-])(?:file:\/\/\/bundle\/)?(app|page)\.js:(\d{1,9}):(\d{1,9})(?=[\s)]|$)/g;
/** A line of a stack that is only the platform's: its own modules beside the bundle. */
const OURS = /^\s+at [^\n]*\bfile:\/\/\/bundle\/(?!app\.js:)[\w-]+\.js:\d+:\d+\)?$/;
/** A mark in the place of a line that is the platform's too, though it stands in the app's bundle. */
const DROPPED = "\0";
const NAME_CHARS = 300;

/** A source as its map names it: the app's own files by their paths, an npm package's from its folder on. Null: the platform's. */
function fileOf(named: string): string | null {
  const its = named.lastIndexOf("node_modules/");
  if (its >= 0) return named.slice(its, its + NAME_CHARS);
  return named.startsWith("../") ? null : named.slice(0, NAME_CHARS);
}

/** `null`: the map says it is the platform's. `undefined`: it says nothing of it. */
type Named = string | null | undefined;
/** Where places were found, by the map's own row: a file there never changes. Whoever looks at a failure looks again. */
const known = new Map<string, Named>();
const KNOWN = 5000;
/** One map at a time in this process: each may be 32 MiB. */
let turn: Promise<unknown> = Promise.resolve();

async function namesOf(
  deps: InSourceDeps,
  { orgId, id }: Pick<AppVersion, "orgId" | "id">,
  places: Map<string, PlaceInBundle & { bundle: string }>,
): Promise<Map<string, Named>> {
  const paths = [...new Set([...places.values()].map(({ bundle }) => `${bundle}.js.map`))];
  const maps = await deps.db
    .select({ path: workspaceAppVersionFiles.path, file: workspaceAppFiles })
    .from(workspaceAppVersionFiles)
    .innerJoin(workspaceAppFiles, eq(workspaceAppFiles.id, workspaceAppVersionFiles.fileId))
    .where(
      and(
        eq(workspaceAppVersionFiles.versionId, id),
        eq(workspaceAppVersionFiles.orgId, orgId),
        eq(workspaceAppVersionFiles.role, "map"),
        inArray(workspaceAppVersionFiles.path, paths),
      ),
    );
  const named = new Map<string, Named>();
  for (const { path, file } of maps) {
    const its = [...places].filter(([, { bundle }]) => path === `${bundle}.js.map`);
    const keyOf = (place: string) => `${file.id} ${place}`;
    const unknown = its.filter(([place]) => !known.has(keyOf(place)));
    if (unknown.length > 0) {
      const map = await readAppFile(deps, orgId, file).catch((error) => {
        if (error instanceof AppFilesLostError) return null;
        throw error;
      });
      if (!map) continue;
      const found = placesInSource(
        map,
        unknown.map(([, place]) => place),
      );
      for (const [i, [place]] of unknown.entries()) {
        const at = found[i];
        const name = at && fileOf(at.file);
        const oldest = known.size >= KNOWN ? known.keys().next().value : undefined;
        if (oldest !== undefined) known.delete(oldest);
        known.set(keyOf(place), at ? name && `${name}:${at.line}:${at.column}` : undefined);
        named.set(place, known.get(keyOf(place)));
      }
    }
    for (const [place] of its) if (!named.has(place)) named.set(place, known.get(keyOf(place)));
  }
  return named;
}

/**
 * Each of `texts`, that this Version's code wrote, with its places named in the source, and the lines of a stack that are
 * the platform's left out. Where what was built of the Version is gone, a text stays as it is.
 */
export async function inSource(
  deps: InSourceDeps,
  version: Pick<AppVersion, "orgId" | "id">,
  texts: readonly string[],
): Promise<string[]> {
  const places = new Map<string, PlaceInBundle & { bundle: string }>();
  for (const text of texts)
    for (const [, bundle = "", line, column] of text.matchAll(PLACE))
      places.set(`${bundle}:${line}:${column}`, { bundle, line: Number(line), column: Number(column) });
  if (places.size === 0) return [...texts];
  const read = turn.then(() => namesOf(deps, version, places));
  turn = read.catch(() => {});
  const named = await read;
  if (named.size === 0) return [...texts];
  return texts.map((text) =>
    text
      .split("\n")
      .flatMap((line) => {
        if (OURS.test(line)) return [];
        const now = line.replace(PLACE, (found, bundle, row, column) => {
          const name = named.get(`${bundle}:${row}:${column}`);
          return name === null ? DROPPED : (name ?? found);
        });
        return now.includes(DROPPED) && /^\s+at |@/.test(line) ? [] : [now.replaceAll(DROPPED, "agentes.chat")];
      })
      .join("\n"),
  );
}

/** What an app's code said, with the Version that ran, until its places are named: a line of a log, an error, a page's. */
interface Built {
  /** Gone from what `inSourceOf` gives. */
  builtAs?: string | null;
}
export interface AppBuiltLine extends Built {
  level: string;
  text: string;
  at: string;
}
export const linesBuiltAs = <T extends { text: string }>({
  lines,
  versionId,
}: {
  lines: readonly T[];
  versionId: string | null;
}): (T & Built)[] => lines.map((line) => ({ ...line, builtAs: versionId }));

/** The words of one that may name places. */
const WORDS = ["text", "message", "stack"] as const;
const isBuilt = (one: object): one is Built & { [word in (typeof WORDS)[number]]?: unknown } => "builtAs" in one;
function builtIn(value: unknown, found: (Built & Record<string, unknown>)[]): void {
  if (typeof value !== "object" || value === null || value instanceof Date) return;
  if (isBuilt(value)) found.push(value as Built & Record<string, unknown>);
  for (const one of Object.values(value)) builtIn(one, found);
}

/**
 * What somebody reads of an app, with every place in it named in the source of the Version that ran (`builtAs`). It changes
 * `page` itself, which was just made of the database's rows, and gives it back.
 */
export async function inSourceOf<T>(deps: InSourceDeps, orgId: string, page: T): Promise<T> {
  const found: (Built & Record<string, unknown>)[] = [];
  builtIn(page, found);
  const by = new Map<string | null, typeof found>();
  for (const one of found) by.set(one.builtAs ?? null, [...(by.get(one.builtAs ?? null) ?? []), one]);
  for (const [version, its] of by) {
    const words = its.flatMap((one) =>
      WORDS.flatMap((word) => {
        const text = one[word];
        return typeof text === "string" ? [{ one, word, text }] : [];
      }),
    );
    const now = version
      ? await inSource(
          deps,
          { orgId, id: version },
          words.map(({ text }) => text),
        )
      : [];
    for (const [i, { one, word, text }] of words.entries()) one[word] = now[i] ?? text;
    for (const one of its) delete one.builtAs;
  }
  return page;
}
