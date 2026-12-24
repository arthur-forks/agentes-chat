/**
 * The names an app's files have inside a zip a person opens on their own computer (ADR 0415 §11): an app may call a file
 * what no Windows takes, and two files what a Mac calls the same.
 */

/** The most a file's own name may be on the computers people have. */
const NAME_BYTES = 255;
// biome-ignore lint/suspicious/noControlCharactersInRegex: what no file name may hold.
const REFUSED = /[\u0000-\u001f\u007f<>:"\\|?*]/g;
/** Windows keeps these for itself, whatever comes after a dot. */
const KEPT = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i;

/** What a name ends in from its last dot. None: a dot at its beginning, or an end too long to be one. */
function endOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
}
/** The name with `mark` before its end, cut so that it fits. */
function marked(name: string, mark: string): string {
  const end = endOf(name);
  const letters = [...name.slice(0, name.length - end.length)];
  let over = Buffer.byteLength(letters.join("") + mark + end) - NAME_BYTES;
  while (over > 0) over -= Buffer.byteLength(letters.pop() as string);
  return letters.join("") + mark + end;
}

/** One part of a path, as every computer takes it. */
export function plainName(part: string): string {
  const fits = marked(part.replace(REFUSED, "_").replace(KEPT, "$1_"), "");
  return fits.replace(/[. ]+$/, (end) => "_".repeat(end.length));
}

/** The same name to a computer that tells neither case nor how an accent is written apart. */
const same = (name: string) => name.normalize("NFC").toLowerCase().normalize("NFC");

/** The names given in one folder. As numbers, for a folder may hold a million: two of one number only cost a mark. */
class Given {
  private readonly names = new Set<number>();
  /** `name`, or it with a number where it is taken. */
  free(name: string): string {
    for (let n = 1; ; n++) {
      const one = n === 1 ? name : marked(name, ` (${n})`);
      const number = Number(BigInt(Bun.hash(same(one))) & 0x1fffffffffffffn);
      if (this.names.has(number)) continue;
      this.names.add(number);
      return one;
    }
  }
}

/**
 * Names for files that come by path, as `collate "C"` has them, so that all of a folder's come together: only the folders
 * the last one is in are remembered.
 */
export function archiveNames(): (path: string) => string {
  const root = { called: "", name: "", given: new Given() };
  const open = [root];
  return (path) => {
    const parts = path.split("/");
    const file = parts.pop() as string;
    let depth = 0;
    while (depth < parts.length && open[depth + 1]?.called === parts[depth]) depth++;
    open.length = depth + 1;
    for (const called of parts.slice(depth)) {
      const above = open.at(-1) ?? root;
      open.push({ called, name: `${above.name}${above.given.free(plainName(called))}/`, given: new Given() });
    }
    const its = open.at(-1) ?? root;
    return its.name + its.given.free(plainName(file));
  };
}
