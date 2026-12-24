# A connector of your own: an app with only tools and an account

Read this when a person wants agents to work with a service that this workspace has no connector for.

## Is it the right thing?

1. Look for a real connector first. Search for the service's name with `find_tools`, and offer it with `offer_connect_app`.
   One from the store, or an MCP server the service runs itself, is better than anything you write: others keep it working.
2. The service needs an API over `https` that signs in with a key, a token or a password, or with a sign-in of its own
   (`accounts.md`). Read its documentation before you write. If you can't find any, ask the person for its address.
3. Say in one line what you would make and which three or four things it would do, and make it once they say yes.

## The whole of it

This `index.ts` is all there is to it: one account, a tool for each thing agents do, and no `page.tsx`. Without a page the app
is in nobody's sidebar. It stands with the workspace's connectors, in Settings, under Apps.

```ts
import { account, AppError, type Ctx, defineApp, mutation, query, secret, secrets, z } from "@agenteschat/app";

const API = "https://api.helpdesk.example.com/v1";
const Ticket = z.object({ id: z.string(), subject: z.string(), from: z.string(), open: z.boolean() });
const Message = z.object({ from: z.string(), text: z.string(), sentAt: z.string() });

/** One request to the helpdesk, and what goes wrong said so that whoever called knows what to do. */
async function helpdesk(ctx: Ctx, path: string, body?: object): Promise<unknown> {
  const { key } = await ctx.accounts.helpdesk.get();
  const answer = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: ctx.signal,
  });
  if (answer.ok) return answer.json();
  await answer.body?.cancel();
  if (answer.status === 401) {
    await ctx.accounts.helpdesk.needsReconnect("The helpdesk no longer takes this key");
    throw new AppError("reconnect", "The helpdesk no longer takes the key. Someone has to connect the account again.");
  }
  if (answer.status === 404) throw new AppError("not_found", "The helpdesk has no ticket with this id.");
  if (answer.status === 429) throw new AppError("busy", "The helpdesk takes no more calls for now. Try again in a minute.");
  throw new AppError("helpdesk_failed", `The helpdesk couldn't do it: it answered ${answer.status}.`);
}

export default defineApp({
  name: "Helpdesk",
  description: "The customers' tickets in the helpdesk: finds them, reads them and answers them.",
  language: "en",
  accounts: {
    helpdesk: account({
      scope: "app",
      hosts: ["api.helpdesk.example.com"],
      auth: secrets({ key: secret({ label: "API key" }) }),
      check: async (ctx) => z.object({ as: z.string() }).parse(await helpdesk(ctx, "/me")),
    }),
  },
  tools: {
    find: query(
      {
        title: "Find tickets",
        description: "Finds tickets by words in them, the newest first. At most 20.",
        input: z.object({ words: z.string().min(1), openOnly: z.boolean().default(true) }),
        output: z.array(Ticket),
      },
      async (ctx, { words, openOnly }) => {
        const asked = new URLSearchParams({ q: words, open: String(openOnly), limit: "20" });
        return z.array(Ticket).parse(await helpdesk(ctx, `/tickets?${asked}`));
      },
    ),
    read: query(
      {
        title: "Read a ticket",
        description: "Everything said in one ticket, the oldest first. The id is the one that find gives.",
        input: z.object({ id: z.string().min(1) }),
        output: z.array(Message),
      },
      async (ctx, { id }) =>
        z.array(Message).parse(await helpdesk(ctx, `/tickets/${encodeURIComponent(id)}/messages`)),
    ),
    answer: mutation(
      {
        title: "Answer a ticket",
        description: "Sends an answer to the customer, who gets it as an email. It can't be taken back.",
        input: z.object({ id: z.string().min(1), text: z.string().min(1).max(10_000) }),
        output: z.object({ sent: z.literal(true) }),
      },
      async (ctx, { id, text }) => {
        await helpdesk(ctx, `/tickets/${encodeURIComponent(id)}/messages`, { text });
        return { sent: true as const };
      },
    ),
  },
});
```

## What makes a good one

- **`query` for whatever only reads.** It is what a person sees as read only, so an agent can be given those tools and none
  that changes anything. A `query` may only `GET`: where the service searches with a `POST`, see `postReads` in
  `outside.md`.
- **A `mutation` asks a person before each call**, because the app reaches a service. Leave that to the person: whoever
  manages the workspace's apps can change it for each tool. Declare no `approval` to get around it.
- **Few tools, each a whole thing an agent does.** Three that find, read and answer do more than thirty copied from the
  service's documentation. Every agent that has a tool reads its description, so write what it does, what its input
  means and what can't be undone.
- **Give back little.** `parse` with an object of `z` drops the fields you don't name: name the ones an agent uses, and
  page through long lists.
- **Errors in words.** An `AppError` reaches the agent as you wrote it. Any other error only says that the app failed.
- **Never a secret in an answer, an error or a table.** The code holds none: `key` is only a stand-in for it.

## From here to an agent that uses it

`change_app` keeps the first Version, which waits for what follows. Each step is a person's, and you tell them the one
that comes next:

1. Someone who manages the workspace's apps approves the account and the host it goes to, on your reply's card.
2. The app's owner, or that same person, connects the account: they fill the key in there, never in the chat.
3. `share_app` with `agents: true`, once the owner wants agents to use it. It asks that the tools be offered, one by one.
4. Whoever manages an agent gives it the tools it needs, on that agent's page, as they do with any connector.

You can call none of its tools until someone gives them to you too. So don't say that it works because it was built: say
what is left to do, and ask the person to try it with an agent that has it.
