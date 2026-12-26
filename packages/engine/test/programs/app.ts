/**
 * The app whose program is kept as each protocol number built it (`<number>.program.txt` beside this), and what its code does with
 * the server. The program holds the text of each: one that is changed here is no longer in the numbers there are, so what a
 * later number adds goes in `CODES` as one more, tried from that number on.
 */
import { caught, code, everything } from "../tested-app";

/** Each piece of the protocol a call can go through, and what the app got back when its number was new. */
export const CODES = {
  data: caught(`const { rows } = await ctx.sql.exec("insert into notes (what) values ($1), ($2) returning what", "one", "two");
    return rows.map(({ what }: Any) => what);`),
  files: caught(`await ctx.files.write("out/a.txt", "words");
    const text = await new Response(await ctx.files.read("out/a.txt")).text();
    const listed = await ctx.files.list("out/");
    await ctx.files.delete("out/a.txt");
    return [text, listed.files.map(({ path, size }: Any) => [path, size]), await ctx.files.stat("out/a.txt")];`),
  account: caught(`const { key } = await ctx.accounts.shop.get();
    const answer = await fetch("https://api.example.com/pay", { method: "POST", headers: { "x-key": key }, body: "10" });
    return [answer.status, await answer.json(), key.includes("the key of")];`),
  many: caught(`return (await ctx.accounts.shops.list()).map(({ key }: Any) => key)`),
  channel: caught(`const post = await ctx.needs.desk.post({ text: "The month is closed" });
    await ctx.needs.desk.edit(post.id, { text: "The month is closed now" });
    const { messages } = await ctx.needs.desk.history();
    return [typeof post.id, messages.map(({ text }: Any) => text)];`),
  folder: caught(`return (await ctx.needs.papers.list()).files.length`),
  makes: caught(`return typeof (await ctx.makes.pages.create({ title: "March", text: "All of it" })).id`),
  notice: caught(`await ctx.notifications.raise({ key: "k", to: "audience", title: "Look at the month" });
    await ctx.notifications.resolve("k");`),
  webhook: caught(`return typeof (await ctx.webhooks.hook.url())`),
  refused: caught(`return (await fetch("https://elsewhere.example.com/")).status`),
  own: caught(`throw new AppError("closed", "The month is closed")`),
} as const;
export const CALLED = code(
  `await ctx.sql.exec("insert into notes (what) values ($1)", given.method + " " + given.path + " " + given.headers["x-kind"])`,
);
export const STOPS = caught(`await ctx.listeners.line.stop()`);
export const HEARD = code(
  `await ctx.sql.exec("insert into notes (what) values ($1)", given.author.name + " in " + given.ways[0].need)`,
);

export const PROGRAM_APP = everything({ more: "kept as each protocol number built it" });
