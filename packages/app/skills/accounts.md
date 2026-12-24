# Accounts: a password or a key the code never sees

An app signs in to an outside service with an account. You declare which fields it has and which hosts it goes to, a
person approves that and then fills the fields in, in a dialog of the product's own. The code holds something that stands
for each secret, and the server puts the secret in its place on the way out.

```ts
export default defineApp({
  // …
  accounts: {
    shop: account({
      scope: "app",
      hosts: ["api.shop.example.com"],
      auth: secrets({
        user: plain({ label: "User" }),
        password: secret({ label: "Password" }),
      }),
      check: async (ctx) => {
        const { user, password } = await ctx.accounts.shop.get();
        const answer = await fetch("https://api.shop.example.com/me", {
          headers: { authorization: `Basic ${btoa(`${user}:${password}`)}` },
          signal: ctx.signal,
        });
        if (!answer.ok) throw new Error(`The shop answered ${answer.status}`);
        return { as: (await answer.json()).name };
      },
    }),
  },
});
```

**Never ask the person for a secret in the chat, and never take one they offer there.** Say which account it is and where
they connect it: on your reply's card, on the app's "Manage" page or in the app itself.

## What to declare

- `hosts` are where its secrets may go, written as in `outside.md`. A host an account names needs no line under the app's
  own `hosts`, unless a `query` has to `POST` there (`postReads`). Name the fewest: a secret sent anywhere else goes out as
  its stand-in, which nobody can use.
- `secret()` is anything that must stay hidden. `plain()` is a user name, an account number, a region: the code reads it.
- `secret({ readable: true })` gives the code the real value. Only for what it has to compute with, such as the key of a
  signature (HMAC). The person reads on the request that the app's code can read it, and it can't come from the Vault.
- `label` is what the person reads beside the field, in the app's language. Say what the service calls it, so they find
  it there. An account of one key still needs a label that says which key.
- `check` says who it is connected as, and is how a person learns that they typed it wrong. Always write one, with the
  smallest request that reads who is signed in. Throw what the service said in words a person can act on. It has a
  minute, it runs before anything is kept, and it runs again each time the account is connected. It must change nothing.
- An app has at most 50 accounts and an account 30 fields of 16 KB.

`scope: "person"`, `many`, `onChange`, `oauth2()`, `held()` and `certificate()` pass the type check and this server doesn't serve them
yet: a Version that declares one is kept and never goes live. Where the service offers a key or a token next to its
sign-in, use that.

## What the code gets

`await ctx.accounts.shop.get()` gives the fields by name: a `plain` or readable one as it is, any other as its stand-in, a
long made-up word. Use it as you would use the secret.

- The server swaps it in the address, in headers (`Basic` too) and in a JSON, form, XML or text body of up to 1 MiB, only
  in a request to that account's hosts.
- It swaps the word whole. Never cut it, encode it, hash it or measure it: base64 of your own, a signature or a check of
  the key's length would work on the stand-in. A signature needs a readable secret.
- Call `get()` where you use it, and don't keep what it gave you in a table or in the module.
- An answer that holds the secret comes back with the stand-in in its place, so a service's page that repeats a token is
  safe to read. Don't count on it for a readable one: that is yours to keep out of answers, tables and errors.

## When there is none, or it stopped working

`get()` throws a `PlatformError`, and so does a `fetch` that carries the stand-in of a dead account:

| `code` | Why |
| --- | --- |
| `not_bound` | `what` is the account. Nobody connected it yet, or a person disconnected it or took it back |
| `needs_reconnect` | it was connected and doesn't work any more |

Let both through as they are where a person called: they read a sentence for it in their language. On the page, offer the
way out with the kit's `connect("shop")`, on a button. It opens the product's dialog over the page. The page hears nothing
of what is typed and gets no answer: read again what you show, or let its Watch do it.

When the service says that the credential itself is no longer good (mostly a 401 where the account worked before), say so
once, and stop:

```ts
if (answer.status === 401) {
  await ctx.accounts.shop.needsReconnect("The shop no longer takes this password");
  throw new Error("The shop's account needs reconnecting");
}
```

Whoever connected it is told, with what you wrote, and every `get()` is refused until they connect it again. So never call
it for a service that is down, a limit reached (429) or a page this user may not open (403): it stops the whole app's use
of the account. Never put a value of the account in the text.

## What a person does

- A Version that declares an account, a host more for one or a field the code may read is kept and waits, as with a new
  host (`outside.md`). Changing a label or the check asks for nothing. A new field makes the account need
  reconnecting once that Version is live, so add one only when you need it and tell the person.
- The app's owner connects it, or someone who manages the workspace's apps. Your answer names the accounts that wait. Tell
  the person which it is and what they need at hand.
- They can type each field or point it at an item of the workspace's Vault. You never hear which, nor any value.
