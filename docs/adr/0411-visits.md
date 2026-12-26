# 0411. Visits: an app's code drives a browser on a connected computer, with no model deciding

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0040 (the agent browser, its hand-off and its live view), ADR 0025 (connected computers and the
  runner), ADR 0036 §8 (a computer's switches), ADR 0057 (system mode: an OS user per agent), ADR 0110 (named browser
  profiles on the runner), ADR 0144 (a login sealed to a one-use key in the runner's memory), ADR 0161 (a computer
  woken by what wants it), ADR 0085 (`control_browsers`), ADR 0060 (native mode), and ADRs 0401, 0402, 0403, 0405,
  0408, 0409, 0413 and 0415 of this set
- Code: a computer's owner allows apps, and an app's code drives a browser there (§1 to §11, §13, §14 and §16,
  but for what the last line names). On the computer: the switch in `apps/server/runner/access.ts` (`TOOL_NAMES`), each Visit
  with a Chrome of its own in `visits.ts` (what is open, its profile, the limits, the gate), `visit-chrome.ts` (the
  command line), `visit-page.ts` (the verbs over Chrome's own protocol, the check of an address and the guard inside
  Chrome) and `visit-script.ts` (what reads the page, in a world of its own), beside agents' in `browser.ts`, which go
  first. What the server and the runner say to each other, the closed list of commands and `readVisitCommand`, which the
  runner puts every one through, is `packages/adapters/src/visits.ts`, on protocol 128 (`VISITS_PROTOCOL` in
  `machine-protocol.ts`): an older runner is never sent one, and the picker says why. On the server
  `packages/engine/src/workspace-apps/visits/`: `approved.ts` what a Version declares and a person approved (table
  `workspace_app_browsers`), `bind.ts` which computer, and why one opens none, `service.ts` a Visit from its opening to its
  close (table `workspace_app_visits`), `state.ts` how one ends, with its audit entry and its minutes, `ask.ts` what the
  code asks (`packages/app/src/visits.ts`). It is the kind `browser` of `reach.ts` (ADR 0401). Routes
  `apps/server/src/routes/app/workspace-app-visits.ts`; client `packages/client/src/lib/workspace-app-browsers.ts`; web
  `components/workspace-app/{BrowserPick,MachineAppsCard}.tsx` and `manage/AppBrowsers.tsx`, phone
  `features/workspace-apps/{AppRequest,AppReach,AppExecution}.tsx`; the Building guide's `packages/app/skills/visits.md`.
  Tests: `apps/server/test/runner/visits.test.ts` on a real Chrome, `visits-app.test.ts` the whole way from an app's code
  to a page, `packages/engine/test/workspace-app-visits.test.ts`.
  Browser profiles (§7): on the computer `visit-profiles.ts` (which there are, their limits, what of a profile isn't kept),
  on the server `visits/profiles.ts` (the digest that stands for an app's key, and what a computer has yet to let go of,
  table `workspace_app_browser_removals`) and `visits/kept.ts` (the workspace's list, by a computer), web
  `components/workspace-app/AppProfiles.tsx`, phone `features/workspace-apps/AppProfiles.tsx`. An app's OS user in system
  mode (§7, ADR 0057): `agent-users.ts` (`ensureApp`, `removeApp`), a worker of its own under root's supervisor
  (`runAppWorker` in `worker.ts`), and `system-visits.ts`, root's side of it. A secret typed by the platform (§8):
  `visit-secrets.ts` (what was typed, and its mask), `fillSecret` in `visits/service.ts`, sealed by
  `packages/adapters/src/secret-box.ts`. Tests beside those above: `system-visits.test.ts`, `agent-users.test.ts`.
  What was chosen as it was written: the commands go straight to Chrome and not through `agent-browser`, whose command
  line takes a value as an argument. An agent that finds no browser free closes a Visit's, a kept one first. A switch that
  is off answers `no_browser` with the `reason` `switched_off`, beside `old_runner`, `computer_paused` and
  `profile_in_use`, of a profile that another Visit has open. `open()` without a `profile` is a fresh one. The computer is
  told a digest of the app's key and never the key. No key an app presses changes a field that has a typed value in it,
  the one it went into or another where the page put it again, since the page could then say the value less a piece, which
  no mask finds: it is refused with `field_masked`, and `fill` empties such a field before it types. What Chrome writes
  of the pages it was on (its history, its open tabs, its caches) is not kept with a profile: a typed value could stay
  there. Taking back an app's last browser deletes its profiles too, as unbinding does. The managed computer has no
  switch: its server says so as its runner connects, and only a runner in system mode takes it. An open Visit keeps it
  awake (`machine-wake.ts`).
  Files (§11): on the computer `visit-downloads.ts` (what Chrome says of one, and its limit) and `visit-files.ts` (the
  Visit's folder, a file's way to the server and from it), over the parts of `push.ts` and the fetch of `pull.ts`; on the
  server `visits/files.ts`, over `app-files/in-parts.ts`, which a person's picked files go through too (ADR 0415), and the
  route `PUT /api/machines/visit-files/{id}/parts/{number}` of `apps/server/src/routes/machines.ts`. In system mode an
  app's worker sends and fetches through root, which makes the address and adds the token, and only for a request that the
  server has under way with that worker (`supervisor.ts`). Tests `apps/server/test/runner/visit-files.test.ts`,
  `packages/engine/test/workspace-app-visit-files.test.ts`, `apps/server/test/visit-files.test.ts`.
  What was chosen as files were written: the command that makes a file answers with its name and size and leaves it in
  the Visit's folder, and the server, once it has made room for it, asks for it by an id of its own. So the computer
  never names a file or a path of the app's, and what it says of a file is weighed. The next command removes what is
  still there, and so do the Visit's end and the runner's start: in system mode, where an app's worker removes its
  own, root starts one for each app that left something, and again after a worker that was killed. A file with no path
  given goes to `visits/<execution's id>/<name>`, with a number where the name is taken; a path that is given is
  written over, as `ctx.files.write` does. A download that never begins is `element_not_found` with the `reason`
  `no_download`; one that the site cuts is `navigation_stalled` with `download_failed`, and one past its time, or a
  `goto` that turns out to be a file, with `download`. A download nobody asked for is stopped. An upload goes into the
  field as a copy that Chrome holds, in memory, until the page is done with it: Chrome reads a file given by its path
  only as the form is sent, which would keep it on the disk past its command. While a picture or a PDF is made, the
  fields that the platform typed in show dots; what else the page shows is in it.
  In a test of a Version (ADR 0412 §6) a Visit is the test row's: it opens at the same sites and on the same computer as
  the app's, with profiles of the test's own that go with it (`owed` to the computer as an app's are). There alone the
  builder may see the page as it stands (`workspace-apps/looks/visit.ts`): `visit.look`, the picture that whoever watches
  one gets, asked for with the page's words, and with dots over what the platform typed.
  Handing over and watching (§10), on protocol 131 (`VISIT_HANDS_PROTOCOL`). On the computer: who has the page
  (`visit.hold`, in `visits.ts`), which refuses the code's commands meanwhile; the picture (`visit.look`), what a person
  does (`visit.hand`, `visit-hands.ts`), and what an agent reads and does by the numbers of the page's elements
  (`visit.drive`, `visit-seen.ts`). On the server, for a person `packages/engine/src/workspace-apps/hand-offs/` (table
  `workspace_app_hand_offs`): `give.ts`, `people.ts` the kind `person` of `reach.ts`, `card.ts`, `control.ts` who has it,
  `settle.ts` and `state.ts` its one ending, `watch.ts`; for an agent `visits/by-agent.ts` and `visits/agent-tools.ts`
  (its browser tools, over the page it was given), and `executions/failed.ts`, a Step whose failure goes to one. Routes
  `apps/server/src/routes/app/workspace-app-hand-offs.ts`; client `packages/client/src/lib/workspace-app-hand-offs.ts`; web
  `components/workspace-app/hand-offs/`, phone `features/workspace-apps/{HandOff,HandOffCard}.tsx`. Tests
  `packages/engine/test/workspace-app-{hand-offs,page-agents}.test.ts`, and on a real Chrome
  `apps/server/test/runner/visit-{hands,drive}.test.ts`.
  What was chosen as it was written. The second owner of a hand-off is a table and a card of its own, beside those of
  `packages/engine/src/browser/handoff.ts`, since a run's and a Visit's share neither their people nor their ending. Every
  member of the channel may take control, or the one person of a `need.person`, with no key beside: approving the app's Need
  is the yes. Whoever has control and doesn't look for 2 minutes loses it, and another may come. No key of theirs copies,
  cuts or pastes there, what they paste from their own computer is typed, and no button but the first is pressed. While a
  person has the page, watchers are told who has it and see nothing of it. For the person, a typed field shows dots and the exact value is covered wherever the page
  shows it. An agent names an element by its number alone, never a place on a picture, so nothing it asks for is judged by a
  model on a picture of the page. It has no tab, file, profile, computer or Vault login there, and its own browser is not
  its tool in that run. One with the level "look" reads and presses nothing. An automatic verification is refused where the
  page's address holds a typed value, since that address goes to the service. An agent's page that closes before its turn in
  the line ends the work with `visit_expired`. A Step's failure is handed over after its last try, and only with a page
  open; the Step fails still, and the error that the body catches carries the work and the page. A failure it doesn't catch
  stops that work and Halts the execution.
  A certificate (§9), on protocol 132 (`VISIT_CERTIFICATES_PROTOCOL`). On the computer `visit-certificates.ts`: the store in
  memory (`/dev/shm`) made with `pk12util` and `certutil`, the rules in the profile's settings file, and the sweep of what a
  runner that died left; root installs the package those come in (`libnss3-tools`) as the first certificate comes
  (`certificateTools` of `system-visits.ts`). On the server `visits/certificates.ts` (which browsers show one and to which
  addresses, the file packed for one Visit, whether that is still so), `toShow` of `accounts/service.ts`, and
  `no_certificates` of `whyNoApps` in `bind.ts`. Tests `apps/server/test/runner/visit-certificates.test.ts` and
  `packages/engine/test/workspace-app-visit-certificates.test.ts`. The runner sets no oldest version of Chrome. The first runs in CI on 156, the
  oldest the rule was measured on, and on two later ones, and each day on Chrome's stable, beta and dev channels as they are then
  (`.github/workflows/chrome-certificates.yml`, `scripts/visit-certificates-test.sh`).
  What was chosen as it was written. A Visit shows a certificate once it is opened with an account that declares one and
  shares an exact address with the browser's sites, and there alone: with several fields of the kind, the first. The
  person who approves the browser reads it as part of that piece, a later Version's too where the addresses are the same,
  and an approval given without it lets none. Which of a collection a Visit signs in as is `key` beside `account`, for a
  password as for a certificate. The account's connection changed for another ends no Visit that is open, which lasts 15
  minutes at most; one disconnected, broken or taken back closes it at once. Handed over, the 10 minutes count
  from when the person was asked: whoever took control within them keeps it past them, for as long as they do something
  there every 2 minutes (looking on is not enough), and once nobody has it after them it closes. Nothing of the file, its password or the key is in an argument, the environment or a log.
  What a Visit's Chrome asks by itself: nothing, of anybody but the app's sites. It sent Google a description of each form
  and asked it for its AI search and for dictionaries; `visit-chrome.ts` turns those off. In Chrome 156 two have no switch,
  who is signed in to Google and one look for updates of its components, and go where plain HTTP does, nowhere.
  Waiting for a computer that is off or asleep (§12): `packages/engine/src/workspace-apps/executions/away.ts` (which
  apps wait for one, their work called back, the workspace's own computer woken), over `ComputerAway` of
  `visits/computer.ts`, which ends a try in `executions/run.ts` and sets its Step aside, and `awayGroups` of
  `executions/halted.ts`, the notice. Read as `browser` of an app's own executions, as the state `browser` of a Step
  and as `away` of an app's activity (ADR 0405 §11). Web `components/workspace-app/manage/AppManagePage.tsx` and
  `activity/ExecutionSteps.tsx`, phone `Away` in `features/workspace-apps/ActivityParts.tsx`; the guide's "When the
  computer is off". Tests `packages/engine/test/workspace-app-visit-waiting.test.ts`.
  What was chosen as it was written. The code is told nothing of it: its process is let go as it asks for something
  there, and the Step is done from its top once the computer is back, as after any failure, with no try counted. So a
  Step that had begun to act there acts again, and has to look first, as the guide says of every one. A connection
  that drops while a command runs is no wait but a try that failed (`unreachable`), since that command may have been
  done. A Step set aside is out of the app's line and holds none of its ten places. Four of an app's are called back
  at a time, in the order their executions were started. An app has one computer, so its notice is one, and the hour
  counts from when its first piece began to wait or from when the computer was last seen, whichever is later. That
  notice is of the kind that Halted work has and is in the red count, though none of it is Halted: it is the owner who
  can turn the computer on. It goes also once the app is Paused, or nothing waits any more. The manage page says it
  only of a computer that is off, and a Step also while it waits for a free browser. A test of a Version waits as its
  app does, which its builder reads, and nobody is told.

## Context

Some outside services have no API. A government or bank portal is reached only through its pages, with a sign-in
per client and sometimes a client certificate. An agent can already drive a browser on a connected computer (ADR
0040), but there every step is a model's decision. A regulatory process fans out to a few thousand portal visits
within a few days each month, and the steps of one visit never change. A model has nothing to decide in them, and
costs money at each.

A Workspace app's code runs in the App sandbox and never on a connected computer (ADR 0402), and the server has no
browser of its own. So an app's code needs four things: a way to drive a browser that sits elsewhere, a sign-in
kept apart for each record of its own, a way to use a password or a certificate on a page without ever seeing it,
and a way to hand a page it cannot get past to an agent or a person.

The runner's browser was built for agents. Driven with no model, as it stands, it sends every click and fill as a
person's, refuses a named profile in system mode, says nothing when a download ends, opens plain HTTP, takes
JavaScript and whole-page reads from any caller, carries no certificate, and never closes a browser someone
watches. This ADR says what a Visit is, and what the runner gains for it.

## Decision

### 1. What a Visit is, and where it runs

- A **Visit** is one session in which a Workspace app's code drives a browser, with no model deciding.
- It runs on a connected computer only, set up exactly as agents' browsers are: the runner, its pinned
  `agent-browser` and its Chrome (ADR 0040). An app that browses needs a computer. An app that does not needs none.
- The server relays each command. App code calls the platform's own page API (§3), and the server translates each
  call to the runner's verbs, so the runner's protocol can move without breaking apps.
- The workspace's managed computer, where the operator provides one (ADR 0056), is such a computer. It is woken when
  a Visit wants it (ADR 0161).
- A Visit is opened inside a Step of a Durable function (ADR 0405). So it may run more than once, and it has a time
  limit.

### 2. The computer: its owner's switch, and which one an app gets

- **A computer gains an "apps" switch** beside its others (`access.tools`, ADR 0036 §8). It is off by default and
  turned on by the person who paired the computer. The runner reports it and enforces it: while it is off the runner
  refuses an app's browser commands. The switch is the computer owner's consent, given once for every app the
  workspace approves to use that computer.
- On the computer's page the switch is drawn as the other tools are. On a person's own computer it says that the
  apps the workspace approves for this computer open a browser there, that their browser profiles live under the
  person's own OS user, and that a certificate is never installed there. In system mode it says that each app opens it as
  a user of its own, and that a certificate is there only while a browser that shows it is open. Under it are the apps
  that use the
  computer, each with when it last opened a browser. Turning it on or off is an audit entry (ADR 0414).
- **The workspace's managed computer has no such switch.** Nobody paired it, and its tools are fixed (ADR 0036 §8). It
  takes apps' browsers, and approving the app's browser is the only yes.
- **The app declares a Need for a browser** (`need.browser`, with a label and its sites, ADR 0403). A browser on a
  connected computer is a widening of Reach (ADR 0401). Approving it binds one computer among those that allow apps,
  picked by the person who holds `manage_apps`.
- **One computer per app** in the first version. App code never knows which computer it got.
- An app's browsers count in the computer's limit of live browsers with agents' (ADR 0040 §4). People's and agents'
  browsers go ahead of apps' Visits.

### 3. The page API

- A small API of the platform's own, in the Authoring package (ADR 0403). A Visit is opened on the browser Need:
  `ctx.needs.<name>.open({ profile, account })`.
- **Eighteen verbs.** `goto`, `click`, `fill`, `select`, `press`, `waitFor`, `text`, `attr`, `all`, `html`,
  `screenshot`, `pdf`, `upload`, `download`, `fillSecret`, `keep()`, `close()` and `handTo(need, { doing })`. The
  Need itself has `resume(handle)` and `deleteProfile(key)`.
- **A target** is a CSS selector, or a role with an exact name (`{ role, name }`).
- Code calls the verbs one at a time and decides between calls with ordinary code.
- It is not Playwright's API and promises no compatibility with it. The screen layer's plans (ADR 0054) stay the
  agents'.
- **No JavaScript of the app's runs in the page.** Code reads by selector: text, an attribute, a list of matches, an
  element's markup. What the verbs cannot do goes to an agent or a person (§10).
- **`all` is one command on the runner.** It returns each match's text and the attributes asked for, read by the
  runner's own script in a world of its own inside the page. It returns at most 1,000 rows and 256 KB, and says when
  it was cut. Both are starting values (ADR 0413).
- **`html`** returns an element's markup without its scripts, handlers or frames.
- **A Visit types and clicks as a person does**, as agents' browsers do. App code has no way to send input plainly
  in the first version.
- **Six refusals of its own**, from the closed list of codes (ADR 0403): `navigation_stalled`, `insecure_address`,
  `element_not_found`, `field_masked`, `visit_expired` and `no_browser`.

### 4. What the runner holds an app's browser to

- **A gate on the runner.** An app's browser takes the verbs of §3 and nothing else. This is on top of the server
  sending only those verbs: the runner today takes `eval`, a wait on an expression and whole-page reads from any
  caller.
- No value can be read as a switch of the command.
- **The promise about a typed secret is the one that was measured**, and no wider: the field the platform typed into
  cannot be read, and the exact value is masked in every answer for the Visit's whole life (§7).
- A page that shows the value changed (reversed, spaced out, encoded), or a picture of it, is outside the promise.
- "No whole-page reads" is not promised. `all` stays, under its limit, though it can read most of a page piece by
  piece.

### 5. Sites

- A browser's sites are declared and approved as outbound hosts are: exact names and `*.name` (ADR 0408).
- For an app the runner's list of allowed sites is mandatory. There is no "any site" for a browser, and private
  addresses are refused.
- **HTTPS only.** A plain `http://` site is refused at approval. At run time an app's browser gets two things: a
  check of the address it is given, which answers `insecure_address`, and a guard inside Chrome that fails every
  `http://` request before it is sent.
- **Nothing of a page reaches the computer it runs on.** Chrome takes this computer's own names for as safe as https, so
  a page could open a plain `ws://localhost` from a worker or another site's frame, past both. In an app's browser no such
  name leads anywhere. Behind a proxy of the computer's owner, that proxy decides.
- **The approval says plainly that this is a full browser.** Only the page's own address is checked, not what the
  page loads.

### 6. A Visit's lifetime

- A Visit normally closes when its Step ends.
- **A Step may keep it open.** `keep()` returns a handle, and a later Step, an agent or a person continues on the
  same page (`resume(handle)`).
- A kept Visit holds one of the computer's browsers and expires after an idle limit, 10 minutes as a start.
- **While a hand-off waits for a person** the browser stays open past that limit, for as long as the execution waits and
  at most 24 hours, as an agent's own request does (ADR 0040 §6). One that holds a certificate waits at most 10
  minutes, a starting value (ADR 0413). Once the person has control the idle limit runs again. When the time runs out
  the browser closes and the execution hears it, so the code can open it and ask again.
- **After any close the next command on that Visit fails with `visit_expired`.** No new Chrome starts by itself. The
  script starts the Visit again on the same browser profile, whose cookies survive.
- **A navigation has a limit of its own**, the runner's, 30 seconds as a start. After it the runner stops the
  navigation, so the next command answers. `navigation_stalled` names the address the Visit asked for. Where the
  Visit holds a certificate it adds that the page may be asking for one from an address outside the account's hosts.
- One Visit lasts at most 15 minutes and takes at most 1,000 commands, both starting values (ADR 0413).
- A Durable function limits how many of its executions run at once, in total and per a key of the app's own (ADR
  0405). That is how an app keeps a few thousand Visits from crowding one computer.

### 7. Browser profiles

- **A Visit names a browser profile by a key of the app's own**, one per client record for instance. The profile is
  made on first use and kept on the computer with its cookies. A Visit may instead ask for a fresh one, deleted when
  the Visit ends.
- App code deletes a profile when its record goes (`deleteProfile(key)`). All of them go with the app.
- **In the workspace's list of browser profiles** (ADR 0110) those on a computer not in system mode stand under the
  app's name, and can only be deleted there.
- **On a computer that is offline** when the app is deleted or unbound, they are removed when it next connects.
- **Closed to agents and to other apps.** No agent can use an app's profiles, and no person opens one except
  through a hand-off or by watching (§10).
- **On the computer a profile's folder is named by an id the runner makes**, never by the app's own key. Other OS
  users on the computer can read the path in the process list.
- **In system mode an app gets one OS user of its own**, made by root as an agent's is (ADR 0057), with all of the
  app's profiles as folders in that user's home. On a computer not in system mode its profiles are the runner's
  named profiles (ADR 0110), under the OS user that runs the runner.
- **Kept profiles are limited by number and by total bytes per app**, 500 and 5 GiB as a start (ADR 0413). Past
  either, the profile used longest ago is removed, and the next Visit for it signs in afresh.
- **Visits of one app run side by side**, up to half of the browsers the computer takes at once and at least 2, where
  its own limit allows 2 (ADR 0413). A computer takes 1 to 8 by its memory, so the largest gives an app 4. People's and
  agents' browsers still go first.
- An app's profile is called a "browser profile" on every screen, as an agent's is.

### 8. Typing a secret

- `fillSecret` names a field of an App account (ADR 0408). Code never sees the value.
- The platform types it only while the page's address is one of that account's hosts.
- The value reaches the computer sealed to a one-use key in the runner's memory, as a Vault login does (ADR 0144).
- It takes a selector and any kind of field, not only a password field.
- The value is masked in every answer for the Visit's whole life, and a read of that field is refused with
  `field_masked`.
- A value shorter than four characters is refused: masking finds the exact text only, and leaves so short a text
  alone.

### 9. A certificate on a page

For Chrome to present a client certificate, its key is on the computer for the length of the Visit. This is the one
exception to "a certificate's key never leaves the server" (ADR 0408).

- **Only in system mode**, under the app's own OS user. On someone's personal account any program of that person's
  OS user could read the store.
- The server keeps the key and the certificates, never the packed file it was given or that file's password. A
  Visit gets a file packed anew with a one-time password (ADR 0408). It reaches the computer sealed to a one-use key
  in the runner's memory, as a Vault login does.
- **The key sits in a store in a folder made for the Visit.** The folder is set on that Visit's Chrome alone and
  removed with it.
- **Chrome is told to present it by a rule in the profile's own settings file**, written by the runner before that
  Visit's browser starts. There is one rule for each exact host and port of the account, each naming the certificate
  by its subject. No name patterns in the first version, and no machine-wide policy.
- Chrome does not document the rule. The runner's tests run it against every Chrome version the runner supports.
- **Such a Visit starts and ends its own browser.** It cannot join one already open, because Chrome reads the store
  and the rule only when it starts.
- **A kept one keeps the key on the computer until it closes**, under a shorter idle limit, 2 minutes as a start.
  The limit counts from the last input, whether code's, an agent's or a person's. The browser is closed at the limit
  even while someone watches, and the watcher is told.
- The runner removes a Chrome and a key folder whose starter died, when it notices and at its own start.
- The approval says in plain words that the key is on that computer for the length of a Visit, bound to the
  account's hosts, and removed after.

### 10. Handing a Visit over

- **To an agent.** The Assignment carries the kept Visit (ADR 0409). For that run only, the agent drives that same
  browser with its ordinary browser tools, held to the app's approved sites. It cannot read cookies. It has the promise
  code has about a typed secret and no wider (§4): the field cannot be read and the exact value is masked, while a page
  that shows the value in another form shows it to the agent. It has automatic verification (`browser_solve`, ADR 0040
  §23) wherever it would have it in its own browser. An app's code has none. It can ask the
  platform to type the App account's password under the rules of §8. When the run ends the browser goes back to the
  script, which continues on the page or reads the agent's answer.
- **Automatically.** A Visit's Step may declare that its failure goes to an agent, naming the agent Need. The
  platform writes the brief from the error, a screenshot and the code's own description of what the Step was doing.
- **To a person.** `handTo(need, { doing })` names a Need bound to a person or a channel. The existing hand-off
  card (ADR 0040 §6) is posted there as the app, with a notification. It says what the browser waits for, on which
  computer and for how long, with "Take control", "Watch" and a link to its execution.
- Any of those people may take control through the live view, one at a time. When they finish, give up or the
  wait's time runs out, the platform sends the waiting execution an event with the outcome (ADR 0405).
- **A hand-off gains a second kind of owner** beside an agent's run: an app's Visit.
- **Watching.** The app's owner may watch a live Visit, view only, from the execution's view (ADR 0405). So may a holder
  of `manage_apps` who also holds `control_browsers`. It shows the live picture, marked view only, and says who it is
  held for and since when. Control comes only through a hand-off.
- **On the phone** "Watch" opens the full-screen viewer the phone already has for an agent's screen, view only.

### 11. Files

- **A download** answers when Chrome's own download events say it ended, with the file's name and size. The file
  goes straight into the App files on the server as a stream, and is removed from the computer once the server has
  it (ADR 0415). `download` returns the file value the App files use.
- A file over the limit never goes to the server. When the site tells its size it is stopped before the browser takes
  the file. When it does not, the download is cancelled once Chrome reports it over the limit, which can be after all of
  it has reached the computer, and the runner removes what is left. The limit is an App file's own, 256 MiB (ADR 0413).
- A PDF the page shows becomes a download, by a setting in every app profile.
- **An upload** takes a path in the App files. The file is placed on the computer for that one command and removed.
  The runner reads it only from a folder it makes for that Visit.
- `screenshot` and `pdf` write a file and return it as `download` does. Each takes the path to write, or a default
  under `visits/`.

### 12. Waiting and failing

- **No free browser.** A Visit waits up to a limit, 5 minutes as a start, then fails with `no_browser`, which can
  be retried.
- **A computer that is offline.** The Step waits and does not count as failed. The app says "Waiting for its
  browser" on the top of its manage page and on the Step.
  - **After an hour of waiting the app's owner is told**, once for all the Visits that wait, and again each day until
    the computer is back. The notice clears by itself then. The hour and the day are starting values (ADR 0413).
  - The app can read that its executions wait for a computer (ADR 0405), so it can warn its own people of a deadline.
- **A switch turned off.** The runner refuses the command, and the Step fails with a named error that can be
  retried. Its retries apply, and then the execution is Halted (ADR 0405) and the app's owner is told. It does not wait
  as for an offline computer: that one comes back by itself, and a switch turned off is a person's decision.
- **A failed Visit** is caught by the app's code, which may retry, hand it to an agent or raise it to a person. Only
  a failure it does not catch leaves the execution Halted.
- Visits and browser minutes are counted per app and day (ADR 0413).

### 13. What is seen and recorded

- The execution's log lists each command of a Visit as a verb, a selector and a duration, a failed one with what
  failed (ADR 0405). It never holds a typed value or page content.
- Someone who manages apps and is outside the app's audience sees the verb and its duration and not the selector,
  which can carry a client's name.
- The audit log gets one entry per Visit (the app, who is behind it, the sites, how long, how it ended) and one each
  time a person takes control (ADR 0414).
- The operator reads Visits as counts, minutes and failures by listed error, and never what a Visit saw (ADR 0414).

### 14. What the runner gains

All of it is for apps' browsers alone, but for the last item.

- The "apps" switch, reported and enforced (§2).
- An OS user per app in system mode, named profiles there, and a DevTools port for each browser, where an OS user
  has one fixed port today (§7).
- The removal of an app's OS user, and everything of it, when the app is deleted or its computer is unbound.
- The gate on verbs, with values kept off the command's switches (§4).
- The address check and the guard inside Chrome against plain HTTP (§5).
- The list in one command (§3).
- A download's answer from Chrome's events, the stream to the App files and back, removal afterwards, the folder an
  upload reads from, and the profile setting for PDFs (§11).
- A certificate: the sealed file, the store in a folder, the rule in the settings file and a browser of the Visit's
  own (§9).
- The close at an idle limit even while watched, `visit_expired` in place of a new Chrome, and the clean-up after a
  starter that died (§6, §9).
- Its own limit on a navigation, with a stop after it (§6).
- Profile folders named by its own id, and the removal of the profile used longest ago (§7).
- **For every browser it starts, an agent's included:** `OptimizationHints` among Chrome's disabled features, which
  stops Chrome downloading its on-device models into each new profile.

### 15. Test runs, standing and deletion

- A Visit inside a Test run runs on the computer bound to the app, on browser profiles of its own that are dropped
  with the Test database (ADR 0412).
- When an app is Paused or its workspace is on hold, a Visit finishes the command in flight and is refused the next.
  A kept Visit lets go of its browser and keeps its profile (ADR 0414).
- Deleting an app removes its browser profiles from the computer (ADR 0414).

### 16. Native mode

In the first version there are no Workspace apps in native mode, nor on the desktop app's own server (ADR 0401, ADR
0060). So no Visit is opened there: no browser Need exists to bind, and the server sends no computer an app's
browser command.

## Consequences

- A Visit is the one part of an app that is not up when no computer is connected. With one computer per app, that
  computer being offline makes every Visit of the app wait.
- No model is in the loop, so a Visit costs no model spending. What it costs is a computer's memory, about 250 MB
  for each Chrome, and time.
- An app with a record per client keeps a browser profile for each, so most Visits find their sign-in still there. At
  2.7 to 9.2 MB each, 500 fit in the 5 GiB.
- A few thousand Visits take days. At about 3 minutes each, 3,000 of them two at a time are 75 hours.
- A Visit goes at a person's pace. Fifty commands took 22 seconds, so a Visit's time limit and the number of Visits
  a computer serves are set against that pace.
- An approved site is a full browser on that site. Only the page's own address is held to the list, and the
  approval says so.
- What is kept from app code is the secret the platform typed, not the page. A page that echoes the value in another
  form shows it to the code.
- A portal that asks for a certificate needs a computer in system mode, which exists on Linux only. A person's own
  computer, which is not in system mode, serves only Visits that hold no certificate.
- The certificate rule rests on a Chrome setting that Chrome does not document. A Chrome update can break it, which
  the runner's tests are there to find first.
- On a computer in system mode, unbinding removes the app's OS user with its profiles. An app moved to another
  computer signs in afresh for each record.
- A Visit needs a runner that has what §14 lists. An older one is never asked, and the app is told `old_runner`.

What was measured, in two trials on a throwaway Linux computer (x86-64, Debian 13 in a container) with the whole
server on its in-memory database, a computer paired to it, `agent-browser` 0.42.0 and Chrome 159, every site a
stand-in. The second trial ran the runner in real system mode on a shared machine, where times moved up to double
between runs and yes-or-no results did not.

- **The pace.** The path costs 5 ms a command and a read by selector 5 to 7 ms. A fill of 20 characters takes 2 s
  and a click 0.6 s as the runner sends them, so fifty commands took 22 s. Sent plainly the same verbs take 6 to 17
  ms. Batches changed nothing.
- **A browser's start.** About 1 s for a fresh profile or a kept one through the runner, and 0.2 to 0.4 s for
  Chrome itself.
- **An app's OS user.** 1.1 to 1.2 s on the first request for a new one and 35 MB idle. Its profiles were closed to
  every other OS user. Two Chromes on the user's one fixed port had their commands land in one page, and on two
  ports ran side by side. Removed by hand, a user left five things behind and failed until the runner restarted.
- **A certificate.** Presented 579 ms after its folder was made, and 396 ms from nothing to the first read against
  335 ms without one. Two Visits of one app, each with its own, never presented the other's in 34 requests. The
  folder sat in memory, so the key was on no disk, and removing it left nothing. The rule held to one address and
  one profile on Chrome 156 to 162. A name pattern covered names at every depth, and a pattern with no port every
  port. A running Chrome saw neither a new certificate nor a removed one until it restarted.
- **A stall.** A page asking for a certificate from an address outside the rule never loaded. Given 90 s, the
  command failed by itself after 30 s. Through the runner as it stands it failed at the runner's own limit for a
  command, 20 s. Neither error named the address or a certificate. Left alone, each next command failed at its own
  20 s. The trial then stopped a navigation after 10 s: the stop took 5 ms, and the next command answered in 8 ms.
- **Downloads.** Chrome's events gave the name, the size and the end for a link, a form, a file a script makes and a new
  tab, and nothing for a PDF the page shows until one profile setting. Today's route held the whole file in three
  processes and refused over 50 MiB only after moving it. As a stream 100 MB took 1.2 s with the sender near 50 MB, and
  later 256 MiB went into the app's files in 1.6 to 2.6 s with the sender at 12 MB. Of a download of 400 MiB with its
  size told, 2 to 10 MiB had been sent when it was stopped. With none told, 268 to 400 MiB reached the computer. Over
  plain HTTP Chrome held four of five downloads back and never finished them.
- **Files, as they were built,** of 256 MiB from a stand-in site to an app's files in a folder, and back into a page's
  field, with the server, the runner and the app's worker each a process of its own on one computer. A download took 2.8
  to 3.8 s to reach the computer and 2.1 to 8.8 s more to reach the app's files; an upload 5.4 to 11.6 s. The runner by
  itself grew by 72 MB at the most. Chrome grew by nothing for a download and by about 300 MB for an upload, whose copy it
  holds. In system mode root grew by at most 109 MB and the app's worker reached 161 MB in
  all. The server, with its garbage collected, didn't grow as the 32 parts came; left alone it grew by about 400 MB for a
  file of 128 MiB as for one of 256 (ADR 0415 says why). Of 400 MiB with its size told, 1 to 5 MiB had been sent when it
  was stopped, and with none told 260 to 315 MiB.
- **Plain HTTP.** A check of the address alone stopped three of nine roads to a plain page. The check with the
  guard inside Chrome stopped all nine.
- **A list.** 7.7 ms for 500 rows and 70 ms for 5,000. A list of 1,000 rows, the limit, is 76 KB.
- **The gate.** It refused every other verb in under 0.1 ms. Masking found the exact text only.
- **The disk.** A new profile downloaded 46 MB of on-device models, which one switch stops. Without them a profile
  was 2.7, 3.7 and 9.2 MB after 1, 10 and 100 Visits. One Visit that read a 50 MB file left 50 MB of page cache.
- **Two at once.** Two apps' Visits and an agent's browser, as three OS users, read nothing of each other. Each
  Chrome took about 250 MB, 636 MB for the three.
- **Watching.** With the runner's clock moved forward, a watched browser was still open 8 hours after its last
  command.

Not yet measured: a real portal and its bot checks; computers on macOS, Windows and Linux on ARM; a file over a slow
link, or into a bucket; a hand-off taken on a real portal, or on a computer far from the server; a person watching through
the real app, and the close of a watched browser at its limit in real time; whether a value that the page itself shows can be read
back out of a picture or a PDF. Tried only when the runner's part is built: `visit_expired`, the clean-up after a starter
that died, `fillSecret` by selector and the removal of an OS user in full. Chosen and not yet measured: half of a
computer's browsers for one app, a Visit's 15 minutes and 1,000 commands, the 5 minutes of a file each way, the idle limits of 10 and 2 minutes, the 5
minutes waiting for a browser, the 500 profiles and 5 GiB, the hour before the owner is told of an offline computer, and
the 256 KB of one list. The 30 seconds of a navigation is the time after which the stalled command failed by itself. As
a limit it was not tried: the trial stopped its navigations after 10 s, and no real portal has met either.

## Tried as an app that collects documents was built on it

`docs/examples/regulatory-process` is an app written only with what the Building guide teaches. Each month it signs in as
each client at three stand-in portals, downloads a document at each, packs them and leaves an email as a draft in a
person's own mailbox. `packages/engine/test/regulatory-process{,-office,-month,-built}.test.ts` play it on a clock they
move, with a stand-in for the computer's browsers, and `apps/server/test/runner/regulatory-process.test.ts` in a real
Chrome.

On the real App sandbox and a real PostgreSQL (`scripts/app-sandbox-test.sh month 2g`), a month of 300 clients took 34
minutes, with its portals' failures, the app's process ended in the middle of its work, the computer off for a night and
another Version made live: 750 documents came, and 150 were left to a person with the reason. It needed no change to the
platform.

What it had to arrange for itself, each still to be decided on:

- **A page that waits holds a browser.** Of the four an app may have open, four captchas would stop all the others. The app
  lets one page at a time wait for a person and one for the agent, and opens a certificate's page only once somebody is at
  work, since that page waits 10 minutes.
- **`atOnce` counts an execution that sleeps.** So each go at a portal is an execution of its own, and the one that waits
  between two of them has no limit.
- **`failure` gives an agent every kind of failure.** A portal that is down needs no agent. The app tells a page that
  changed from one that is slow by seeing it twice, and lends the page itself.
- **A file that the site sends to a page a person has goes nowhere.** Whoever solves a captcha hands the page back, and the
  app downloads.
- **A stream that the app's code makes is pulled outside its call** by the real runtime, so a file opened there was refused
  (`no_call`, which its Step shows as a bare `failed`). The fake lets it through: only the month on the real App sandbox
  showed it.
- **The agent answers with the number of a link**, never with an address or a selector, so what it says leads nowhere but to
  a link that is on the page.

## Alternatives turned down

- **Playwright's API, or the screen layer's plans.** An API of the platform's own lets the server translate each
  call, so the runner's protocol moves without breaking apps. The screen layer's targets are judged by a model, and
  a Visit has none.
- **JavaScript of the app's in the page.** Reading only by selector is what keeps a typed secret out of the code's
  reach.
- **The server alone keeping an app to its verbs.** The runner takes JavaScript, expression waits and whole-page
  reads from any caller, so the list is enforced where the browser is.
- **"No whole-page reads" as a promise.** A list over the page's pieces is a whole-page read under another name.
  The promise kept is the one the measurement could hold.
- **Chrome's machine-wide policy for the certificate.** Only root writes it, and it counts for every user's Chrome
  on the computer. The rule in the profile's settings file holds to one profile and one address.
- **The OS user's one certificate store.** Every Chrome of that user reads it. A store in a folder for the Visit is
  read by that Visit's Chrome alone and leaves nothing when the folder goes.
- **A certificate on a personal computer.** Any program of the person's OS user could read the store.
- **Name patterns in the certificate rule.** A pattern covers names at every depth, and one with no port every
  port.
- **An OS user per profile.** An app keeps up to 500 profiles, and each OS user takes about a second to make and 35
  MB while idle.
- **Keeping a watched certificate Visit open.** The runner never closes a browser someone watches, so the key would
  stay on the computer for as long as anyone looked.
- **A new Chrome starting by itself after a close.** That is what the runner does today, and nothing tells the
  script that the old browser, and the page it was on, ended.
- **A check of the address alone against plain HTTP.** A redirect, a page's own refresh, a script, a clicked link
  and a new window still reached a plain page. Chrome's HTTPS-only setting moves the page to `https://` and does
  not refuse.
- **A list read one verb a row, or as markup parsed on the server.** Twenty rows took 41 commands, and 500 rows
  4.5 s.
- **Today's route for a file from a computer.** It ends as a Drive file of an agent in a channel, stops at 50 MiB,
  and holds the whole file in memory.
- **A profile folder named by the app's key.** Other OS users on the computer read the path in the process list,
  and the key is the app's own data.

## Not in the first version

- A browser the operator runs beside the server, reached over CDP.
- More than one computer for an app, or a pool of them.
- A way for app code to send input plainly.
- JavaScript of the app's in the page.
- "Any site" for a browser.
- Name patterns in a certificate's rule.
- A certificate on a computer that is not in system mode, and so on macOS and Windows.
- On the phone, a Visit's live picture inside the page, and the computer's "apps" switch, which stays on the web at
  first.

## Not decided here

- How code asks for a fresh profile, the name of an app's OS user and its place in the uid range. The names are ADR
  0403's and ADR 0057's to fix.
- The words of the hand-off card. They are written with the screens, under the rules of
  ADR 0416.
