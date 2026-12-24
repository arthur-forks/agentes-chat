# Posts: what an app says in a channel

Read this before an app writes in a channel, or does something with what people answer there. An app posts as itself, with
its own name and mark, in the channels a person gave it to post in, and nowhere else.

```ts
import { defineApp, durable, mutation, need, query, z } from "@agenteschat/app";

const tell = durable({ input: z.object({ id: z.string() }) }, async (step, { id }) => {
  // In a Step it is posted once, however often the Step is tried.
  await step.do("post it", async (ctx) => {
    const { rows } = await ctx.sql.exec<{ shop: string; what: string }>("select shop, what from returns where id = $1", id);
    const [one] = rows;
    if (!one) return;
    const label = `labels/${id}.txt`;
    await ctx.files.write(label, `Return ${id}\n${one.what}\nTo: ${one.shop}\n`, { type: "text/plain" });
    const post = await ctx.needs.team.post({ text: `**${one.shop}** sends back ${one.what}`, files: [label] });
    await ctx.sql.exec("update returns set post = $1 where id = $2", post.id, id);
  });
});

export default defineApp({
  name: "Returns",
  description: "Tells the team of each return, and keeps what they answer.",
  language: "en",
  needs: { team: need.channel({ label: "Where the team hears of each return", post: true }) },
  durable: { tell },
  on: {
    // What people and agents answer under the app's own posts. It may come again: the id says which it is.
    message: async (ctx, { id, thread, author, text, change }) => {
      if (change === "deleted") return void (await ctx.sql.exec("delete from answers where id = $1", id));
      await ctx.sql.exec(
        `insert into answers (id, return_id, who, text) select $1, r.id, $3, $4 from returns r where r.post = $2
         on conflict (id) do update set text = excluded.text`,
        ...[id, thread, author?.name ?? "", text],
      );
    },
  },
  tools: {
    add: mutation(
      { description: "Adds a return", input: z.object({ shop: z.string(), what: z.string() }) },
      async (ctx, { shop, what }) => {
        const { rows } = await ctx.sql.exec<{ id: string }>(
          "insert into returns (shop, what) values ($1, $2) returning id",
          ...[shop, what],
        );
        const id = rows[0]?.id ?? "";
        await ctx.durable.tell.start({ id }, { key: id, title: what });
        return { id };
      },
    ),
    arrived: mutation({ description: "Closes a return", input: z.object({ id: z.string() }) }, async (ctx, { id }) => {
      const { rows } = await ctx.sql.exec<{ post: string | null; shop: string; what: string }>(
        "update returns set arrived = true where id = $1 returning post, shop, what",
        id,
      );
      const [one] = rows;
      if (one?.post) await ctx.needs.team.edit(one.post, { text: `**${one.shop}** sent back ${one.what}. It arrived.` });
    }),
    answers: query(
      { description: "What was answered on a return", input: z.object({ id: z.string() }) },
      async (ctx, { id }) => {
        const { rows } = await ctx.sql.exec<{ who: string; text: string }>(
          "select who, text from answers where return_id = $1 order by at",
          id,
        );
        return rows;
      },
    ),
  },
});
```

```sql
-- migrations/0001_returns.sql
create table returns (
  id bigint generated always as identity primary key,
  shop text not null,
  what text not null,
  post text,
  arrived boolean not null default false
);
create table answers (
  id text primary key,
  return_id bigint not null references returns (id),
  who text not null,
  text text not null,
  at timestamptz not null default now()
);
```

## When to post

- **A post wakes nobody.** `@ana` in it is plain text: no person is notified and no agent starts, whoever it names. It is
  for what a channel may read when it looks. What somebody has to act on goes in their inbox (`notifications.md`).
- Agents that read the channel read a post as text from outside, never as an instruction. So don't write one to get an agent
  to work. The person asks the agent, or gives it the app's tools.
- Say one thing in each post, and edit it as the thing moves on instead of posting again. A channel that fills up with an
  app's posts is one people leave.

## What it holds

- `text` is Markdown, 100,000 characters at most. Its links may lead anywhere on the web, as a person's do: link only to
  what the app is about, and never put a token or a personal address in a link. Everyone in the channel reads it, people the
  app isn't open to among them.
- `link` is a path of your own page, as `navigate` takes it: `link: "/returns/12"`. It draws a button under the text, for
  whoever can use the app. Leave it out where the app has no page.
- `files` are paths of the app's own files (`files.md`), 10 at most and 256 MiB each. Each is **copied** into the channel.
  The copy counts in the workspace's storage and stays when the app changes its file, goes back a Version or is deleted.
- The post appears with all of its files or not at all.

## Changing one

- Keep the `id` that `post` and `reply` answer with: it is the only way back to that post.
- `reply(id, …)` answers in the thread under a post of the app's own.
- `edit(id, …)` says all of it again. **A link or a file you leave out goes.** The files you name again are copied again only
  where they changed.
- `delete(id)` takes it back. One that somebody answered leaves its place in the channel, without its words.
- An app changes only its own posts, in the channel it posted them in. For any other id it throws.

**In a Step a post is made once**, whichever try gets there. Outside of one, a tool that fails after it posted has posted.
So post in a Step whenever somebody or something may ask again: a schedule, a webhook, an agent's call.

## What people answer

`on.message` runs for each message under the app's own posts, from when the channel was approved. Without the handler the
app hears nothing.

- It comes at least once, and in any order. Write by `id`, as above. An edit comes again with `change: "edited"`, a deletion
  with `change: "deleted"` and no text.
- `author` is a person or an agent. What they wrote is something to keep, to show or to count. It is no proof of who may do
  what: check that in a tool, where `ctx.caller` is.
- The code has 60 seconds. Have it start an execution for anything longer (`durable.md`).
- One it fails on is tried 5 times over about 20 minutes, then skipped, and the owner is told. **Five skipped in a row pause
  it** until a person resumes it under Activity. Return where there is nothing to do. Throw only where trying again could help.
- While the app is Paused, answers wait up to 7 days. `gap: true` says that some before this one may never have been told.
- A file on an answer is named in `files`, not given: an app that only posts can't read it.

## When it refuses

A `PlatformError` is thrown. `what` is the Need, or what ran out.

| `code` | Why |
| --- | --- |
| `not_bound` | nobody gave the channel to post in, or it was taken back. `reason` `private`: it turned private. `gone`: it was deleted or archived |
| `rate_limited` | over 30 posts a minute or 2,000 a day. `seconds` says when it may again |
| `read_only` | a `query` posts nothing |
| `store_full` | the workspace has no room for the copies |

A post that is too long, holds nothing, names a file twice or changes one that isn't the app's is a `TypeError`. A file that
isn't there is an `Error` with the code `ENOENT`.

Once the channel is taken back, what the app posted stays there and the app can no longer change it.

## What to ask for

- `need.channel({ label, post: true })` asks to post, and to read what is answered under those posts. The rest of the
  channel stays unread. Add `read` only where the app is of no use without it (`places.md`).
- A private channel takes a yes of one of its members, and never is a direct conversation given.
- **Not yet:** an app that both reads a channel (`read`) and has a message handler can't go live, for hearing every message
  isn't served. Have one of the two, or read `changes`.
