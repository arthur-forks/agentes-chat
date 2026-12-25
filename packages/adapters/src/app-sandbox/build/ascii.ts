/**
 * A bundle in plain ASCII (ADR 0403 §7): the runtime keeps a script that holds one other letter at two bytes a character.
 * Each such letter becomes its `\u` form in the text Bun's bundler printed. The code means the same, but for what reads
 * its own spelling: `String.raw` and other tags with `.raw`, a regular expression's `.source`, a function's `toString()`.
 * A name that needs a letter past U+FFFF no longer parses.
 *
 * A letter behind a backslash stands for itself, so the backslash goes: left in place it would escape the new one. So what
 * is looked for is a backslash with whatever is behind it, or such a letter.
 */
export const NOT_ASCII = /\\[\s\S]|[\u0080-\uffff]/g;
/** What stands in the place of each. */
export function inAscii(found: string): string {
  const letter = found.at(-1) as string;
  if (letter <= "\x7f") return found;
  // Behind a backslash these two end a line, and the pair is nothing at all.
  if (found.length > 1 && (letter === "\u2028" || letter === "\u2029")) return "";
  return `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

export const isAscii = (bytes: Uint8Array): boolean => bytes.every((byte) => byte < 0x80);
