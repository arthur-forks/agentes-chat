# 0410. An app's pages: React in the sealed frame, on a kit the platform supplies, reaching only its own tools

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps), ADR 0019 (what an agent writes runs apart from the app), ADR 0113 (the live
  blocks' frame, envelope and kit), ADR 0208 (comments on a page), ADR 0035 (the phone app), ADR 0135 (the dashboards'
  chart), ADR 0193 (a workspace's accent), ADR 0122 (the product's languages), ADR 0060 (native mode)
- Code: the App kit of §5 to §10. What a page is written against is `packages/app-kit` (`@agenteschat/app-kit`, types
  only, MIT), with what it promises in `promised.txt`, compared by `bun run check:app-kit`. What the platform supplies
  is `packages/app-kit-runtime` (AGPL): the parts in `src/parts`, the five opt-in pieces in `src/pieces`, the hooks in
  `src/hooks.ts`, the kit's words in `src/text.ts`, and one seam to the frame, `PageHost` in `src/host.ts`, which the
  Bridge fills and `testing/fake-host.ts` fills in tests and stories. `scripts/build.ts` writes the kit and cuts its
  stylesheet, and `bun run check:app-kit-weight` holds the budget. Its pictures are `packages/app-kit-runtime/stories`.
  The product's own `Table` (§6) is `packages/ui/src/components/Table.tsx`: it draws cards where its own box is under
  560 wide; on a card, the column the rows are sorted by always shows, and a row that opens nothing leaves none inside.
  The frame and the Bridge of §1 to §4. The server's side is `packages/engine/src/workspace-apps/page.ts` (who opens a
  page, what its host is told, its calls, its errors in table `workspace_app_page_errors`) and `call.ts`, which gives
  the app its database (ADR 0404), to read only when the tool is a query, with the routes in
  `apps/server/src/routes/app/workspace-apps.ts` and the kit served by hash in `apps/server/src/app-kit.ts`. The page's
  side is `packages/app-kit-runtime/src/{wire.ts,bridge.ts,page.tsx}`. The host's side is shared by the web and the
  phone: what a page is drawn from `packages/client/src/lib/workspace-app-page.ts` and the scripts of ours that draw it
  `page-text.ts`, the messages `workspace-app-bridge.ts`, what an opening goes through `workspace-app-host.ts`, over the
  frame's sandbox and policy in `isolated-page.ts`. What others change (§4) reaches an open page through
  `packages/engine/src/workspace-apps/watchers.ts`, on the person's own connection
  (`apps/server/src/realtime/app-pages.ts`, `packages/client/src/realtime/app-pages.ts`). The web draws it in
  `apps/web/src/components/workspace-app/` at `/org/<org>/apps/<app>/<path>`, the phone in
  `apps/mobile/src/features/workspace-apps/AppScreen.tsx` (§11: the keyboard, the strip, back and the bar under a
  dialog are there, what a step back does in `routes.ts` beside it). A page that looks for a way out of the frame, in a real
  browser: `bun run check:app-page` (`scripts/app-page-e2e.ts`).
  What a page shows by its id (§3, §6): the parts `packages/app-kit-runtime/src/pieces/things.tsx`, over `named.ts`
  beside the hooks, which asks once for whatever is drawn together. The server's answer is
  `packages/engine/src/workspace-apps/page-lookup.ts`, over `places/named.ts`, with its routes in
  `apps/server/src/routes/app/workspace-app-page-lookup.ts`.
- Code of majors (§9). `packages/app-kit-runtime/scripts/frozen.ts` freezes a major as it stands (`frozen/<major>/`: its files, their
  names by hash and its `promised.txt`), which the build of the kit then carries beside the current one, with the current tokens. The server
  gives a page the kit of the major it was built with (`ofMajor` in `apps/server/src/app-kit.ts`), and none once the 12 months are
  over (`needs_update`, whose panel leads whoever may read the app's source to its Versions). `bun run check:app-kit` compares both the kit and the
  Authoring package with what they promised, holds a frozen major to its own bytes, and asks for the Building guide's topic of
  each major after the first (`packages/app/skills/kit-<major>.md`, ADR 0412 §13). To bring one: freeze, raise the major in
  `APP_KITS`, write the topic. Tests: `packages/app-kit-runtime/test/{frozen,promise}.test.ts`, and two majors served side
  by side in `apps/server/test/workspace-apps.test.ts`. The rebuild is ADR 0403's (§10).
- Not built yet: of §2, everything around the frame but the app's name, its Versions, sharing it, the strip with a Version
  that is ready, what the app asks or that a
  Draft may be shared, the card and the strip of what it asks of the person's own, the line about a new Version, the notice of why it is Paused, with its button to resume,
  the line and the switches of a page opened as a test (ADR 0412 §9), and the App conversation with its marks (§12 there); and the build's report of
  retired names (§9), of which there is none today. Of §11, only the feel of the strip along the iPhone's
  edge is still to be judged on a real one.

## Context

A Workspace app has one entry in the sidebar, and the product draws nothing inside it (ADR 0401). What a person sees
there is a page an agent wrote. It lists records, opens one, changes it and shows the change to everyone looking.

A page is code from an agent, shown to people who trust the product around it. Three things follow.

- It must not be able to send out what it shows. An agent led astray by something it read could write a page that
  leaks the moment it draws. The product already has a frame for that risk: live blocks and agents' pages run in it
  (ADR 0019, ADR 0113). A block's page reaches nothing. An app's page has to read and write its app's data.
- It must look and behave like the product, in both themes, on the web and on the phone, without each agent writing
  a design system again. The product's kit is a private package with no promise of stability, so it cannot be what
  agents write against.
- It keeps working. A page built today is used for months by people who never rebuild it, while the product's kit,
  its theme and React itself move.

## Decision

### 1. A page runs in the sealed frame

- **One page per app.** An app's source holds at most one `page.tsx`, which exports one React component. It declares
  no routes and is handed the rest of the address. An app with no page has no sidebar entry (ADR 0403).
- **The frame is the one the product already has** for what an agent writes: a frame sandboxed with scripts and forms
  and no same origin, under the content policy of `isolatedPage` (ADR 0019). On the phone it is the web view that
  live blocks use, under the same policy (ADR 0113). Nothing of either is loosened for apps.
- **On the web the frame's document comes from the server,** empty and the same for every app
  (`GET /api/app-kit/frame`), because a policy written inside a document leaves ways out that only the document's own
  answer can close. Measured in Chrome 153, a page under `isolatedPage` alone reached a server of its choosing three
  ways: a call between browsers (`webrtc 'block'` is a word Chrome doesn't know), `<link rel="prerender">`, which sends
  a whole address, and a move to an address the host's policy refuses, which still opens the connection. The answer
  carries `Connection-Allowlist: ()`, which Chrome has had since version 152: the document, the frames inside it and what
  it goes to open no connection at all, and none of the three got out. The answer also carries the policy, the sandbox and
  the rule that only our own pages may frame it.
- **Where a browser doesn't know that header** (Firefox, Safari, the phone's web views) the host's script takes the means
  of a call between browsers away before any of the app's code runs. That leaves a page there two ways out: such a call
  from a frame the page makes inside itself, and the bare connection of a refused move, which says nothing but that it
  was opened. Live blocks and agents' pages (ADR 0019, ADR 0113) still have only the policy inside their document, so in
  Chrome the three ways above are open to them.
- **What the frame refuses a page.** Its origin is `null`. It has no network: `fetch` fails and a picture from the
  network is blocked. It has no cookies and no storage: `localStorage`, `sessionStorage` and IndexedDB throw, and the
  Bridge gives in-memory stand-ins for the first two. It opens no window, starts no worker, and `alert` and `confirm`
  do nothing. It cannot move the window around it, and it has no Clipboard API. `data:` and `blob:` pictures and an
  inlined font load.
- **The host writes the document.** The host is the product around the frame: the web app's shell, or the phone
  app's screen. The frame allows inline scripts only, so nothing in it can be a file the frame fetches. The
  document starts with the policy, then come the App kit and the page's script, in a script each. On the web the host
  hands them to the empty document in one message, the first it hears and the only one it takes them from; on the phone
  they are written into it. The document carries the app's declared language (ADR 0416).
- **A page reaches its app's tools, and nothing else,** through the Bridge (§3). What an app needs of the outside
  world or of the workspace, its code does on the server's side, within its Reach (ADR 0402, ADR 0408, ADR 0409).
- **The address belongs to the host**: `/apps/<app>/<path>`. A page asks to move and hears the new route back, so a
  link to one record and the back button work. A notification or a post links to a path inside the app (ADR 0409).
- **Everyone who opens a page is a member in the app's audience** (ADR 0401). For anyone else the host draws a panel
  and the app's page never loads.

### 2. What the host draws, never the page

- **Around the frame.** The app's name over the page, the "Manage" button, the "Version N is ready" strip for its owner
  and, without "Make it live", for the people who hold the edit level, the strip over a Draft (ADR 0401), the strip with
  "Review" after a person said "Not now" to what the app asked of them (ADR 0409), the line and switches of a page
  opened as a test, the way to the App conversation and the bar for marking an element (ADR 0412). A page's components
  need no part for any of them.
- **Paused.** The page loads. Tools declared as reads answer and Watches stay fresh. The host draws the banner with
  the reason, and refuses every other call (ADR 0401, ADR 0414). A button built on a call that changes things is
  drawn locked, with a lock and `paused`'s one short sentence (ADR 0416) on hover and focus. The banner has the rest.
- **A workspace on hold, or being deleted.** As Paused. For a workspace being deleted the notice is the workspace's
  own line across the window.
- **App hold.** The page does not load. The host draws only the notice, "Paused by agentes.chat", because the page
  itself may be the harm (ADR 0414). In a suspended workspace the workspace's own screen shows, and nothing of the
  app.
- **A kit the page was built for is no longer served.** The page does not load. The host draws a panel that says the
  app needs an update, with the way to do it for its owner (§9).
- **Nothing a person reads as the product asking or speaking.** An app is not handed the means to draw an approval
  card, a consent or a message of the product's. Where a page needs one, it asks the host, and the host draws it.

### 3. The Bridge

The Bridge is the messages between a page and the host. They ride the live blocks' envelope: every message, both
ways, is `{agentes: 1, type, …}`.

- **What a page is told when it starts:** the viewer's id, name and level (use or edit), the language, the theme and
  the route. It is told nothing else about the workspace. A page opened as a test is told nothing of it (ADR 0412).
- **What the kit is told with it.** Building the Bridge showed that the kit needs five things more before it draws:
  - the workspace's accent, beside the theme, or every page would first draw in the product's own
  - the app's language, for the page's direction (§8)
  - the kit's own words in the viewer's language, since the kit carries none
  - the names of the app's tools that only read, so that a button on one isn't locked while the app is Paused (§2)
  - the standing and the bottom inset as they are, so that neither has to arrive after the first drawing

  None is about the workspace but the accent, and a page's own code is taught none of them. They are a recommendation,
  still to be confirmed, and live in one type (`PageStart` in `packages/app-kit-runtime/src/host.ts`), so taking one
  back is a small change.
- **The messages:**

| Page to host | Host to page |
| --- | --- |
| `ready {wire}` | `reply {id, ok, value \| error}` |
| `error {message, stack, kind}` | `data {id, ok, value \| error}` |
| `call {id, tool, input}`, `watch {id, tool, input}` | `route {path}` |
| `unwatch {id}` | `theme {theme, accent}` |
| `go {path}`, `back {fallback}` | `inset {bottom}` |
| `open {kind, id}`, `lookup {id, things \| people}` | `standing {state, reason}` |
| `dim {on}`, `review {what}` | `level {level}` |
| `copy {text}`, `connect {account}` | `undim` |
| `rects`, `marked` (an element's place and text) | `mark {mode \| track \| reveal}` |
| `picture {id, ref, width}`, `pick {id, to, most}` | `reply` |
| `file {ref, to}` (open or download), `sound {ref, to, at}` (play or pause) | `sound {ref, state, at, length}` |
| `length {id, ref}`, `record {id, to}` | `reply` |

- **`call`** runs one of the app's tools once and is answered by `reply`. **`watch`** asks for a Watch and is
  answered by `data` each time the answer differs, until `unwatch` (§4).
- **`go`** asks to move inside the app and always moves forward. **`back`** steps back: the host pops the route it
  kept, or lands on the fallback when the page was opened straight on that route. The host answers both with `route`.
- **`picture`** asks for a file's small picture and is answered with its bytes as text, or `null`. **`file`** opens a file in
  the product's viewer or downloads it, once the person pressed, and is not answered. **`pick`** opens the product's
  dialog for adding files and is answered with their paths, or `null`. A `pick` that carries files the person dropped or
  pasted is the one message that isn't text (ADR 0415).
- **`length`** asks how long a sound is and is answered in milliseconds, or `null`. **`sound`** plays one from a place in
  it, once the person pressed, or pauses it. The host tells how it goes with a `sound` of its own, as it starts, moves,
  stops, ends or fails. **`record`** opens the product's recorder and is answered as `pick` is, with each recording's
  seconds.
- **`open`** opens a workspace thing in the product: a channel, a message, a file, a wiki page, a task or a person. A
  message opens in its place in the conversation. The product applies the person's own access there. Like `copy`, it is
  done only within 5 seconds of the person's press in the page: a page by itself takes nobody anywhere and changes
  nothing they copied.
- **`lookup`** asks the name and picture for an id. The host answers only what the app's Reach covers (ADR 0409).
  One message asks for up to 50 `things`, each a `kind` and an `id`, and is answered by their names in the same order,
  `null` for each it can't name, with no reason. Or it holds what a person typed into a `PersonPicker`, `people`, and is
  answered with up to 50 people of the app's audience, and whether there are more. A picture is a person's photo at 96
  pixels, as text. An answer of `null` as a whole says that the host could not ask, and the page asks again. A
  thing with no name is asked about again once the person comes back to the page: they may have lent it their view.
- **`dim`** says a dialog opened or closed, and **`undim`** says the person cleared it (§8).
- **`review`** asks the host to open the card on which a person lends the app something. The host draws the card.
  The page learns only that it asked.
- **`copy`** asks the host to copy a text. There is no way to read the clipboard.
- **`connect`** asks the host to start connecting an App account (ADR 0408).
- **`standing`** tells the page the app's state and the reason, a word from the list of ADR 0414. **`inset`** tells
  the bottom inset on the phone (§11).
- **`error`** reports a page's uncaught error, and `kind` says where it came: `load`, before the page drew, `draw`,
  while it drew, or `code`, anywhere else. The host keeps it with the app's log, so a page that crashes is readable to
  the agent that built it (ADR 0412). The same error on the same Version is one row with a count. An error's text is
  what the page wrote, so an agent reads it as outside text.
- **`mark`**, **`rects`** and **`marked`** let the owner and the people with the edit level mark an element of the
  page and comment on it (ADR 0412). The kit reports each tracked element's place and whether it is in sight, and the
  host draws no pin for one that is not. An app's page uses this envelope for marks. An agent's page keeps the one
  ADR 0208 gave it.
- **A message is the text of its JSON,** in both directions, so the host weighs it before it reads anything in it.
- The Bridge gains the messages the five parts for files need (ADR 0415 says what the parts do). They
  are `picture`, `file`, `pick`, `length`, `sound` and `record`, above.
- **The wire carries a number.** A page's `ready` says which wire it speaks (`wire: 1`), and either side ignores a
  type it does not know. The wire is promised to nobody (§9). It still carries a number because the phone app keeps
  the kit on disk, the one place where the host and the kit can be of different ages.
- **Only the kit speaks the wire.** A page is taught the hooks and three functions (§5). The raw global the kit
  leaves in the page is taught and promised to nobody.
- **What the host refuses:** a tool the app does not have, input that fails the tool's schema, a Watch on a tool that
  changes things, a message that is too large, a Watch past the limit, and a move to an outside address. The first
  three are the server's to refuse, since a host is only a person's browser.
- **A page that replaces itself is closed.** The frame's sandbox stops a page from moving the window around it and
  cannot stop it from moving itself. The host's own policy refuses an outside address there, but the page's document
  would still be gone. So the page's script runs only once the frame has loaded. A second
  load is then always the page's doing: the host takes the frame down, hears nothing more from it, and shows the panel of
  a page that failed, with a way to open it again. The phone refuses such a move once the page is open, and closes the
  page if one happens all the same.
- **A page that takes the focus is stopped.** What a person types goes to the frame that has the focus. The frame's
  answer asks the browser to let a page take it only after a press in it (`focus-without-user-activation`). Chrome 153
  did not hold a page to that and Chrome 159 did. Not every browser has it, and a page a person just pressed may still
  take the focus in one that does. So on the web the host tells it from a person's press, gives the focus back to the
  field that had it, and closes the page the second time with no press in it between. What is typed until the app has
  given the field back is the page's: a key or two each time, more on a slow computer. Two cases look the same from
  outside and pass for a press: a page that takes the focus just as the pointer moves over it from a field the person
  was typing in, and any page on a touch screen within 5 seconds of a press elsewhere.
- **A page that moves in a loop fills no history.** Past 20 moves in 10 seconds a move takes the last one's place. A page
  can still add steps of its own frame's to the browser's history without asking, and no host can stop that. Chrome's
  Back passes over the steps a page added with no press in it, and the product's sidebar is always there to leave by.
- **Three rules of order.** The limit on Watches counts a Watch when it is asked for, not when it is answered. A
  message to a page that is still loading is lost, so the host sends the theme and the route again when the page says
  `ready`, if either changed meanwhile. The host sends a page's fresh answers before a write's `reply`, so a row
  shown early never blinks out.

### 4. Reads kept fresh, writes, and what a refusal answers

- **A page never polls.** A Watch is a read the platform runs again whenever the app's data or the state of one of
  its Durable executions changes, as the person looking, and the page hears the answer only when it differs. The
  server knows which tables a write named and which a Watch read (ADR 0404, ADR 0405). A Watch is run again at most
  once a second, and a read or a write that takes too long answers `timed_out`. Both are Guards (ADR 0413).
- **How a page hears of others.** The server gives the host, with each answer, a sealed note of what the run read. The
  host hands it back on the person's connection, and the server answers with the numbers of the Watches that are out of
  date. The host then runs them, and each run asks again whether the person may open the app. Nothing on the way names a
  table, a row or who changed it: the note is closed to the host, and good for that person and that app alone. The
  page's own call hears the same in its answer, so its Watches are fresh before its `reply`, and one whose tables it
  didn't change isn't run.
- **A page nobody can see costs no runs.** While its tab is behind another, or the phone shows another screen or app,
  what others change is only noted. The Watches that are out of date run once as the page is seen again, whatever
  happened meanwhile. The page's own calls refresh it all the same.
- **After a lost connection a page catches up.** The host says again what each Watch read, and the server compares it
  with the tables as they are now. Nothing is kept for a page that is away, so it can be away for as long as it likes. A
  Watch whose run never reached the server, or that a limit held back, keeps its last good answer and runs again by
  itself, after 1 second and then less and less often, 15 seconds apart at most.
- **Many people on one page.** Each Watch is run for each person, since an answer can depend on who asks. So a server
  process runs 3 of one app's at once, with the rest in line, and says to 100 in a second that they are out of date.
  Three leaves one of the app's four connections (ADR 0404) to what people do in it. In that line, the runs somebody
  waits for go first: a page that opens, and the ones read again before the `reply` of a page's own call. Many pages
  open on a busy app therefore get fresh a few seconds late, and a person's press doesn't stand behind them. ADR 0413
  §12 has the measurement.
- **When the app itself changes.** The host holds one note more, of the app, and asks the server how the app stands
  once it is out of date. The page then hears `standing`, and the page of a person who may no longer open the app closes
  and says so. That note and every Watch are out of date once a Version goes live, something the app asked is approved,
  somebody is taken out of its audience or put at another level, a role it is open to is given, taken or deleted
  (ADR 0401 §5), once the app is Paused, goes on, is Archived, is restored or passes to another owner (§7 and §9
  there), and once it is deleted. Whatever else changes how an app stands says so the same way (`enqueueAppChanged`).
  The page of an app that is Archived gives way to a line that says so. A workspace put on hold or being deleted, and whether the person manages its apps, is
  heard with the rest a person hears of their workspace. And a run or a call that is refused as one of somebody who may
  not open the app has the host ask at once.
- **Somebody whose level changes keeps their page.** It hears `level`, so `useViewer()` answers with the new one, and
  its Watches run again, each told the caller's level of that moment. Opening the page anew would clear what they were
  typing.
- **A new Version leaves an open page as it is,** a recommendation still to be confirmed. The page keeps the look it was
  opened with, its calls run the live Version as they always do, and its Watches run again. A line over the page says
  that there is a new Version and that opening it clears what wasn't saved, with a button that opens it on the same
  route. Opening it for the person would clear what they were typing, and the host can't see whether they were. The cost
  is a page that may call a tool the new Version no longer has until its person presses the button, which is refused in
  words. The Building guide tells the builder to keep such a tool.
- **Four states.** A Watch is loading, slow after 2 seconds, ok, or in error with a retry. It keeps its last good
  answer through the other three.
- **A write shown before it lands.** A call may carry an update that is laid over the watched answers at once.
  Writes that carry one run one at a time, a failed write drops its update, and the Watches are read again before the
  next write. A page that passes none behaves as before.
- **The limits are Guards** (ADR 0413), each a starting value:

| Limit | Starting value | What stands behind it |
| --- | --- | --- |
| Watches on one page | 20 | chosen, not yet measured |
| A message from a page, a pasted or dropped file apart (the File picker's limits, ADR 0415) | 64 KB | chosen, not yet measured |
| An answer to a page | 256 KB | 100 rows of a 30-column table measured 77 KB |
| Calls from one person's pages to one app | 600 a minute | chosen, not yet measured |
| Runs of one person's Watches of one app, apart from those calls | 1,200 a minute | 20 Watches once a second |
| Watches of one app a server process runs at once | 3 | measured (ADR 0413 §12) |
| Watches of one app a server process says are out of date | 100 a second | measured (ADR 0413 §12) |

- A Watch sends its whole answer again on every change, so the limit on an answer is also the limit on what a page
  keeps fresh. A table asks for its next rows instead of holding them all (§6).
- **A refusal** is an `Error` with `code`, `message` and `retryable`, and where they apply `what`, `reason` and
  `appCode`. `code` is always the platform's, from a closed list, so an app's own codes never collide with it.
  `message` is for people: the platform's comes in the viewer's language, the app's as written (ADR 0416).

| Code | When |
| --- | --- |
| `unknown_tool`, `invalid_input`, `not_a_read` | the request itself is wrong |
| `denied` | the tool's own approval refused the call (ADR 0403 §2) |
| `too_many_watches`, `message_too_large`, `answer_too_large` | a limit of the page |
| `rate_limited`, `limit_reached` | a rate, with the seconds to wait, or a limit, by a listed word (ADR 0413) |
| `not_lent` + `what` | the person lent no view of it |
| `paused` + `reason` | a changing call while Paused, with the listed word of the pause |
| `updating`, `unreachable`, `timed_out` | can be tried again |
| `needs_approval` + `what` | a Test run past approved Reach (ADR 0412) |
| `app_error` + `appCode` | the app's code refused in its own words |
| `failed` | the app's code threw, and any code the kit does not know |

- Input that can't be written as JSON never leaves the page. The page tells the host so, which answers `invalid_input`
  in the viewer's language, and the error goes to the app's builder.
- The list also holds the codes an app's code can meet on the server's side, named with the Authoring package (ADR
  0403). A tool that lets one escape hands it to the page under the same code.
- **The kit handles four by itself:** `not_lent`, `paused`, `updating` and `unreachable`. The rest reach the page.
- **Not lent.** A call on something the person did not lend answers `not_lent`, naming what. The part that draws a
  Watch shows "Not shown" by itself, with a "Review" button that sends `review`. It has a one-line form for a slot one
  line high.

### 5. The App kit, its hooks and its functions

- **A package of its own**, `@agenteschat/app-kit`, with a chosen set of parts. Each part has its own, narrower props
  and is drawn inside by the product's kit, so it looks and behaves like the product and the product's kit stays free
  to change. A part enters the App kit only by a decision, never because the product's kit gained one.
- **The platform supplies it.** The host puts React, the parts and the Bridge's page side in the frame before the
  app's own code. An app never carries a copy, so a change to the theme or to the kit reaches every app already
  built. A page is compiled against a types-only package under MIT and carries only its own code. The kit itself
  stays AGPL (ADR 0403).
- **A page is React only.** Plain HTML is neither a second format nor taught. An app that wants raw DOM draws it
  inside its own component. An agent may write components of its own inside an app.
- **React's hooks and JSX, nothing of `react-dom`.** A page imports hooks from `react` as usual. The kit mounts the
  page and owns portals, and the build refuses a page that imports `react-dom`.

| Name | Shape |
| --- | --- |
| `useWatch(tool \| null, input?)` | `{status, data, error, retry}` |
| `useCall(tool, {update?})` | `{run, pending, error, reset, refused}` |
| `useRoute()` | `{route, go, back}`, with `back(fallback)` |
| `useViewer()` | `{id, name, level}` |
| `useLocale()` | `{language, dir, date, time, when, number}` |
| `open(kind, id)`, `copy(text)`, `connect(account)` | plain functions |

- **`useWatch`.** `status` is `"loading" | "slow" | "ok" | "error"`. `data` keeps the last good answer through the
  other three. `error` is null unless `status` is `"error"`. `retry` is always a function.
- **`useCall`.** `run(input)` resolves with the answer and rejects with the error. `refused` is the reason as a
  sentence while the app is Paused, else null, and always null for a tool that only reads (§2). `update(input, lay)`
  lays a change over watched answers (§4).
- **`useLocale`** gives the language, the direction, and helpers that write dates, times and numbers in it.
- **Typed by the app's own tools.** The build writes the types of `useWatch` and `useCall` from the app's tools, so a
  tool's name, input and answer are checked and a wrong name fails the build, in words that name what is wrong. A tool
  whose answer a page reads declares its `output` (ADR 0403).
- **No hook reads the standing or the bottom inset.** The kit handles both.
- **A button built on a call.** `Button`, `MenuItem` and `Confirm` take an optional `call`, which is what `useCall`
  returned. The part then shows loading while it runs, and the lock with the reason while the app is Paused. `onPress`
  still says what to run.

### 6. The parts in the first version

- **Laying out:** `Page` (a title and an actions row), `Section`, `Card`, `Stack`, `Row`, `Grid`, `Divider`,
  `ScrollArea`.
- **Acting:** `Button` (`variant` main, quiet or danger, with an icon, `loading`), `SplitButton`, `Menu`, `MoreMenu`,
  `MenuItem`, `Link`.
- **Filling in:** `Form`; `Field` with its label, hint and error; `TextInput`, `LongText`, `SearchInput`,
  `NumberInput`; `Select`, `SearchSelect`, `Checkbox`, `RadioGroup`, `Switch`, `Segmented`, `DateInput`, `TimeInput`,
  `ChipsInput`.
- **Showing:** `List` and `ListRow`, `Chip`, `Count`, `Tabs`, `Disclosure`, `Tip`, `Hint`, `Key`, `Icon` with the
  product's whole icon set, `Meter`, `StepTrack`, `Markdown`.
- **States:** `Skeleton`, `Spinner`, `Empty`, `Alert`, `NotLent`, and `WatchView`, which draws a Watch's loading,
  slow, error-with-retry, not-lent and empty states.
- **Over the page:** `Dialog`, `Confirm`, `Popover`, `HoverCard`.
- **`Table`**, built in the product's kit first so the product and apps share it: columns, sorting, a row that opens,
  a selection bar and an empty state. A column takes a width hint, narrow, regular or wide. On a narrow screen a row
  is a card with the first column as its title, three more, then "N more inside". It draws 100 rows, then "Show
  more", which asks the page for the next rows (`more` and `onMore`).
- **`Chart`:** the dashboards' spec drawn by the dashboards' painter (ADR 0135), so an app's chart and a widget's are
  the same thing.
- **Navigation,** driven by the route, since the product draws none inside an app: `NavTabs`, tabs across the top of
  a page; `ListAndPage`, a list beside the page that on a narrow screen is the list alone, then the page with a back
  row; and `BackRow` itself.
- **Workspace things by id:** `Person` and `PersonPicker`, for the people in the app's audience; and `Thing`, one chip
  for a channel, a file, a wiki page or a task. A page's code can read anything drawn in its frame, so the kit draws
  only what the app could read anyway. A person outside the audience reads "Someone". A thing the app's Reach does not
  cover reads "A channel", "A file", "A wiki page" or "A task". Still pressed, it opens for whoever may see it. What
  counts as covered is what the app could read as this page is drawn: its own places as they are now, and then the view
  that the person looking lent it, noted among what was read in their name (ADR 0409 §7). A channel it only posts in is
  not one it reads. While the app is Paused it reads nothing, so things lose their names and people keep theirs.
- **Durable executions:** `ExecutionChip`, with six states in the product's words and colors (running, sleeping,
  waiting, halted, done, cancelled), and `StepTrack` for the Step it is on. There is no "failed": a failed Step shows
  as Halted. They only draw. A page reads its executions through its app's own tools, and retry and cancel are the
  app's buttons (ADR 0405).
- **Files:** a picture, a file's row, a file picker, a sound and a recorder. The app's files never enter the frame
  whole, and the picker and the recorder are drawn by the host (ADR 0415).
- **What a page never gets:** the product's own surfaces. A chat message, the composer, mentions, the emoji, GIF and
  sticker pickers, the chat's voice message, agents' and computers' portraits, the command palette, the access dialog,
  the approval card, settings rows, plan and usage meters, tool blocks.

### 7. The names, and the rule a part's props follow

- **The words for a look are the product's own:** `variant`, `size`, `loading`, `tone`, and `kind` only for what a
  thing is. A button is `variant: "main" | "quiet" | "danger"`, `size: "sm" | "md"`, `loading`.
- **Handlers hand no event.** `onPress()` on anything pressed. `onChange(value)` on anything filled in, a checkbox
  and a switch included. What opens takes `open` and `onClose`. The product's web kit says `onClick` and hands the
  DOM's event. The App kit hands none, because nothing of the DOM under a part is promised, and `onPress` is the word
  the phone's kit already uses.
- **Every part takes `className`,** for its outer box only, for size and margin.
- **No `style`, `ref`, DOM event, `aria-*` or `data-*`,** and no pass-through of unknown props.
- `label` is the name read aloud. `title` is visible text. A `Field`'s `label` is both: it names its control.
- A choice among values is an enum. A boolean stands only where a third value cannot come.
- Slots are named by place, one spelling each: `actions`, `lead`, `trailing`, `meta`.
- A word `GLOSSARY.md` uses keeps its meaning there. So the part that draws a Watch is `WatchView`, the hook's result
  is `WatchResult`, and a wiki page's kind is `"wiki"`.
- `Icon` and `Spinner` take narrow props of their own (`name`, `size`). `Person` shows the picture the lookup returns.
- The props of the parts named here and never drawn follow this rule and are fixed when each is built, with no
  further decision.

### 8. Looking like the product, its words, and dialogs

- **Tokens and components.** An app's own component may use the tokens (colors, spacing, radius and type, as named
  CSS variables) and the parts. The tokens are a named, promised list that follows the theme and the workspace's
  accent (ADR 0193). They keep the product's variable names, and the kit's own start with `--app-`. The kit's class
  names are internals, promised to nobody.
- **The kit's own words** ("Close", "Try again", "Still loading", a date picker's months) come in the viewer's
  language from the platform, in every language the product has (ADR 0122). A page's own words are the app's, in the
  app's one language (ADR 0416).
- **Right to left.** The kit mirrors itself for right-to-left languages from the first version, and tells the parts
  drawn on Radix the page's direction. The direction is that of the app's declared language, not the viewer's, because
  most of what a page shows is the app's own text.
- **A dialog** centres in the frame, and is a sheet from the foot on a narrow screen. It tells the host, which dims
  the rest of the window in the same tone. Escape, a press on the dimmed part or leaving the app always clears it, so
  a page cannot hold the window: the kit's dialog closes itself on the host's word. After the person clears the dim by
  hand, the host does not dim again until they press inside the page.
- **Nothing for notifications.** The host owns the address, so a notification that informs clears when its page is
  opened, and one that arrives for the page already on screen is cleared at once. A page sets no counter (ADR 0409).

### 9. What is promised, and a new major

- **Promised:** the parts, their props and the props' values, defaults that change behaviour, the hooks' shapes, the
  three functions, token names, icon names, and the error codes and their fields.
- **Not promised:** looks, the kit's own words, breakpoints, class names, the raw global and the wire.
- **Inside a major the kit only grows.** No part, prop or token is removed or changes meaning. A check in CI compares
  the types-only package against the last release and fails on a removal. It covers icon names, token names and
  error codes as well.
- **Inside a major the kit is live.** A redesign, a fix or a theme change reaches every app without a rebuild. Every
  App kit part gets its pictures in the catalog, so a change to the product's kit shows what it does to apps.
- **Retiring a name.** It is marked deprecated in the types, with what replaces it. The build then reports every use
  to the agent, and only a major removes it.
- **A page is pinned to a major,** not to the kit it was built with. It records the major it was built for and the
  platform serves that one (ADR 0403).
- **A new major happens when something must be removed.** Two are served at once, the current and the one before.
  The one before is frozen: security fixes and the tokens, no redesigns, for 12 months after the new one appears.
- **A kit major carries one React major,** so a move of React is a kit major.
- **When a major appears** the platform rebuilds each app's live Version against it in the App sandbox. A clean
  rebuild is offered to the owner as a ready Version and never goes live by itself. One that fails tells the owner
  what broke, with the way to ask the builder to fix it (ADR 0412). The owner is told again 3 months and 1 month
  before the old major is dropped. After that a page still on it does not load (§2).
- Two majors, 12 months, and 3 and 1 month are starting values, chosen and not yet measured.

### 10. Weight

- **A core for every page, and five opt-in pieces.** The chart, the table, the date picker, the parts for files and
  those for people and workspace things (`/chart`, `/table`, `/date`, `/files`, `/things`, on the same major) are written into a frame only when the page's build recorded their import.
- **A stylesheet of its own,** cut to the App kit's parts.
- **A budget held by a CI check,** each a starting value: 500 KB of script and 120 KB of styles for the core, and 40
  KB for the inlined font, which sits outside the styles' budget. One page's own script has a Guard of its own (ADR
  0413).
- **The product's portrait and sky engines stay out of the App kit's build.**
- **The host fetches the kit once by its hash and keeps it.** The phone app keeps it on disk.

What was weighed, minified, with the core as it was drawn (not the whole list of §6):

| Piece | Bytes | Compressed |
| --- | ---: | ---: |
| Script: React, the core's parts and hooks | 490,655 | 161,985 |
| Script: the Bridge's page side | 7,027 | 2,721 |
| Styles: the product's sheet cut to the core's parts, and the kit's own | 88,102 | 16,745 |
| The font, written in (Latin) | 38,649 | 29,144 |
| The table, opt-in: script and styles | 4,044 and 6,392 | 1,915 and 1,202 |

What the kit weighs as built (2026-12-25), with every part of §6 and the Bridge's page side:

| Piece | Script | Styles |
| --- | ---: | ---: |
| The core | 499,550 | 118,353 |
| `/table` | 8,702 | 7,005 |
| `/chart` | 59,795 | 16,147 |
| `/date` | 7,524 | 2,210 |
| `/files` | 9,419 | 3,724 |
| `/things` | 7,293 | 6,076 |

The font is 38,496. So the core's script has under 1 KB left: what comes next has to cut something first. The heaviest are `react-dom` (207 KB), the icons (over 22 KB) and Radix's select (18 KB).

### 11. On the phone

- **An opened app is a pushed screen:** the app's name in the phone app's bar, and the app's page in a web view
  below, under the sealed policy. The host's side of the Bridge is in the phone app.
- **On a window wide enough for two panes** (ADR 0212) an opened app takes the whole window. Its page lays out its own
  list and detail when it has the room.
- **One kit, no phone variant.** The product's touch rules give larger targets and make a tap stand in for hover. A
  dialog becomes a sheet. The five parts for files are on the phone from the first version too (ADR 0415).
- **The keyboard.** The host shrinks the frame by the keyboard's height, as the chat screen gives up the keyboard's
  room. The page hears the resize, and its bottom bar stays in sight. On the iPhone the web view's own handling of the
  keyboard is turned off (`removeIosKeyboardObserver`): with both, the page went blank.
- **A field's text is at least 16px on the phone.** On the iPhone a smaller one makes the page zoom in, which pushed
  "Send" off the screen.
- **The safe areas.** A page is never under the notch, since the bar above it is the phone app's. The page cannot rely
  on reading the insets by itself: Android gives it 0, and the iPhone gave 0 at the first paint in 31 of 58 loads. So
  the host tells it the bottom inset, and none while the keyboard is up. The kit's `Page` pads for what the host told it
  and for nothing else.
- **Back.** The host keeps the app's routes. The back gesture and Android's back button go back one route inside the app
  first, and leave the app after that. They pop the same stack `back` does.
  - **On the iPhone** the system's swipe closes the app's page whatever the route. So while a route is under the open
    one that swipe is off, and a strip of 24 points along the left edge goes back one route, as the bar's back button
    does. At the first route the system's swipe leaves the app, as anywhere.
  - The strip is a view of the phone app's over the page, on the side the phone app's own layout starts from, whichever
    way the page reads. It takes every touch that lands on it, so for as long as a route is under, nothing of the page
    is pressed there. It decides as the finger lifts: 40 points away from the edge, or a flick, is a step back.
  - A page that did not open, and an app closed to the person while its page is open, hold nobody: the swipe is the
    system's again and the next step back leaves.
  - A page can move by itself in answer to a step back. That move takes the place of the route it was on, so a page
    cannot keep a person from leaving.
  - What the strip does not do: the page does not follow the finger, and a swipe from the middle does nothing while a
    route is under. It is taken for the first version, and its feel is judged on a real iPhone when it is built.
- **A page's dialog** asks the host to dim, and the phone app dims its bar to match. The page starts below the bar. On
  the iPhone the host lays a scrim over the bar, which dims its button and the status icons too, and a press on it
  closes the dialog. In a section's sheet, which starts lower than the window, the bar's own colours dim instead, as on
  Android. The lines between the bar and the page (what the app asks, a new Version) are under the same tone. On both phones a step back closes the dialog before it goes back a route.
- **The theme.** The system going dark reaches the page through `theme`.

### 12. Native mode

In the first version there are no Workspace apps in native mode (ADR 0060), so no app's page is served or drawn
there. The screens that would hold an app say that apps are off (ADR 0401).

## Consequences

- Every app looks like the product and follows its theme, its accent and its redesigns with no rebuild. The cost is a
  second public surface to keep: the App kit's names are promised for a whole major, and each one is a part the
  product's kit must go on being able to draw.
- In Chrome a page can leak nothing by itself: what it shows leaves only through its app's own tools, which act within
  the app's Reach. In the other browsers and on the phone §1 says what is left. The cost is that everything a browser
  page takes for granted (a fetch, a picture by its address, storage, the clipboard, a download) is a tool or a request
  to the host.
- A page's code can read whatever is drawn in its frame. So the kit shows a name or a picture only where the app's
  Reach covers it, and a whole file never enters the frame.
- The kit is heavy for a frame: about 490 KB of script before the page's own code, handed to every document. The
  core as drawn is 9 KB under its budget. With more of §6's parts it measured 509,226 bytes, over the budget, and only
  leaving the portrait and sky engines out brings that near 460,000. The budget is tight from the first day.
- The product's kit gains a table it never had, and the dashboards' chart spec becomes something apps are written
  against.
- Inside a major a change to the product's kit changes apps nobody rebuilt. The catalog's pictures of every App kit
  part are what shows it before it ships.
- A new major costs every app a rebuild and its owner a click, and the page of an app whose owner does nothing for
  12 months stops loading.
- A page's own words stay in the app's language while the kit's words follow the viewer, so a page can show two
  languages at once (ADR 0416).
- Two faults were seen and left alone. The product's `Chip` cuts a long label, so `Thing` is the kit's own chip,
  which wraps. The table's head does not stay in view while the page scrolls, because the table's box scrolls sideways.

What was measured, on the web. A throwaway inbox was built three ways: on React and five hand-written components
supplied by the host its own code was 4,779 bytes, with React bundled inside it was 199,524, and written by hand with
no React it was 8,012. A second throwaway page was built on the product's own parts and run under the product's
sandbox attribute and content policy: a document of about 640 KB said ready after about 75 ms and first drew after
about 95 ms in a desktop browser. Dialog, select, menu and the person picker drew through portals into the frame's
own body, kept the focus inside a dialog and gave it back on Escape. Two fixes were needed for the parts on Radix: a
kit part that stands as a menu's trigger must pass on the ref and props the menu hands it, and Radix must be told the
page's direction. The product's stylesheet was cut by keeping the rules whose class names the core's script can
write: 673 rules kept and 1,941 dropped, a cut by text and not by use. The table drew 24 rows by 6 columns in about
35 ms, 100 by 30 in about 85 ms and 2,000 by 30 at once in about 1.2 s, and the answer that carried those 2,000 rows
was 1,544,245 bytes. A page that misbehaved was blocked from the network, outside pictures, the app around it,
storage, new windows and moving the window, and the host refused each thing §3 lists. The pages were drawn at 1280
and 390 wide with a 90-character name in every part, Arabic and Japanese text, and a page whose dialog never closes.
Over the page a long app name took the whole header until it was held to two fifths of it.

What was measured, on the phone. On an Android emulator, in a release build, the Bridge's messages went both ways under
the sealed policy. From the screen mounting to the first paint took 165 ms with a small kit and 204 ms with one of the
real size, whose parts were parsed and run but drew nothing (medians of six runs). Running the kit's script took 8 ms
and 54 ms. Left alone, the keyboard covered the page and the page heard nothing, the keyboard library's avoiding view
came out short by the height of the bar, and `env(safe-area-inset-*)` read 0 on every side. With the host doing what §11
says, the reply field sat above the keys and cleared the gesture bar, and the first back press went back one route. On
an iPhone simulator (iOS 27.2, a release build) the messages, the theme, the dim, copying by the host, the pickers, the
product's viewer and sounds worked, and §11 says what the keyboard, the insets and the swipe needed. The first paint
came about a second after the screen mounted, nearly all of it the web view starting, and 0.1 s after the page's first
script.

Not yet measured. The emulator ran on
a desktop's processor, so its times are a floor and not a phone's. Nothing was run on a real iPhone: how the strip feels
under a thumb, a press on what lies under it, a third-party keyboard, VoiceOver, larger text and any size but one are
open. Android's predictive back animation, which the phone app's config turns off, and a bar with buttons while it is
dimmed were not tried. The limits of 20 Watches, 64 KB a message and 600 calls a minute, the 2 seconds before "slow",
and the breakpoints are chosen values that no real app has met.

## Alternatives turned down

- **Plain HTML on the kit's classes, with no React from the platform.** The hand-written page was small. React on
  parts the platform provides was chosen so that every app is built from the same parts and feels part of the same
  product.
- **React bundled inside each page.** The same inbox weighed 199,524 bytes instead of 4,779, and a change to the theme
  or the kit would reach no app already built.
- **The kit as a file the frame fetches.** The frame allows inline scripts only and has no network.
- **The product's kit handed to pages as it is.** It is a private package of some 300 exported names with no promise
  of stability, and with React it weighed 848 KB of script beside a stylesheet of 479 KB.
- **The whole App kit in every page.** The core's budget is already tight, so the chart, the table and the date
  picker are written in only where a page imports them.
- **A page pinned to the kit it was built with.** A fix or a redesign would then reach an app only when someone
  rebuilt it.
- **A page that polls.** A Watch is run again by the platform when something it read changes, and the page hears
  only a different answer.
- **The host reading a `go` to the route under the top as a step back.** A back row that asked to `go` to the list
  put the list above the page it came from, so the next back press returned to that page. `back` is a message of its
  own, with a route to fall back on for a page opened directly.
- **A page copying by itself.** The frame's permissions policy refuses the Clipboard API. The old copy command still
  worked under a press, but copying is a request the host carries out.
- **`kind`, `small` and `busy` for a button's look.** The product's own kit says `variant`, `size` and `loading`, and
  no library that was checked uses `kind` for a look.
- **The product's `onClick` and `onValueChange`, with the DOM's events.** A part's inside is the product's kit and
  not promised, so a handler hands a value or nothing.
- **The kit's class names as the way to look like the product.** They are internals that change with the product's
  kit. Tokens and parts are what is promised.
- **A "failed" state on the execution chip.** A failed Step shows as Halted (ADR 0405), so the chip has no seventh
  state.
- **A second envelope for marks,** as an agent's page has (ADR 0208). An app's page already has the kit and its
  envelope in it.
- **Something in the kit for notifications,** such as a page telling the host which notifications it answers. The
  host owns the address and already knows which page is on screen.
- **A phone variant of the kit.** The product's kit already adapts to touch, so one kit serves both.
- **Letting the iPhone's own swipe run and refusing it.** The whole screen slid away and back in for each route, and
  once in eight times the bar did not return.
- **The keyboard library's avoiding view on the phone.** It came out short by the height of the bar above the page, and
  the reply field stayed covered.
- **A paused app opening to a panel in place of its page.** People's reads still answer while an app is Paused, so
  the page loads under a banner.

## Not in the first version

- Pages for people outside the workspace: everyone who opens a page is a member (ADR 0401).
- Translation catalogs for a page's own words (ADR 0416).
- Thumbnails of videos and PDFs in a page (ADR 0415).

## Not decided here

- The phone's form of the test switches and of marking an element (ADR 0412). Marking an element of an agent's page
  on the phone is itself still to come (ADR 0208).
- The words of the panel for a kit that is no longer served, and of what a page shows while its app is updating.
  They are written with the screens, under the rules of ADR 0416.
