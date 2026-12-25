# Lent views: what one person sees, read in their name

Read this before an app has to read what a person sees themselves, and not only the places it was given (`places.md`): a
search over all of somebody's channels, or a list of what waits on them. Each person who uses the app is asked for it, and
each decides for themselves.

```ts
import { AppError, defineApp, query, z } from "@agenteschat/app";

export default defineApp({
  name: "Open questions",
  description: "Shows you the questions asked in your channels, and finds what was said.",
  language: "en",
  lentView: { label: "Keeps the questions asked in your channels, for you alone" },
  on: {
    // Only of people who lend it also when they are away.
    message: async (ctx, { id, author, text, at, ways, change }) => {
      if (change === "deleted" || !text.includes("?")) {
        await ctx.sql.exec("delete from questions where id = $1", id);
        return;
      }
      // One row a person: nobody is shown what came through another's view.
      const people = ways.flatMap((way) => ("person" in way ? [way.person] : []));
      await ctx.sql.exec(
        `insert into questions (id, person, who, text, at) select $1, unnest($2::text[]), $3, $4, $5
         on conflict (id, person) do update set text = excluded.text`,
        ...[id, people, author?.name ?? "", text, at],
      );
    },
    takenBack: async (ctx, what) => {
      if ("person" in what) await ctx.sql.exec("delete from questions where person = $1", what.person);
    },
  },
  tools: {
    questions: query({ description: "The questions asked in your channels", input: z.object({}) }, async (ctx) => {
      const { rows } = await ctx.sql.exec<{ who: string; text: string }>(
        "select who, text from questions where person = $1 order by at desc limit 100",
        ctx.caller.person?.id ?? "",
      );
      return rows;
    }),
    find: query(
      { description: "Finds what was said where you can read", input: z.object({ words: z.string() }) },
      async (ctx, { words }) => {
        const { person } = ctx.caller;
        if (!person) throw new AppError("nobody", "Someone has to be asking.");
        const found = await ctx.workspace.as(person.id).search(words, { limit: 10 });
        return found.map(({ title, text, channel }) => ({ title, text, channel: channel?.name ?? null }));
      },
    ),
  },
});
```

```sql
-- migrations/0001_questions.sql
create table questions (
  id text, person text, who text not null, text text not null, at timestamptz not null,
  primary key (id, person)
);
```

## What to ask for

- Ask for a Need instead where a channel, a folder or the wiki is enough. A view is for what differs from person to person.
- `label` finishes "What it is for" on the request and on each person's card, in the app's language. Say what the app does
  with what it reads.
- Whoever manages apps approves first that the app may ask people, also for a Draft. Until then the Version waits.
- The product asks each person, on a card before the app's page opens the first time. Never ask on a page of your own.
- They choose between "While I use it" and "Also when I'm away", and between "From now on" and "With its history".
  Never tell them to choose the wider one unless the app is of no use without it. At most 200 people may lend one app.

## What is in it

`ctx.workspace.as(personId)` has `search`, `channels`, `files`, `pages` and `tasks`, with lists as those of a Need.

- The channels they are in, the files, pages and tasks they may see, and nothing else. **Never** their direct conversations,
  a confidential thread or the messages of an archived channel. Not what they may read only because they administer the
  workspace either.
- It only reads. An app posts as itself (`posts.md`).
- Lent "from now on", nothing from before that day is in it.
- There is no `changes`. For what is new, use `on.message`.

## When it may be read

- **While they use it** is a call they are behind: on the page, or through an agent that works for them. There `as` takes
  that person alone. Another's view is refused, whatever they chose.
- **Also when they're away** covers the rest: a schedule, a webhook, a Listener, a Durable function and `on.message`. A
  Durable function that somebody's press started is also "away". Keep the ids of whom it is for.
- `await ctx.workspace.lent(personId)` says whether it may be read in this very call. Ask it before work for many people,
  and give each an execution of their own, so that one who took it back stops nobody else's.
- It is asked again at every read. One they take back stops at once, also a file on its way.

## When it refuses

A read throws a `PlatformError` `not_lent` whose `reason` is `view`, and `what` says what was read: `channels`, `files`,
`wiki`, `tasks` or `workspace`, for a search.

- On a page let it through. The kit draws the part as not shown, with "Review", which opens the card again.
- They may say "Not now" and use the app all the same. Show the rest.
- In unattended work catch it and leave that person out. Trying again changes nothing.
- `not_bound` is a channel they aren't in, and `ENOENT` a file that they can't see.

## What people are told

- **Everything read is listed to that person**, by place and day, with how much, and what started it while they were away.
  Nobody else sees that list. So read what the app needs, when it needs it.
- Whatever the app shows, whoever opens it sees. Keep whose view a row came through beside it, as above, and answer each
  person with their own, unless what they asked the app for is to share it.
- Taken back, `on.takenBack` is called with `{ person }`: delete what the app kept of theirs. The same comes when they
  leave, when the app closes to them, and when whoever manages apps no longer lets it ask (`messages.md`).
