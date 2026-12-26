# Work that lasts: Durable functions

Read this before you write work that has to wait, repeat, or go on when nobody is looking: a reminder in three days, an
answer someone gives tomorrow, a thousand rows to go through one by one.

A tool's call ends within a minute, and what it left running is lost. A **Durable function** is made of **Steps** whose
results the server records. It goes on after a wait, a restart of the server or a new Version, from the first Step that
hasn't ended.

```ts index.ts
import { AppError, defineApp, durable, mutation, query, z } from "@agenteschat/app";

const Decision = z.object({ approved: z.boolean() });

const review = durable({ input: z.object({ expense: z.string() }) }, async (step, { expense }) => {
  const answer = await step.waitFor("decided", { timeout: "3 days" });
  const state = answer === null ? "late" : Decision.parse(answer).approved ? "approved" : "refused";
  await step.do("close", (ctx) => ctx.sql.exec("update expenses set state = $1 where id = $2", state, expense));
  return state;
});

export default defineApp({
  name: "Expenses",
  description: "Asks for an expense and waits three days for its approval.",
  language: "en",
  durable: { review },
  tools: {
    ask: mutation({ description: "Asks for an expense", input: z.object({ what: z.string() }) }, async (ctx, { what }) => {
      const { rows } = await ctx.sql.exec<{ id: string }>("insert into expenses (what) values ($1) returning id", what);
      const expense = rows[0]?.id ?? "";
      await ctx.durable.review.start({ expense }, { key: expense, title: what });
      return { expense };
    }),
    decide: mutation(
      { description: "Approves an expense or refuses it", input: Decision.extend({ expense: z.string() }) },
      async (ctx, { expense, approved }) => {
        const { rows } = await ctx.sql.exec("select 1 as one from expenses where id = $1 and state = 'open'", expense);
        if (rows.length === 0) throw new AppError("decided_already", "This expense was decided already");
        await ctx.durable.review.send({ key: expense }, "decided", { approved });
      },
    ),
    waiting: query({ description: "The expenses still open", input: z.object({}) }, async (ctx) => {
      const { executions } = await ctx.durable.review.list({ state: "waiting" });
      return executions.map(({ title, startedAt }) => ({ title, startedAt }));
    }),
  },
});
```

```sql
-- migrations/0001_expenses.sql
create table expenses (id bigint generated always as identity primary key, what text not null, state text not null default 'open');
```

## The body only decides

The function's body runs again from the top after every Step, sleep and wait. What ended before answers at once with what
was recorded. So the body has to go the same way every time, and everything it does goes in a Step.

- In the body: its input, what its Steps answered, and plain code over them.
- In a Step nobody is behind the call. Of accounts that are each person's own, `ctx.accounts.mail.get({ person })` names
  whose, and answers `not_lent` for whoever lends it only while they use the app (`accounts.md`).
- In a Step: `ctx.sql`, `ctx.tools`, `ctx.durable`, the clock, a random number, a new id. What the body needs of them,
  the Step returns: `const today = await step.do("today", () => new Date().toISOString())`.
- `Date.now()`, `new Date()` with nothing in it, `Temporal.Now`, `performance.now()`, `Math.random()`,
  `crypto.randomUUID()`, `crypto.getRandomValues()`, timers and `fetch` are refused in the body, with `outside_step`. It
  has no `ctx`.
- `node:timers`, `Intl` formatting the present moment, and a variable outside the function are not caught, and lead the
  body astray all the same.
- A body that comes to other Steps than the ones recorded is Halted: it stops, and a person has to decide.
- Name Steps by what they do. In a loop the same name may repeat: the server counts them, in the order you call them.
  Several at once with `Promise.all` are fine, in an order that is always the same.
- One pass of the body has 30 seconds, and an execution 10,000 Steps. For more, start another execution.

## What a Step promises

- **It may run more than once.** By default it is tried again 3 times, after 10, 20 and 40 seconds, and it has 5 minutes.
  `step.do("name", { retries: { limit: 5, delay: "1 minute" }, timeout: "10 minutes" }, …)` says otherwise, up to 20
  tries, an hour apart, and 30 minutes.
- **What it writes with `ctx.sql` is kept once.** On another try, a write that was kept isn't made again and answers what
  it answered the first time, and so is what the Step started or sent. For that the Step has to ask for the same: the
  same statement text, in the same order among its equals. Its values may differ, and the first ones stay.
- **So never pick rows and write them in the same Step.** A second try picks others, since some are written by then, and
  its first write is taken for the one already made: that row is left out. Let one Step return the ids and another write
  them, or do both in one statement.
- What it reads is read again. Writes that belong together go in one `ctx.sql.batch`.
- `ctx.step.key` is the same on every try, for an outside service that ignores a repeat by it (`outside.md`).
- What a Step returns, the input and the result are JSON of at most 1 MiB. Return ids, not whole tables.
- **An `AppError` is final**: the Step isn't tried again. Any other error is.
- A Step that failed for good throws in the body, with the code `step_failed`. Catch it to go another way. If you don't,
  the execution is Halted. Nothing of it is lost, and nothing of it goes on by itself.

## Waiting

- `step.sleep("until tomorrow", "1 day")` and `step.sleepUntil("due", date)` take nothing of the server meanwhile.
- `step.waitFor("decided", { timeout: "3 days" })` answers what the event carried, or `null` once the time is up. Always
  give a time, and decide what no answer means.
- A tool sends the event: `ctx.durable.review.send({ key }, "decided", payload)`. One that comes before the wait is kept
  for it. Sent to an execution that ended, or never was, it is refused with `not_running`.
- The app asks the person: the server shows nobody a question. Put what waits on the app's page.
- A page left to a person, and work an agent was given, end the same way: return what `handTo` or `assign` answered from the
  Step, and wait for it in the body (`visits.md`, `agents.md`).
- For an execution that a Step started: return what `start` answered from the Step, then
  `await step.waitFor(started)` in the body gives `{ state: "done", result }`, or `{ state: "cancelled" }`.

## Starting

- `start(input, { key, title, link, at })`. With a `key`, starting again does nothing, also after the first one ended, and
  answers its `id` with `started: false`. Use the id of the thing it is about. To do a thing again, use another key.
- A tool that writes a row and then starts its execution may end between the two. Where that matters, let a schedule
  start again, by the same `key`, whatever was written a while ago and never set off (`schedules.md`).
- `startMany([{ input, key }, …])` takes up to 1,000, all or none. For work on many things, start one execution each:
  one that fails then stops alone.
- `at` starts it later: that is how work is put off. There is no other queue.
- `atOnce: { total: 5, per: (input) => input.customer }` runs 5 at once at most, and one at a time for each customer.
  The rest wait in line in the order they were started.
- Work that lasts gives way to people. Ten Steps of an app run at once, and a long line takes its time.
- While the app is Paused nothing starts and no new Step runs. Sleeps and waits go on, events are kept, and what came
  due runs once the app goes on, so a Step may run later than planned: read the clock in it. A Step that was cut off
  because the workspace was suspended runs again then. Executions of an app that was Archived and restored are Halted.
- An app has at most 20,000 executions that haven't ended, and starts 10,000 a minute. More is refused with
  `limit_reached`, or `rate_limited` with the seconds to wait.

## Showing it

- A `query` reads `ctx.durable.review.list({ state, limit, cursor })` and `.get(id)`, whose `result` is what the body
  returned. `browser` says that its Step waits for one (`visits.md`). A page that watches the query is told when an
  execution changes.
- The states are `running`, `sleeping`, `waiting`, `halted`, `done` and `cancelled`. `ExecutionChip` of the App kit draws
  them. Say in the app's own words what they mean for the person.
- `ctx.execution.describe({ title, link })` in a Step changes how the execution is called and where it leads.

## What its people see of it

- The app's manage page has an Activity tab, for its owner and whoever manages the workspace's apps: what waits for a
  person, every execution with its Steps and tries, what your code logged, how many rows a try changed in each table, and
  its outside calls, with no body and no header. You don't build any of that.
- So give a `title` a person knows the thing by ("Order 48213 of Ana"), and name Steps as they would say them
  ("charge the card"). The title is what the list is searched by.
- `console.log` in a Step and in the body goes there, `console.warn` and `console.error` with their level. An execution's
  log is for whoever mends the app. The secrets of accounts are taken out of it, and nothing else is: log an id, not a
  person's data.
- **Its input, its result and what each Step and wait answered are read there as well, for 30 days.** Where people see
  different things in the app, pass ids and keep the words in tables: a title is "A question", not the question.
- An error's message is read there too. Say what was wrong and what to do: `throw new AppError("card_refused", "The card was refused")`.
- **30 days after it ended** its input, result, Steps and log are gone, and `.get(id)` answers a `result` of `null`. A year
  after, so is the rest. Its `key` can be used again then. What the app needs for longer goes in its own tables.
- The lines are kept up to 256 MiB for each app, the newest. Don't log in a loop over thousands of rows.

## When one is Halted

- It stopped where nothing in your code said what to do: a Step failed for good and the body didn't catch it, the body came
  to other Steps than the ones recorded or failed itself, it had 10,000 Steps or a year, or the app was Archived meanwhile.
- **A person decides**: try it again, or cancel it. There is no skip. The app's owner finds it in their inbox, one notice for
  all that Halted on the same Step, which opens the page where that is decided, with a reminder after a day. After 30 days it is cancelled.
- Your tools can do the same: `ctx.durable.review.retry(id)` and `.cancel(id)`. So a page can offer both in the app's words:
  `list({ state: "halted" })` has them. One that is past its Steps or its year can only be cancelled, and `retry` is
  refused with `not_running`.
- Trying again runs the Step that failed once more, with its tries from the start. What it wrote is still kept once.
- With a mistake in the code, a new Version mends it, and the owner can have the Halted ones go on with that one. `retry`
  goes on with the Version the execution is on, so it mends nothing by itself.

## Cancelling

- `cancel(id)` ends one in any state, and what its Steps started, but for what was started with `alone: true`. No further
  Step starts. Whoever waits for it gets `{ state: "cancelled" }`.
- A Step that runs hears it through `ctx.signal` and has 10 seconds. Pass the signal on: `fetch(url, { signal: ctx.signal })`.
- To put things back, declare a clean-up. It runs once after a cancel, as a Step: tried again as one, with a
  `ctx.step.key` of its own. It gets the input, so read in the tables how far the work had come:

```ts
const order = durable(
  {
    input: z.object({ order: z.string() }),
    cleanup: async (ctx, { order }) => {
      await ctx.sql.exec("update orders set state = 'cancelled' where id = $1 and state <> 'sent'", order);
    },
  },
  async (step, { order }) => { /* … */ },
);
```

- It doesn't run for one that is done, nor when the app is deleted.

## When a new Version goes live

- An execution stays on the Version it is on, whose code is kept for as long as it needs it.
- With `moves: true` it goes on with the new Version at its next Step. Say so only where the Steps that were recorded keep
  their names and their order: add Steps at the end, and change what is inside them. One that no longer fits is Halted, and
  a person can put it back on its old Version.
- Before a person makes a Version live they read how many are in flight, and may choose otherwise for each function.
- Older code meets the new tables. A Step whose statement no longer fits fails, and its execution is Halted. So add a column
  first, and take the old one away once nothing in flight uses it (`data.md`).
