# Prototype: what a person grants a workspace app

Throwaway. Never merged. Everything is in memory, with made-up people and `example.com` addresses.

## The question

A workspace app is an app an agent builds inside a workspace, listed in the sidebar. What the administrator approves for
an app is settled elsewhere. This prototype is the other side: what a person sees and does when an app asks for
something of their own (their view of the workspace, one of their accounts, their attention), and when they take it
back.

Two things vary between the variants, the rest is drawn once.

|     | How a person is asked                                                         | Where they find what they lent                                              |
| --- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| A   | One card before the app's page opens: a row a piece, "Allow 2", "Not now"     | Settings, their own account, "Apps and you": a list of apps, a page per app |
| B   | The page opens at once. A sheet asks for one thing when the page needs it     | A "You" button in the app's header opens a panel beside the page            |
| C   | An inbox item with the card. The app's sidebar row carries a red count        | One page, "What you lent", by kind: views, accounts, computers, notifications, and one timeline of reads |

Taking a view back confirms with the same short dialog in the three.

## Run it

```sh
bun run catalog:dev   # port 6006
```

Then open

```
http://127.0.0.1:6006/iframe.html?id=prototype-what-a-person-grants--grants&viewMode=story&variant=A&screen=ask
```

The dark bar at the foot flips the variant (the left and right arrow keys do too) and picks the screen, the data and
the state. The address keeps what is picked, so a picture is one address.

## Parameters

| Parameter | Values                                                              | What it does |
| --------- | ------------------------------------------------------------------- | ------------ |
| `variant` | `A` `B` `C`                                                         | The variant. Default `A`. |
| `screen`  | `ask` `home` `app` `read` `file` `channel` `computer` `again` `phone` | The screen. Default `ask`. |
| `data`    | `none` `few` `forty` `worst`                                        | How much there is. Default `few`. |
| `state`   | `asked` `lent` `away` `taken` `reconnect` `newhost` `muted` `paused` `left` | What the main app (WhatsApp inbox) holds. Default `lent`, and `asked` on `screen=ask`. |
| `step`    | `start` `second` `page` `later` `done`                              | Where the ask stands, on `screen=ask`. `second` is B's sheet for the next thing, `page` is C's app page while its ask waits, `later` is after "Not now", `done` after "Allow". |
| `as`      | `member` `manager`                                                  | `manager` adds the "Manage" button to the app's header, to see "You" beside it in B. |
| `confirm` | `1`                                                                 | Opens the dialog that confirms taking the view back (on `home` or `app`). |
| `apps`    | `on`                                                                | The computer's "Apps" switch, on `screen=computer`. Off without it. |
| `add`     | `1`                                                                 | Opens the list of who to add, on `screen=file`. |
| `filter`  | an app's id, such as `whatsapp`                                     | C's page, kept to one app. `screen=app` in C sets it. |
| `bar`     | `0`                                                                 | Hides the bar, for a clean picture. The arrow keys still work. |
| theme     | `&globals=theme:dark`                                               | The catalog's own switch. |

### Screens

- `ask`: the request. WhatsApp inbox asks Ana for a lent view and for her Google Calendar, and may notify her.
- `home`: where a person finds what they lent. A: the list in Settings. B: the plain list of every app. C: the page by
  kind.
- `app`: one app. A: its page in Settings. B: the app's own page with the "You" panel open. C: the page kept to that
  app.
- `read`: what one app read in the person's name, by place and time, with a search and a filter by kind.
- `file`: a file's access dialog (the kit's `AccessDialog`) with an app in it beside people and agents.
- `channel`: a channel's details with "Apps here" over the members.
- `computer`: the person's computer page with the one "Apps" switch and the apps that use the computer.
- `again`: a new version adds an address to an account the person lent, and asks them to agree again.
- `phone`: five frames drawn by hand at 390 wide. The first two follow the variant.

### Data

- `none`: the person lent nothing and the ask has one piece.
- `few`: five apps.
- `forty`: forty apps.
- `worst`: a 90-letter app name and a one-letter one, names in Arabic, in Japanese, in emoji and with no space to wrap
  at, an address with no place to wrap, forty apps, a view over 180 channels, a read list of 2,000, an account that
  needs reconnecting, one waiting on a new address, a paused app, an app the person lost access to, and a request of
  seven pieces where one may send an account to any address and so starts unticked.

### States

`asked` nothing granted yet · `lent` lent while I use it · `away` lent also when away, with its history · `taken` the
view taken back · `reconnect` the account needs reconnecting · `newhost` a new address waits for the person to agree ·
`muted` the app muted · `paused` the app paused by an administrator · `left` the person no longer has access.

## What is where

- `ProtoGrants.tsx`: every screen, and `ProtoGrantsRoot`, which `Sidebar.tsx` mounts. It draws nothing until the story
  turns it on.
- `store.ts`: the state, the address parameters and what the buttons change.
- `data.ts`: the made-up apps, accounts, reads, and the sentences every variant shares.
- `proto-grants.css`: the few rules on top of the kit, all under `.pg-`.
- `apps/web/stories/prototype/AppGrants.stories.tsx`: the story, `Prototype/What a person grants`.
- `apps/web/src/components/Sidebar.tsx`: one import and one `<ProtoGrantsRoot />`, both marked as the prototype's.

The screens are drawn over the product's own page, and the "Apps" section is placed into the real sidebar by hand. The
app's own page is a grey stand-in, since an app draws its own.

## What the phone leaves out

The phone frames are a drawing, not the phone app's kit. They cover the ask, the person's place, taking a view back, a
channel's "Apps here" and muting. They leave out:

- the computer's "Apps" switch, which stays on the computer's page on the web,
- the full read list (the phone shows a count and a row that would push it),
- sharing a file with an app,
- agreeing again to a new address.

## What is not drawn

- Changing a level after it was lent (from "While I use it" to "Also when I'm away" and back). The pages state the
  level as a fact.
- What an app's own page shows after a view is taken back, beyond the "Not shown" stand-in.

## What it settled

The person looked at the three variants and chose.

- **Being asked: A.** One card before the app's page opens, the same kind of card an administrator answers: a row a
  piece with its choice beside it, one button for what is ticked. The platform draws it from what the app declares.
  B was turned down because its sheet needs a sentence only the app can write ("To show your day here") inside a
  consent the platform draws, and seven pieces become seven sheets. C was turned down for the first ask because it
  sends a person to the inbox for something they already stand in front of.
- **After "Not now"** the app opens, a strip with "Review" stays on every visit, the card never comes back by itself,
  and the parts that need what is missing stay empty.
- **What comes up later** (a new version adds an address to an account the person lent, an account needs
  reconnecting, a new version asks for something new) is a card or a strip on the app's page. A person who lent at
  "also when I'm away" also gets an inbox item, since only then does something wait while they are not there.
- **What a person lent: A's place.** Settings, their own account, a list of apps and a page for each: the view, the
  accounts, mute and what it read. The app itself leads there through "What it holds of yours" in its sidebar menu and
  its header. No panel beside the app's page (B) and no page by kind (C).
- **The tab is named "Workspace apps"**, not "Apps and you" as drawn: it sits beside "agentes.chat apps" and "AI apps".
- **Mute** is on the app's page in Settings and in the app's sidebar menu (a long press on the phone). It comes off the
  card, which holds only what needs consent. The pictures still show it there.
- **Changing a level after lending** (not drawn): "Change" on the row opens the same card with today's choices set,
  to raise and to lower.
- **Taking back**: the one short dialog (what stops now, copies may remain). Afterwards the page states the fact and
  the time, and lending again happens from the app.
- **The screens drawn once** stand as drawn: the app as a row in a file's access dialog, "Apps here" over a channel's
  members, "Apps" as a fifth switch on the computer's page with the apps that use it, the card that asks to agree to a
  new address, the read list by place and time. Whether an app can be given "Can edit" on a file is not settled, so
  the dialog offers "Can view" alone until it is.
- **The phone** follows the sketch: the card fills the screen where the app's page would be, the same list pushes a
  screen for each app, taking back is a sheet from the foot. The computer's switch, sharing a file and the full read
  list stay on the web at first.

One row in the worst-case data is wrong and was dropped from the answer: an account the app "may send to any address".
Every account names its addresses, so a person's card has no row that starts unticked. The wider choices ("also when
I'm away", "with its history") are simply not the default.

Found on the way, in the kit and not fixed here: at 390 wide the remove button of an `AccessDialog` row drops under a
long second line, and a `Message` with a 90-letter name wraps its time.

## Throwing it away

Delete this folder and the story, and take the two marked lines out of `Sidebar.tsx`.
