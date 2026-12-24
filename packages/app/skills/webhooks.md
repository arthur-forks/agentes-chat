# App webhooks: an outside service calls the app

Read this before an app has to hear from a service: a message that arrives at Meta, a payment that went through, an order
of a shop. The service calls an address, and the app's code gets the call.

```ts
import { account, defineApp, hmac, query, secret, secrets, webhook, z } from "@agenteschat/app";

const Update = z.object({
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          value: z.object({
            messages: z.array(z.object({ id: z.string(), text: z.object({ body: z.string() }).optional() })).default([]),
          }),
        }),
      ),
    }),
  ),
});

export default defineApp({
  name: "Inbox",
  description: "Keeps the messages customers send on WhatsApp.",
  language: "en",
  accounts: {
    meta: account({
      scope: "app",
      hosts: ["graph.facebook.com"],
      auth: secrets({
        app_secret: secret({ label: "App secret" }),
        verify_token: secret({ label: "Verify token", readable: true }),
      }),
    }),
  },
  webhooks: {
    whatsapp: webhook({
      methods: ["GET", "POST"],
      signature: hmac({ header: "x-hub-signature-256", prefix: "sha256=", secret: "meta.app_secret" }),
      maxBody: "4 MiB",
      respond: {
        GET: async (ctx, call) => {
          const { verify_token } = await ctx.accounts.meta.get();
          if (call.query["hub.verify_token"] !== verify_token) return { status: 403 };
          return { status: 200, body: call.query["hub.challenge"] ?? "" };
        },
      },
      handle: async (ctx, call) => {
        const messages = Update.parse(call.json()).entry.flatMap(({ changes }) => changes.flatMap((one) => one.value.messages));
        for (const { id, text } of messages)
          if (text)
            await ctx.sql.exec("insert into messages (id, said) values ($1, $2) on conflict (id) do nothing", id, text.body);
      },
    }),
  },
  tools: {
    list: query({ description: "The messages that came", input: z.object({}) }, async (ctx) => {
      const { rows } = await ctx.sql.exec<{ said: string }>("select said from messages order by came_at limit 100");
      return rows;
    }),
  },
});
```

```sql
-- migrations/0001_messages.sql
create table messages (id text primary key, said text not null, came_at timestamptz not null default now());
```

## Two ways to answer

- **`handle` is the usual one.** The server checks the call, keeps it, answers `200` at once and runs `handle` after that.
  The service never waits for your code, and a call that was kept is not lost when the code fails.
- **`respond` answers inside the call**, for a method whose answer the service reads: a challenge, a form that wants an
  id. Your code has 5 seconds, its start included, and the service gets `503` past them. Nothing is kept, nothing is tried
  again, and while the app is Paused these answer `503`.
- `respond` returns a `status` of 200 to 299 or 400 to 599, up to 10 headers and 64 KB of text. It is an answer for a
  machine: JSON, XML, CSV or plain text. It can't redirect, set a cookie or show a page, and what it returns as
  HTML arrives as plain text.

## Who calls

The server checks the signature over the call's raw bytes before any of your code runs. A call without a good one is
answered `401`.

- `hmac({ header, prefix, secret })`: an HMAC-SHA256 of the body in a header. `prefix` is what stands before it.
- `standardWebhooks({ secret })`: the Standard Webhooks scheme. Declare `deliveryId: { header: "webhook-id" }` with it.
- `secret` is `"account.field"` where the service has a secret of its own (`accounts.md`). It needs no `readable`: the
  server is who uses it. Where the service asks you for one, it is `generated()`: the server makes it, and a person
  sees it once, on the webhook's page, and gives it to the service. Until there is a secret every signed call is refused.
- An account that needs reconnecting has no secret either. So keep the one that calls are signed with apart from a token that
  may end, in an account of its own as above: then what the service sends still comes in while nothing can go out.
- `none()` checks nothing, and the person reads that on the request. Use it only where the service signs in a way of its
  own. Then check each call yourself, in the first lines of `handle`, with a readable field of an account.
- **A `GET` is never checked**, for it has no body to sign. So one under `respond` runs your code for anyone who has
  the address, and the person reads that too. Compare a token there, answer little and change nothing.

## What the code gets

`method`, `path` (what follows the address, without its first slash), `query`, `headers` (names in lower case, no cookies),
`body` (the raw bytes), `json()`, `receivedAt` and `deliveryId`. `ctx.caller` is no person: nobody is there. So it may only
do what the app itself may.

The body may weigh 1 MiB, or what `maxBody` says, up to `"8 MiB"`. A larger call is answered `413`. A service that
gathers several things in a call says how much it sends at most: Meta says 3 MB.

## Write `handle` to be run twice

- It may run again for the same call: it is tried 5 times, over about 20 minutes, and once more when a person asks.
  Services send the same thing twice too.
- With `deliveryId: { header }` a call whose id was seen in the last 24 hours is answered `200` and not handled again.
  Meta sends no such header.
- A small write does with a unique id and `on conflict do nothing`, as above. For anything longer have `handle` only start an
  execution, with the id of the thing as its `key`, and do the work there: `await ctx.durable.answer.start({ id }, { key: id })`.
  Starting again with the same key does nothing (`durable.md`).
- Two calls at once each see the tables without the other. So don't read, decide and write what both may change: write a
  fact that can't go back, such as the newest id with `greatest`, and work out the rest where it is read.
- Calls are handled 10 at once and in no order. Where order matters, compare the time or the number the service sends.
  So the word on a thing may come before the thing, and an older word after a newer one: keep the furthest.
- One call often carries several things. Go through all of them. Where one can't be read, keep the others first and throw
  at the end: they are kept once, however often the call is tried.
- Times in whole seconds are often equal within a call. Keep each thing's place in it too, and sort by both.

## When it fails

- After its last try a call is **Halted** and the app's owner is told. They, or someone who manages apps, try it again or
  discard it on the webhook's page. After 30 days it is discarded.
- **Five in a row that fail pause that webhook alone.** Its calls are still kept, and a person resumes it. A call you have
  no use for is not a failure: return. Throw only where trying again could help or a person has to know.
- Throw an `AppError` with words a person can act on. They read them on the webhook's page. Never put what the call
  carried in them.
- While the app is Paused, its calls are kept, up to 10,000 or 256 MiB, then the service gets `503`. Afterwards they are
  handled from the oldest, and new ones don't wait behind them.
- A call is handled by the Version that is live by then. If that one has no such webhook, its address answers `404` and
  what was kept is Halted. Don't rename a webhook: another name is another address.

## The address

- A Version with a new webhook, one more method or no signature where there was one is kept and waits for a person
  (`versions.md`). The address answers `404` until then.
- You never see the address, and never ask for it. A person reads it on the app's "Manage" page, under "Reach", and
  gives it to the service. Tell them which webhook it is, where in the service it goes and which events to choose there.
- Where the service has an API for it, the app can register itself, in a tool: `await ctx.webhooks.whatsapp.url()`.
  `url("shops/42")` adds a path, so each shop has an address of its own. Don't return it to a page others see or write
  it to a log: whoever has it can call.
- The server gives an app at most 20 webhooks and accepts 1,200 calls a minute at one of them, then `429`.

## What you can check today

Nothing lets you send a call: you have no address, and there are no test runs yet. So say which parts nobody has tried.

- A build says whether the webhooks are declared right: the name, the methods, the header, the account's field.
- Move what `handle` does into a function of its own, and offer it as a tool on a made-up payload if the person wants to
  see it work. Remove that tool after.
- Read the service's documentation for the exact header, prefix, body and what it does on an error. Don't guess any of
  them, and tell the person what you took from it.
- Once a person has given the service the address, most services have a button that sends a test. Its record on the
  webhook's page says what became of it: a wrong secret shows there as a call turned away for its signature.
