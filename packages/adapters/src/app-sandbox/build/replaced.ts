/**
 * The npm packages a build puts a module of the platform's own in place of, whoever asks for them (ADR 0402 §12): a list
 * of ours and not the runtime's makers', whose twelve replace packages that work and lose what others throw. The modules
 * are the Authoring package's (`packages/app/src/replaced/`), for they end up in the app's bundle.
 */
import type { ReplacedPackage } from "../protocol";

const FETCH = { module: "fetch.js", by: "the platform's fetch, with node-fetch's error classes" };
/** An entry whose only work is to set the global `fetch`. */
const POLYFILL = { ...FETCH, module: "nothing.js" };

/** By what is imported: the module's file, and in words what it is. */
export const REPLACED: Readonly<Record<string, { module: string; by: string }>> = {
  "node-fetch": FETCH,
  "node-fetch-native": FETCH,
  "cross-fetch": FETCH,
  "isomorphic-fetch": FETCH,
  "node-fetch-native/polyfill": POLYFILL,
  "cross-fetch/polyfill": POLYFILL,
  inherits: { module: "inherits.js", by: "the runtime's util.inherits" },
  fsevents: { module: "fsevents.js", by: "a watch that never hears anything" },
};

/** One replacement as a build's report says it to whoever wrote the app. */
export const replacedLine = ({ name, version, askedBy }: ReplacedPackage): string =>
  `${name} ${version ?? "(not installed)"} was replaced by ${REPLACED[name]?.by}. Asked for by ${askedBy.join(", ")}.`;
