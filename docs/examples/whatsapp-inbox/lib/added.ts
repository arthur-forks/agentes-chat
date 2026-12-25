/** The files that somebody adds to an answer: where they are put, which are whose, and those that were never sent. */
import { type Ctx, schedule } from "@agenteschat/app";
import { goesAs } from "./media";

const DAY = 86_400_000;
/** Where what goes out is put, by its conversation. The day in it is how what was never sent is found. */
export const folderOf = (conversation: string, at = Date.now()) =>
  `out/${new Date(at).toISOString().slice(0, 10)}/${conversation}/`;

/** The files a person added to an answer to this conversation. No other of the app's goes out by its path. */
export async function addedTo(ctx: Ctx, conversation: string, paths: string[]) {
  const isIts = (path: string) => {
    const [, day = "", name = ""] = /^out\/(\d{4}-\d\d-\d\d)\/\d+\/([^/]+)$/.exec(path) ?? [];
    return day !== "" && !/^\.+$/.test(name) && path === `out/${day}/${conversation}/${name}`;
  };
  return Promise.all(
    paths.map(async (path) => {
      const its = isIts(path) ? await ctx.files.stat(path) : null;
      return its && { path, name: its.name, kind: goesAs(its) };
    }),
  );
}

/** Files that somebody added to an answer and never sent. A week is looked back on, for the nights that were missed. */
export const neverSent = schedule({ every: "1 day" }, async (ctx, { slot }) => {
  for (let days = 2; days <= 8; days++) {
    const day = folderOf("", new Date(slot).getTime() - days * DAY).slice(0, -1);
    let cursor: string | null | undefined;
    do {
      const { files, cursor: next } = await ctx.files.list(day, { cursor: cursor ?? undefined });
      const paths = files.map(({ path }) => path);
      const { rows } = await ctx.sql.exec<{ path: string }>(
        "select p.path from unnest($1::text[]) as p (path) where not exists (select 1 from media where media.path = p.path)",
        paths,
      );
      for (const { path } of rows) await ctx.files.delete(path);
      cursor = next;
    } while (cursor);
  }
});
