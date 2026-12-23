# @agenteschat/app

The Authoring package: what the code of a Workspace app is written with on [agentes.chat](https://agentes.chat).

```ts
import { defineApp, query, router, z } from "@agenteschat/app";

export default defineApp({
  name: "Fiscal desk",
  description: "Keeps each client's statements.",
  language: "en",
  tools: router({
    statements: router({
      count: query(
        { description: "How many statements a client has.", input: z.object({ clientId: z.string() }), output: z.number() },
        async (ctx, input) =>
          (await ctx.sql.exec("select id from statements where client_id = $1", input.clientId)).count,
      ),
    }),
  }),
});
```

An app is one `index.ts` whose default export is `defineApp({…})`, with an optional `page.tsx`. What is imported is only
builders, `z` (Zod 4) and the error classes. Everything the platform does for the code hangs off `ctx`, whose names are
the ones the app itself declares: the build writes them from what `defineApp` holds, so `ctx.accounts.meta` is there
only in an app that declares it.

agentes.chat builds every app itself and puts its own copy of this package in, so an app's source names no version of
it.

## License

MIT, like `@agenteschat/app-kit`, which holds the types a page is written against. The rest of agentes.chat is
AGPL-3.0-only.
