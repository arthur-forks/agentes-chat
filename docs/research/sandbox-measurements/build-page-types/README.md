# An app's code and its page, typed from what the app declares

A throwaway measurement. It asks whether `ctx` in an app's code, and `useWatch` and `useCall` in its page, can be typed
from what the app itself declares, inside the App sandbox's build; what an agent then reads when it makes a mistake;
and what the check costs. Nothing here is product code. The packages in `platform/` are stand-ins: real enough in their
types to be written against, and their shapes decide nothing by themselves.

**The short answer.** Yes. `defineApp` can stay the one object of ADR 0403 with nothing annotated, but the type checker
cannot work the names out of that one object alone, in any order of its keys. What works is a small file the build writes from
the Declaration, after it has run the bundle once and before it checks the types. The same file types the page. Writing it takes a few milliseconds, and the
whole check takes 0.45 s and 132 MB for the sketched app, 0.94 s and 271 MB for 100 tools with a page of 3,111 lines, and 2.9 s and
782 MB for 200 tools with a page at the 2 MiB limit.

**What does not hold:** two limits of ADR 0413 contradict each other. 16 MiB of TypeScript cannot be checked in
1.5 GiB. It needs 2.4 GB, and the build was ended every time.

## Verdicts

| Decision | Stands as written? | What to do | How sure |
| --- | --- | --- | --- |
| ADR 0403 §2: `ctx` knows what the app declared, with no annotation by the author | **Yes, with a file the build writes.** Not by inference | Write `declared.ts` from the Declaration between "run once" and "type check" | Tried on the whole sketched app and on generated apps up to 200 tools |
| ADR 0403 "Not decided here": one object, two arguments or a builder | **One object** | Keep `defineApp({...})` with handlers inside the builders. Both others leave names unknown and cost the author something | Tried, each form with the same six references |
| ADR 0410 §5: the build writes the page's types from the app's tools, a wrong name fails the build | **Yes** | Write them, from the same file. Reading them from the source works too, but misses mistakes in a recursive input | 18 of 18 mistakes on a page caught |
| ADR 0403 §7: the check on one thread, under 120 s and 1.5 GiB, at the limits for tools and page | **Yes** | Check the code and the page apart, one after the other: the same time and a lower peak | 7 repeats each, on GitHub's machines |
| ADR 0413: 16 MiB of source, and 1.5 GiB a build stage | **No, not together** | A limit of its own for TypeScript source, 4 MiB, and a failure that names the memory limit | The two limits: tried, ended 7 of 7. The 4 MiB: read off a sweep |
| ADR 0403 §7 and 0412 §3: errors handed back "as the compiler wrote them" | **Yes, in its long form** | Hand back `--pretty` with the colours taken out, and name the mistakes in the hooks' types | 38 mistakes, all caught |
| ADR 0410 §9 and 0412 §3: every use of a retired name, with what replaces it | **Only through the compiler's API.** `tsc` itself says nothing | Run the check as `tsc --api` and ask it for both | Tried under the same confinement. It is also the faster way: 2.4 s against 2.9 s at the limits |
| ADR 0403 §2: Zod 4 is the package's `z` | **Yes** | Refuse, by tool and field, a schema that has no JSON Schema. Refuse a second copy | 62 kinds of schema, in workerd and in Bun |
| ADR 0403 §2: the sketched `index.ts` | **No**, four places do not compile | Name the rows' type, declare `output` where a page reads the answer, read `onMessage`'s message | Tried |

## The form that works

```ts
import { defineApp, durable, mutation, need, query, router, z } from "@agenteschat/app";

export default defineApp({
  name: "Fiscal desk",
  description: "Files each client's statements.",
  language: "en",
  needs: { analyst: need.agent({ label: "Reviews a statement" }) },
  tools: router({
    statements: router({
      count: query(
        { description: "How many a client has.", input: z.object({ clientId: z.string() }), output: z.object({ count: z.number() }) },
        async (ctx, input) => {
          const { rows } = await ctx.sql.exec<{ id: string }>("select id from statements where client_id = $1", input.clientId);
          return { count: rows.length };
        },
      ),
      collect: mutation(
        { description: "Fetch one now.", input: z.object({ clientId: z.string() }), output: z.object({ id: z.string(), started: z.boolean() }) },
        async (ctx, input) => ctx.durable.collect.start(input, { key: `collect:${input.clientId}` }),
      ),
    }),
  }),
  durable: {
    collect: durable({ input: z.object({ clientId: z.string() }) }, async (step, input) => {
      await step.do("ask", (ctx) => ctx.needs.analyst.assign({ brief: input.clientId, answer: z.object({ ok: z.boolean() }) }));
    }),
  },
});
```

The build writes this beside it, and the author never sees or edits it:

```ts
import type * as app from "@agenteschat/app";
import type * as kit from "@agenteschat/app-kit";
declare module "@agenteschat/app" {
  interface DeclaredNeeds { analyst: app.AgentHandle }
  interface DeclaredDurable { collect: app.DurableHandle<{ clientId: string }> }
  interface DeclaredTools { statements: ToolsOf_1_statements }
}
interface ToolsOf_1_statements { count(input: { clientId: string }): Promise<{ count: number }>; /* … */ }
declare module "@agenteschat/app-kit" {
  interface PageTools { "statements.count": { kind: "read"; input: { clientId: string }; answer: { count: number } } /* … */ }
}
```

The page then needs no import of its own app: `useWatch("statements.count", { clientId })` knows its input and answer.
The whole sketched app is `apps/fiscal/`: accounts, Needs, Listeners, Durable functions, App webhooks, schedules and tools, 700
expressions, none of them `any`. `write-types.ts` is the whole writer, 92 lines.

### Why not the others

Six references had to be known, each refused if it came out as `any` or `unknown`: a tool to a Need, to an account, to
a Durable function and to another tool; an account's `onChange` to a Listener; a Step to a Need (`forms/`, `out/words/forms.txt`).

| Form | What happens |
| --- | --- |
| One object, its names worked out by the type checker | Fails whatever the order of the keys, with or without `router`. The handler sits inside a call (`query(...)`), and the checker types that call before it knows the object around it. Worse, a wrong name of a Listener or a Durable function then passes in silence |
| One object that reads its own type (`typeof app`) | Fails: the type refers to itself (TS7022, TS2310) |
| **One object, the names from a written file** | **No error, all six known, also for tools in other modules** |
| Two arguments, as Executor's | Needs and accounts are known. Tools, Durable functions and Listeners are not known to each other (`Property 'collect' does not exist on type '{}'`). `router(...)` around the tools loses `ctx` altogether, to a silent `any`. An account's `onChange` has to move out of the account |
| A builder returned by a first call | What was declared earlier is known, what comes later never is, so a tool cannot call another tool. The author has to put the app in one order |
| One object with handlers as plain properties, no builder around them | Works in any order of keys. But a tool in a module of its own is untyped (`Parameter 'ctx' implicitly has an 'any' type`), so a large app is one file, and a misspelt option is reported as `'kind' does not exist`. Tried only with flat tool names and accounts of many keys |

The two that fail in part would be mended by the same written file, so nothing speaks for leaving the one object.

## What the check costs

Inside the App sandbox's launcher, in the product's image, on GitHub's `ubuntu-24.04` (x86_64, 4 CPUs, 16 GB), 7 times each. The middle value,
the spread in brackets, then the highest peak. **Each column ran on a machine of its own and their processors differ, so
compare within a column.** "MB" is 2^20 bytes, so the limit is 1,536.

| | The sketched app | 100 tools, 100 views | At the limits | 100 tools, with `googleapis` | At the limits, with `googleapis` |
| --- | --- | --- | --- | --- | --- |
| Source | 2 files | 13 files, 283 kB | 39 files, 3.3 MB | 13 files, 283 kB | 39 files, 3.3 MB |
| Page's script | 1.8 kB | 127 kB | 2.09 MB | 127 kB | 2.09 MB |
| Bundle | 41 ms, 50 MB | 34 ms, 55 MB | 73 ms, 129 MB | 0.37 s, 454 MB | 0.47 s, 496 MB |
| Run once, to the Declaration | 44 ms | 54 ms | 85 ms | 0.61 s | 0.72 s |
| **Write the types** | 0.3 ms | 1.0 ms | 2.3 ms | 5.2 ms | 8.8 ms |
| **Check, types written**, one program | 0.45 s (0.45 to 0.46), 132 MB | 0.94 s (0.93 to 0.99), 271 MB | 2.91 s (2.80 to 3.03), 782 MB | 3.23 s (3.18 to 3.37), 1,020 MB | 7.6 s (6.0 to 7.7), **ended for memory once in 7** |
| The code alone | 0.42 s, 121 MB | 0.73 s, 220 MB | 1.08 s, 358 MB | 3.03 s, 968 MB | 4.2 s, 1,136 MB |
| The page alone | 0.12 s, 53 MB | 0.25 s, 96 MB | 1.74 s, 456 MB | 0.34 s, 94 MB | 3.3 s, 451 MB |
| Check, types inferred from the source | 0.45 s, 130 MB | 1.00 s, 276 MB | 2.90 s, 786 MB | 3.31 s, 1,025 MB | 7.9 s, ended once in 7 |
| One program, all cores | 0.38 s, 137 MB | 1.12 s, 466 MB | 2.80 s, 1,277 MB | 2.83 s, 1,224 MB | ended 7 of 7 |
| Errors and retired names, through the API | 0.31 s, 135 MB | 0.80 s, 262 MB | 2.44 s, 776 MB | 1.92 s, 1,024 MB | 5.5 s, 1,594 MB (no limit was set on this one) |

"At the limits" is 200 tools with 14 input fields each and a page of 1,535 views, a script just under 2 MiB.

- **Written and inferred cost the same.** The choice between them is about what they catch.
- **The two checks one after the other take as long as one, and the peak falls** from 782 to 456 MB at the limits. With
  `googleapis` it is the difference between 1,136 MB and a build that sometimes fails.
- **One thread stays right.** All cores save a sixth of the time at best, cost it at 100 tools, and take 1.6 times the memory at the limits.
- **Telling the compiler to hold less** (`GOMEMLIMIT`) does little: at 768 MiB the peak was 719 MB, at 512 MiB 670 MB for 3.7 times the CPU.
- **The API was started with no setting for its threads.** Its CPU time was that of one thread (3.6 s against 4.4 s).
- **The small app costs more than ADR 0403 says** (132 MB against 92 MB) because the stand-in types are now the whole contract.
- **The form of `defineApp` does not matter to the cost.** The same 100 tools with no page, on one machine: one object 1.10 s
  and 226 MB, handlers as properties 1.12 s and 232 MB, a builder 1.05 s and 222 MB.

### How much source fits

The declared limits on files and bytes were tried too: 4,096 files, 15.8 MB. **The check was ended for memory 7 times of 7**, whole or the code alone.
With the limit lifted it ended after 14 s with a peak of 2,467 MB. So a small app was given modules of its own up to a size (5 times each):

| Own TypeScript | Functions: time, peak | Lists of plain records: time, peak |
| --- | --- | --- |
| 1 MiB | 0.80 s, 274 MB | 0.48 s, 199 MB |
| 2 MiB | 1.3 s, 418 MB | 0.66 s, 271 MB |
| 4 MiB | 2.4 s, 704 MB | 1.0 s, 406 MB |
| 6 MiB | 3.8 s, 981 MB | 1.5 s, 562 MB |
| 8 MiB | 4.9 s, 1,281 MB | 1.8 s, 651 MB |
| 12 MiB | 7.6 s, **1,810 MB** | 2.6 s, 993 MB |
| 16 MiB | 9.9 s, **2,417 MB** | 3.4 s, 1,184 MB |

The peak grows by about 147 MB a MiB of functions, so a small app meets the limit past 9 MiB. 4 MiB leaves room for 200 tools and most libraries
beside it, not for `googleapis` as well (reckoned at about 1.7 GB, not tried), so the build has to name
the memory limit when it ends a check. The generated functions are dense; 4 MiB of them is some 50,000 lines.

## What an agent reads

38 mistakes, one at a time, in the sketched app: 18 on the page and 20 in its code. All 38 fail the build, with the
types written and with the types inferred. How many first messages name both what is wrong and what it should be:

| | One line an error | With the source (`--pretty`) |
| --- | --- | --- |
| The hooks written plainly | 31 of 38 | not tried |
| The hooks as in `platform/` | 35 of 38 | **37 of 38** |

Types inferred from the source gave 35 of 38 as well. "Names" was decided by a list of words for each case (`cases.ts`), before the run.

Said by the compiler, whole:

| Mistake | Text |
| --- | --- |
| A tool that does not exist | `page.tsx(9,26): error TS2345: Argument of type 'string' is not assignable to parameter of type 'ThisAppHasNoTool<"statements.cuont", "statements.count" \| "statements.list">'.` |
| A change watched | `… not assignable to parameter of type 'ThisToolChangesThings_UseCallInstead<"statements.collect">'.` |
| A wrong field | `page.tsx(9,48): error TS2561: Object literal may only specify known properties, but 'client' does not exist in type '{ clientId: string; month?: string \| undefined; }'. Did you mean to write 'clientId'?` |
| A missing field | `page.tsx(9,46): error TS2741: Property 'clientId' is missing in type '{ month: string; }' but required in type '{ clientId: string; month?: string \| undefined; }'.` |
| No input at all | `… not assignable to parameter of type 'ThisToolNeedsItsInput<"statements.count", { clientId: string; month?: string \| undefined; }>'.` |
| A field the answer does not have | `page.tsx(18,83): error TS2551: Property 'totl' does not exist on type '{ id: string; … }'. Did you mean 'total'?` |
| An answer read before it is there | `page.tsx(12,37): error TS18048: 'count.data' is possibly 'undefined'.` |
| A Need that is not declared | `index.ts(69,75): error TS2551: Property 'analist' does not exist on type 'DeclaredNeeds'. Did you mean 'analyst'?` |

Four small changes to the types made the difference, and each was needed:

- **The hooks answer a wrong name with a type whose name is the sentence.** Written plainly the compiler says
  `not assignable to parameter of type 'Named<"read"> | null'`, which names no tool that exists.
- **`useWatch` has a second signature for a call with no input.** Without it: `Expected 2 arguments, but got 1.`
- **A tool's `output` defaults to `z.ZodType`, not to `z.ZodNever`.** With the second, a misspelt `description` is
  reported as a fault of `output`.
- **`NoInfer` on `output` in what `query` returns.** Without it, `router`'s own constraint leaks into a tool with no
  `output` and its answer becomes `{}`.

What one line still says badly: `Expected 1 arguments, but got 0.` for `collect.run()`, a field of the wrong type
(`Type 'number' is not assignable to type 'string'.`, the field not named), and the key left out of an account of many
keys. `--pretty` closes the last two of these: it adds the line of source and `The expected type comes from property 'clientId'`
or the parameter's name. `collect.run()` it shows as source, without saying which field.

## Retired names

`tsc` ends with exit 0 and says nothing: a deprecated name is a suggestion, and the command line prints none. The same
binary, started as `tsc --api --async` and spoken to over its standard input and output, gives them
(`getSuggestionDiagnostics`), one per use, with where the tag stands, so the words after `@deprecated` can be read:

```
page.tsx(2,10): 'usePath' is deprecated. Use `useRoute` instead: `const { route, go } = useRoute()`.
page.tsx(16,15): 'kind' is deprecated. Use `variant` instead.
```

A name imported under another name, a call and an attribute are all reported. Not reported: an attribute handed over by a spread
(`<Button {...old}>`). A retired *value* of an attribute cannot be marked. Zod's own retired names (`z.string().email()`)
come along, so filter by the package that declares the name. The API is called unstable by its makers: pin the
compiler, which the image does. It stays up after SIGTERM and has to be killed.

## A page built before a tool changed

The build checks the page again with the code, so a stale page cannot be built. A field added that is needed, a field renamed or of
another type, a tool renamed, and a field gone from an answer were each reported at the page's line. Two are
not, because a type cannot say them: a new optional field, and a stricter rule on the same type (`.min(5)`). A page
already open when a Version goes live is not helped by types: the server refuses its input at run time.

## Where a mistake stays silent

Every one of these passed with exit 0 until the change beside it.

| Trap | What to do |
| --- | --- |
| A mistake inside any `.d.ts`, the written file's or the app's own, turns into `any`: `skipLibCheck` covers every `.d.ts`, not only the packages' | Write `declared.ts`, never `declared.d.ts`. Refuse or report `.d.ts` files in an app's source |
| `// @ts-nocheck`, `// @ts-ignore`, `as any`, `JSON.parse` | Refuse the first, report the second. The others are the author's |
| `document`, `window` in `index.ts`, and `process`, `Buffer` in `page.tsx`, when one check holds both files | Two checks: the code with the worker's library, the page with the browser's and no Node types |
| The kit's `open()` with its import forgotten is the browser's `window.open` | Give the kit's function another name, or report it |
| `rows[0].id` of an empty list | `noUncheckedIndexedAccess` |
| A recursive input (`z.lazy` typed `z.ZodType<Node>`) read from the source: its input is `unknown`, any value passes | Written types catch it. This is why written beats inferred |
| A row's column with no type | `unknown`, not `any`, in `sql.exec`'s types: then it is reported where it is used |

Found harmless: an answer 40 objects deep, a union of 300 kinds, a tool that calls itself. An npm package without types
and a parameter without a type are reported. `import "./rows.ts"` is refused unless `allowImportingTsExtensions` is set.

**In an editor, before a first build**, the written file is not there and the sketched app shows 22 errors that are not
mistakes. `fetch_app` has to bring the file, and it is stale until the next build once a declaration changes.

## Zod 4 as the package's `z`

| In a server bundle | Bytes | Gzipped | First answer in workerd, 21 starts | Peak |
| --- | --- | --- | --- | --- |
| Nothing | 165 | 150 | 28 ms (28 to 30) | 65 MB |
| `z` and one schema | 167,365 | 33,741 | 34 ms (33 to 37) | 85 MB |
| `z` kept whole | 675,765 | 112,475 | 45 ms (44 to 47) | 88 MB |
| `z` kept whole, English messages only | 382,997 | 71,750 | 42 ms (41 to 46) | 86 MB |
| `zod/mini` kept whole | 632,647 | 103,731 | 43 ms (41 to 44) | 87 MB |

It loads and parses in workerd, which allows no `eval`: 100,000 objects of four fields in 29 ms. The peaks hold those 100,000 parses,
except the first row's. The sketched app's whole server bundle is 190,268 bytes, so `export { z }` lets the bundler leave out
what is not used. **Put into one module beside every bundle it cannot, and Zod weighs four times as much**, nearly half
of it messages in other languages. `zod/mini` saves nothing there.

What `z.toJSONSchema` gives for 62 schemas is in `out/zod/zod.txt`, as an input and as an output, the same in workerd and
in Bun but for one row (`default(() => now)`, below). What matters:

- **It throws** for `z.date()`, `z.coerce.date()`, `z.bigint()`, `z.undefined()`, `z.map()`, `z.set()`, `z.custom()`,
  `z.instanceof()`, `z.function()`, and for the output side of a `transform` or a codec. The error is one sentence,
  `Date cannot be represented in JSON Schema`, and names neither the tool nor the field. Fifteen lines (`whereNot` in
  `zod/schemas.ts`) give `rows.filed: date`.
- **It loses without a word** every `refine` (the agent that calls the tool is not told that `from` comes before `to`), a regular
  expression's flags (`/^[a-z]+$/i` becomes `^[a-z]+$`, which refuses what the app accepts) and what `coerce` and
  `preprocess` would accept.
- **`default(() => …)` is run** and its value of that moment is written down, so two builds of one source differ.
- Right as they are: optional, nullable, unions told apart by a field, records, tuples, enums, recursion, descriptions.
  A field with a default is optional in an input and always there in an output, as a caller sees it.
- **A second copy of Zod** (the app installs 4.1.13 of its own) loads and declares, but every schema handed to
  a builder is refused by the types (`missing the following properties from type 'ZodType<…>': toJSONSchema, with, …`).

## The sentences this changes

| ADR | Now | To |
| --- | --- | --- |
| 0403 §2 | "`ctx.accounts.meta` exists in the types only if the app declares that account, … with no annotation written by the author." | Add: "The build writes these names from the Declaration into a file the check reads. The type checker does not work them out of `defineApp`." |
| 0403 §4 | The Declaration records "each tool with its kind and its input as JSON Schema, … its accounts and hosts, its Durable functions, …" | Also each tool's `output` as JSON Schema, each account's fields and which are readable, which Listeners are keyed, each Durable function's input |
| 0403 §7 | "Four stages", and "**Type check**, … on one thread, with settings the supervisor writes. The packages' own types are not checked." | Between 3 and 4: "The supervisor writes the types from the Declaration." And in 4: "The app's code and its page are checked apart, each with the names of the place it runs in. No `.d.ts` is checked, so what the build writes is a `.ts`, and an app's own `.d.ts` and `@ts-nocheck` are refused." |
| 0403 §7 | "hands back the errors as the compiler … wrote them" | "in its long form, with the line of source" (also ADR 0412 §3, whose example is the one-line form) |
| 0403 §7, 0412 §3 | "each use of a deprecated name" | Stands. Add: "read through the compiler's API, since its command line does not print them" |
| 0403 §7 | "A build is refused, naming what, for: …" | Add: "a schema that has no JSON Schema, by its tool and field" |
| 0403 "Not decided here" | "Whether `defineApp` takes one object, two arguments as Executor's does, or a builder …" | Decided: one object |
| 0403 "Not yet measured" | "whether one `defineApp({...})` object can type `ctx` …, what Zod 4 weighs …; the page's types …" | Remove these three |
| 0413, source and builds | "Files, source bytes, bytes a file per Version: 4,096, 16 MiB, 2,000,000" beside "memory per stage … 1.5 GiB" | Add a row: "TypeScript source per Version: 4 MiB". And to "Measured": 16 MiB of it needs 2.4 GB to check |
| 0410 §5 | "The build writes the types of `useWatch` and `useCall` from the app's tools …" | Stands. Add: "A tool whose answer a page reads declares its `output`." |
| 0410 "Not decided here" | "Whether the build can write a page's types … inside the App sandbox, and at what cost." | Remove: it can, in under 20 ms, and the check takes 2.9 s and 782 MB at the limits for tools and page |
| 0412 §1 | "`fetch_app` writes a Version's source into a folder …, with the types and the Building guide beside it." | "with the packages' types, the file the build wrote for this app, …" |

For the Building guide: name the type of a row, declare `output`, dates travel as `z.iso.datetime()`, and a `refine` or a
regular expression's flag is not seen by whoever calls the tool, so the description has to say it.

## How to run it

```sh
IMAGE=ghcr.io/agentes-chat/agentes:latest ./run.sh setup      # builds the launcher, installs the pinned packages, scripts off
./run.sh machine small hundred limit limit-files lib limit-lib sweep sweep-data form-written form-plain form-builder zod words
```

Every part runs in the product's image, in a read-only container with no capabilities and no network; each stage is
confined by the launcher of `../build/c/cage.c` and watched as the supervisor would (ended over 1.5 GiB or 120 s).
`REPS`, `CPUS`, `MEM` and `TMP` make it smaller. On GitHub it is `.github/workflows/research-app-page-types.yml`, a machine a part.

| File | What it is |
| --- | --- |
| `platform/` | The stand-in packages: `index.d.ts` is the form that works, `hooks.d.ts` the page's hooks |
| `apps/fiscal/` | The whole sketched app, with its four mended places marked `FIX` |
| `write-types.ts`, `inferred.ts.txt` | The two ways to type the page |
| `forms/`, `cases.ts`, `pitfalls.ts`, `any-scan.ts`, `deprecated.ts` | The forms, the mistakes, the traps, the search for a silent `any`, the retired names |
| `gen.ts`, `driver.ts`, `box.ts`, `api.ts` | The generated apps and the timings |
| `zod/` | Zod's weight, workerd and JSON Schema |
| `out/` | What run 51004155755 printed, a folder a job. `out/words/` holds every message whole |

## What was not measured

- arm64: only x86_64 was timed.
- 4 MiB of source with 200 tools or a heavy library beside it: reckoned from the sweep, not tried.
- The API run on the code and on the page apart, and under the memory limit.
- Several builds at once, and a check while apps run beside it.
- A page whose build brings npm packages of its own, and their types.
- The real packages: the stand-ins' types are the names of the decisions, not the final ones.
- An editor's language server over an app (only that the file it needs is absent before a first build).
- Whether agents mend their code faster with these messages: the texts were read by us, not tried on a model.
- The plain form with nested routers and accounts of a single key, since it was turned down for another reason.
