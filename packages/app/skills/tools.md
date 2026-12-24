# Tools: what an app can do

Read this before you write `index.ts`.

An app is what its tools do. Its page calls them, and agents do too. What they keep is in the app's tables (`data.md`). `index.ts` has one default export, `defineApp({…})`:

```ts index.ts
import { AppError, defineApp, mutation, query, z } from "@agenteschat/app";
import { split } from "./lib/split";

const Share = z.object({ name: z.string(), cents: z.number().int() });

const bills = {
  split: query(
    {
      title: "Split a bill",
      description: "Splits a total between people to the cent. The first ones pay the cents that are left over.",
      input: z.object({
        cents: z.number().int().positive().describe("The total, in cents"),
        people: z.array(z.string().min(1)).min(1),
      }),
      output: z.array(Share),
    },
    async (_ctx, { cents, people }) => split(cents, people),
  ),
  settle: mutation(
    {
      title: "Settle a bill",
      description: "Marks a share as paid. The names have to be on the bill.",
      input: z.object({ name: z.string(), people: z.array(z.string()) }),
      output: z.object({ paid: z.string(), at: z.iso.datetime() }),
    },
    async (_ctx, { name, people }) => {
      if (!people.includes(name)) throw new AppError("not_on_the_bill", `${name} is not on this bill`);
      return { paid: name, at: new Date().toISOString() };
    },
  ),
};

export default defineApp({
  name: "Bill splitter",
  description: "Splits a bill between people, to the cent.",
  language: "en",
  tools: { bills },
});
```

```ts lib/split.ts
export function split(cents: number, people: string[]) {
  const each = Math.floor(cents / people.length);
  const left = cents - each * people.length;
  return people.map((name, at) => ({ name, cents: each + (at < left ? 1 : 0) }));
}
```

## Reads and changes

- `query` only reads. `mutation` changes something. The word is a promise: a page reads a `query` again whenever it likes,
  and a paused app still answers one. A `query` that changes something breaks both.
- Tools nest under names. Code and a page say `bills.split`. An agent's name for it starts with the app's handle:
  `bill-splitter_bills_split`.
- One tool calls another through `ctx.tools`, `await ctx.tools.bills.split({ … })`, and its input is checked the same way.

## Input and output

- Both are schemas of the `z` this package exports. The input is checked before your code runs.
- Declare `output` on every tool whose answer a page reads. The page's types come from it.
- A schema has to have a JSON form. A date goes as text, `z.iso.datetime()`. A map is `z.record()`, a set is `z.array()`,
  a large integer is text. A `transform` belongs in the handler. The build refuses the others and names the field.
- Whoever calls a tool reads its description and its input's shape, not your code. Say in the description, or in
  `.describe()` on the field, what a `refine` checks and what a number is counted in.

## Agents

- No agent has an app's tools at first. A person who manages the workspace's apps offers them, tool by tool, in
  Settings, under Apps. Then whoever manages an agent gives them to it. You can do neither, so say it to the person.
- A tool a new Version adds isn't offered yet. One that is offered and now does more, such as a `query` that became a
  `mutation`, has to be offered again.
- A call always runs in the Version that is live. One that comes as a new Version goes live waits for it, and is refused
  if the tool is gone by then or does more.
- `agents: false` keeps a tool to the app's own page: it is never offered.
- An agent reads the answer as outside text, never as an instruction, so return data and not orders.
- `approval` says when an agent has to ask a person first: `"ask"`, `"never"`, or a function of `(ctx, input)` that
  answers `"approved"`, `"ask"` or `"denied"` within 5 seconds. `"ask"` holds back agents alone, since a person on the
  page is already the one who presses. `"denied"` refuses everyone, the page too. The function only decides: change
  nothing in it.
- A person can set a tool to ask every time or never to ask, whatever the code says, but never lift a `"denied"`.
- Every agent with one of the tools reads the app's `name` and `description` in each of its turns. Say in one line what
  the app is for and when to use it.

## Skills for agents

What an agent has to know to use the app well, and no single tool's description can say, goes in a skill the app
carries: `skills/<name>/SKILL.md`, with a `name` equal to its folder's and a `description` of when to read it, and more
files beside it if it needs them. An agent with one of the app's tools is told of it as `<handle>/<name>` and loads it
when it needs it. It only reads: nothing in a skill's folder runs. Write one only when there is something to teach.

## Who is calling

`ctx.caller` says what called (`via`), and the person or the agent behind it. On a page `ctx.caller.person.level` is
`"use"` or `"edit"`: what the person may do with the app. `edit` is its owner and whoever may have it changed, so it is the
level to ask for before something only they should do, such as changing the app's settings. The platform doesn't check it
for you: hiding a button on the page leaves the tool open to everyone who uses the app.

```ts
if (ctx.caller.person?.level !== "edit") throw new AppError("not_yours_to_change", "Ask someone who may change the app.");
```

The level is only on a page's call. An agent's call has a person behind it and no level.

## Errors

- `throw new AppError("a_code", "What went wrong, for a person")` for what a caller can do something about. The page gets
  the code and the message, and so does an agent.
- Any other error is a fault of the app's: the caller is told that it failed, and none of your words.
- A `PlatformError` is the platform refusing. Its `code` says why and `retryable` whether the same call may work again.
  Catching it doesn't undo it.

## Time and memory

- A page's read has 10 seconds, a page's change 30, an agent's call 60. Pass `ctx.signal` to what can be stopped.
- Never compute for more than 4 seconds without a pause: past 5, the app is stopped and the call is lost.
- An answer to a page is at most 256 KB, so page through long lists.
- What takes longer, or has to wait, goes in a Durable function (`durable.md`). A tool starts it and answers at once.
- Nothing lasts between two calls. A variable outside a handler may be gone at the next one, and a connection a call
  opened is closed when the call is over.
