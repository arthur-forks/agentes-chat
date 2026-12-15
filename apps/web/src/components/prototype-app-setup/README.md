# PROTOTYPE: connecting an account, reading a Version and moving a Package

Throwaway. Never merged. It answers one question: how do the screens look where a person connects an App account,
reads a Version before it goes live, and moves an app between workspaces as a Package, on the web and on the phone?

Nothing is saved and nothing is built for real. Every word is written here in English, and the names are made up.

## Run it

```sh
bun run catalog:dev
```

Then open the story **Prototype / App setup** (`stories/prototype/AppSetup.stories.tsx`). The bar at the bottom picks
the screen and, where a screen has variants, flips them (the arrow keys do too). The address keeps what you picked.

## What has three variants

| Screen | A | B | C |
| --- | --- | --- | --- |
| The dialog that connects an account | One form, every field in sight | Steps: where the values come from, then a group at a time | A row per field, one open at a time |
| Reading a Version | Down one page, part after part | A reader: parts and files on the left, one on the right | What changed first, every changed file under the other |
| Importing a Package | A dialog with steps | Straight to a Draft, read there | A page of its own, in two columns |

## What was chosen

Variant D of each screen. The connect dialog is A's one form, with one picker at the top that fills what a Vault item
can, and it opens as C's rows when reconnecting. Reading a Version is A. Importing a Package is A.

## What is drawn once

The Reach tab's accounts (the workspace's, each person's own, one held by the app) and the places it reads with their
counts, an account that is a collection of many, signing in with a service, sharing with more people, a channel that
turned private, the card an agent posts in the chat, the app's own page asking for an account, the Versions tab,
making a Version live, exporting a Package, the switch on an agent, the connectors screen, a Vault item's access, and
the phone.

## The worst cases in it

An account with 12 fields in four groups. A collection of 38 accounts with one that needs reconnecting. A Version of
400 files with 12 changed, one of them removed and one with a very long path. 89 packages. A Package that declares 20
pieces. Names and descriptions as long as they are allowed to be, and one app called "Q".

## Files

- `ProtoSetup.tsx`: the bar, and which screen and dialog show.
- `Connect.tsx`: the connect dialog's three variants, and signing in with a service.
- `Reach.tsx`: the Reach tab, the collection, sharing wider, the private channel, the chat card, the app's own page.
- `Version.tsx`: the Versions tab, a Version's three readers, making it live, exporting.
- `Import.tsx`: importing a Package, three ways.
- `Other.tsx`: an agent, the connectors screen, a Vault item, the phone.
- `data.ts`, `store.ts`, `parts.tsx`, `proto-setup.css`: the made-up data, what shows now, shared parts, styles.
- `pictures/`: every screen at 1280 and at 390.
