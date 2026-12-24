# Schedules: the app's code runs at the times you say

Read this before an app has to do something with nobody asking: a reminder every weekday at nine, a count each night, a
look at a service every fifteen minutes.

```ts
import { defineApp, durable, mutation, query, schedule, z } from "@agenteschat/app";

const chase = durable({ input: z.object({ invoice: z.string() }) }, async (step, { invoice }) => {
  // Writing to whoever owes it goes here, in a Step of its own.
  await step.do("write it down", (ctx) =>
    ctx.sql.exec("update invoices set reminders = reminders + 1 where id = $1", invoice),
  );
});

export default defineApp({
  name: "Invoices",
  description: "Reminds whoever owes an invoice, every weekday morning.",
  language: "en",
  durable: { chase },
  schedules: {
    // Weekdays at nine, on the clock of the people it is for.
    morning: schedule({ cron: "0 9 * * 1-5", timezone: "America/Sao_Paulo" }, async (ctx, { slot }) => {
      const { rows } = await ctx.sql.exec<{ id: string; who: string }>(
        "select id, who from invoices where paid_at is null and due_at < $1 order by due_at limit 500",
        slot,
      );
      for (const { id, who } of rows) await ctx.durable.chase.start({ invoice: id }, { key: `${id} ${slot}`, title: who });
    }),
    // At 0, 15, 30 and 45 past every hour.
    tidy: schedule({ every: "15 minutes" }, async (ctx) => {
      await ctx.sql.exec("delete from invoices where paid_at < now() - interval '90 days'");
    }),
  },
  tools: {
    add: mutation(
      { description: "Adds an invoice", input: z.object({ who: z.string(), due: z.string().datetime() }) },
      async (ctx, { who, due }) => {
        await ctx.sql.exec("insert into invoices (who, due_at) values ($1, $2)", who, due);
      },
    ),
    open: query({ description: "The invoices nobody paid", input: z.object({}) }, async (ctx) => {
      const { rows } = await ctx.sql.exec<{ who: string; reminders: number }>(
        "select who, reminders from invoices where paid_at is null order by due_at",
      );
      return rows;
    }),
  },
});
```

```sql
-- migrations/0001_invoices.sql
create table invoices (
  id bigint generated always as identity primary key,
  who text not null,
  due_at timestamptz not null,
  paid_at timestamptz,
  reminders int not null default 0
);
```

## When it runs

- `cron` is five fields of numbers: minute, hour, day of the month, month, day of the week (0 is Sunday). Name the
  `timezone` whenever a person has a time of day in mind. Without one it is UTC. Ask where they are if you don't know.
- `every` is whole minutes, hours or days, from `"1 minute"` to `"365 days"`. It counts from midnight UTC and not from
  when the app went live, so `"1 day"` is midnight UTC. For a time of day write a cron.
- Where the clocks change, a time that doesn't exist that day comes as soon as they went on, and an hour that comes twice
  counts once. So a cron of every 15 minutes is quiet for that hour. Where it may not be, use `every`.
- It runs up to a minute after its moment, always as long after. `slot` is the moment itself: compute with it, never with
  the clock.
- An app has at most 50 schedules. Don't look at a service every minute where it can call the app (`webhooks.md`).

The times are only in the source. A person can't move one on a page, so tell them which times you chose. Where people
choose the time themselves, keep it in a table and have one schedule look at it every few minutes.

## Do little in it, and start the rest

- The code has 60 seconds. For anything longer have it only start executions, as above, one for each thing, and do the work
  there (`durable.md`).
- It may run again for the same moment: it is tried 5 times, over about 20 minutes. With the `slot` in the key, starting
  twice does nothing. Write rows so that the second time does nothing either.
- Nobody is there: `ctx.caller` is no person, so it may only do what the app itself may. To tell someone, use
  `ctx.notifications` (`notifications.md`).

## What it misses

- **One at a time.** A moment that comes while the last one is still at work is passed over.
- **What was missed comes once.** The app was Paused, or the server was away: it then runs once, for the last moment it
  missed. `missed` says how many there were before that one.
- So never count on having run for each moment. Work out from your own tables what is still to do, as `morning` does. A
  report of each day looks up the last day it wrote, and writes those after it.
- A person can switch a schedule off. Then it passes over its times, and nothing is made up for once it is on again.

## When it fails

- After its last try the app's owner is told, and it runs again at its next time.
- **Five in a row that fail pause that schedule alone**, and so do five whose executions all Halted. A person resumes it on
  its page. Nothing to do is not a failure: return. Throw only where trying again could help or a person has to know, with
  an `AppError` in words they can act on.

## When a new Version goes live

- The person who makes it live reads which schedules start and which move, with their times.
- A schedule goes by its name. With the same name it keeps its switch and what it did before. With another name it is a new
  one, and it is on. So don't rename one.
- One the new Version doesn't have runs no more.

## What you can check today

- A build says whether the times are right. It refuses a cron that never comes, such as 31 February.
- You can't have one run now. Put what it does in a function of its own and call that from a tool too, if the person wants to
  see it work.
- A person sees each schedule on the app's "Manage" page, under "Activity": when it runs next, each time it ran and what
  became of it. There they switch it off and on, or resume it. Tell them so.
