# PROTOTYPE: testing a Version and asking for a change

Throwaway. Never merged, no tests, nothing here is the product. It answers one question:

> How do testing a Version and asking for a change look, to the person who asked for the app?

## Run it

```sh
bun run catalog:dev
```

Then open the story **Prototype / App testing**. A bar at the foot switches the screen, its state, who you are and the
worst-case data, and its arrows (or the ← → keys) flip between the alternatives of a screen. Everything it shows is in
the address, so a link reopens the same picture: `screen`, `variant`, `state`, `as`, `data`, and a test's switches
`who`, `w`, `ptheme`, `lang`, `paused`, `lent`, `net`, `failwrite`, `open`. `shot=1` hides the bar.

The host (header, lines, switches, conversation, Activity) is drawn with the product's kit over the real shell. The
app's page inside it is the App kit prototype's real sealed frame, talking to a faked app through the real bridge.
`bun apps/web/prototypes/app-kit/build.ts` writes that frame's pieces to `frame.gen.json` here. The story mounts the
prototype itself beside the app, so no file of the product changed.

## The pictures

In `pictures/`, named surface, state, width. Each exists at 1280 and at 390 unless said. `-dark` is the dark theme:
the card (`card-all-dark`, `card-ready-dark`, `card-failed-dark`), the test page (`test-bar-dark`,
`test-panel-paused-dark`, `test-crash-dark`, `test-dropped-dark`, and `test-bar-lightpage-notlent-dark`, a light page
in a dark host) and one of each other surface. "You are" changes what the prototype draws, the shell around it keeps
the story's own account.

1. **The card in the chat** (`card-*`). `card-live`, `-ready`, `-approval`, `-held` are the four standings,
   `card-failed` a build that made no Version, `card-waiting` a test that waits on a person (a Sign-in client nobody
   pasted). `card-all` is all six in one conversation, `card-oneline-all` the one-line alternative.
   `card-ready-edit`, `card-approval-manager`, `card-waiting-manager` are the same cards for other people.
   `card-*-longname` carry the ninety-character name.
2. **A Version's page as a test** (`test-*`). Three placements of the switches: `test-bar` (a bar above the frame),
   `test-panel` (a panel beside it), `test-button` and `test-button-open` (behind one button). At 390 the panel and the
   button become one sheet (`test-button-open-390`) and the bar scrolls sideways (`test-bar-390`). One switch each:
   `-paused`, `-notlent`, `-slow`, `-failing`, `-failwrite` (1280), `-pagedark`, `-arabic` (1280), `-usesonly` (1280),
   `test-panel-width390` and `test-bar-width390-dark` (1280). `test-bar-everything` is all of them at once.
   `test-bar-edit` is the edit level. `test-crash` and `test-dropped` are the two break states, `test-*-longname` the
   long name.
3. **Pairing inside a test** (`pair-*`). `pair-strip-code`, `-linked`, `-stopped`: the host's strip on the pairing
   page. `pair-line-code`: the sentence in the test line instead. `pair-strip-edit`: the edit level.
4. **Ask for a change** (`ask-*`). `ask-beside-open` and `-sent`: the conversation opens beside the page with the
   route and the Version on its field. `ask-dialog-open` and `-sent`: a small dialog, then a line that says where it
   went. `ask-closed` and `ask-closed-edit`: the page before asking, with the "Version 8 is ready" line.
5. **A mark on an element** (`marks-*`). `marks-list` (two pins, their comments beside), `marks-draft` (pressing an
   element), `marks-resolved` (the resolved one shown, faded), `marks-forty` (forty comments), `marks-closed` (pins
   alone), `marks-list-edit`.
6. **The App conversation** (`talk-*`). `talk-beside-*` is a column beside the app, `talk-page-*` a page of its own.
   `-plain` has a change asked and built, a mark's comment and another agent joining by mention. `-notice` is the
   line after a rebuild failed on a new kit, `talk-beside-notice-edit` what someone who is not the owner sees of it,
   `-asked` the conversation after the owner pressed "Ask the builder to fix it".
7. **Test runs in Activity** (`activity-*`). `activity-switch-list` (a switch on the tab), `activity-section-list` (a
   section at the foot), `activity-run` and `activity-run-foot` (one Test run opened: what was recorded and not
   delivered, drawn as it would have looked, then what really happened), `activity-edit` (the edit level),
   `activity-switch-longname`.

## What was found

- **The host's line and the page.** A hatched ground under the test line, the switches and the inset frame is what
  makes the switches read as the host's. Without the inset (the "behind one button" placement) only the line says it.
- **The switches stack.** Paused and not lent each add a line of the host. With everything on the host takes about 240
  px at 1280 and 440 px at 390 before the page starts.
- **At 390 the width switch has no meaning**, so it leaves, and a panel and a popover are the same sheet. A bar of
  switches at 390 hides most of them off the side.
- **Language reaches only the kit's words.** With Portuguese or Arabic the kit's own words and dates change and the
  app's own stay as written, so half the page is in another language.
- **A refused read has one size.** The page's one-line slot for a lent read drew the kit's full "Not shown" state when
  the switch was off, and squeezed the thread under it to fifty pixels.
- **Slow reads need a reload.** A page that already has its data keeps showing it, so the switch reloads the page.
- **A pin covers its neighbours.** A pin sits on its element's corner, and on a dense page that is the name above it.
  Forty comments stack as "n +k" on one pin and still cover the row above. The page also reports a place for an
  element scrolled out of an inner list, and the pin then lands on something else.
- **A dropped Test database has to change the host too.** With only a cover over the page the header still said "a
  test" and offered "Make it live".
- **A crash before the first paint** leaves the host as the only thing that can speak: it shows the error's first two
  lines and offers the builder.
- **The ninety-character name** wraps to three lines in the card and the header and pushes the header's actions to a
  row of their own. Nothing is cut.
- **A test Listener and a pairing page.** The page waits for a code that only a running Listener brings, and a test's
  Listener never starts by itself and stops after fifteen minutes. The host needs a control to start it, drawn in
  `pair-strip-stopped`. Whether the person at the page may press it is open.
- **A Test run can reach a real customer.** Outside calls to approved hosts with approved accounts really happen. The
  opened run says so loudly under "Really happened", apart from what was recorded.
- **The edit level cannot see its own Test runs.** Opening a test is a Test run, and they are listed on a page only
  the owner and the people who manage apps open.

## Open choices

Each is drawn both ways. The first of each pair is the one this prototype would pick.

- The card: one that says why, or one line.
- The switches: a panel beside the frame, a bar above it, or behind one button.
- Pairing: a strip on the pairing page, or a sentence in the test line.
- Ask for a change: the conversation opens beside the page, or a small dialog.
- The App conversation: beside the app, or a page of its own.
- Test runs: a switch on the Activity tab, or a section at its foot.

## What it leaves out

Real data, the phone app (390 is the web app at a phone's width), the review step behind "Review and make live", and
the manage page's other tabs.
