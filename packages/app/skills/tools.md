# Tools: what an app can do

Read this before you write `index.ts`.

An app is what its tools do. Its page calls them, and agents do too. `index.ts` has one default export, `defineApp({…})`:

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
- Tools nest under names. Code and a page say `bills.split`, and an agent sees the dots as `_`.
- One tool calls another through `ctx.tools`, `await ctx.tools.bills.split({ … })`, and its input is checked the same way.

## Input and output

- Both are schemas of the `z` this package exports. The input is checked before your code runs.
- Declare `output` on every tool whose answer a page reads. The page's types come from it.
- A schema has to have a JSON form. A date goes as text, `z.iso.datetime()`. A map is `z.record()`, a set is `z.array()`,
  a large integer is text. A `transform` belongs in the handler. The build refuses the others and names the field.
- Whoever calls a tool reads its description and its input's shape, not your code. Say in the description, or in
  `.describe()` on the field, what a `refine` checks and what a number is counted in.
- `agents: false` keeps a tool to the app's own page.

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
- Nothing lasts between two calls. A variable outside a handler may be gone at the next one, and a connection a call
  opened is closed when the call is over.
