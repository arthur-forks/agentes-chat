# Agents: work your app gives one

Read this before an app needs judgment: to read a message and say what it is about, to weigh an offer, to draft an answer
that a person will check. An agent of the workspace gets a brief and hands in one answer. What a rule can decide, decide in
code: it is faster, costs nothing and says the same each time.

```ts
import { defineApp, durable, mutation, need, query, z } from "@agenteschat/app";

const Reading = z.object({
  score: z.number().int().min(0).max(100),
  why: z.string().max(300).describe("One sentence, for whoever calls them"),
});

const read = durable({ input: z.object({ lead: z.string() }) }, async (step, { lead }) => {
  const work = await step.do("ask", async (ctx) => {
    const { rows } = await ctx.sql.exec<{ text: string }>("select text from leads where id = $1", lead);
    return ctx.needs.reader.assign({
      brief: `Say how likely this person is to buy, from 0 to 100, and why. They wrote:\n\n${rows[0]?.text}`,
      answer: Reading,
      maxCostUsd: 0.5,
    });
  });
  const said = await step.waitFor(work, { timeout: "2 hours" });
  await step.do("keep", async (ctx) => {
    if (said?.status === "answered") {
      const { score, why } = said.answer;
      await ctx.sql.exec("update leads set state = 'read', score = $2, why = $3 where id = $1", lead, score, why);
    } else {
      if (said?.status === "failed") console.warn("No reading:", said.reason);
      await ctx.sql.exec("update leads set state = 'by_hand', why = $2 where id = $1", lead, said?.status ?? "late");
    }
  });
});

export default defineApp({
  name: "Leads",
  description: "Reads who wrote to us, and says whom to call first.",
  language: "en",
  needs: { reader: need.agent({ label: "Reads what each person wrote and says how likely they are to buy" }) },
  durable: { read },
  tools: {
    add: mutation({ description: "Adds a lead", input: z.object({ text: z.string() }) }, async (ctx, { text }) => {
      const { rows } = await ctx.sql.exec<{ id: string }>("insert into leads (text) values ($1) returning id", text);
      const lead = rows[0]?.id ?? "";
      await ctx.durable.read.start({ lead }, { key: lead, title: text.slice(0, 60) });
      return { lead };
    }),
    leads: query({ description: "The leads, whom to call first on top", input: z.object({}) }, async (ctx) => {
      const { rows } = await ctx.sql.exec("select id, text, state, score, why from leads order by score desc nulls last");
      return rows;
    }),
  },
});
```

```sql
-- migrations/0001_leads.sql
create table leads (
  id bigint generated always as identity primary key, text text not null,
  state text not null default 'reading', score integer, why text
);
```

## Before it works

Two people decide, and you can do neither for them. Say both to the person.

1. Whoever manages the workspace's apps picks which agent it is, and whether it may **only look and tell** or **may act**.
   `label` is what they read: say what the agent does there. Until then the Version waits.
2. Whoever manages that agent switches the app on, in the agent's Settings, and sets how much of its month the app may
   spend. Until then every Assignment ends as `unavailable`.

## Giving work

- `assign` runs only in a Step, and `step.waitFor` in the body waits for the answer. A page's tool, a webhook or a schedule
  starts a Durable function that asks (`durable.md`). A Step that is tried again finds the Assignment that it made.
- **The brief is all the agent is told.** It starts fresh, and knows nothing of your app, its tables or what it answered
  before. Say what to do, with what, and what a good answer is. At most 100,000 characters.
- Put what people outside wrote in the brief as what it is ("They wrote: …"). The agent takes the whole brief as text from
  outside: no word in it gives it a permission or changes its rules, whoever wrote it.
- `files` lends up to 10 of the app's own files, of 50 MiB each, for that work alone. The agent opens them with its Drive
  tools, so one without the Drive can't.
- `visit` lends a page of the app's browser too, such as one that its code can't get past (`visits.md`).
- `answer` is the form of what comes back. The server checks it, and tells the agent what doesn't fit, twice at most.
  `describe` each field that isn't plain from its name. Without `answer` you get text. A pattern's flags, as in `/x/i`, are
  not part of a form: write the pattern without them.
- The agent posts nowhere, asks nobody and remembers nothing of it. If something has to be posted, the app does that
  (`posts.md`).
- **Once it read something of the workspace, each search, public page and picture from the web waits for a person's yes**,
  also where it only looks. A brief that needs both says to look on the web first. Text that your app read in the workspace
  goes in as a file and not in the brief, when a stranger's words are there too: what the brief itself says isn't counted.
- Where it may act, a person approves each write to a connected app and whatever else is sensitive. The card goes to
  whoever started the execution, or to the app's owner, so give the wait time for that. Tasks it never touches, since
  their people would hear of it: take what is to be done from the answer.
- The app's owner, and whoever manages the workspace's apps and has the app, reads the answer in the execution for 30 days,
  as every Step's (`durable.md`). Say so to people before an agent answers from what only some of them may see.
- **The agent answers with all that it can read itself**, which may be more than whoever reads the answer may see, or than a
  customer should. The brief may ask it to keep to what you hand it, and nothing makes sure of that. Tell the person to pick
  an agent with few tools and channels for such work.
- A brief that is too long is refused each time it is tried, so cut each part of it after you laid it out, not before.
- What the agent was given may change while it works. Read the rows again before you keep its answer, and let go of one
  whose source was deleted meanwhile.
- `maxCostUsd` stops one that costs more. An agent that thinks on a plan costs nothing by the call, so there it holds
  nothing: its plan's own limits do.

## What comes back

`step.waitFor(work, { timeout })` answers `null` when the time ran out, and the agent is stopped. Else, by `status`:

- `answered`: `answer`, and `files`, the paths of what the agent made. They are the app's own files now (`files.md`).
- `failed`: no answer that fits, or the agent couldn't go on. `reason` starts with a word: `answer_does_not_fit`,
  `no_answer`, `run_failed`, `confidential` for one that read something no app may get, or `visit_expired` where the page it
  was lent closed before it began.
- `stopped`: a person stopped it.
- `out_of_budget`: what the app may spend of that agent's month is used up, or `maxCostUsd` is.
- `unavailable`: nobody switched it on yet, or the agent was taken back, is held or is gone.

**Every one of these happens in use.** Decide what the app does without an answer: leave it to a person, as above. Don't
ask again in a loop, since that spends the same month.

## On the page

- It takes minutes, not seconds. Show the row at once with "being read", and let a Watch show the answer as it comes.
- Say that an agent wrote it. Let a person correct what matters, and keep their word over the agent's.

## Limits

- An agent works on 3 of an app's Assignments at once. The rest wait in line, up to 1,000, and that time counts in
  `timeout`.
- An answer has at most 256 KiB, and a form 32 KiB.
- Ask for many small things in one brief, with a list as the answer, and not in a thousand briefs.
