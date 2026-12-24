/**
 * `ctx.needs` and `ctx.workspace` (ADR 0409 §6): the places of the workspace a person gave the app, as the server hears of
 * them, and what the app posts in a channel (§10). A place is asked for by its Need's name: no id of it ever comes here.
 */
import { answered, fileStream, showing } from "./files";
import { PLATFORM_URL } from "./sql";
import type { ChannelHandle, FileRef, FileStream, Need, PageAsked, Post, Workspace } from "./types";

const send = async (path: string, body: unknown): Promise<Response> =>
  answered(await fetch(`${PLATFORM_URL}${path}`, { method: "POST", body: JSON.stringify(body) }));
const post = (what: string, body: unknown) => send(`/places/${what}`, body);
const ask = async <T>(what: string, body: unknown): Promise<T> => (await post(what, body)).json() as Promise<T>;

const notServed = (what: string) => () => {
  throw new Error(`${what} is not served by this server yet`);
};

type Counted = ((what: string) => number) | undefined;

/** A list, a page at a time, and what changed in it since. */
const listed = (need: string, what: string) => ({
  list: ({ after, limit }: PageAsked = {}) => ask("list", { need, what, after: after ?? undefined, limit }),
  changes: (since: string) => ask("changes", { need, what, since }),
});
const files = (need: string, nthOf: Counted) => ({
  async read(file: string): Promise<FileStream> {
    const response = await post("read", { need, file });
    const isWhole = response.headers.get("x-file-whole") === "true";
    return fileStream(response.body, async () => isWhole || ask("whole", { need, file }));
  },
  show: showing((files) => ask("show", { need, files })),
  copy: (file: string, to: string) =>
    ask<FileRef>("copy", { need, file, to, nth: nthOf?.(JSON.stringify(["places", "copy", String(to)])) }),
});

/** `nth`: the same post made again in a Step is another one, and on its next try the same. */
const posts = (need: string, nthOf: Counted): Pick<ChannelHandle, "post" | "reply" | "edit" | "delete"> => {
  const write = async <T>(what: string, target: string | undefined, body: object): Promise<T> => {
    const nth = nthOf?.(JSON.stringify(["posts", what, need, ...(target === undefined ? [] : [target])]));
    return (await send(`/posts/${what}`, { need, nth, ...body })).json() as Promise<T>;
  };
  const saying = ({ text, link, files }: Post) => ({ text, link, files });
  return {
    post: (said) => write("post", undefined, saying(said)),
    reply: (to, said) => write("reply", String(to), { to, ...saying(said) }),
    edit: async (id, said) => void (await write("edit", String(id), { post: id, ...saying(said) })),
    delete: async (id) => void (await write("delete", String(id), { post: id })),
  };
};

const HANDLES: Record<Need["need"], (need: string, nthOf: Counted) => object> = {
  channel(need, nthOf) {
    const { list: history, changes } = listed(need, "messages");
    const { read, copy, show } = files(need, nthOf);
    return { history, changes, read, copy, show, tasks: Object.freeze(listed(need, "tasks")), ...posts(need, nthOf) };
  },
  folder: (need, nthOf) => ({ ...listed(need, "files"), ...files(need, nthOf) }),
  wiki: (need) => ({ ...listed(need, "pages"), read: (page: string) => ask("page", { need, page }) }),
  agent: (need) => ({ assign: notServed(`ctx.needs.${need}.assign`) }),
  browser: (need) => ({ visit: notServed(`ctx.needs.${need}.visit`) }),
  directory: (need) => ({ list: notServed(`ctx.needs.${need}.list`) }),
  person: (need) => Object.defineProperty({}, "id", { get: notServed(`ctx.needs.${need}.id`), enumerable: false }),
};

/** `nthOf`: counts what a Step writes, so that asking again on a retry copies and posts nothing twice. */
export const needsOf = (needs: Record<string, Need> | undefined, nthOf?: (what: string) => number) =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(needs ?? {}).map(([name, { need }]) => [name, Object.freeze(HANDLES[need](name, nthOf))]),
    ),
  );

export const workspace: Workspace = Object.freeze<Workspace>({
  search: (text, options) => ask("search", { text, limit: options?.limit }),
  people: () => ask("people", {}),
  canSee: (person, thing) => ask("can-see", { person, thing }),
  lent: notServed("ctx.workspace.lent"),
  as: notServed("ctx.workspace.as"),
});
