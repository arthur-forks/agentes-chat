# 0407. Listeners: an app's code that keeps running, one copy for a key, started again when it ends

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps: Reach, the states, `manage_apps`), ADR 0005 (PostgreSQL as the only required
  dependency, where the lease is kept), ADR 0053 (one gate for unattended work), ADR 0060 (native mode)
- Code: §1 to §7, §9 and §10 are written, but for what follows. What a copy is given and says as it runs is
  `packages/app/src/listeners.ts`, with the lines it logs meanwhile in `runtime.js` beside it. The server's part is
  `packages/engine/src/workspace-apps/listeners/`: `copies.ts` (the copies one server process runs: their leases, who
  starts, who is told to stop and who is cut off), `holds.ts` (the one check of a copy's generation, which everything it
  asks passes in `workspace-apps/ask.ts` and every write once more in its own transaction), `door.ts` and `mailbox.ts`
  (`start`, `stop` and `send`, also to a copy of another server), `ask.ts` (what the app's code asks), `settle.ts` (how a
  copy ended and what becomes of its key), `state.ts` (what a Version that goes live changes, with the order the locks are
  taken in), `decide.ts` (a person's Start, Stop and Restart), `halted.ts` (told as Halted executions are, ADR 0405),
  `read.ts` (its page), `log.ts` and `approved.ts` (the kind `listener` of `reach.ts`). The tables are in
  `packages/db/src/schema/workspace-app-listeners.ts`, the Guards in `packages/adapters/src/app-guards.ts`
  (`APP_LISTENER*`), the route is `apps/server/src/routes/app/workspace-app-listeners.ts`. The words are
  `packages/client/src/lib/workspace-app-listeners.ts`, the screens
  `apps/web/src/components/workspace-app/listeners/` and `AppListener.tsx` in
  `apps/mobile/src/features/workspace-apps/`, and the Building guide's topic is `packages/app/skills/listeners.md`.
  Tests: engine `workspace-app-listeners.test.ts`, on a real PostgreSQL `app-database/listeners.test.ts`
  (`scripts/app-database-test.sh`), adapters `app-listener-contract.ts` on the fake and on the App sandbox, and there
  `apps/server/test/app-sandbox/listeners.test.ts` (`scripts/app-sandbox-test.sh listeners 2g`, which runs the engine's
  with two App sandboxes too). A copy's
  sockets (§8) are ADR 0408 §9's, held to its generation as everything else it asks, and a key's page lists them with
  the ones that closed. An account held by the app and its `onChange` (§9) are ADR 0408 §8's, and a key remembers who
  started it, so that they are told when its copy says that the sign-in is dead. The operator's counts (§10) are in
  `packages/engine/src/operator-apps.ts` (ADR 0414 §9). A Test run's Listener (§4) is `startByHand` in
  `door.ts`, whose key says when it ends (`ends_at`), and what the building agent reads of it is
  `packages/engine/src/workspace-apps/tests/look.ts` (ADR 0412).

## Context

An app waits on an outside service in three ways. Asking on a timer is a schedule (ADR 0406). Long polling is a
Durable execution that loops over a Step (ADR 0405). The third is a socket held open for hours, and nothing else
gives an app that: every other call into its code has a time limit, its process is stopped when idle (ADR 0402), and
a connection opened in a tool, a Step or a handler is closed the moment that call is over (ADR 0408).

An inbox for a WhatsApp number shows the need. It has two ways in. Meta's Cloud API calls an App webhook (ADR 0406).
An unofficial WhatsApp library is a client instead: it holds a WebSocket open, reconnects, reads and writes its keys
on every message, allows one writer for a session, and is linked by a code a person scans with a phone. Today the
nearest thing is a Plugin (ADR 0280) that links a device on one agent's computer, whose messages are read only when
the agent looks and start no run.

Two facts shape the answer. The App database gives no lock that outlives one call and no transaction open between
calls (ADR 0404), so one writer for a session cannot come from the app's own data: the platform has to promise it. And
a process keeps no memory it can count on (ADR 0402), so whatever such code needs after a restart is rows in the App
database.

This ADR says how such code starts, what the platform promises about its copies, what happens when it ends or is
stopped, who is told, and how people see it.

## Decision

### 1. What a Listener is

- A **Listener** is a named function in an app's definition, beside its schedules and App webhooks, that the
  platform keeps running: `listeners: { whatsapp: listener(options, async (ctx, run) => { … }) }`. It is fixed when
  a Version is built and recorded in the Declaration (ADR 0403).
- It gets the same `ctx` as an App webhook's handler: the App database, App accounts, starting Durable executions
  with start keys, sending events, notifications. It hands on what it receives that way, as a webhook's handler does
  (ADR 0406). `ctx.caller.via` is `"listener"`.
- `run` holds:
  - `key`, the key this copy runs for (§3)
  - `reason`, why it started, a listed word: first start (`started`), after it ended (`ended`), after a kill (`killed`),
    a new Version (`new_version`), a new process (`new_process`), a resume (`resumed`)
  - `attempt`, which try this is: one more than the endings in a row before it
  - `signal`, which fires before the copy is stopped (§7)
  - `status(text)`, a short line of its own that people read (§10)
  - `stop(reason)`, to stop on purpose (§6)
  - `onMessage(handler)`, to take messages from the app's other code (§5)
- **It has no time limit.** It lives in the app's one process (ADR 0402), so that process's memory and CPU rules
  cover it and there is no separate limit. Those rules are set knowing that a process with a Listener never idles: it
  is not stopped for being idle, where any other idle process is stopped after 5 minutes (a starting value, ADR 0413).
- **The cap on unbroken computing applies to it**: 5 s, a starting value (ADR 0402). A Listener's call is always in
  flight and never finishes, so what saves an honest one is the small call the supervisor makes once a second: a
  Listener that pauses between its work answers it, however busy a burst keeps it, and a loop does not.
- **Its call is outside the app's 100 calls in flight** and their bytes (ADR 0402). The limit on running keys bounds it.
- **Memory is not promised.** What a Listener needs after a restart goes in the App database, with byte values,
  written as a batch that commits together (ADR 0404).
- It holds WebSockets to approved hosts, opened with `ctx.openSocket`, and never raw TCP (ADR 0408).
- What it writes to the console becomes its log lines (§10).

### 2. Whose authority it carries, and its Reach

- A Listener acts as the app within its Reach and asks nobody, as a schedule does (ADR 0401).
- It uses the app's own accounts. It uses a person's own account only where that person lent it "also when I'm away"
  (ADR 0408).
- Work it gives an agent is an Assignment, and the agent's run is unattended, started by an app (ADR 0409, ADR 0053).
- **A Listener widens Reach** (ADR 0401). A Version that declares a new one waits for a person who holds
  `manage_apps`, and the request says "Keeps running all the time and holds a connection open to these hosts".
- It is one piece on the Reach tab. Taking it back stops every key, as stopped by a person, until it is approved
  again, and the started keys come back then.
- Starting another key is not a new approval.

### 3. Keys, and exactly one copy

- **With `{ keyed: true }` there is one copy for each key the app names**: a phone number, a mailbox. The app's code
  starts and stops a key with `ctx.listeners.whatsapp.start(key)` and `.stop(key)`. Each key has its own single-copy
  promise, its own restarts and its own state.
- **Without keys** a Listener is one copy that runs whenever the app is live. Its `start()`, `stop()` and
  `send(message)` take no key. One that the app's code stopped stays Stopped, also across Versions, until `start()`.
- **The platform keeps the set of started keys.** They survive restarts, new Versions, a pause, and an approval
  taken back and given again. `start` on a running key does nothing.
- **Exactly one copy runs for a key**, across every instance of the App sandbox. It is kept by a lease for each key in
  PostgreSQL with a generation number. Everything a copy asks of the server carries its generation: database writes,
  outbound calls, its sockets. The server refuses an older generation and closes its sockets, so a copy that lost its
  lease is cut off even when its instance cannot be reached.
- **It is one check, passed by all a copy asks**, whatever it asks for, and what it writes passes it again in the
  transaction that writes it, with the key held: no write of an older copy lands after a newer one began.
- **A lease lasts 20 s and is renewed every 5 s**, all of a server's in one statement, by the database's clock and never a
  server's own. A server that could not renew one for 15 s cuts the copy off itself, by a clock nobody sets, so the old copy
  is gone before another may start. So a key starts elsewhere within about 21 s of its server being lost, and within
  about a second of a server that ends in order.
- **Every server that has an App sandbox starts copies, whichever comes first**, also during a deploy, when two versions of
  the server share the database (ADR 0005, addendum of 2026-12-19). The lease alone decides, so there is no server to choose
  and none whose loss stops the starts. A process that is told to end starts no more, tells its copies `new_process`, waits
  their 10 s and gives each key up as its copy ends. Holding starts back until the older version is gone would leave
  every key down for the whole deploy.
- **Many keys come back spread out**: a server starts at most 10 copies a second, and 5 of one app.
- An app runs at most 50 keys at once and a workspace 200. Both are Guards and starting values (ADR 0413). A `start` past
  one is refused with `limit_reached`. A key counts while it is started, also where it waits or is Halted, and an
  Archived app's keys count for no other app. Where a Version or an app that is restored brings back more than may run,
  the ones past it wait, shown as Starting, until another ends.

### 4. Versions and tests

- **Only the live Version's Listener runs.** When another Version goes live the old copy is stopped, then the new
  Version's starts. The connection drops for a few seconds and there are never two copies for a key.
- A Version that no longer declares the Listener stops it. Going back to one that does starts it again.
- The dialog that makes a Version live lists the Listeners that restart.
- **For a Version that is not live it never runs by itself.** In a Test run it is started by hand, runs for 15
  minutes a start (a starting value, ADR 0413), works on the Test database, is kept by a lease apart from the live
  one, and dials only approved hosts. The builder starts, stops and restarts its own, and anyone who may open the
  test may start it (ADR 0412).

### 5. Reaching a running Listener

- **A socket belongs to the call that opened it.** The runtime refuses another call that uses it. So the app's other
  code reaches a Listener's socket only through the Listener: `ctx.listeners.whatsapp.send(key, message)` delivers
  to the handler the copy registered with `run.onMessage`, inside the Listener's own call, and returns its answer.
- A `send` carries at most 1 MiB and its handler has 30 s. Both are starting values (ADR 0413).
- It fails at once with `not_running` when the copy is not up, and with `stopping` while it is being stopped. Both can be
  tried again. A copy that ends with a message in its hands fails it with `not_running` there and then. A message that
  reaches a copy already on its way out, also one that stopped itself, isn't handed to its code.
- **The platform queues nothing.** A `send` that must survive is a Step, which retries (ADR 0405).
- Any of the app's own code may send: tools, Steps, handlers. A Step on an older Version reaches the live Version's
  Listener, and keeping the message's shape compatible is the app's.
- The sender's authority does not travel. What the Listener does with a message, it does as the app.

### 6. Endings, restarts and Halted

- **Any return or throw is an ending.** The copy is started again after a growing wait: 1 s, doubling to 5 minutes.
  The wait starts over once a copy has run 5 minutes.
- **A stop on purpose is not an ending**: `run.stop(reason)` from the copy, or `stop(key)` from other code. The key
  is then Stopped, with its reason, until `start(key)`.
- **`start` on a key that a person stopped, or that is Halted, does nothing**, and so does `stop` on a Halted one. Neither
  is an error: the app's code starts what it wants to run and a person's decision stands.
- **Five endings in a row, none having run 5 minutes, and that key is Halted.** It is not started again until the app's
  owner or a person who holds `manage_apps` presses Start, or a new Version goes live. The app's own `start` cannot
  clear it. Other keys keep running.
- The owner is told once, grouped with the app's other failures (ADR 0405). Before that an ending is a line in
  Activity. The notice opens the app's Activity tab.
- **A process that vanished with nobody ending it** (`crashed`) makes its keys wait longer each time and never halts them:
  it is the platform's fault (ADR 0402 §8).
- **A killed process counts once against the app**, not against each key. Every key starts again, a moment apart.
- **Five kills in a row, none of the processes having lasted 5 minutes, and all the app's Listeners are Halted
  together.** The notice names the limit that killed the process. Tools, pages and schedules keep working. A
  Listener is the only thing that restarts a process by itself, so it is stopped first. Five more kills after that
  and the platform pauses the app and tells its owner (ADR 0401, ADR 0413). A person's Start of one of them starts all
  that were Halted together.
- **The App sandbox being down is not a failure.** Copies start again when it is back.
- **Why a copy ended is a listed word**: `returned`, `threw`, the limit that ended its process (`memory`, `computing`),
  `crashed`, a reason of §7 (`new_version`, `new_process`, `paused`, `workspace_hold`, `person`, `app`), or `platform` where
  the server or the App sandbox that ran it went away.
- These numbers are starting values, and ADR 0413 holds them. With five endings halting a key, and
  vanished processes counted as four at most, the wait never passes 8 s: the 5 minutes are there for when more are let
  pass.

### 7. Stopping a copy

- `run.signal` fires with the reason, a listed word: a new Version, a new process, the app paused, the workspace on
  hold, stopped by a person, stopped by the app. "A new process" is the app moving to one because its old one had grown
  (ADR 0402): every copy moves with it, at most once a minute, and it counts as no ending.
- The copy then has 10 s, a starting value (ADR 0413). After that its sockets are closed and its generation is
  retired, so it can ask the server for nothing more. A copy still computing after that is the CPU rule's (ADR 0402).
- **An app Paused or Archived, or a workspace on hold or being deleted** (ADR 0088): every copy is stopped that way and
  nothing starts until the app resumes. Keys then start with the reason "resumed". Catching up with the outside service
  is the app's. The server buffers nothing for a stopped Listener.
- **A workspace suspended, an app deleted, an App hold**: the code is killed at once, with no signal (ADR
  0414).

### 8. Connections

- **A socket opened in a Listener's call belongs to that copy.** The server closes it the moment the copy ends for
  any reason: a return, a throw, a stop, a lost lease, a new Version going live. No connection outlives its copy.
- A copy holds at most 4 open sockets, a starting value (ADR 0413).
- A Listener's sockets are relayed as whole messages, checked against the approved hosts at the opening handshake,
  where any Stand-in is swapped (ADR 0408).
- **When the server closes a socket for its own reasons**, the copy sees a close with a code and a listed word it can
  read: `host_removed` or `account_removed` when the host or the App account was taken away, `restarting` when the
  server restarts and the copy should dial again. Its next dial to a removed host is refused with a typed error from
  `ctx.openSocket`. ADR 0408 holds the codes.
- What the copy does then is the app's. If it only throws, the Halted rule ends it.
- **A copy whose generation was retired** has its sockets closed with `generation_retired`, after its signal and its
  10 s. A dial from it throws `stopping`.

### 9. When an outside account needs a person

ADR 0408 holds the kinds of App account. This section says what a Listener does with them.

- **A sign-in the app's own code makes and keeps**, like a paired device whose keys are rows in the App database, is
  an App account held by the app (`auth: held()`). The platform keeps its record and state, and the app keeps the
  secret.
- **The pairing itself is the app's.** The Listener writes the code to the App database and the app's page watches
  it. The platform draws no QR code and has no pairing flow. When the pairing is done the app's code calls
  `ctx.accounts.whatsapp.connected(key, { as })`.
- **An app marks its own account.** A Listener that finds the sign-in dead, a device removed on the phone, calls
  `ctx.accounts.whatsapp.needsReconnect(key, reason)`. The account goes to the same "needs reconnect" state, with
  the same notice and Reconnect button, as when the platform finds a token dead. For an account held by the app,
  Reconnect opens the app's page for it, which the definition names.
- After marking the account the copy ends with `run.stop(reason)`, so the key is Stopped and not Halted.
- **The account's `onChange(ctx, { key, state })` handler is where an app starts or stops a key.** It runs as an
  unattended call when the account is connected, replaced, disconnected, removed or put in "needs reconnect". It is
  retried and Halted like a webhook's handler (ADR 0406).

### 10. How people see a Listener

- **A "Listeners" list on the app's Activity tab** (ADR 0405), one row a key: its state, since when, its restarts
  in the last 24 hours, the last ending and its reason, and the copy's own status line.
- **The states of a key**: Starting, Running, Waiting to start again, Stopped, Halted, Paused with the app.
- **Opened**, a key is a page of its own: its endings with the reason and how long each copy ran, its open
  connections (host, since when, bytes, never content) and its log lines. The log lines are kept as long as the
  detail of a Durable execution, 30 days to start (ADR 0413).
- A Halted key is listed under "Needs a person" and puts the attention mark on the tab.
- **Someone who holds `manage_apps` and is outside the app's audience** sees the key, its state and its endings, which
  they need to act on it. The status line and the log lines are hidden from them (ADR 0405).
- **The owner and anyone who holds `manage_apps` may Stop, Start or Restart a key there.** Each is an audit entry (ADR
  0414). A person's Stop holds until a person's Start, and the app's code cannot override it.
- The agent that builds the app reads the same record, as far as the person behind its run may (ADR 0412).
- The operator reads an app's Listener keys as counts by state, with endings by listed reason, and never a key or a
  log line (ADR 0414).
- Deleting an app removes its Listener keys with it (ADR 0414).

### 11. Native mode

In the first version there are no Workspace apps in native mode (ADR 0401), so there are no Listeners there: nothing
is kept running, no lease is taken and the screens hold no "Listeners" list. A Listener needs the App sandbox, which
runs on Linux only (ADR 0402).

## Consequences

- An app can hold a connection to an outside service for hours with nobody's computer connected and no agent's run
  behind it. What arrives is handed on as Durable executions, which the platform already carries through restarts.
- One writer for a key is the platform's promise, so an app's code needs no lock of its own. The cost is that every
  go-live drops each key's connection for a few seconds, and the dialog says so.
- A process with a Listener never idles, so it holds its memory for as long as the app is live. The ceiling on the
  sum of the App sandbox's memory decides how many such apps a server runs (ADR 0413).
- The platform queues no `send` and buffers nothing for a stopped Listener. What an outside service sends while a
  key is down is lost unless that service sends it again, and catching up is the app's.
- A burst is the app's to hand on. A WhatsApp history sync delivers thousands of messages in the first 30 s after
  pairing, and the rate of starts of Durable executions is sized for it (ADR 0413).
- The owner is told of a Halted key and can start it, as they retry a Halted execution (ADR 0405).
- A busy app's copies are moved to a new process now and then, and connect again each time.
- A key that keeps ending stops itself and leaves the rest of the app working. Only kills, which take the whole process,
  halt an app's Listeners together.
- Reconnecting is partly the app's. A library may retry a dropped socket by itself, but after a close it reports,
  connecting again is the app's code, or the copy ends and the platform starts another.
- A library held by a Listener meets the runtime's gaps in Node compatibility. The unofficial WhatsApp library
  needed three fixes, and one gap was silent: short texts crossed while longer ones could not be encoded. Who answers
  for such gaps is ADR 0402's.
- "Halted" now covers a Listener that kept ending, beside a Durable execution and a kept webhook call. "Stopped" is
  a key's state when it was stopped on purpose.

What was measured: an unofficial WhatsApp library (zapo-js 1.12.2) ran as a Listener in one confined process of the App
sandbox and was walked twice with a person and a phone. Pairing by QR code, texts both ways, a 193 kB picture sent, a
history sync of 5,658 messages in four batches and the unlinking all worked. A killed process came back with no new
pairing four times, the link open 0.3 to 0.7 s after the new process started. The process held 120 MB loaded, up to 160
MB during the history sync and 134 MB connected after a restart, against 54 MB for a bare one, and the whole sync cost
1.2 s of CPU. Another call that used the Listener's socket was refused by the runtime, while a message handed over in
memory to the Listener's own call went out. The Listener's call outlived the call that started it. When the socket relay
was tried, a retired generation closed a socket on both sides 0 to 1 ms later, during traffic, and the next dial was
refused. The lease was measured on a real PostgreSQL 17 with a stand-in for the App sandbox in each server. Of fifty
keys that two servers with eight looks at once wanted, each ran one copy. With three servers, the keys of one that was
told to end ran elsewhere after 0.7 to 1.0 s, and those of one that was killed after 19.6 to 19.9 s. A server that was
stopped for longer than its lease and then went on, its copies with it, wrote nothing for a key that was another's by
then. Renewing 200 leases took 6 to 9 ms every 5 s, with no index written in half to four fifths of the rows, and a
server's look at its 200 copies 25 to 50 ms each second; on a machine busy with other things they took up to 26 and 94
ms. On the real App sandbox a copy that handled 15 messages of a second's computing each, one after another, was left
alone, one in a loop was ended after 5.1 s, and 50 copies took none of the 100 calls an app may have in flight. The
runtime itself ended a copy that waited for nothing it knows of, so a copy now holds a timer for as long as it runs.
With two servers and a real App sandbox for each, a key ran in one of them alone as both wanted it, as its server
vanished or was told to end, as its lease was lost while its copy still ran, and as the clock jumped an hour either way.
Not yet measured: many keys against a service that limits how often one connects. The restart wait, the five endings,
the 5 minutes, the starts a second, the 50 and 200 keys, the 4 sockets, the 1 MiB and 30 s of a `send` and the 15
minutes of a test are chosen values nobody has tried. The cap on unbroken computing was tried on Listeners that wait,
that handle a burst and that compute without a break: with the small call every one of the first two was left alone, in
40 of 40 runs, and a loop was ended. A long idle while connected has one reading of 26 s. Whether a history sync cut by
a restart is sent again was not seen. Receiving a picture, pairing by the 8-character code, video, audio, documents,
groups and more than one key in a process were not walked.

The inbox of `docs/examples/whatsapp-inbox` pairs a phone by that code since, with zapo-js 1.14.0 in a Listener whose
keys are rows of the App database, changed in one transaction with the message they opened. It was tried against a
stand-in for WhatsApp's service, with the library's own handshake and keys on both sides, on the tests' fake and on the
real App sandbox: the pairing, a history in any order and twice, answers, pictures and voice messages both ways, a new
Version between two messages, and a server lost at each write to the tables in turn, of the pairing too. No message and
no sign-in was lost, and nothing was there twice (`packages/engine/test/whatsapp-phone.test.ts` and
`whatsapp-phone-cuts.test.ts`). With a person and a phone it was not walked.

## Alternatives turned down

- **One Listener holding every connection.** One copy for a key gives each number its own single-copy promise, its
  own restarts and its own state, so a number that keeps failing is Halted while the others run.
- **One writer for a session taken from the App database.** It gives no lock that outlives one call (ADR 0404).
- **Any call writing to the Listener's socket.** The runtime refuses I/O on a socket from a call that did not open
  it, so a message goes to the Listener's own call through `send`.
- **A queue of sends kept by the platform.** A Step already retries, and it is where work that must survive lives.
- **Both Versions' copies running across a go-live**, so the connection never drops. It would be two writers for one
  key.
- **A memory or CPU limit of a Listener's own.** It lives in the app's one process, which the limits already cover.
- **Closing a Listener's sockets at once when its app is paused.** A socket lives as long as its code does, so the
  copy gets its signal and its 10 s, and sockets close at once only where code is killed at once.
- **Pausing the app when a key keeps ending.** One number's failure would stop the others and the app's pages. The
  key is Halted by itself, and the app is paused only after its process kept being killed.
- **The app's own `start` clearing a Halt.** Halted waits for a person, here as for a Durable execution.
- **A pairing flow drawn by the platform.** The sign-in is one the app's own code makes and keeps, so its steps are
  the app's page's.

## Not in the first version

- Raw TCP from a Listener. A library's mode that needs it does not fit.
- A Listener that runs by itself for a Version that is not live.
- Thumbnails and audio or video handling that need native tooling, which the App sandbox does not have (ADR 0402).

## Not decided here

- Whether a copy that lets a refusal of the server's own (`unreachable`) end it is held against its key. It is, as any throw
  is (§6), so an app whose database is out of reach for a while may find its keys Halted unless its code tries again.
