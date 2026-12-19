# PROTOTYPE: an app's page on the App kit's real parts

Throwaway. It answers one question: does an app's page built on the product's own kit (`@agenteschat/ui`) run in the
sealed frame, what does it weigh, and how do the parts nobody had drawn yet look. Nothing here is product code and no
name in it is a decision: every prop and component name is this prototype's own guess.

## Run it

```sh
bun apps/web/prototypes/app-kit/build.ts   # writes index.html and prints the weights
```

Open `apps/web/prototypes/app-kit/index.html` in a browser: it is one file with everything written in. The pictures
were taken with it served from `localhost`. The dashed boxes are the prototype's controls and read-outs. Every switch is also in the address (`?page=parts&w=390&lang=ar`), and
`&shot=1` hides the controls.

## What is in it

- `bridge.js`: the page's side of the bridge, plain script written into every frame.
- `kit.tsx`, `kit.css`: the core. The five hooks (`useWatch`, `useCall` with an update that shows before the write
  lands, `useRoute`, `useViewer`, `useLocale`) and the parts, each a narrow wrapper over the product's kit.
- `table.tsx`, `table.css`: the table, an opt-in piece bundled apart and written in only for a page that imports it.
- `pages/inbox.tsx`: the faked WhatsApp inbox. `pages/parts.tsx`: every part. `pages/records.tsx`: the table.
  `pages/stuck.tsx`: a page whose dialog never closes.
- `host.html`: the product, faked, around the frame: sidebar, the app's header, the strips and panels the host draws,
  the dim around a dialog, the route stack, the bridge's host side and a faked app's tools and data.
- `build.ts`: bundles all of it into `index.html`, cuts the product's stylesheet to the core's parts, and weighs.
- `pictures/`: every state at 1280 and 390.

## What it found

**It runs.** The page is written into an `<iframe sandbox="allow-scripts allow-forms">` by a blob address under the
product's content policy. A document of about 640 KB says ready after about 75 ms and first draws after about 95 ms.

**Radix works in the frame.** Dialog, select, menu and the person picker draw through portals into the frame's own body.
The dialog takes the focus, Tab and Shift+Tab stay inside it, Escape closes it and the focus goes back to what opened
it. Two things had to be done for it:

- A kit part that stands as a menu's trigger must pass on the ref and the props the menu hands it. A wrapper with
  narrower props that dropped them gave a menu that never opened, with no error.
- Radix writes `dir="ltr"` on its own roots (tabs, menus) unless it is told the page's direction, so the kit wraps the
  page in Radix's direction provider. Without it an Arabic page had a right-to-left title over left-to-right tabs.

**What the sealed frame refuses.** The origin is `null`. `localStorage`, `sessionStorage`, cookies and IndexedDB throw
(the bridge gives in-memory stand-ins for the first two), `fetch` fails, `window.open` gives nothing, `alert` and
`confirm` do nothing, a worker and a service worker fail, a picture from the network is blocked, a `data:` picture
and the inlined font load. `navigator.clipboard.writeText` is refused by the frame's permissions policy, while the old
`document.execCommand("copy")` still copies under a press.

**The dim.** A dialog centres in the frame, not the window, and is a bottom sheet at 390. The page's dialog part tells
the host, which dims everything outside the frame in the same tone, with no seam. Escape, a press on the dimmed part or
leaving the app clears it whatever the page does: the kit's dialog closes itself on the host's word. A page that opens
its dialog again after that gets it inside its own frame only, the host does not dim again until the person presses
inside the page.

**Weights** (minified, the budget being 500 KB of script and 120 KB of styles for the core):

| Piece | Bytes | gzip |
| --- | ---: | ---: |
| Script: React, the core's parts and hooks | 490,655 | 161,985 |
| Script: the bridge's page side | 7,027 | 2,721 |
| Styles: the product's sheet cut to the core's parts, and the kit's own | 88,102 | 16,745 |
| Styles: the font, written in (Latin) | 38,649 | 29,144 |
| Opt-in table: script | 4,044 | 1,915 |
| Opt-in table: styles | 6,392 | 1,202 |
| For scale: the product's whole stylesheet, minified the same way | 312,418 | 53,543 |

- Where the core's script goes: React 226,619, Radix and what it sits on 122,946, the product's portrait and sky
  engines 48,890 (they come in through `Avatar` and `EmptyState`), the product's other parts 48,313, the icon set
  22,128, the App kit's own code 13,974.
- The core here is not the whole list of parts. Adding the chips field, disclosure, info hint, key, meter, popover,
  radio, split button and tip brings it to 509,226 (over the budget), and the date picker to 518,389. Without the
  portrait and sky engines the same list is near 460,000.
- The stylesheet was cut by keeping only the rules whose class names the core's bundle can write (an exact `ac-…`
  word, or a stem such as `ac-btn--` that the code completes), then dropping emptied at-rules and unused keyframes: 673
  rules kept, 1,941 dropped. It is a cut by text, not by use, so it keeps more than a page needs.
- A page's own code is small: the inbox 6,707, the gallery 11,695, the table page 3,010.

**The table.** 24 rows by 6 columns draw in about 35 ms, 100 rows by 30 columns in about 85 ms, 2,000 rows by 30
columns at once in about 1.2 s (and the page is seen about 3.8 s after it was asked for). The part draws 100 rows and
a "Show more". The answer that carries 2,000 rows by 30 columns is 1,544,245 bytes, and 100 of those rows are 77,225:
nothing yet says how large an answer may be. With 30 columns each gets its smallest width, so a long name in a narrow
column wraps into many lines: a column has no way to ask for room. The head does not stay in view while the page
scrolls, because the table's box scrolls sideways.

**Other things seen.**

- The product's `Chip` cuts a long label with an ellipsis and does not wrap, so the chip for a workspace thing is the
  kit's own, which wraps.
- Under Arabic the product's search field keeps its icon on the physical left.
- A phone number inside right-to-left text reorders unless the page isolates it (`<bdi>`): the page's matter.
- A write that carries an update is shown at once. The host sends the page's fresh answers before the write's reply,
  so the row never blinks out between the update being dropped and the new answer arriving.
- A page carries its own styles in a `<style>` element (the inbox's bubbles), drawn from the tokens.

## What was chosen

The pictures show both sides where there were two. The person who owns the design looked at them and chose:

- **The table** as drawn, with one addition: a column can ask for room (narrow, regular or wide).
- **Navigation** as drawn: tabs across the top, a list beside the page that is the list alone then the page with a back
  row at 760 and under, and the back row.
- **Back is its own bridge message**, with a route to fall back on. The host steps back through the routes it kept, or
  lands on the fallback when the page was opened straight on it. A `go` always moves forward.
- **Not lent**: a call on something the person did not lend answers an error that names what was not lent. The part
  that draws a watch shows "Not shown" by itself, with a Review button that asks the host to open the review card. The
  host draws the card and the page learns only that it asked.
- **Paused**: the host draws the banner. A button built on a call that changes things is drawn held, with a lock and
  the reason on hover and focus. The host refuses the call either way.
- **App hold, a workspace being deleted, suspended** as drawn: the page does not load and the host says "paused by the
  service"; the same as paused under the workspace's own line across the window; the workspace's own screen.
- **The execution chip** has six states: running, sleeping, waiting, halted, done, cancelled. No "failed": a failed
  step shows as halted.
- **Words**: "Someone" for a person outside the app's audience, "A wiki page" and "A task" beside "A channel" and "A
  file", "Not shown" over what was not lent.
- **Dialogs** centre in the frame and are a bottom sheet at 390. After the person clears the dim by hand the host does
  not dim again until they press inside the page.
- **Copying** is a bridge message the host carries out. A page gets no way to read the clipboard.
- **Weight**: the budget stays at 500 KB of script. The product's portrait and sky engines stay out of the App kit's
  build.
- **An answer** may be at most 256 KB, and the table's "Show more" asks the page for the next rows.
- **Three rules**: the kit mirrors itself for right-to-left languages from the first version; the host sends a page's
  fresh answers before a write's reply; on the phone the host shrinks the frame by the keyboard's height and tells the
  page its bottom inset.

## Used by the testing prototype

A later prototype, `apps/web/src/components/prototype-app-testing`, draws the host around this frame with the
product's kit. For it this folder gained three things, none of which `host.html` uses:

- `pages/pairing.tsx`, an app's own page that pairs an account by a code, and `pages/crash.tsx`, a page that throws
  before it draws.
- Marks in `bridge.js`: the host sends `mark` (elements to follow, or a turn at picking one) and the page answers
  `rects` (where they are now) and `marked` (the element the person pressed).
- `build.ts` also writes `frame.gen.json` beside that prototype: the frame's sandbox, bridge, core, styles and three
  pages, so a story can build the same sealed frame.
