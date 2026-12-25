/** `ctx.makes` (ADR 0409 §9): the files, wiki pages and tasks an app makes in the workspace, as the server hears of them. */
import { answered } from "./files";
import { PLATFORM_URL } from "./sql";
import type { Makes } from "./types";

/** `nthOf`: the same thing made again in a Step is another one, and on its next try the same. */
export const makesWith = (nthOf?: (what: string) => number): Makes => {
  const ask = async <T>(what: string, body: object, id?: string): Promise<T> => {
    const nth = nthOf?.(JSON.stringify(["makes", what, ...(id === undefined ? [] : [id])]));
    const request = { method: "POST", body: JSON.stringify({ ...body, id, nth }) };
    return (await answered(await fetch(`${PLATFORM_URL}/makes/${what}`, request))).json() as Promise<T>;
  };
  const each = (kind: string) =>
    Object.freeze({
      create: (given: object) => ask(`${kind}-create`, { ...given }),
      update: async (id: string, given: object) => void (await ask(`${kind}-update`, { ...given }, String(id))),
      delete: async (id: string) => void (await ask(`${kind}-delete`, {}, String(id))),
    });
  return Object.freeze({ files: each("files"), pages: each("pages"), tasks: each("tasks") }) as unknown as Makes;
};
