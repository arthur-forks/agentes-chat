# Accounts: a password or a key the code never sees

An app signs in to an outside service with an account. You declare which fields it has, or where a person signs in for
it, and which hosts it goes to. A person approves that and then connects it, in a dialog of the product's own. The code holds something that stands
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

`many`, `onChange`, `held()` and `certificate()` pass the type check and this server doesn't serve them yet: a Version that
declares one is kept and never goes live.

## Whose account it is

`scope: "app"` is one account the workspace shares, whoever uses the app. `scope: "person"` is each person's own, such as
their mailbox: they connect it for themselves, and nobody else's call ever uses it. Take the second whenever what is behind
the account is one person's.

```ts
mail: account({ scope: "person", hosts: ["api.mail.example.com"], auth: oauth2({ /* … */ }) }),
```

- `await ctx.accounts.mail.get()` gives the account of whoever is behind the call: the person on the page, or the one an
  agent works for. You can't pick another's there: a call that names somebody else is refused.
- Each person chooses as they lend it. "While I use it" holds only in those calls. "Also when I'm away" also in a Step of a
  Durable function. There nobody is behind the work: `get()` means whoever's call started the execution, and
  `get({ person })` the one you name, by the `ctx.caller.person.id` you kept when they asked for it.
- Until they lend it, or not for this, `get` is refused with `not_lent`. So is the next use of what `get` gave, once they
  take it back, also in a call that runs. In a Step, catch it and end the work or wait: trying again changes nothing.
- The product asks for it, on a card before the app's page opens the first time. Never ask on a page of your own, and never
  tell the person to choose "Also when I'm away" unless the app really works while they are away.
- They may say "Not now" and use the app all the same. So don't let one missing account take the page down: show the rest,
  and offer `connect("mail")` where it is missed. It opens the same card.
- A person without the account is no reason to stop the work of the others. Give each one an execution of their own.
- What you read with it and keep in a table, everyone your tools show that table to can see. Keep whose it is beside it, and
  answer each person with their own, unless what they asked the app for is to share it.
- `check` runs as that person connects it, as with any other.

## An account a person signs in to

Where the service has a sign-in of its own (OAuth 2, "Sign in with …"), declare that in place of the fields:

```ts
drive: account({
  scope: "app",
  hosts: ["api.drive.example.com"],
  auth: oauth2({
    authorizationUrl: "https://login.drive.example.com/authorize",
    tokenUrl: "https://login.drive.example.com/token",
    scopes: ["files.read", "offline_access"],
    discoveryUrl: "https://login.drive.example.com/.well-known/openid-configuration",
  }),
  check: async (ctx) => {
    const { token } = await ctx.accounts.drive.get();
    // …the smallest request that says who is signed in, with `authorization: Bearer ${token}`
  },
}),
```

- Copy the addresses from the service's own documentation, letter by letter. A client saved for one address is never used
  at another, so a wrong letter reads as a service nobody set up.
- Ask for the fewest `scopes`, each as the service writes it. A person approves them, and a later Version that asks for one
  more waits for that and then for a new sign-in. Many services renew a sign-in only when asked to: look for the scope that
  says so (often `offline_access`), or the account stops working when its first token ends.
- `discoveryUrl` is the service's `.well-known` address, where it has one. It must name the same two addresses. Give it:
  it makes the sign-in safer, and it is the only way the app can get a client by itself.
- `get()` gives one field, `token`, as a stand-in, to send as `Bearer`. The server renews it before it ends. So call `get()`
  for each request and never keep it, and don't write a renewal of your own: the code gets no refresh token.
- A long call or a Step that runs past the token's end has to `get()` again.

**The service has to know the workspace first**, by a Sign-in client: an ID, mostly with a secret, that somebody creates
in the service's own console. Whoever manages the workspace's apps pastes it once, as they connect the account or in
Settings › Apps, and every app that signs in at that service uses it. A few services give the app a client by themselves
and nobody pastes anything. Never ask for a client's ID or secret in the chat, and never put one in the source: there is
no place for it in `oauth2()`. When your answer says that the workspace has none, tell the person what to create at the
service: the kind of application (a web one), the scopes, and that the dialog shows the return address to paste there.

Where a service offers a key or a token next to its sign-in, `secrets()` is less for a person to set up.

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
| `not_lent` | `what` is an account of the person's own, and they haven't lent it, not for this, or took it back |
| `needs_reconnect` | it was connected and doesn't work any more |

Let them through as they are where a person called: they read a sentence for it in their language. On the page, offer the
way out with the kit's `connect("shop")`, on a button. It opens the product's dialog over the page. The page hears nothing
of what is typed and gets no answer: read again what you show, or let its Watch do it.

A sign-in the service refuses to renew needs reconnecting by itself: you declare nothing for that. When the service says that the credential itself is no longer good (mostly a 401 where the account worked before), say so
once, and stop:

```ts
if (answer.status === 401) {
  await ctx.accounts.shop.needsReconnect("The shop no longer takes this password");
  throw new Error("The shop's account needs reconnecting");
}
```

Whoever connected it is told, with what you wrote, and every `get()` is refused until they connect it again. So never call
it for a service that is down, a limit reached (429) or a page this user may not open (403): it stops the whole app's use
of the account, its plain fields and a webhook's secret among them. Never put a value of the account in the text. Of a person's own account, `needsReconnect` is about the
account of whoever is behind the call, and in a Step about the one you name: `needsReconnect(reason, { person })`.

## What a person does

- A Version that declares an account, a host more for one or a field the code may read is kept and waits, as with a new
  host (`outside.md`). So does another address or one more scope of a sign-in, and `scope` going from one to the other, which makes it another account: nobody has connected it yet. Changing a label or the check asks for nothing. A new field makes the account need
  reconnecting once that Version is live, so add one only when you need it and tell the person.
- The app's owner connects the one the workspace shares, or someone who manages the workspace's apps. Your answer names the
  accounts that wait. Tell the person which it is and what they need at hand.
- Each person connects their own, once its Reach is approved, and takes it back in Settings › Workspace apps. A new host for
  it waits for each of them too: until they agree, their account goes only to the hosts they agreed to. You never learn who
  lent what: only the code does, of the person it asks about.
- They can type each field or point it at an item of the workspace's Vault. You never hear which, nor any value.
