# Telling people: what waits on them, and what happened

Read this before an app notifies anyone. `ctx.notifications` puts a line in people's inbox, from a tool that changes
something or from a Step of a Durable function (`durable.md`). A `query` can't.

```ts
// In the tool that receives the request:
await ctx.notifications.raise({
  key: `request:${id}`,
  to: { level: "edit" },
  title: `${name} asked for 3 days off`,
  line: "From Monday to Wednesday",
  link: `/requests/${id}`,
  waits: true,
});

// In the tool that decides it:
await ctx.notifications.resolve(`request:${id}`);
```

## Which of the two it is

- `waits: true` is for what stops until this person does something. It counts in red beside the app and reaches their
  phone. It stays until your code resolves it or the person marks it done, so **resolve it wherever the thing can end**:
  decided on the page, by an agent, by someone else, or no longer needed.
- Without `waits` it only informs. It counts quietly, sends nothing to a phone, and is over once it is read in the inbox
  or the page it links to is opened.

Most of what an app knows is on its page already. Raise what somebody would be sorry to have missed, and nothing for
what a person just did themselves. When in doubt it doesn't wait.

## Whom it is for

| `to` | Who gets it |
| --- | --- |
| `"audience"` | everyone the app is open to, its owner too |
| `{ level: "edit" }` or `{ level: "use" }` | everyone with that level, and no other |
| `{ person: id }` | one person, by the id in `ctx.caller.person.id`: keep it in your table when they ask for something |

Choose the fewest people. In a Draft, everyone is its owner.

Someone the app isn't open to gets nothing until a person approves that: `raise` throws a `PlatformError` with
`needs_approval`. Offer the owner to ask with `share_app`, naming them under `notify`. Once approved they read the title
and the line, with no link, since they still can't open the app. Agents and people outside the workspace are never
notified.

## The key

The `key` says what it is about, one for each thing: `request:12`, never the time or a random text.

- Raised again with the same key, it changes in place. Say the same and nobody is told twice. Say something new and it
  is unread again, for whoever marked it done too.
- `resolve(key)` takes it away for everyone, whoever dealt with it. Resolving what isn't there does nothing.
- In a Step both happen once, however often the Step is tried.

## What it says

- `title` says the whole thing in 80 characters, `line` adds up to 200. The rest is cut. Both are plain text on one line.
- They are read on a locked phone, where others may look: no password, no health or money detail that isn't needed.
- `link` is a path of your own page, as `navigate` takes it, never an address outside. Link to the very thing, not to
  the first page.

## How many are too many

A person gets at most 20 a day from an app that inform and 200 that wait. What comes after stands as one line that says how
many more there are, and the app's owner is told. So for many things at once raise one that counts them ("12 orders
came in"), under one key a day, and update it. A phone gets one push a minute from an app, however many you raise.

Anyone can mute an app. They then get no push from it and still find everything in the inbox, so never use a
notification as the only place where something is written.
