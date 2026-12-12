# PROTOTYPE, throwaway: never merged

**Question:** how do approving an app's reach and managing apps look?

A workspace's agents build apps. An app reaches nothing outside itself until someone who manages apps approves each
piece of its reach: an account, an outside address, a webhook, tools for agents, a channel to post in or read, an agent
to give work to, a browser, a way to notify people. This prototype draws that approval and the screens around it three
ways, to be flipped side by side.

Nothing here is real. The state lives in memory (`store.ts`), the names are made up (`data.ts`), and every button only
changes that memory. It is turned on by its story alone (`enableProto`) and is never drawn in a production build.

## Run it

```sh
bun run catalog:dev
```

Then open the story **Prototype / Managing apps**:

`http://127.0.0.1:6006/iframe.html?id=prototype-managing-apps--apps&viewMode=story&variant=A&screen=chat&ask=few`

The dark bar at the foot flips the variant (its arrows, or the keyboard's left and right arrows) and picks the screen
and the data. The address keeps what you picked, so a link reopens the same picture.

## The three variants

| `variant` | Name                | The request                                                                    | One app                                    | Go-live                 |
| --------- | ------------------- | ------------------------------------------------------------------------------ | ------------------------------------------ | ----------------------- |
| `A`       | A list to tick      | One card, a checkbox a piece, grouped under headings past six, "Approve 5"     | A page with tabs                           | A dialog                |
| `B`       | One piece at a time | A short card with counts, then a walk: Allow or Skip each piece, then a recap  | One long page with a rail of its sections  | A page of its own       |
| `C`       | A card per piece    | Three cards in sight and "17 more", each approved by itself, a bar for the lot | A panel beside the app's own page          | A strip over the page   |

The list of every app is the same in the three variants.

## Parameters

| Parameter | Values                                                    | What it picks                                             |
| --------- | --------------------------------------------------------- | --------------------------------------------------------- |
| `variant` | `A`, `B`, `C`                                             | The variant                                               |
| `screen`  | `chat`, `inbox`, `apps`, `app`, `golive`, `phone`         | The screen                                                |
| `ask`     | `one`, `few`, `twenty`, `worst`, `stale`, `done`          | The request: how many pieces, or out of date, or decided  |
| `as`      | `holder`, `member`                                        | Who looks: someone who manages apps, or someone who asks  |
| `apps`    | `few`, `forty`, `worst`                                   | The list of apps                                          |
| `state`   | `live`, `paused`, `archived`, `nobrowser`, `full`         | One app's state                                           |
| `tab`     | `reach`, `tools`, `versions`, `activity`, `data`          | The open tab of one app in A                              |
| `golive`  | `refused`                                                 | Go-live after the live version changed under it           |
| `fold`    | `1`                                                       | C's go-live strip, folded                                 |
| `review`  | a number, or `recap`                                      | B's walk, opened at that piece or at its recap            |
| `off`     | piece ids, comma separated                                | Pieces that start unticked                                |
| `all`     | `1`                                                       | C with every card in sight                                |

`worst` is the data that breaks layouts: a name of ninety letters and a name of one, an address with no place to wrap,
names in Arabic and Japanese, a name made of emoji, counts in the thousands. `phone` is five frames drawn by hand at 390
wide, to show where each thing would sit: they are not the phone app's own parts.

## What is where

- `ProtoManage.tsx`: every screen and the bar. `ProtoManageRoot` is mounted by one line in `Sidebar.tsx`.
- `store.ts`: the state, what the address says, `enableProto`.
- `data.ts`: the made-up requests, apps, versions and runs.
- `proto-manage.css`: the `.pm-*` rules.
- `apps/web/stories/prototype/AppManage.stories.tsx`: the story.

## To throw it away

Delete this folder and the story, and take the import and `<ProtoManageRoot />` out of `Sidebar.tsx`.

## What it settled

The verdict is on the issue this branch is linked from. In short:

- The request is variant A: one card that lists every piece with a checkbox and its choice beside it, grouped under
  headings when long, one button that approves what is ticked.
- A loud piece ("fetch any public site") starts unticked, carries a mark, and is never swept in by "tick all".
- Managing one app is variant A's page with tabs, with the counts that need attention on the tabs (from B's rail) and a
  "Manage" button on the app's own page that leads there (from C).
- Go-live is the dialog, opened from a "Version 8 is ready" strip on the app's page and from the Versions tab.
- The list of every app and the phone sketches stand as drawn.

Not drawn here, left to later prototypes: an execution opened to its steps, a webhook's calls, a live Visit, the
connect-an-account dialog, reading a Version's source, importing and exporting a Package.
