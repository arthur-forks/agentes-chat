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

`many: true` is for as many accounts as the app has clients or stores ("One for each client", below). With `oauth2()`, or
with `scope: "person"`, it passes the type check and this server doesn't serve it yet: a Version that declares one is kept
and never goes live.

## A certificate

Some services know a company by a digital certificate, a `.pfx` or `.p12` file with a password. Declare it as a field, one
an account: a person picks the file in the same dialog. **The code never gets its key.** It uses it in two ways.

```ts
taxes: account({
  scope: "app",
  hosts: ["services.taxes.example.com"],
  auth: secrets({ company: certificate({ label: "The company's certificate" }) }),
}),
```

```ts
const { company } = await ctx.accounts.taxes.get();
// The certificate is shown on this call by itself, also where the service asks for it late.
await fetch("https://services.taxes.example.com/status", { signal: ctx.signal });
const signature = await company.sign(new TextEncoder().encode(text), "rsa-pkcs1-sha256");
const { certificate, chain } = await company.read();
```

- It is shown to the account's hosts and nowhere else, on a WebSocket's opening too. A token or another secret beside
  it, of the same account or another, goes as always.
- Call `get()` before: where two accounts with a certificate name one host, the one this call of the app got is shown.
  With both of them the request is refused with `not_bound`, so use each in a call or a Step of its own.
- `sign` takes the bytes themselves, not a digest of them, up to 1 MB. An app signs 600 times a minute. Once the account
  is connected again, `sign` of what you got before is refused with `not_bound`: `get()` it anew.
- An RSA key signs `rsa-pkcs1-sha256`, `rsa-pss-sha256` (its salt as long as the digest) and the same with `sha384` and
  `sha512`, and `rsa-pkcs1-sha1` where an old format asks for it. An elliptic-curve key signs `ecdsa-sha256`, `ecdsa-sha384`
  and `ecdsa-sha512`, in DER. Anything else is refused with `scheme_refused`.
- A website that asks a browser for it: open a Visit with this account (`visits.md`).
- `read()` gives the certificate and its chain in PEM, for the formats that carry them beside the signature.
- To sign XML, make its canonical form in the code, or with an npm package that takes a signer of your own. Never ask for
  the file, the key or its password: no package that needs them can work here.
- It ends on a day of its own. From then on `get()` is refused with `needs_reconnect`, and whoever connected it is told.

## One for each client

An app that works for many companies signs in as each of them. Declare one account with `many: true` and the fields that
each has. Whoever looks after the app connects them, each under a key: what your tables call that client, such as its
number.

```ts
portal: account({
  scope: "app",
  many: true,
  hosts: ["portal.example.com"],
  auth: secrets({ user: plain({ label: "User" }), password: secret({ label: "Password" }) }),
  check: async (ctx, key) => {
    const { user, password } = await ctx.accounts.portal.get(key);
    const headers = { "x-user": user, "x-password": password };
    const answer = await fetch("https://portal.example.com/me", { headers, signal: ctx.signal });
    if (!answer.ok) throw new Error(`The portal answered ${answer.status}`);
    return { as: (await answer.json()).name };
  },
}),
```

```ts
const today = new Date().toISOString().slice(0, 10);
for (const { key, state } of await ctx.accounts.portal.list()) {
  if (state === "connected") await ctx.durable.collect.start({ client: key }, { key: `${key} ${today}` });
}
```

- `get(key)`, `needsReconnect(key, reason)` and `remove(key)` are about one of them, and `list()` gives every key with how
  it stands. A key nobody connected is refused with `not_bound`, so ask `list()` for the ones there are.
- They are added one at a time in a dialog, or hundreds at once on the web, from a CSV file with a row for each and the
  certificates it names. That is the product's own "Add several", on the page of this account under "Manage". **Never ask
  for that file, in the chat, on a page or in a folder of the Drive**, and write no import of your own: the file is full of
  passwords, and no app and no agent sees it. Tell the person where it is and what your keys are.
- `check` runs for each one of the file, eight at a time. So keep it small and let `ctx.signal` end it.
- A list that people read by, such as each client's name, is a table of yours by the same key. Nobody connects an account
  by adding a row there, and a client without an account is one to show as such, with `connect("portal")` beside it.
- `onChange` (below) hears each one with its `key`. After a file of hundreds that takes a while: it is told in the
  background, and other work of the app goes on.
- A browser signs in as one of them with `open({ account: "portal", key })` (`visits.md`).
- Work on one client in a call or an execution of its own: what fails for one doesn't stop the others. Where each has a
  certificate it is the only way, as a call that got two of them can show neither.
- An app has at most 2,000 of one account and 5,000 in all.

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

## An account the app signs in to by itself

Some services have no key to paste and no sign-in to send a person to: a chat network that pairs a phone by a code, for
instance. There the code itself signs in, on the app's own page, and keeps what the service gave it. Declare it with
`held()`. **The code can read this sign-in**, and the person reads that on the request, so take it only where nothing above
works. This is a whole app, which pairs the team's phones and keeps a Listener (`listeners.md`) for each:

```ts index.ts
import { account, AppError, type Ctx, defineApp, held, listener, mutation, query, z } from "@agenteschat/app";

const API = "https://phones.example.com";
const Pairing = z.object({ id: z.string(), code: z.string() });
const Phone = z.object({ id: z.string(), code: z.string().nullable(), phone: z.string().nullable(), paired: z.boolean() });
const Paired = z.object({ paired: z.boolean(), token: z.string().optional(), phone: z.string().optional() });

/** Signs a phone out at the service, if it is signed in there. Throws where the service didn't do it. */
async function signOut(ctx: Ctx, id: string) {
  const { rows } = await ctx.sql.exec<{ token: string | null }>("select token from phones where id = $1", id);
  const token = rows[0]?.token;
  if (!token) return;
  const answer = await fetch(`${API}/logout?token=${token}`, { method: "POST" });
  // 401: it is signed out there already. After anything else the token stays, for the next try.
  if (!answer.ok && answer.status !== 401) {
    throw new AppError("still_signed_in", `The service answered ${answer.status}`);
  }
  await ctx.sql.exec("update phones set token = null where id = $1", id);
}

/** Whether people see it as an account of the app: from `connected` until somebody disconnects it. */
const isOurs = async (ctx: Ctx, id: string) => (await ctx.accounts.phone.list()).some(({ key }) => key === id);

const phone = account({
  scope: "app",
  many: true,
  hosts: ["phones.example.com"],
  auth: held(),
  // The page a person is sent to, to sign in and to do it again.
  reconnectAt: "/phones",
  onChange: async (ctx, { key, state }) => {
    if (state !== "disconnected" && state !== "removed") return;
    // Paired again meanwhile: the copy that did it signed the one before out.
    if (await isOurs(ctx, key)) return;
    await ctx.listeners.line.stop(key);
    // The page says so at once, whatever the service answers.
    await ctx.sql.exec("update phones set phone = null where id = $1", key);
    await signOut(ctx, key);
    await ctx.sql.exec("delete from phones where id = $1", key);
  },
});

export default defineApp({
  name: "Phones",
  description: "Pairs the team's phones, and keeps each one connected.",
  language: "en",
  accounts: { phone },
  listeners: {
    // One copy for each phone. `run.key` is the name somebody gave it, and the account's key too.
    line: listener({ keyed: true }, async (ctx, run) => {
      // One that somebody disconnected while the service didn't answer, or that was cut off before it said `connected`.
      if (!(await isOurs(ctx, run.key))) await signOut(ctx, run.key);
      const { rows } = await ctx.sql.exec<{ token: string | null }>("select token from phones where id = $1", run.key);
      let token = rows[0]?.token;
      while (!token && !run.signal.aborted) {
        const asked = await fetch(`${API}/pairings`, { method: "POST" });
        if (!asked.ok) throw new AppError("refused", `The service answered ${asked.status}`);
        const { id, code } = Pairing.parse(await asked.json());
        await ctx.sql.exec("update phones set code = $1 where id = $2", code, run.key);
        run.status("Waiting for the phone");
        // A code is good for a minute there. Then the page shows another.
        for (let looks = 0; looks < 60 && !token && !run.signal.aborted; looks++) {
          const now = Paired.parse(await (await fetch(`${API}/pairings/${id}`)).json());
          if (now.token) {
            token = now.token;
            // Kept first: what isn't kept can't be signed out.
            const kept = "update phones set token = $1, phone = $2, code = null where id = $3";
            await ctx.sql.exec(kept, token, now.phone ?? run.key, run.key);
            await ctx.accounts.phone.connected(run.key, { as: now.phone ?? run.key });
          } else await new Promise((done) => setTimeout(done, 1000));
        }
      }
      run.status("Connected");
      while (!run.signal.aborted) {
        const answer = await fetch(`${API}/messages?token=${token}`);
        if (answer.status === 401) {
          // Somebody took it off the phone. Trying again can't help, a person can.
          const why = "The phone was removed from the service";
          await ctx.sql.exec("update phones set token = null, phone = null where id = $1", run.key);
          await ctx.accounts.phone.needsReconnect(run.key, why);
          return run.stop(why);
        }
        if (!answer.ok) throw new AppError("refused", `The service answered ${answer.status}`);
        await answer.json(); // …and keep what came
        await new Promise((done) => setTimeout(done, 1000));
      }
    }),
  },
  tools: {
    // Never the token: an answer goes to the page and to agents.
    numbers: query(
      { description: "The team's phones, and whether each is paired", input: z.object({}), output: z.array(Phone) },
      async (ctx) => {
        const text = "select id, code, phone, phone is not null as paired from phones order by id";
        return (await ctx.sql.exec<z.infer<typeof Phone>>(text)).rows;
      },
    ),
    pair: mutation({ description: "Pairs a phone", input: z.object({ id: z.string().min(1).max(100) }) }, async (ctx, { id }) => {
      await ctx.sql.exec("insert into phones (id) values ($1) on conflict (id) do update set code = null", id);
      await ctx.listeners.line.start(id);
    }),
  },
});
```

```sql
-- migrations/0001_phones.sql
create table phones (id text primary key, code text, token text, phone text);
```

```tsx page.tsx
import { Button, Card, Chip, Empty, Field, Form, List, ListRow, Page, TextInput, useCall, useWatch, WatchView } from "@agenteschat/app-kit";
import { useState } from "react";

export default function PhonesPage() {
  const [name, setName] = useState("");
  const phones = useWatch("numbers", {});
  const pair = useCall("pair");
  const add = async () => {
    await pair.run({ id: name.trim() });
    setName("");
  };
  return (
    <Page title="Phones">
      <Card title="Pair a phone">
        <Form submit="Get a code" call={pair} disabled={name.trim() === ""} onSubmit={() => void add().catch(() => {})}>
          <Field label="What the team calls it" example="Reception">
            <TextInput value={name} onChange={setName} maxLength={100} />
          </Field>
        </Form>
      </Card>
      <WatchView watch={phones} empty={<Empty title="No phone is paired yet" />}>
        {(rows) => (
          <List label="Phones">
            {rows.map(({ id, code, phone, paired }) => (
              <ListRow
                key={id}
                title={id}
                meta={paired ? phone : code ? `Type this code on the phone: ${code}` : "Not paired"}
                trailing={paired ? <Chip tone="done">Paired</Chip> : <Chip tone="waiting">Not paired</Chip>}
                actions={!paired && !code && <Button size="sm" call={pair} onPress={() => void pair.run({ id }).catch(() => {})}>Get a code</Button>}
              />
            ))}
          </List>
        )}
      </WatchView>
    </Page>
  );
}
```

- `reconnectAt` is needed: the product's "Connect" opens the app there, and so does the notice once it stopped working. Show
  on that page what a person has to do, from the first press on.
- `connected(key, { as })` says that the app is signed in, and `as` is what people know the account by. Say it each time
  it signs in again: it takes the "needs reconnecting" away. Whoever's call it was, or whoever started the Listener's key,
  is who gets told when it stops working. `needsReconnect(key, reason)` says that it did.
- **Keep the sign-in in the app's tables before you say `connected`**, and in nothing else: not in a log, an error, a status,
  an answer or a notice. The server can't mask what it doesn't know.
- `many: true` is for more than one, by keys of your own, which people read: a name, never a secret. `list()` gives them
  with how each stands, `remove(key)` lets one go. Without
  `many` there is one, and none of these takes a key. With `scope: "person"` each person has their own, once they said on
  the card that the app may hold it, and can't have `many`.
- `get(key)` gives no field, as the code has them. It is refused as in "When there is none", so ask it before you use a
  sign-in, or see in `list()` whether it is still there, as the Listener above does before it uses a token it finds.

**`onChange` is where the app signs out.** It hears `{ key, state }` of any account, whatever its `auth`, with nobody
there: `connected`, `replaced` (connected again, as another or with other fields), `needs_reconnect`, and two that both say
it is gone: `disconnected`, and `removed` for one of many, for a person who left and as the app is deleted. Of each person's
own, `key` is their id.

- For one that is `disconnected` or `removed`, do these in this order: stop what uses it, sign out at the service, delete
  your rows. For people it is gone the moment they pressed, so nothing else will ever do it.
- It is told at least once, and in order for each key. So make it safe to run twice: signed out already is no failure.
- What failed is told no more once something else became of the same account, such as a person who paired it again. So keep
  the old sign-in until it is signed out, and see to that before you make a new one.
- Throw when the service didn't do it. It is tried 5 times in all, each a while after the last, and then waits for a person
  on the app's "Manage" page, who has it told again or lets it go.
- When the app is deleted, each account that is still there hears `removed`, with a minute for all of them.
- It has a minute, and reaches the account's hosts also while the account is gone. Once a person took back that the app may
  hold the account at all, it reaches them no more: the change waits for a person, and the app may stay on the list of
  devices at the service.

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
