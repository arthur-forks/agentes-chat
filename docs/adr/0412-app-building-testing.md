# 0412. Building and testing an app: one set of tools on every brain, and Test runs that never touch live data

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (who builds, the three tiers, a Version held back), ADR 0015 (the Tool Gateway), ADR 0032
  (brains, and the bridge a computer brain reaches the server's tools through), ADR 0199 (a live file's
  conversation), ADR 0208 (comments on a page), ADR 0040 (the agent's browser), ADR 0060 (native mode)
- Code: `create_app`, `read_app`, `change_app`, `import_app`, `publish_app` and `share_app` are one tool source, `createAppToolSource` in
  `packages/engine/src/workspace-apps/tools.ts`, behind the Tool Gateway, which a computer brain reaches through the
  runner's bridge (`bridgeToolsFor` in `packages/engine/src/run-tools.ts`). They work for an app's owner, and reading and changing also for whoever holds its edit level, and no
  routine or unattended run may write with them (kind `app` in `tools/run-policy.ts`). How each app's last try in a run
  ended is on its reply, `meta.workspaceApps` (`workspace-apps/card.ts`), drawn as a card in the words of
  `packages/client/src/lib/workspace-app-cards.ts` (web `components/WorkspaceAppCards.tsx`, phone
  `features/chat/WorkspaceAppCards.tsx`). Where the reply is read outside our apps (`cardsUnseen` in
  `surfaces/turn.ts`) the tools tell the agent to say in words how it ended; and give it the link to the
  Version's page (§8). The card of an app that is live and has a page opens it, and one whose app uses accounts nobody had connected as
  it was built names each with how it stands now, says where the workspace has no Sign-in client for it yet, and connects it there (§8, ADR 0408 §6 and §7). A page that crashes is read by its builder in
  `read_app`, whose answer about an app ends with its page's five newest errors (§7, ADR 0410). An App migration that fails
  answers `workspace_app.data_unchanged`, and one that failed for a reason that passes `workspace_app.data_later`, with
  the Version kept and not live (§4). "Build only" is `build_only` of `change_app`: it asks nobody for the outside hosts the
  Version adds either, which `publish_app` does. `import_app` takes a file a person sent in the conversation, by its id, and
  ends as a build does, with the same card.
  Test runs are `packages/engine/src/workspace-apps/tests/`: `tools.ts` has `test_app` and `query_app_test_data`,
  `state.ts` a test's making and its sweep, `runs.ts` what drives each kind of code, `records.ts` what is written down and given to
  nobody (table `workspace_app_test_records`), `reach.ts` the refusal that names what needs approval, `look.ts` and `data.ts`
  what the builder reads, and `end.ts` how one ends. A test is a row of `workspace_apps` that names its app (`test_of`), by
  which all that its code keeps is apart, and a call carries which of the two it is of from its start (`AppRef.test`,
  `testedAs` in `versions.ts`). What stands for its app's Reach is `appItself` (`database/records.ts`),
  and `isOfAppSql` there counts what an app and its tests have in flight as one. Tests:
  `packages/engine/test/workspace-app-test-{runs,rules,hostile}.test.ts` (their app: `tested-app.ts`), on a real PostgreSQL
  `packages/engine/test/app-database/version-tests.test.ts`. A Version's page opened as a test (§9) is
  `tests/page.ts` (`openTestPage`), whose opening is a Test run, `tests/pairing.ts`, what its host says of pairing, and
  `tests/ran.ts`, what a Test run's page shows (§10), a test's Listener read as one. What the host plays is
  `packages/client/src/lib/workspace-app-test.ts` (`useTestPlay`), and the words of a run `lib/workspace-app-test-runs.ts`; routes `apps/server/src/routes/app/workspace-app-tests.ts`; web
  `components/workspace-app/tests/*`, phone `features/workspace-apps/{AppTestScreen,TestSwitches,AppTestRuns}.tsx`. An account the
  app holds itself signs in to a test of its own (§6, `accounts/held.ts`), a person's own once they lend the app one. Tests:
  `packages/engine/test/workspace-app-test-{page,pairing}.test.ts`, `apps/{server,web,mobile}/test/**/workspace-app-test*.test.ts*`.
  The two that are a computer brain's alone are `packages/engine/src/workspace-apps/folder-tools.ts`, listed where
  `ctx.bridge` says that the call came from a computer. `folder.ts` beside it lays a Version down and reads the folder back,
  `packages/adapters/src/app-sandbox/editor.ts` is what stands beside the source, with the compiler settings the build has
  (`build/compiler.ts`), and the runner keeps the folder (`apps/server/runner/app-folder.ts`, `app.folder` on protocol 129,
  `packages/adapters/src/app-folder.ts`). It is `workspace-apps/<handle>-<8 of the app's id>/` of the agent's own folder there,
  with the source in `source/`; what was fetched is in `reference/app.json`, by which an edit is told from a file as it was. Every
  write names the file it takes the place of, so nobody's edit is ever written over: a folder that can't be submitted any more
  gets another name (`set_aside`). Both tools end as `change_app` does. Tests: `apps/server/test/runner/app-folder*.test.ts`.
  A failure names the file and the line of the app's own source (§7): a build keeps its map from what runs to the
  source (`packages/adapters/src/app-sandbox/build/`), which is stored with the Version and served to nobody, and
  `packages/engine/src/workspace-apps/in-source.ts` puts the places right wherever one is read. A plain call's record
  is `call-records.ts` beside it (table `workspace_app_calls`), and `read_app_activity` is `activity/tool.ts`,
  over the reads a person's Activity tab has. The agent's own look (§11) is `looks/`: `state.ts` the one-time address,
  the key it is changed for and what a look's page may ask (table `workspace_app_looks`), `tool.ts` the tool,
  `visit.ts` the page of a test's Visit. The page it opens is `apps/web/src/app-look/main.ts`, which asks by
  `apps/server/src/routes/app-look.ts` alone, and the agent's computer shows it in a Chrome of its own
  (`apps/server/runner/browser-look.ts`, `browser.look` on protocol 130, `packages/adapters/src/page-look.ts`). Tests:
  `packages/engine/test/workspace-app-{in-source,read-activity,look}.test.ts`, `apps/server/test/app-look.test.ts`,
  `apps/server/test/runner/browser-look.test.ts`, and the whole way in a real Chrome, with the page that looks for a
  way out, `bun run check:app-look`.
  The App conversation (§12) is `packages/engine/src/workspace-apps/conversation/`: `place.ts` its channel, of the kind `app`,
  with one root that is never shown, and which agents are in it; `ref.ts` what a message is about (`meta.appRef`) and how an
  agent reads it; `brief.ts` what an agent there is told; `index.ts` what stands beside the app; `fix.ts` "Ask the builder to
  fix it" (§13), on a page that failed and on a Halted execution (`meta.appFix`). Who reads it is `appConversationReaderSql` in
  `task-access.ts`. Routes `apps/server/src/routes/app/workspace-app-conversation.ts`. What a page says of its elements is a
  script of the kit apart from its core, `packages/app-kit-runtime/src/frame/{marks,marking}.ts` (`kit.marks`), given only to
  whoever may have the app changed. Client `lib/workspace-app-conversation.ts`, `api/workspace-app-conversation.ts`; web
  `components/workspace-app/conversation/*`, phone `features/workspace-apps/talk/*`. Tests:
  `packages/engine/test/workspace-app-conversation.test.ts`, `packages/app-kit-runtime/test/marks.test.ts`,
  `apps/{server,web,mobile}/test/**/workspace-app-conversation.test.ts*`, and in a real Chrome `bun run check:app-page`.
  A rebuild that failed (§13, ADR 0403 §10) asks through the same `fix.ts`, from the notice in the inbox on the web and over the app's
  Versions on both. Its message says that it came from the rebuild, which stands for the tag. There is one major of the App kit, so no topic
  of one is written yet (`bun run check:app-kit` asks for it as the second comes).
  Not built yet: of the report (§3), the approval card's words and the retired names.

## Context

ADR 0401 says who builds a Workspace app: an agent that holds `apps:build`, for a person who owns the app or holds its
edit level. ADR 0403 says what a build is: file edits submitted against a base Version, built by the server, and kept
as a new Version or not kept at all. Neither says what the agent has in its hands while it works.

Three things make that a decision of its own.

- **Brains differ.** A model brain has only the server's tools. A computer brain (Claude Code, Codex and the others
  of ADR 0032) can also edit files on its computer. Both reach the server's tools through one Tool Gateway, the
  computer brain through the runner's bridge, which lists and calls the same sources.
- **A try is not harmless.** An app's code holds real accounts, posts in channels, notifies people and keeps data
  people rely on. An agent that tries a change must not write to that data or reach those people. It must still be
  able to run every kind of code an app has: a tool, a schedule's handler, an App webhook's, a Listener, a Durable
  function, a Visit and a page.
- **The person who asked does not read code.** They need to see the app before it is live, say what is wrong where
  they see it, and find the builder again a month later.

The product already has the shapes this needs. `edit_html` replaces a text found exactly once, `update_wiki_page`
refuses a stale `base_version`, and a skill's file is read 40,000 characters at a time. A live file has a
conversation of its own (ADR 0199), and a person marks an element of an agent's page and comments on it (ADR 0208).
Two things it does not have. No tool takes a picture of an agent's own page without the agent's browser on a
connected computer. And nothing sweeps a run's steps or a tool call's record after a time.

## Decision

### 1. One set of building tools, the same on every brain

- **One tool source behind the Tool Gateway** (ADR 0015). It is listed only to an agent that holds `apps:build` (ADR
  0401), and it is the same on a model brain and on a computer brain.
- **The server always does the build** (ADR 0403). A build on the agent's own computer is promised to nobody.
- **A computer brain gets two more tools**, `fetch_app` and `submit_app`, so it can edit an app's source as files in
  a folder. What it submits goes through the same build.
- **What the agent is taught** is the Building guide (ADR 0409). The guide does not restate the contracts. It tells
  the agent to read the types of the Authoring package and of the App kit, and `read_app` is how those types reach
  it on every brain.
- **Whose apps.** The builder reads the source and calls the tools of any Version, live or not, with no grant, only
  in a run where the person behind it owns the app or holds its edit level (ADR 0401). People who hold the edit level
  read the source too.
- While a workspace is on hold nothing is built and no Version goes live, and an agent on hold cannot build (ADR
  0414).

### 2. The tools

| Tool | What it does |
| --- | --- |
| `create_app` | Makes an empty Draft. |
| `read_app` | Reads a Version's summary, its file list or one file, and the types code is written against. |
| `change_app` | Submits file operations against a base Version, and says live or held back. |
| `share_app` | Prepares the request that opens the app to others or offers its tools to agents, for the owner. A person approves it (ADR 0401). |
| `import_app` | Builds an app from an App package, on a person's ask (ADR 0403). |
| `publish_app` | Makes a Version live, or posts the card on which a person does (§4). |
| `test_app` | Starts a Test run on a named Version (§5). |
| `query_app_test_data` | Reads a Test database's tables, columns and row counts, and runs SQL on it. |
| `read_app_activity` | Reads records and logs, of Test runs and of the live app (§7). |
| `look_at_app` | Returns a picture and the screen text of a page, or of a test Visit's page (§11). |
| `fetch_app`, `submit_app` | A computer brain's alone: a Version's source as a folder on the computer, and back. |

- **`read_app` reads the types too.** The types of the Authoring package (`@agenteschat/app`) and of the App kit
  are a tree that the same tool reads and that is only read. It returns 40,000 characters a read, as a skill's file
  is read today.
- **`change_app` takes four file operations:** write a whole file, replace a text found exactly once, delete, and
  rename.
- **One submit is one build.** `change_app` and `submit_app` answer with a new Version, or with nothing kept and the
  errors. A stale base Version is refused (ADR 0403).
- **`fetch_app` writes a Version's source into a folder on the computer**, with the types, the file the last build wrote
  for this app's own names (ADR 0403) and the Building guide beside it. Without that file an editor shows errors that
  are none. `submit_app` submits that folder.
- **`test_app` drives every kind of code an app has**, each by the name code is written against (ADR 0403):
  - call a tool by its path, such as `statements.list`
  - fire a schedule's handler now, with a `firing` of `{ slot, missed }`
  - send a made-up call to an App webhook's handler: a method, a path, headers and a body, with a valid, an invalid
    or a missing signature, and never through the public address
  - send a made-up message to the message handler (`on.message`)
  - start, stop and restart a Listener
  - wake a sleeping Durable execution, and answer a wait with a made-up event, named as `step.waitFor` names it
  - retry or cancel a test's Durable execution
- **`query_app_test_data` runs what the allowed SQL permits and never a change of shape** (ADR 0404). It alone may
  run `EXPLAIN`, without `ANALYZE`: an app's code never can. Its answer holds at most 200 rows and 50,000 characters,
  a starting value (ADR 0413).
- There is no SQL for the builder on the live App database in the first version. It reads live data through the
  app's own tools and the logs.

### 3. What a build answers

- **When it fails**, the errors as the compiler, the installer or the App sandbox wrote them, and nothing is kept. A
  compiler's error comes in its long form, with the line of source under it, which named what was wrong and what was
  expected in 37 of 38 mistakes tried. Its first line reads `index.ts(5,127): error TS2551: Property 'limt' does not
  exist on type '{ limit: number; }'. Did you mean 'limit'?`. A limit met while building fails the build and names the
  limit (ADR 0413). A build that found no memory for 5 minutes says that the server has no memory free for builds, that
  nothing is wrong with the app, and that it can be submitted again later. The person reads the same on the card.
- **When it succeeds**, a short report:
  - the Version's number and its tier: live at once, the owner's click, or what `manage_apps` must approve, in the
    approval card's words (ADR 0401)
  - what it declares: tools, Needs, schedules and App webhooks
  - its sizes against the limits, the page's script against its own Guard included (ADR 0410)
  - each package an alias replaced (ADR 0402)
  - the opt-in pieces of the App kit it pulled in
  - every use of a name the Authoring package or the App kit has marked as retired, with what replaces it
- The build refuses a page that imports `react-dom` (ADR 0410).
- **The build keeps a source map with the Version.** It is never served to a page. Later errors name lines of the
  source and not of the bundle.
- **A library that does not load** is learnt from the build's own line, when the build runs the bundle once. The
  next way to try a library is a Test run with realistic input, long strings included (ADR 0402).

### 4. A Version held back, and who makes it live

- Submitting a change says whether the new Version goes live. The default follows the three tiers of ADR 0401, so a
  Draft's Version still goes live at once.
- The builder may ask for "build only", in a Draft too, and test the Version first.
- **The agent makes a held-back Version live only where its tier is live at once**: a Draft, with nothing widened.
  Anywhere else `publish_app` posts the card and a person decides.
- An App migration that fails as a Version goes live comes back to the agent naming the file and the database's
  error. Nothing of it is applied (ADR 0404).

### 5. A Test run

- A **Test run** is a run of one named Version's code that a builder starts by hand to try it: a tool, a handler, a
  Listener or a page. Nothing starts one by itself.
- **On the live Version it is simply using the app**, on the App database.
- **On any other Version it works on that Version's Test database.** The Test database is built empty, by running
  that Version's App migrations from the start. It is a schema, a role and a function of its own, made exactly as an
  app's are, so PostgreSQL itself keeps a test's statement off the live tables (ADR 0404).
- **A test has a file store of its own** beside its Test database. It never reads or writes the app's live App files
  (ADR 0415).
- **Opening the page of a Version that is not live is a Test run too.** There is no separate preview.
- **How long a test's data lasts.** A Test database is dropped when its Version goes live, or after 7 days unused.
  An app keeps at most 3, and the oldest is dropped first. One holds at most 1 GiB. Its file store, its Visit
  profiles and its pairing go with it, and its Durable executions are cancelled (§6). The 7 days, the 3 and the 1 GiB
  are starting values (ADR 0413).
- **A Test run spends the app's and the workspace's ordinary meters.** It has no allowance of its own. One app starts
  at most 120 Test runs an hour, a starting value (ADR 0413).
- A Paused app answers only people's reads (ADR 0401). A person's try of a read tool on it works, and everything else
  is refused with the reason.

### 6. What a Test run of a Version that is not live does

- **Reach.** It acts inside the Reach the app already has approved, and no further. Calls to approved outside hosts
  with the approved App accounts really happen. Reads of the workspace work in approved places only. Anything the
  Version declares that is not yet approved is refused with an error that names what needs approval. A page is
  answered `needs_approval` with what (ADR 0410).
- **People.** Posts to channels and notifications are recorded with their content in the test's record, and are not
  delivered. An Assignment to an agent, where approved, is really made, with its brief marked as a test.
  - A page that `handTo` leaves to a person (ADR 0411 §10) is recorded the same way, with whom it would have asked, and
    nobody can come to it. The wait ends at once as one whose time ran out, so its browser closes (ADR 0411 §6).
  - A page lent to an agent, by `assign` or by a Step that failed, really goes to it, and only ever the test's own.
  - Nobody watches a test's browser. Its builder looks at it (below).
- **Data.** The builder has SQL on a Test database only (§2), which is also how it fills one to test with. Testing
  on a copy of live data is not in the first version.
- **Durable executions** really run, on the test's Version and its Test database. They are listed apart from the
  live app's. They are never in the live counts, and one that is Halted puts no notice in anyone's inbox. They are
  cancelled when their Test database is dropped.
- **A Listener never starts by itself.** Started by hand it runs for 15 minutes and is then stopped, and another
  start gives another 15. It runs on the Test database, under a lease apart from the live one, and dials only
  approved hosts (ADR 0407). The 15 minutes are a starting value (ADR 0413).
  - The builder starts, stops and restarts its own. Anyone who may open the test may also start it, from the host's
    strip on the page (§9).
  - The builder sees its state, its endings with the reason, its log lines and its open connections, each with the
    outside host, since when, and the bytes.
  - The live Listener stays with the app's owner and whoever holds `manage_apps`.
- **An account the app holds itself** (a paired device, ADR 0408). A test has no pairing. A person pairs on the page
  opened as a test. That pairing lives in the Test database and ends with it, and the live pairing is never copied.
  For an inbox on a WhatsApp number, this is a second linked device while the test lasts.
- **An account with no Sign-in client yet.** A Test run that reaches one cannot go on. Only someone who holds
  `manage_apps` can paste the client (ADR 0408), and the card in the chat can say that the test waits on a person
  (§8).
- **A Visit** runs on the computer bound to the app, and is refused, naming that, when none is bound.
  - It uses browser profiles of its own, apart from the live ones, dropped with the Test database.
  - It may type an approved App account's password or present its certificate, under a Visit's own rules (ADR 0411).
  - The builder sees each command as verb, selector and duration.
  - In a Test run only, the builder may ask for the page as it stands: a picture and the screen text. They come back
    in the tool's answer as outside text and are kept in no log.

### 7. What the builder reads back

- **`read_app_activity` gives the same record a person sees** of a Durable execution, a call, a firing, an App
  webhook's call and a Listener (ADR 0405, ADR 0406, ADR 0407). It covers the builder's Test runs and the live app
  in full, for a run where the person behind it owns the app or holds its edit level, though a person with the edit
  level does not open that view themselves (ADR 0405).
- A plain tool call or page call leaves a record with its log lines too.
- A refused SQL statement names what was refused (ADR 0404). A refused call answers with its code from the closed
  list (ADR 0410, ADR 0413).
- **A page that crashes is readable on any brain.** The App kit reports a page's uncaught errors to the host, which
  keeps them with the app's log (ADR 0410).
- **The ordinary repair.** A Step fails and its Durable execution is Halted. The agent fixes the app, the new Version
  goes live, and the Halted executions are retried on it (ADR 0405).
- **How long it is kept.** A Test run's records are kept 7 days. A plain call's record keeps its detail 30 days, as a
  Durable execution's does. Both are starting values (ADR 0413).

### 8. The card in the chat

- The agent's reply after a build carries a card for the app. It shows the app's name, the Version built, a chip for
  where the Version stands, one sentence of why, and its buttons. It opens the app or the test.
- **The chip says one of four things:** live, ready for your click, waiting for approval, or held back for testing.
- A build that failed makes no Version and has its card too. So does a test that waits on a person, such as the
  Sign-in client of §6. A refusal the card shows carries its code from the closed list.
- The card for approving Reach (ADR 0401) and the card for connecting an App account (ADR 0408) stay in the
  conversation where the app was built.
- **Asked from outside our apps**, through a Connected AI app or an outside chat, the reply links to the Version's page,
  since no card is drawn there.
- The words on the card are the product's (ADR 0416). What the agent writes around it is the agent's own.

### 9. A Version's page opened as a test

The host is the product around the frame (ADR 0410). The page is told nothing of being a test.

- **Who opens it.** The owner and the people who hold the edit level, from the "Version N is ready" strip or from
  the Version's page. It opens in the same sealed frame as a live page, on the Test database.
- **The test line.** The host draws a line that says this is a test, on test data. Before anything runs it says that
  calls to outside services in a Test run are real. It links whoever is testing to the runs of that test.
- **The switches** are the host's, in a panel beside the page, and in a sheet at 390 wide:
  - who is looking
  - 1280 or 390 wide
  - light or dark
  - the language, which changes the App kit's words and dates and leaves the app's own text as written (ADR 0416)
  - the states a page cannot reach alone: Paused, not lent, slow and failing reads, and a failing write (ADR 0410)
- **Pairing inside a test.** On the pairing page the host draws a strip of its own. It says the number is for this
  test only, shows the Listener's remaining minutes, and has "End it now". When the Listener has stopped, the strip
  offers "Start it for 15 minutes" to anyone who may open the test.
- **A page that crashes before it draws anything.** Only the host can speak, so it shows the error's first lines and
  offers to ask the builder.
- **A Test database dropped while its page is open.** The host's line and its chip change too, not only a cover over
  the page.
- **A person with the edit level and no `manage_apps`** can test, comment and ask. They get no "Make it live" and no
  "Manage".

- **On the phone** a Version opens as a test in the app's own screen, with the test line, and with the switches in a
  sheet. Marking an element stays on the web in the first version.

### 10. Test runs in the app's Activity

- The Activity tab of the app's manage page (ADR 0401) has a switch between the live app and its Test runs. The two
  lists and their counts never mix.
- One Test run's page shows first what was recorded and not delivered, each post and notification drawn as it would
  have looked. Then it shows what really happened, outside calls included.
- The full list of Test runs stays on that tab, which the owner and whoever holds `manage_apps` open. A person who
  is testing reaches the runs of their own test from the test line (§9).

### 11. The agent's own look

- `look_at_app` needs the agent's browser on a connected computer (ADR 0040). It opens the page there on a one-time
  address and returns a picture and the screen text.
- **It sees the page as the person behind the run does.** On the live Version every call that changes something is
  refused, because a look must not change real data. On a Version that is not live it works on the Test database, so
  such a call runs.
- **Without a computer there is no picture.** The agent relies on the build's checks, the page's reported errors
  and the person's eyes.
- One app's pictures are held to 30 an hour, a starting value (ADR 0413).
- **Nothing of the person goes to that computer.** The address names nobody and is good for one opening. It stands
  after the `#`, which no browser sends, so no log on the way has it. The page it opens gets a key in its place, which
  it keeps in its memory, and by which it asks for what that page may ask for and nothing else. The key ends with the
  look, and at the latest 2 minutes after the address was made. The server reads no session there.
- **The refusal is the server's,** judged by the Version that each call would run and not by the one that was opened, so
  a Version that goes live in between changes nothing. The answer names what the page tried by itself.
- **It opens in a browser of its own,** never the agent's: a Chrome with no window and an empty profile, which reaches this
  server and nothing else, opens no port, and is gone with its profile once the picture is taken. The agent's desktop
  may be watched by others, and what the page shows is one person's.
- **It is shown the page and not what stands around it.** The answer says in words what the person has there and the
  picture hasn't: that the app is Paused, or that a card asks them to lend something first.
- What the page shows comes back as outside text. The values of the app's accounts are taken out of the text and of the
  errors. A picture can't be cleaned of a value that the app itself puts on its page.
- What a look's page broke on goes to the agent that looked, and not among the errors people met.
- A look reads as the person does, so what it reads through a view they lent (ADR 0409 §7) is on their list of what was
  read in their name, and counts within their limits.

### 12. The App conversation, "Ask for a change" and marks

- **Each app has an App conversation**, as a live file has a conversation (ADR 0199). Its owner and the people who
  hold its edit level read it, and the builder is admitted.
- **The builder is the agent that last built the app.** Another agent that holds `apps:build` joins by being
  mentioned there.
- **It opens beside the app**, from a count button in the app's header, and not as a page of its own. It shows who
  reads it, the builder's answers with their cards, and an agent that joined by a mention.
- **It works as a live file's conversation does** (ADR 0199). A mention notifies, what is unread shows on the button in
  the app's header, and it never stands in the list of conversations.
- **"Ask for a change"** is on the app's page for the owner and the people who hold the edit level. It opens the App
  conversation beside the app, with the route and the Version as tokens on the field, and what is sent posts there
  with both attached. At 390 wide it is a sheet.
- **A mark on an element.** Those people can mark an element of the page and comment on it, as on an agent's page
  today (ADR 0208).
  - The host draws a pin at each place the page reports, and a bar under the frame.
  - A resolved pin is faded and carries its "Resolved by" line.
  - The page also reports when a marked element is out of sight. The host then hides that pin, and the comment stays
    in the list.
  - Many comments on one element stack on one pin as "n +k".
  - The messages are the App kit's own: `mark` from the host, `rects` and `marked` from the page (ADR 0410).
- **It is a channel of a kind of its own,** `app`, and not a live file's. An app is no file: nothing of a file's sharing
  holds for it, and what reads a file by its conversation would find none. Its owner and the edit level read it, and
  nobody else: neither an administrator, who reads every other channel, nor whoever holds `manage_apps` alone. Losing the
  level ends the reading at once, of what the inbox and a push still waiting would tell of it too. An app that
  agentes.chat holds closes it. An archived app keeps it to be read, and takes no message in it.
- **What a mark says is the page's.** The element's place and words are what an agent's code put there. They are cut
  short, shown as text and told to the builder as outside text. A page says them only while a person marks, and puts
  no comment, opens no conversation and sends nothing by itself.
- **Each mark has a number,** its pin's. A comment whose element moved in a later Version stays in the list, and its pin goes
  where the page finds the same place.
- **On the phone** the conversation is the phone's own conversation screen over the app. Its button in the app's bar opens
  it with the page and the Version quoted over the field.
- **Where work stays.** Work started in another chat stays in that chat, and approval cards stay where the app was
  built.

### 13. A rebuild that fails on a new App kit

When a new major of the App kit appears, the platform rebuilds each app's live Version against it (ADR 0410).

- The owner's notice of a rebuild that failed carries "Ask the builder to fix it". It posts in the App conversation,
  with the compiler's errors against the new kit's types.
- The message is posted as the person who pressed the button, and is tagged "From the rebuild notice".
- **The press is that person's request**, so they are behind the run and the agent may change the app. **The words are
  not theirs.** The product and the compiler wrote them, so no agent learns from them as a person's own (ADR 0250), and
  the errors reach the agent as outside text. The offer to ask the builder about a page that crashed (§9) is the same.
- The Building guide gets one topic file for each kit major. It says what was renamed or removed and what replaces
  it.
- The fix is an ordinary submit. The live Version keeps running on the old kit until then.

### 14. Native mode

In the first version there are no Workspace apps in native mode (ADR 0060, ADR 0401). A build and a Test run both
need the App sandbox, which is not there. So the building tools are listed to no agent, and there is no Test run
and no Test database.

## Consequences

- An agent with no computer can build a whole app, since every tool it needs is the server's. What it cannot do is
  look at a page. A page can be wrong without failing the build: on a trial page, a menu whose trigger dropped the
  App kit's props never opened and gave no error.
- **A Test run can reach a real customer.** Calls to approved hosts with approved App accounts really happen, which
  is why the test line says so before anything runs, and why a test's record shows them apart from what was only
  recorded.
- A Version that asks for new Reach cannot be tried in full before a person approves the widening. The parts that
  need it answer that they need approval.
- With no SQL on live data, the builder finds a live fault through the app's own tools and the logs.
- A Test database starts empty for each Version, so the builder fills it again for each one it tests.
- For an app that holds a paired account, each test is a second linked device while it lasts.
- A test's Listener is gone after 15 minutes. A page that waits on it, such as a pairing page waiting for a code,
  stays empty until someone starts the Listener again.
- A person who holds the edit level, and neither owns the app nor holds `manage_apps`, does not open the manage page.
  The link on the test line is their only way to what their own test recorded.
- The switches add lines over the page. With all of them on, the host took about 240 px at 1280 wide and 440 px at
  390 before the page started. At 390 the width switch has no meaning and leaves.
- The language switch shows a page partly in another language, because an app's own text has one language (ADR
  0416).
- A pin sits on its element's corner. On a dense page it covers the row above, and forty comments on one pin still
  do.
- The 7 and 30 days need a sweep that the server does not have today for a run's steps or a tool call's record.
- Three Test databases per app take room: at 500 apps they took an empty database from 180 to 683 MB, and a dump
  failed on PostgreSQL's default settings (ADR 0404).

What was measured. A build took 0.24 s for a small app, 2.2 s with a heavy library and 3.4 s with the heaviest one
tried, and adding an npm package cost one more install of 0.2 to 3 s, so a build on every submit is affordable. A
page's build refused an import of `react-dom`, recorded an opt-in piece and weighed the App kit's core against its
budget. A Test database made as an app of its own was attacked, and no way tried reached a live row. A Visit ran from
a script with no model and no person, against a local site, in about 1 s a browser start. The card, the test page with
its switches, pairing in a test, "Ask for a change", marks, the App conversation and Test runs in Activity were drawn
on the product's kit at 1280 and 390 wide with worst-case data: a ninety-character name wrapped to three lines and cut
nothing, and the crash on load, the dropped Test database and forty comments gave the rules of §9 and §12. Not yet
measured: none of the tools exists, and no agent has built an app with them. The 15 minutes, the 7 days, the 3 Test
databases and their 1 GiB, the 120 Test runs and the 30 pictures an hour, the 200 rows and the 40,000 characters a
read are chosen values. `look_at_app` was tried since: a small app's page took about 2 s in a real Chrome, start and
end included, and a page that never stops answering 6 s. Whether agents mend their code faster with the compiler's
long form was not tried. The phone app's own screens for a test were not drawn: 390 was the web app at a phone's
width.

## Alternatives turned down

- **Different tools for a computer brain, or a build on its computer.** Every brain already reaches the server's
  tools through one Tool Gateway, and only the server's build makes a Version. The folder on a computer is a way to
  edit, and what it holds is submitted to the same build.
- **A preview apart from a Test run.** A page is tried in the same sealed frame and on the same App kit it will run
  on, so opening a Version that is not live is a Test run like any other.
- **Delivering a test's posts and notifications, or sending them to the owner alone.** They are recorded with their
  content and drawn as they would have looked, so the builder and the person see them and nobody else is reached.
- **A picture taken by the server, with no browser.** Nothing takes one today without the agent's browser on a
  connected computer, and the first version adds none.
- **A one-line card in the chat.** It says where a Version stands and not why.
- **The switches in a bar above the page, or behind one button.** At 390 wide a bar hides most of its switches off
  the side. Behind one button the frame is not inset, and then only the line says the switches are the host's and
  not the app's.
- **The pairing warning as a sentence in the test line.** The strip sits on the pairing page itself, with the
  Listener's minutes and the way to end the pairing.
- **"Ask for a change" as a small dialog, and the App conversation as a page of its own.** Both were drawn. Beside
  the app, the person keeps the page they are talking about in sight.
- **Test runs as a section at the foot of the Activity tab.** A switch keeps the two lists and their counts from
  mixing.
- **Only the builder starting a test's Listener.** A pairing page waits for a code that only a running Listener
  brings, and a test's Listener stops after its 15 minutes and never starts by itself.
- **Test runs shown only on the manage page.** Opening a test is a Test run, and a person with the edit level does
  not open that page, so they could not see what their own test recorded.

## Not in the first version

- SQL for the builder on the live App database.
- Testing on a copy of live data.
- Tests declared in an app's source that every build runs.
- A picture of a page for an agent with no browser on a connected computer.
- Marking an element on the phone.
- Handing an app's folder to a coding app a conversation delegates to (ADR 0320).

## Not decided here

- Whether a person starting or ending a test's Listener is an audit entry, as a live Listener's Stop, Start and
  Restart are (ADR 0414).
- The inputs of each building tool. Only the tools and what each does are fixed here.
- The words of the card, the test line, the switches and the strips. They are written with the screens, under the
  rules of ADR 0416.
