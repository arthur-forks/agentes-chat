/**
 * `ctx.needs` and `ctx.workspace` (ADR 0409 §6): the places of the workspace a person gave the app, as the server hears of
 * them, what the app posts in a channel (§10) and the work it gives an agent (§12). Each is asked for by its Need's name: no
 * id of it ever comes here.
 */

import type { z } from "zod";
import { schemaOf } from "./declaration";
import { answered, fileStream, showing } from "./files";
import { PLATFORM_URL } from "./sql";
import type {
  AgentHandle,
  ChannelHandle,
  FileRef,
  FileStream,
  LentView,
  Need,
  PageAsked,
  Post,
  Workspace,
} from "./types";
import { browserOf } from "./visits";

const send = async (path: string, body: unknown): Promise<Response> =>
  answered(await fetch(`${PLATFORM_URL}${path}`, { method: "POST", body: JSON.stringify(body) }));
const post = (what: string, body: unknown) => send(`/places/${what}`, body);
const ask = async <T>(what: string, body: unknown): Promise<T> => (await post(what, body)).json() as Promise<T>;

const notServed = (what: string) => () => {
  throw new Error(`${what} is not served by this server yet`);
};

/** Where a read is made: in a place the app was given, or in the name of a person who lends what they see. */
type Where = { need: string } | { as: string };
type Counted = ((what: string) => number) | undefined;

const pages =
  <T>(what: string, asked: object) =>
  ({ after, limit }: PageAsked = {}) =>
    ask<T>(what, { ...asked, after: after ?? undefined, limit });
/** A list, a page at a time, and what changed in it since. */
const listed = (need: string, what: string) => ({
  list: pages("list", { need, what }),
  changes: (since: string) => ask("changes", { need, what, since }),
});
const files = (where: Where, nthOf: Counted) => ({
  async read(file: string): Promise<FileStream> {
    const response = await post("read", { ...where, file });
    const isWhole = response.headers.get("x-file-whole") === "true";
    return fileStream(response.body, async () => isWhole || ask("whole", { ...where, file }));
  },
  show: showing((files) => ask("show", { ...where, files })),
  copy: (file: string, to: string) =>
    ask<FileRef>("copy", { ...where, file, to, nth: nthOf?.(JSON.stringify(["places", "copy", String(to)])) }),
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

/** `nth`: work given again in a Step is another one, and on its next try the same. */
const assigning = (need: string, nthOf: Counted): AgentHandle => ({
  async assign({
    brief,
    files,
    answer,
    maxCostUsd,
    visit,
  }: Parameters<AgentHandle["assign"]>[0] & { answer?: z.ZodType }) {
    if (!nthOf) throw new TypeError("an agent is given work in a Step: a repeat of it finds the same Assignment");
    const problems: string[] = [];
    const schema = schemaOf(answer, "output", "answer", problems);
    if (problems.length > 0) throw new TypeError(problems.join("\n"));
    const nth = nthOf(JSON.stringify(["assignments", need]));
    const paths = files?.map((file) => (typeof file === "string" ? file : file.path));
    const asked = { need, nth, brief, files: paths, answer: schema ?? undefined, maxCostUsd, visit };
    return (await send("/assignments/assign", asked)).json() as Promise<{ assignment: string; visit?: string }>;
  },
});

const HANDLES: Record<Need["need"], (need: string, nthOf: Counted) => object> = {
  channel(need, nthOf) {
    const { list: history, changes } = listed(need, "messages");
    const { read, copy, show } = files({ need }, nthOf);
    return { history, changes, read, copy, show, tasks: Object.freeze(listed(need, "tasks")), ...posts(need, nthOf) };
  },
  folder: (need, nthOf) => ({ ...listed(need, "files"), ...files({ need }, nthOf) }),
  wiki: (need) => ({ ...listed(need, "pages"), read: (page: string) => ask("page", { need, page }) }),
  agent: assigning,
  browser: (need, nthOf) => browserOf(need, nthOf),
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

const viewOf = (person: string, nthOf: Counted): LentView => {
  const as = String(person);
  const list = <T>(what: string) => pages<T>("list", { as, what });
  return Object.freeze<LentView>({
    search: (text, options) => ask("search", { as, text, limit: options?.limit }),
    channels: Object.freeze<LentView["channels"]>({
      list: pages("channels", { as }),
      history: (channel, asked) =>
        pages<Awaited<ReturnType<LentView["channels"]["history"]>>>("list", { as, channel, what: "messages" })(asked),
    }),
    files: Object.freeze<LentView["files"]>({ list: list("files"), ...files({ as }, nthOf) }),
    pages: Object.freeze<LentView["pages"]>({ list: list("pages"), read: (page) => ask("page", { as, page }) }),
    tasks: Object.freeze<LentView["tasks"]>({ list: list("tasks") }),
  });
};

/** `nthOf`: as `needsOf` has it, for a file copied out of a Lent view. */
export const workspaceOf = (nthOf?: (what: string) => number): Workspace =>
  Object.freeze<Workspace>({
    search: (text, options) => ask("search", { text, limit: options?.limit }),
    people: () => ask("people", {}),
    canSee: (person, thing) => ask("can-see", { person, thing }),
    lent: (person) => ask("lent", { person }),
    as: (person) => viewOf(person, nthOf),
  });
