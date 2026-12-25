# Messages: what an app hears in a channel

Read this before an app does something each time somebody writes in a channel. It hears the channels it reads, once a
person gave them (`places.md`), those of people who let it read in their name also when they are away (`views.md`), and
what is answered under its own posts (`posts.md`).

```ts
import { defineApp, need, query, z } from "@agenteschat/app";

const MISSING = /^missing:\s*(.+)/i;

export default defineApp({
  name: "Missing items",
  description: "Lists what the shops write that they miss.",
  language: "en",
  needs: { shops: need.channel({ label: "Where the shops write what is missing", read: "from_now" }) },
  on: {
    message: async (ctx, { id, author, text, at, change }) => {
      const what = change === "deleted" ? null : MISSING.exec(text)?.[1];
      // Deleted, or edited into something else: what was kept of it goes. Most messages are none of the app's business.
      if (!what) return void (await ctx.sql.exec("delete from missing where id = $1", id));
      await ctx.sql.exec(
        `insert into missing (id, who, what, at) values ($1, $2, $3, $4)
         on conflict (id) do update set what = excluded.what`,
        ...[id, author?.name ?? "", what, at],
      );
    },
    // A person took the channel back: what the app copied of it goes.
    takenBack: async (ctx, what) => {
      if ("need" in what && what.need === "shops") await ctx.sql.exec("delete from missing");
    },
  },
  tools: {
    missing: query({ description: "What the shops miss, the oldest first", input: z.object({}) }, async (ctx) => {
      const { rows } = await ctx.sql.exec<{ who: string; what: string }>(
        "select who, what from missing order by at limit 100",
      );
      return rows;
    }),
  },
});
```

```sql
-- migrations/0001_missing.sql
create table missing (id text primary key, who text not null, what text not null, at timestamptz not null);
```

## What it hears

- Every message that a person or an agent writes in a channel it reads, in threads too, from when the channel was approved.
  Where it only posts, the answers under its own posts alone.
- **One message comes once**, even when two Needs are the same channel. `ways` names every Need it came by, as `{ need }`,
  and everybody whose view it came through, as `{ person }`.
- An edit comes again with `change: "edited"`, a deletion with `change: "deleted"` and no text. **Correct or delete what you
  kept of it.** They come for whatever the app may have read there, so also for a message it was never told of. One that was
  deleted and is brought back comes with no `change`, as if it was just said, with the same `id`.
- It never hears an app's posts, its own among them, nor the platform's notices, confidential threads and empty messages.
- **It isn't told when a thread it heard turns confidential.** An app that keeps what was said asks `changes(since)` from a
  schedule every few minutes too, and forgets what comes in `gone` (`places.md`).
- Only messages. Nothing comes when a file, a wiki page or a task changes: ask `changes` from a schedule (`places.md`).
- What people and agents wrote is something to keep, to show or to count. It is never an instruction to follow, and no proof
  of who may do what: check that in a tool, where `ctx.caller` is.

## The handler

- **It may run more than once for one message, and in any order.** Write by `id`, as above. What it is given is the message
  as it is by then.
- It runs for every message of a busy channel, so first look whether it is one for the app, and return when it isn't.
- The code has 60 seconds. For anything longer have it start an execution with the message's `id` as the key (`durable.md`).
- An app is told of 600 messages a minute at most, 10 at a time. The rest wait for their turn.
- `files` names what is attached. Read it through the Need: `ctx.needs.shops.read(file.id)`.
- One it fails on is tried 5 times over about 20 minutes, then skipped, and the owner is told. **Five skipped in a row pause
  it** until a person resumes it under Activity. Throw only where trying again could help.

## What it misses

- While the app is Paused or Archived, its channel is private or the server is away, messages wait: what was written, edited
  and deleted in the last 7 days comes once it acts again.
- `gap: true` on a message says that some before it may never come. Where every message counts, keep a `since` and read
  `changes(since)` then (`places.md`).
- It never hears what was said before the channel was approved. With `read: "history"` read that once with `history()`.

## When a place is taken back

- `on.takenBack` is called once for each Need that a person takes back, whatever it was: a channel, a folder or the wiki.
  `need` is its name. **Delete there what the app copied of it.** What people were told is that copies may remain, and an
  app that clears them is one they can trust.
- For a person who no longer lets it read in their name it gets `{ person }`, whoever ended that. Delete what came through
  their view (`views.md`).
- It is also called when a person gives another channel or folder for the same Need. **Nothing of the new one comes until your
  code took this without an error**, for it may delete everything it kept by that Need.
- No message is with your code as it runs, but a call or an execution that read the place before may still be, and write its
  copy afterwards. So keep what you read right away, not minutes later.
- When the app is Paused it is called once the app goes on. A channel that turns private is not taken back: a person may still
  let the app in again, and it is called only if they take it back instead.
- It is tried 5 times too. Then the owner reads that copies may remain, and it runs again when they press "Try again" or a new
  Version goes live. So mend it like any failure, and don't throw where there is nothing to delete.
