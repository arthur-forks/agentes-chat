# 0402. The App sandbox: an app's code runs in workerd, one confined process per Version, beside the server

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps), ADR 0005 (PostgreSQL as the only required dependency), ADR 0002 (optional
  services behind adapters), ADR 0060 (native mode), ADR 0066 (the desktop app's own server)
- Code: the service is `apps/server/app-sandbox/`: `main.ts` starts it, `supervisor.ts` answers the server (`POST /call`,
  `POST /held`, `POST /build`, `POST /retire`, `POST /suspend`, `GET /status`), `apps.ts` starts, stops, replaces and kills the processes by the rules of `memory.ts`
  (§9), `computing.ts` and `sharing.ts` (§10) on the kernel's counts (`kernel.ts`), `process.ts` holds one Version's
  process, `workerd-config.ts` its config with the key's two workers, `outbound.ts` its way out, `confine.ts` its
  command line and `launcher.c` the launcher, built in a stage of the `Dockerfile`; `builds.ts` runs a build's stages
  (§11), which are in `packages/adapters/src/app-sandbox/build/` (ADR 0403). The server's side is
  `createAppSandbox` in `packages/adapters/src/app-sandbox.ts` (tickets, the way back, limits), with the protocol, the
  count of what an app has in flight and the runtime part beside it in `packages/adapters/src/app-sandbox/` and the fake
  in `app-sandbox-fake.ts`; `apps/server/src/app-sandbox.ts` watches it for the log and the operator, and
  `routes/app/workspace-apps.ts` tells the installation's owner whether apps run (web `SettingsPage.tsx`, phone
  `GeneralScreen.tsx`). Config `APP_SANDBOX_URL` and `APP_SANDBOX_CALLBACK_URL`; the service `app-sandbox` in
  `docker-compose.yml`, off until the `apps` profile is on. Numbers: `packages/adapters/src/app-guards.ts` (ADR 0413).
  Tests: `packages/adapters/test/app-sandbox*`, and on the real service `scripts/app-sandbox-test.sh` with
  `apps/server/test/app-sandbox/`, CI's job "App sandbox". What answers for a gap in Node (§12) is
  `packages/app/src/fixes/`, a file each, put beside every bundle by `packages/adapters/src/app-sandbox/program.ts`, and
  `packages/app/src/replaced/`, the modules that stand in for npm packages, by the list in `build/replaced.ts`. Both are
  held to Node itself by `node.test.ts` there, in the suite `build`; `libraries.ts` runs real packages, by hand
  (`scripts/app-sandbox-test.sh libraries 2g`). What an author is told: `packages/app/skills/what-code-runs-on.md`.
- Built: §1 to §11 and §13 to §15, but for what follows. The kills in a row are counted and told (`GET /status`), and
  after `APP_KILLS_IN_A_ROW` of them the server halts the app's Listeners, or pauses an app that runs none, and one whose
  kills go on after that (`pauseKilledApps` in `packages/engine/src/workspace-apps/states.ts`). An app's processes end (§7) at a
  deletion and an App hold (`AppSandbox.endApp`) and at a suspension (`AppSandbox.suspend`), both by
  `POST /suspend`, once another Version is live (`AppSandbox.retire`, `POST /retire`), and as a Step is cancelled
  (`AppCall.stop`, `POST /stop`). A Version keeps the compatibility date it was built with (§13), also as it is built again for a
  newer App kit: only what is built from then on takes the server's. A build the platform began by itself (ADR 0403 §10) waits behind
  every person's (`byPlatform` in `apps/server/app-sandbox/builds.ts`). Not built yet: the reports upstream of the gaps
  nobody had reported (§12).
- As built, of a WebSocket (§6, §12, ADR 0408): the opener is `packages/app/src/sockets.js`, and every `new WebSocket`
  goes through it, also one without headers, so that all of an app's sockets are refused, closed and counted alike. The
  supervisor joins the two connections by a ticket of the call in flight (`apps/server/app-sandbox/`,
  `packages/adapters/src/app-sandbox/pass.ts`), and the server's end of it is `socket-listener.ts` and `socket.ts` there.

## Context

A Workspace app's code is TypeScript an agent wrote (ADR 0401). It runs with nobody watching, it brings npm
packages, it can hold a connection open for hours, and on agentes.chat Cloud it runs beside the code of every other
workspace. Four things were settled before a place for it was chosen: real TypeScript, never in the server's
process, up whether or not anyone's computer is connected, and safe where many workspaces share a server.

Nothing that exists is that place:

- The server's process holds every secret the server has.
- A routine's script (ADR 0317) runs inside the server, in an interpreter with a 32 MiB memory. It does a few reads
  and ends in one message.
- A connected computer (ADR 0025) is outside the server's image and is not always there.

Two facts shaped the choice. No runtime is enough alone, by its maker's own words: workerd calls itself "not a
hardened sandbox", Deno asks for an operating-system or VM sandbox on top of its permissions, and the QuickJS build
for WebAssembly is not audited. And the server's container cannot build an operating-system sandbox inside itself.
It runs with every capability dropped, no new privileges and Docker's default seccomp profile, so namespaces and
cgroups are refused there. What it may still use is Landlock, a seccomp filter, resource limits, and a sibling
service on a network of its own.

The question this ADR answers is where an app's code runs, what closes it from outside, who stops an app that takes
too much memory or CPU, and who answers when a library meets a gap between the runtime and Node.

## Decision

### 1. A service beside the server

- **The server never runs an app's code.** The **App sandbox** is the place it runs: apart from the server, holding
  none of its secrets, and reaching the outside world and the workspace only by asking the server.
- It is one more service of the server's own image, started in another role. Its container gets none of the
  server's environment and sits on a network that reaches only the server. It has no route to PostgreSQL and none
  to the internet.
- **It is optional** (ADR 0005). PostgreSQL stays the only required dependency. The server finds the App sandbox by
  one address in an env var, and the default compose file has the service. With no address, apps are off and the
  screens say so (ADR 0401).
- **It is Linux only**, on a kernel no older than the floor of §4.
- **It keeps nothing of its own.** What a Version was built into is stored by the server (ADR 0403). Any server
  replica can call any instance of the App sandbox, and the same app may run in more than one instance at once. A
  Listener is the exception: one copy of it runs across all instances (ADR 0407).
- Inside an instance one process, the supervisor, starts, watches and ends the processes that run apps. It is the
  only thing they talk to.
- The engine reaches the App sandbox through an adapter with a fake, so the tests need no sandbox.

### 2. The runtime: workerd, one process per Version

- An app's code runs in workerd, the open-source runtime of Cloudflare Workers (Apache-2.0), as a binary the
  supervisor starts. There is **one process per Version of an app**, and it holds that Version alone. An app can
  have more than one process when Durable executions stay on an older Version (§7).
- Inside the isolate there are no files, no environment, no commands, no FFI and no native addons. There is no
  image, audio or video tooling.
- Code is written against the Workers runtime's web-standard APIs with Node compatibility on. There are no Bun APIs.
  §12 says who answers where that differs from Node.
- The server ships one workerd, upgraded with the server (§13).
- workerd adds about 150 MB to the image. The image keeps only production dependencies today, so workerd has to be
  one of them.

Measured, under the rules of §3: a process answers its first call 26 to 28 ms after it is started. An idle one shows 54
MB, of which 9.4 MB is its own without the key of §4 and about 13 MB with it. A hundred idle processes without the key
took 943 MB and used 60 to 100 ms of CPU in 10 s. A hundred started ten at a time were all up in under a second. A call
to a quiet app took a median 0.19 ms.

### 3. What closes a process from outside

The isolate is the first layer. The second is the kernel's, applied to each app's process before workerd starts:

- **Landlock with every right the kernel has**: the file rules, the scopes (signals and abstract sockets) and the
  right over Unix sockets.
- **A seccomp filter** that refuses every socket family but Unix and every call that sends a signal. A thread may signal
  only itself. It also refuses making another process the owner of a socket (`F_SETOWN`, `F_SETOWN_EX`, `F_SETSIG`,
  `FIOSETOWN`, `SIOCSPGRP`), because the kernel then sends that process a signal, and `io_uring_setup`, because what
  goes through such a ring does not pass the filter. It refuses what changes another process by its number (a limit on
  its processor time, by which the kernel then kills it, its priority, its processors), a file's mode and owner, which
  Landlock has no right for, and the memory, queues, semaphores and keys that one container's processes share. Every
  app's process runs as one user, so the kernel alone would allow each of these. And it refuses a second process: an
  app's process starts threads and no program of its own, so ending the one the supervisor started ends the app.
- **No `/proc` at all.**
- **The smallest file rules workerd starts under**: execute on itself and the system's libraries, read on
  `/dev/urandom` and the certificates in `/etc/ssl`, read and write on its own folder. Each process has a folder of
  its own.
- A process talks only over Unix sockets, and only to the supervisor.
- **A launcher of the server's own** applies them: one C file, built static for each architecture in a stage of the
  image, which itself has no compiler. The image's `setpriv` knows Landlock's file rules only, not its scopes or the
  socket right.
- **The App sandbox is never root.** Its container runs as the server's does: a non-root user, every capability
  dropped, no new privileges and a read-only root.

What the rules are for is code that has escaped the isolate and makes system calls of its own. With nothing applied it
could read another app's memory, environment and files, signal every process, call another app's tools on its socket and
speak to the server under another app's name. Docker's default seccomp profile refuses none of that. With all of the
rules above every measured attempt was refused, and the app's own things still worked: its socket to the supervisor, a
file in its own folder, a signal to itself. On kernel 6.7 one app had killed another by owning a socket, until the
filter refused it. arm64 and x86_64 gave the same answer to every attempt. The launcher added 0.2 to 0.4 ms to a start.
Three apps ran 25 minutes under the filter with none of their system calls refused.

### 4. The kernel floor

The floor is **Linux 6.7**, the first kernel with Landlock's rule for a TCP port, which the install stage of a build
needs (§11). What keeps apps off each other's sockets depends on the kernel:

| Kernel | What keeps apps off each other's sockets |
| --- | --- |
| 7.1 and later | Landlock's right over Unix sockets |
| 6.7 to 7.0 | a key per app, which every call into the process and everything it sends out must carry |
| below 6.7, or no Landlock | the App sandbox runs no app; apps are off and the screens say so |

- The key is checked by two small workers of the platform in each process's config. One refuses any call that does not
  carry the key. The other adds it to everything outbound. The key sits in the process's own folder, which the file
  rules keep from every other app. Measured: it adds 0.05 to 0.12 ms to a call and 4 MB to a process, and a start takes
  29 to 45 ms.
- Below 6.12 Landlock has no scopes. Signals are then closed by the filter alone, which is why it also refuses the owner
  of a socket (§3), and nothing in the container listens on an abstract socket.
- Below the floor the service stays up and only answers what it runs under. Had it ended, the server could not tell an
  old kernel from an App sandbox that is down.
- The App sandbox reports which of these cases it runs under, to the server's log and to what the operator reads
  (ADR 0414).

### 5. The layers, and what an operator is told

- On agentes.chat Cloud the product guarantees two layers, the isolate and the kernel's confinement, in a container
  that holds no secrets.
- **The third layer an operator is advised to add is separate machines**: the App sandbox on a host or a VM of its
  own. That works because the server finds it by an address.
- **Not gVisor around the App sandbox.** Inside gVisor there is no Landlock, so the App sandbox runs no app there.
  Measured inside it: two apps of one user could read each other's memory, files and sockets with only the filter
  between them, a data limit did nothing, and an app filling the container's memory ended the whole container and not
  one app. A process also reads about 70 MB more there.
- One user per app plus the filter closed it under gVisor (24 attempts refused, only the command line readable).
  That is the way in for an operator who needs gVisor. It is written down here and not built.
- **One user per app is ruled out for the product itself.** It needs a supervisor that is root with five
  capabilities.

### 6. Calls, tickets and what code can reach

- Everything that runs an app's code is a call the server makes into its process: a tool, a page's read or action,
  a Step, a handler of a schedule or an App webhook, a Listener (ADRs 0405 to 0407, 0409, 0410).
- **Every call carries a short-lived ticket** that names the app, the Version, the call and who is behind it.
  Everything the code asks of the server must present it.
- The server refuses anything a Durable function's body asks outside a Step. That is how the body is closed (ADR
  0405).
- **The App sandbox holds no lasting secret.** Someone who broke out of it would hold only the tickets of the calls
  in flight there. Code holds a Stand-in in place of a secret (ADR 0408).
- **Outbound goes through the server.** A process has no internet sockets. Every `fetch` reaches the server through
  the supervisor, whole: address, method, headers and body. The server checks the approved hosts, runs the outbound
  guard and adds credentials (ADR 0408).
- A WebSocket to an approved host goes the same way. The supervisor copies its bytes between the app and the server
  and is not a WebSocket server of its own. It tells the server at once when an app's process ends, so the server
  closes that process's sockets (ADR 0408).
- **A connection lives as long as its call.** The server closes every connection a tool, a Step or a handler opened
  the moment its call is over, with no grace. Only a Listener's connection lives on (ADR 0407).
- Raw TCP is refused, so no database driver and no mail-server driver runs in app code.
- The App database, App files, posts, notifications and Assignments are calls to the server (ADRs 0404, 0409, 0415).
- App code never runs on a connected computer. A Visit is commands the server relays (ADR 0411).
- What code writes to the console becomes the call's log lines.

### 7. A process's life

- A process starts on the app's first call and serves all its calls at once, up to **100 in flight per app and 25 MiB in
  flight per app**. Past either the next call gets `limit_reached` at once (ADR 0403). Both are the app's, over an old
  process and its replacement together.
- **What the 25 MiB count.** For each call, its input and the largest single answer the server has handed it. A stream
  does not count. Past them a database statement of a call already in flight gets `limit_reached` too, checked when its
  turn to run comes: calls let in small could otherwise all read much. The count of calls alone does not protect memory:
  100 calls that each held 1 MiB of rows ended all three apps tried.
  - A picture sent in is input. Three of 5 to 15 MB at once can pass the 25 MiB, and other calls of the app are refused
    for that moment.
  - An answer a call has let go of still counts if it was the largest, and one it keeps beside a larger one does not. So
    a call that hoards large answers can end its own app, and never another.
- **A Listener's call counts toward neither.** It is always in flight, and Listeners have a limit of their own (ADR
  0413).
- It is stopped after 5 minutes idle, unless the app has a Listener.
- **A process that has grown past 300 MB is replaced.** A new process takes the app's new calls. The old one finishes
  the calls it has and is ended, each call within its own time limit. No call is lost by it.
  - It happens at most once a minute per app, and only when there is room to start one (§9). With no room it is tried
    again at the next readings.
  - A Listener's copy is told to stop and has its 10 s, and then starts in the new process (ADR 0407). Two copies never
    run at once.
  - A replacement is no kill and counts toward nothing.
  - The supervisor keeps no code, so it asks the server for the Version's program each time it starts a process: over
    the way back of a call that waits for the process, or that is in flight in the old one, with that call's ticket.
  - **Why.** Code keeps more and more, by mistake or on purpose, and V8 leaves garbage lying while there is room. Before
    the platform had V8 collect (§9) a process grew with every call, whatever the code kept: under calls without a pause
    every app tried passed 384 MB, after 15,000 to 30,000 calls of 1 MiB, and a busy app with a WhatsApp client was ended
    about every three minutes.
  - An app that keeps some 200 MB for good is replaced every minute for as long as it does. Its callers lose nothing,
    and once a minute they wait while the new process loads again what it keeps.
- **Code must not count on memory kept between calls.** What it needs after a restart goes in the App database.
- When a new Version goes live, a new process takes the new calls. The old one gets no more, and is ended with its
  last call, after 30 minutes at most. An older Version's process is started again on demand for the Durable
  executions that stay on it.
- **A Step whose execution is cancelled** gets its signal and has 10 s before the call is cut off (ADR 0405 §7). What it
  answers by then counts. The app's other calls go on.
- **A pause or an archive kills nothing** (ADR 0414). Steps and handlers that are running finish within their own
  time limit (ADR 0405), a Listener's copy gets its signal and its 10 s (ADR 0407), and nothing new starts. A Paused
  app's process still serves the reads of the people on its page (ADR 0401).
- **Processes are killed at once only where ADR 0414 says code is**: at a deletion, an App hold and a suspension.

All of these are Guards and starting values (ADR 0413). Measured: 100 small calls cost no time and 10 to 20 MB. 100
callers with 1 MiB each lived under 25 MiB, at once and without a pause, where 50 MiB held only the single burst. 100
calls with an answer of 77 to 256 kB each never met it, and with three answers of 256 kB each 94 of 100 were refused. In
25 minutes of heavy load, five times over, the busiest app was replaced 19 to 23 times and none was ended. Its slowest
call during a replacement took 0.45 to 0.54 s, about what its slow calls took anyway. The 5 minutes and the 30 minutes
are not measured.

### 8. Cutting off a call, and killing a process

- **A call has a time limit by its kind**, and its input and its answer have a size limit (ADR 0413). When a call or a
  Step passes its time, the App sandbox closes that call's connection, and the server ends every request the call still
  has open (§6). It alone stops and the app's other calls go on. Closing the connection alone is not enough: a small
  request stopped, and a body on its way was sent to its end. A second call in the same process ran to its end.
- **A process is killed** when it passes the memory limit (§9) or the limit on computing (§10). Every call it held fails
  with an error that can be retried. An answer already under way has a status of 200 and breaks in its body. Measured:
  the callers read the error 4 ms after the kill, and a new process answered after 37 ms.
- **A reply is the app's word, not the platform's.** Code that escaped the isolate, and code that only replaced the
  runtime part, writes the whole reply. The supervisor says on each answer whether it or the process wrote it. From a
  process the server takes a value nested no deeper than a Guard allows, a log within its limit, and an error under one
  of the platform's codes only where the platform did refuse that call with it. Else an app could answer `unreachable`
  and be run again for ever (§14), or have its call sent twice.
- **The supervisor never sends a call again by itself.** Its HTTP client must not either: Bun's `fetch` sent a `GET`
  twice in 5 of 5 runs when the first connection broke. A call is a `POST`, which it sends once, and to a process each
  call has a connection of its own.
- **The server's calls share their connections to the App sandbox.** One for each call, and one more to ask whether
  anything is there, left a server without a port to call from after some 14,000 calls in a minute: a port stays taken
  for a minute after its connection. Every call then failed at once. It now asks once a second for all of them. The
  tests run with 2,048 ports in place of 28,232, so that it shows in seconds.
- **The App sandbox resets a connection to the server that an app or its call is done with.** An app's requests have a
  connection each, and whoever closes one first is left with the port. Often that was the App sandbox: with the tests'
  ports, two of four runs of a busy minute then failed two calls in five that asked the server for anything, other
  apps' too. After a reset no port stays taken. Only the goodbye of a WebSocket gets a second to be read first.
- **The image lets Bun make more than 256 `fetch`es at once** (`BUN_CONFIG_MAX_HTTP_REQUESTS`). That is Bun's own limit
  for a whole process, whatever they are for, and each call is one for as long as it runs, in the server and in the App
  sandbox. Three apps with 100 calls each would have held up everything else, a model's answer included.
- **A call that got no answer for a cause of the platform's own says so in the log**: no connection, a connection that
  broke with its process alive, a program that couldn't be fetched. Each cause once, then every 10 s with its count. The
  call itself only fails as `unreachable`.
- **The App sandbox cannot tell which call was at fault.** Tool calls and page reads fail and can be tried again.
  Steps that were in flight run again one at a time, and only a Step running alone when a kill happens again is
  charged a failed attempt (ADR 0405).
- **Kills in a row.** Five kills in a row, with no process lasting 5 minutes, leave the app's Listeners Halted
  together. An app with no running Listener, or one killed five more times after that, is Paused by the platform
  and its owner is told (ADR 0401, ADR 0407). A Listener is the only thing that starts a process again by itself, so
  it is stopped first. The numbers are starting values (ADR 0413).
- **An app that ends its own process by memory was at fault too.** V8 ends the process when its heap is full, and the
  kernel may end one before the watch does. Both count toward the app's kills. An ending by the last line of §9 does
  not.
- **A call that lost its process is told why**, as the reason of its `unreachable`: `memory` and `computing` for a kill,
  `server_memory` for the last line of §9, and none where the process vanished.
- **Any other process that vanishes without the supervisor ending it is the platform's fault.** Its calls fail as
  retryable, it does not count toward the app's kills, and the operator is told.

### 9. Memory

- **The limit is the supervisor's watch.** It reads each process's memory every 50 ms and kills the process past 384 MB.
  V8's heap is held to 160 MB by its own flag, for each of the three isolates in a process, so that code filling the
  heap meets V8's limit before the watch. That ends the process as well, with every call in it: it is no error the code
  can catch. Typed arrays are not in V8's heap and always meet the watch.
- **V8 collects sooner than it would by itself** (`--initial-heap-size=8 --max-semi-space-size=2`). It cost nothing that
  showed, and small apps then level off below the limit.
- **The platform's part of each isolate has V8 collect** once 200 requests came or went, at most four times a second in
  the app's own isolate (`--expose-gc`, which the app's code doesn't find). Each request leaves objects of the runtime
  behind that weigh little to V8 and much to the process, so V8 let them lie. Where each app needs a key (§4) all three
  isolates did. Measured, for an app that keeps nothing, in MB of its own:

  | | as V8 does by itself | with this |
  | --- | --- | --- |
  | 16,000 calls that only count | 65 | 26 |
  | 8,000 of them, with a key | 104 | 27 |
  | 4,000 that read 77 KB of rows, with a key | 95 and more with each call | 34 |

  Calls were as fast as before, also those of an app with 60 MB of small objects of its own.
- **A server bundle is at most 12 MiB** (ADR 0403), because a bundle's code is memory too. One of 5.5 MiB idles at 134
  MB and one of 27 MB at 288 MB, which eight calls at a time ended in 30 of 30 runs. With nothing replaced and calls
  without a pause, one of 12 MiB in plain ASCII peaked at 314 MB and one of 16 MiB at 358, and other code of one size
  can take 50 MB more. A bundle's idle memory does not tell what it will need.
- **The build writes the bundle in plain ASCII**, since one letter outside it makes V8 keep the whole source at two
  bytes a letter (ADR 0403).
- A limit on the process's data (`prlimit --data`) stays only as a far backstop on app processes, at 2 GiB. It is never
  set on a build.
- **Why a watch.** A data limit is far from what it lets an app hold: under one of 1,024 MB an app filling typed arrays
  was refused at 400 MB and under one of 576 MB at 32 MB, workerd needs 320 MB to start on arm64 and 576 MB on x86_64,
  and inside gVisor the limit does nothing. V8's flag, with the heap at 128 MB, ended a process that filled its heap at
  190 MB, and it does not count typed arrays. One read of a process's memory took 3.4 µs. Reading every 50 ms, the watch
  let a process pass its limit by up to 103 MB, which is how fast a machine fills memory; reading every 250 ms, by up to
  259 MB.
- **A ceiling on the sum.** The supervisor keeps the memory of the whole container under a ceiling: three quarters of
  its limit, with at least 500 MB held back. It is an Instance setting (ADR 0413). The 500 MB are one process at its
  limit and what it may pass it by. What is counted is the container's own count less its file cache. The sum of each
  process's resident memory counts the runtime's shared code once per process, so 10 idle apps would fill 1 GB. The
  kernel's exact shares took 100 ms to read for 105 processes, which is slower than the watch, and gVisor does not give
  them. With the file cache counted, reading one 700 MB file stopped every idle app.
- **Idle processes are stopped whenever a reading finds the count past the ceiling**, and before starting or waking an
  app that would pass it. The one stopped is the one used longest ago, taken first from the workspace that holds the
  most memory. Acting only before a start was not enough: in 1 GB the kernel ended the growing app in 5 of 5 runs.
- **A start with no room waits up to 15 s**, within its call's own time limit, and is then refused with `rate_limited`.
  The server can try another instance. It has no room when nothing is idle, and also **when its own workspace holds the
  most memory and has nothing idle**: one workspace that kept ten apps busy had cost two others all 17 of theirs. The
  other workspaces lose no call by it. They can lose idle processes, which start again at the next call.
- **A start of a workspace that isn't the one that holds the most may go past the ceiling,** into what is held back, where
  stopping idle apps doesn't free enough. It may take that down to the 250 MB of the last line and no further, and nothing of
  what a build was promised. So a busy workspace keeps nobody else out, and once memory runs short after all the last line
  ends the app that fills it.
- **What a start needs** is taken to be what the app's last new process held once it answered, and 15 MB for an app that
  never ran on this instance.
- **The last line.** When less than 250 MB of the container's limit is free and nothing is idle, the process that holds
  the most is ended, before the kernel ends one of its own choosing. Without it two apps growing at once were both ended
  by the kernel in 24 of 25 runs.
  - What a process gained in the last second or two counts twice. So the one that is filling memory goes, and not an app
    in use that holds a little more and stays as it is. By size alone the honest one was ended beside a build in 1 GB, on
    CI's machines again and again.
  - While that little is free, the supervisor looks every 10 ms whether the container filled by 10 MB, and reads every
    process at once if it did. An app fills memory at 2 GB a second, so in the 50 ms between two readings it could take
    all that a build leaves free in 1 GB: on CI's machines the kernel then ended two processes.
  - Before it ends another it waits until the ended process is gone and its memory is back. The same holds after the
    watch ended one, and after a build's process ended. Measured: when the supervisor hears that a process is gone all of
    its memory is back, 0.05 s after the kill for 300 MB and up to 0.16 s for 850. While a build's process is on its way
    out, idle apps are left alone too: what it still holds would look like the apps'.
  - While a build runs, the 900 MB it was promised (§11) are not a shortage. The last line then acts only when the apps
    hold more than that leaves them. Without this an app that did nothing wrong was ended beside every build in 1 GB.
- **Nothing else counts processes.** There is no limit on running processes per workspace or in total. The ceiling
  alone decides how many run.
- **Why a ceiling.** At the container's own limit the kernel ended a few apps, not the newest, with nothing told first:
  108 idle apps ran in 1 GB before it ended three. With the rules above the kernel ended none in any run, with idle,
  busy and growing apps, builds, and 25 minutes of all of them at once. In 1 GB 35 small apps fit, or 8 with a WhatsApp
  client and a Listener; in 2 GB 104 or 23.
- **All the numbers together, on the service as built.** Measured in containers of 1 GB and of 2 with two CPUs, on a
  machine busy with other work, in both of the ways of §4 that keep apps off each other's sockets
  (`scripts/app-sandbox-test.sh together`): the most of 17 runs in 1 GB and 5 in 2. No number had to change.

  | The most the container held, in MB | of 1,024 | of 2,048 |
  | --- | --- | --- |
  | Small apps called one after another, until they no longer fit | 513 | 1,518 |
  | Two apps growing with nothing idle: one was ended | 786 | 1,819 |
  | Two apps filling memory as fast as they can: both were ended | 728 | 1,627 |
  | A build that holds 822 MB, an app in use and others growing: one was ended | 956 | 2,000 |
  | A minute of idle, busy, growing and hostile apps, with that build among them | 1,000 | 2,001 |

  The kernel ended none in these runs. Of the small apps some 35 stayed in 1 GB and 100 in 2, and 48 and 140 where they
  need no key (§4).
- **A workspace whose busy apps grow costs the others their idle apps.** Once apps it already runs grow past the ceiling and
  none of its own is idle, the others' idle ones are stopped. Before a start could take of what is held back, their next one
  was refused after its 15 s: seen in 1 GB and in 2, beside 7 and 21 apps of one workspace that each grew by 60 MB. They
  start again now, until only the last 250 MB are free, and from there on they wait as before.
- **Beside a build there is nothing to spare.** What it was promised and what the apps may hold add up to the container's
  limit, and an app goes on growing until it is ended.
  - A stand-in for a build that held 850 MB and its runtime, beside four apps growing by 200 MB a second each, filled the
    2 GB, and the kernel ended two processes. With the 822 MB of the largest build tried, and two such apps, it ended
    none.
  - In 1 GB the apps have 124 MB between them then, the supervisor's own 50 to 90 included. An app in use was never
    ended beside a build alone, nor beside a build and one growing app: 14 runs, and 3 more with a build of 850 MB.
  - In a minute in which a build found its memory among three hostile apps and a growing one, the one that held the most
    was still the honest one at times. It was ended in 3 of 13 such minutes, and its next call started it again. In 2 GB
    no honest app was ever ended.

The 384 MB, the 300 MB, the 160 MB, the 12 MiB, the 2 GiB, the three quarters, the 500 MB, the 250 MB and the 15 s are
starting values. Under them an app without libraries holds about 150 MB of rows and one with an unofficial WhatsApp
client about 135.

### 10. CPU

**A limit on unbroken computing.** A process is killed when its main thread was on a CPU or waiting for one for 0.9 of
the last 5 s **in which the supervisor let it run**, and it finished no call since those 5 s began. While the CPUs are
shared those 5 s take longer by the clock. It is killed under the rules of §8.

- **What it counts.** Time on a CPU plus time waiting for one, read from the main thread. Counting CPU used alone
  killed nothing once CPUs were short.
- **What it is.** A limit on computing, not a rule against loops alone. An app may compute at most 4.5 s on end without
  finishing a call, with all its calls in flight counted together. An honest call longer than that is ended too, and so
  is a batch of honest callers whose work together is longer.
- **No call needs to be in flight.** The same limit holds for a call, a Listener and work left running after an answer.
- **A small call of the supervisor's own**, once a second and answered by the runtime part (§12), counts as a finished
  call. It is there for Listeners: one that handles a burst keeps its thread nine tenths busy without ever finishing a
  call, and was ended without this in 5 of 5 runs. A loop never answers it. The price: code that computes for ever but
  pauses between pieces is never ended by this rule. The sharing rule below and the workspace's computing a day hold it.
  - It goes only to a process that computed for half of the last second. In 5 s that end in a kill at most half a second
    is idle, so every second of them is such a one, and to ask the others changes nothing. It would cost 100 waiting
    processes some 0.06 of a CPU: 40 of them, asked once a second, took 0.5 ms each time and the supervisor up to 0.3.
- **Why time let run.** Read by the clock, an honest call of 1 s was ended beside 20 busy apps in 5 of 5 runs, and by
  time let run in none. A loop in such a crowd then lives up to 35 s, held to its share all the while.
- **Calls are not let into a process one at a time.** Every call that waits on a service would block every other,
  and a Listener's call is always in flight.
- **For authors.** The Building guide says: no more than 4 s of unbroken computing anywhere, and heavy computing belongs
  in a Step, where a retry runs alone (ADR 0409).

**Busy neighbours.** Once apps together use 0.75 of the instance's CPUs, the supervisor shares them: between workspaces
first, then between each workspace's apps. An app that asks for more than its share runs for one window in every 100 ms,
as long as its share allows, and is stopped for the rest. No window is shorter than 15 ms: an app whose share is less
gets several periods' share in one. With shorter windows the signals came later than a window is long, and the kernel
held back the whole container.

- **The promise.** An app using up to a third of its fair share is never stopped, while its workspace is under its own
  share. Above that it may be stopped for part of a period. No call fails because of a stop: it is answered on resume.
- **Workspaces share first**, by the same rule as apps. On a server with one workspace nothing changes.
- **How it acts.** By stop and continue signals only. The windows of the stopped apps follow one another round the
  period. Lowered priority is not used. The rule takes 0.3 to 0.7 s to start acting, which is accepted. It does not
  start on a host too full to give the instance 0.75 of its quota.
- **The container gets a CPU quota, not pinned CPUs**, and the self-hosting guide says so. The rule reads the
  instance's CPUs from the quota, or from the machine's count when none is set.

**What else limits computing.** A workspace's sandbox CPU seconds a day are a Workspace limit, at which its apps are
Paused until the day turns (ADR 0401, ADR 0413). There is no CPU allowance per app over a window.

The 0.9, the 5 s, the 0.75, the 100 ms, the 15 ms and the third are starting values. Measured: a process looping alone
was ended 4.6 to 5.1 s after it started, 8 looping at once after about 11.4 s in 40 of 40 cases, and one beside 20 busy
apps after 24 to 35 s. Waiting Listeners showed at most 0.10 of a thread and none was ended. Under a quota the sharing
rule brought a quiet app's slowest calls from 53 to 71 ms down to 0.4 ms beside 8 and 20 looping apps, and on pinned
CPUs about half of that. An honest app that asked for up to 40% of its share was stopped in 0 of 709 periods, and one at
60 to 80% in 104 of 769. The 0.75 was measured on quotas of 4 and 8 CPUs. Holding one CPU back instead, on 8, the rule
often never started. At 1.0 it never acted. A second workspace's busy apps got 0.11 of a thread where they wanted 0.4
when every app counted alike, and 0.42 with workspaces sharing first. One reading of CPU and memory took 0.53 ms for 100
processes and 1.84 ms for 300. The whole supervisor, reading every 50 ms, used 2.6% of one CPU for 100 processes and
about 7% for 300.

### 11. The build's confinement

A Version is built in the App sandbox, never in the server's process and never in a process that runs apps. Each
stage is a short-lived confined process of its own (ADR 0403 says what the stages do). There are two profiles:

- **The bundle, the run that reads the Declaration and the type check**: confined like an app, with execute
  narrowed to Bun and the system's libraries, no network, a time limit and the memory watch.
- **The install**: the same, plus stream sockets, one TCP port to the server's mirror, and write access to a folder of
  its own, where the installer's cache is too. Of what it leaves there only the lockfile and the packages go on, and no
  link in a file's place is followed. Landlock limits the port and the network limits the address. Lifecycle scripts
  never run. Landlock's rule for ports doesn't reach every kind of stream socket, nor a connection opened with the
  first bytes sent (TCP Fast Open), so the filter lets through none but TCP's own sockets and refuses that flag.

What a stage may read is named: Bun or the compiler, the platform's parts it is given, and the app's folder. It writes
nowhere: the files it makes, and what it prints, are handed to it open, of 64 MiB at most each, and are read afterwards as
an app's own words. Bun needs one file of `/proc` to start, `/proc/self/maps`, and is granted that file alone, so its
environment stays closed to it. The run that reads the Declaration is an app's process like any other, but with no way
to the server at all.

A build runs the app's code: a macro in the source runs inside the bundler. Unconfined it read the server's environment
and another app's folder. Confined, each was refused, and running other programs was refused only once execute was
narrowed, which is also what stops a lifecycle script if the installer's flag is ever left out. A build's memory limit
is the supervisor's watch, since Bun's bundler aborts under a data limit several times its real use. A stage's memory
and a build's time are Guards (1.5 GiB, or what the container has free if that is less, and 120 s to start with, ADR
0413). Measured: a build from a lockfile took 0.24 s for a small app and 3.4 s for the heaviest tried, with a peak of
822 MB in the type check.

Measured again on the service as built, in a container of 2 GB, as the most that all of a build's processes held
together: 85 MB for a small app with a page, 211 MB with a WhatsApp library, 802 MB with all of googleapis' types (83
packages). 4 MiB of dense TypeScript, the most an app may have, held 1,040 MB, and googleapis' types with 1 MiB of source
1,049 MB. Both at their most together wanted over 1.5 GiB and were ended, and the kernel killed nothing in any run. So
900 MB holds every app that seems likely, and not every one the limits let in: a build past it finishes only where the
container has the rest free, and is otherwise refused, naming the memory.

**A build waits for memory.** It starts when 900 MB of the container's limit can be freed for it, idle processes counted
as free and a build already running counted at its own 900 MB. Until then it waits in line. After 5 minutes it gives up
and says that the server has no memory free for builds (ADR 0412). While it runs its stages may always hold the 900 MB,
even when less was free as one started, and app starts leave them alone: they wait (§9). So a container of 1 GB builds
one at a time, and none builds more than two (ADR 0413). A build's files are on a disk, never in the container's memory.
Measured beside a full instance of 2 GB: without this rule the kernel ended the build in 10 of 10 runs, and with room
made first one build and two both finished in 10 of 10.

**The compose file gives the App sandbox 2 GB**, and the self-hosting guide names 1 GB as the least, for a few light
apps. In 2 GB every build ran in every run. In 1 GB apps ran as well, but a build leaves 124 MB for everything else:
beside one app with a WhatsApp client in everyday use 16 of 25 builds gave up, and beside two none starts.

### 12. Gaps in Node compatibility: the platform answers

- **The platform answers, through the build.** Every app's build includes the platform's set of fixes, so an app
  carries none for a gap the platform already knows. An app may still patch something in its own source while the
  platform has no fix yet.
- **Where the fixes live.** In the runtime part of the Authoring package: modules beside the bundle, which load before
  it. An app's source never imports them. They are stored with the Version, so a Version keeps the fixes it was built
  with and gets newer ones at its next build. Beside them is the module with the wrapper that makes the global `fetch`
  throw a `PlatformError` and the opener behind `ctx.openSocket`, one copy each (ADR 0403).
- **A fix is one small file** that holds the gap it closes, a probe that applies the patch only where the runtime
  still behaves wrongly, a test that runs the same call in workerd and in Node and compares, and the address of the
  report made upstream. One is added by a change to the product and ships with a server release.
- **No switch.** An app cannot leave a fix out. In exchange a fix is accepted only if it acts solely where the
  runtime differs from Node. A fix that closes part of a gap is accepted as long as it harms no caller, and what it
  leaves open is written in its file and in the Building guide's list of known gaps, with the way around it.
- **What the build starts from.** The list of built-in names of the polyfill preset Cloudflare maintains
  (`@cloudflare/unenv-preset` over `unenv`), always. For aliases, a reviewed list of the platform's own and not the
  preset's twelve: the fetch family (`node-fetch`, `node-fetch-native`, `cross-fetch`, `isomorphic-fetch`) to a module
  of the platform's that keeps `node-fetch`'s error classes, takes the npm package `form-data` as a body, and answers
  with a body that is a Node stream, `buffer()` and `headers.raw()`; `inherits` to the runtime's own `util.inherits`; and
  `fsevents`, an addon for macOS, to a watch that never hears anything. There is no alias for `whatwg-url`. An app cannot leave one out, and the build's report names each package an
  alias replaced.
- **Three rules of the build stay beside the preset.** A `require()` of a Node built-in inside a CommonJS package
  becomes a one-line module that asks the runtime for the built-in. Every bundle is given a module address. And
  `form-data` is taken as Node takes it: what the package brings for browsers is the browser's own `FormData`, which
  keeps no `Buffer` as a file and has no `getHeaders()`, so an upload left without its file and nothing said so.
- **Seven gaps are known**, closed by about 140 lines: `import.meta.url` undefined in a bundle;
  `promisify(generateKeyPair)` throws; `new WebSocket(url, { headers })` is not accepted; `buffer.utf8Write(text,
  offset)` throws where Node writes; a `require()` of a built-in is left as a call the runtime refuses; `rawHeaders` is
  empty in the runtime's `node:http`; and there `headers["set-cookie"]` is one joined text where Node gives a list.
- **What two of the fixes do.** A `new WebSocket` that is given headers is opened by the opener behind
  `ctx.openSocket` (ADR 0408), so its headers are sent. The fix acts only when headers are asked for, and every
  other call stays the runtime's own constructor. An answer whose `rawHeaders` is empty while `headers` is not gets
  them built from `headers`, per answer.
- **Reporting upstream.** The runtime's stated policy is that Node is the source of truth, so a difference is a bug to
  report. Whoever writes a fix reports the gap before the fix merges. The seven known gaps are reported as part of
  building the first version. `utf8Write` was already reported and is fixed in later releases
  (https://github.com/cloudflare/workerd/issues/6875), and so is `generateKeyPair` in 1.20261214.1, whose fixes here
  go with the upgrade.
- **Checking an app** against the runtime gets no new check in the first version. The build loads the bundle once
  and reads the Declaration, and the real paths are exercised in a Test run (ADR 0412).
- **Checking the platform.** Before a server release that upgrades workerd, the fixes' own tests and a small set of
  real libraries run in workerd against Node. A fix whose calls workerd answers as Node does without it fails its
  test, and is removed.
- **What an author is told.** The Building guide gets a topic for what code runs on (ADR 0409). It describes the
  Workers runtime with Node's modules added, not "Node, mostly": libraries take their Node path, because the
  runtime reports a Node version; which modules are real, which load and then throw (`child_process`,
  `worker_threads`, `http2`, `cluster`, `vm`, `dgram`, and `net` and `tls`, since raw TCP is refused, §6); the file
  system is in memory and forgets; and how to try a library, the build's own line first and then a Test run with realistic
  input, long strings included. The list of modules is what a probe of the shipped workerd wrote, and a test
  holds the topic to it. The platform keeps the list of known gaps and of the libraries it has tried in that topic.
- **When an agent meets a new gap**, the guide tells it to patch the gap in the app's own source so the person is
  not blocked, to say so in its reply, and to offer the person a report to send through the product's feedback. The
  report names the library, the call and the difference from Node, and never the app's data.

### 13. The runtime's version and its dates

- **The binary is not pinned per Version.** The server ships one workerd, upgraded with the server.
- A Version keeps the compatibility date it was built with, and its config names the Node flag explicitly (ADR
  0403).
- The date for new builds is a constant of the server release, not the day of the build, so two servers on one
  release build alike. It is never later than the date of the server's own workerd.
- A Version's date changes only by building a new Version. Nothing forces a rebuild for the runtime's sake.
- A server whose workerd is too old for a Version's date does not run it. It says so, and the Version is built again
  there. An App package is always built at the importing server's date (ADR 0403).

Measured: one bundle answered the same under every compatibility date from the one that turns the Node flag on by
default to its own, three months later, in two releases of workerd a week apart. The two releases differed in one
answer: a gap fixed in the newer one, where its probe stopped acting.

### 14. When the App sandbox is down

- Tool calls and page reads fail at once with an error that can be retried.
  The server first asks the App sandbox's address for a connection, for 2 s at most. A stopped container and a computer
  that is off refuse nothing, and without it a page read waited 15 s and a tool call 65 s.
- Steps stay queued and are tried again without counting as failures (ADR 0405).
- A schedule fires once when it is back, and what an App webhook keeps meanwhile is ADR 0406's.
- The server reports it.

### 15. Native mode

In the first version there are no Workspace apps in native mode (ADR 0060), nor on the desktop app's own server (ADR
0066), so no App sandbox runs there: nothing sets its address, and apps are off as ADR 0401 says. The App sandbox is
Linux only, and what closes an app's process is the Linux kernel's.

## Consequences

- An app can bring npm packages, keep a connection open and hold hundreds of megabytes, and an app that runs away is
  still one process to end. The cost is a process per Version: about 13 MB of its own while idle, and tens of
  milliseconds to start after it was stopped.
- The default compose file gains a service, and the image about 150 MB. A self-hosted server needs Linux 6.7 for
  apps. On an older kernel everything else works and apps are off.
- The second layer is the kernel's, so the product leans on Landlock and seccomp behaving as documented on the
  kernel it meets. That is why the App sandbox reports which case it runs under, and why an operator is advised to
  give it a machine of its own.
- The runtime is not Node. A library can load and then fail in use, as one did for every text of 40 characters or
  more. The platform now owns a set of fixes, a test of them against Node and a report upstream for each, and
  upgrading workerd is a release task of its own.
- A busy app is moved to a new process now and then, which its callers do not notice. Whatever its code kept in memory
  is gone each time.
- An honest computation longer than 4.5 s is ended like a loop. Authors break their computing up or put it in a Step.
- One call's fault ends every call its process held. They fail as retryable, and a Step that was only a neighbour
  is not charged.
- Nothing kept in memory is safe: a process is stopped when idle, when it has grown, when the instance is full, at a new
  Version and at a kill.
- An app cannot bring everything a large library holds: one that packs every API of a large client is refused at its
  build, which names the package, and importing the one API it needs fits.
- In a small container a build of a large app takes most of the memory for a few seconds. Idle apps are stopped for it,
  and an app that has to start then waits, for as long as the build when little is free. With an app in constant use
  such a container may never have room for a build.
- No raw TCP means an app talks to a database or a mail server only over HTTP or a WebSocket.
- While the App sandbox is down the server is up and every app is not.
- In the code "sandbox" already names the channel to an agent's computer (`SandboxProvider` in
  `packages/adapters/src/sandbox.ts`, and a section of the env schema). The App sandbox is another thing, with an
  adapter of its own.

What was measured, in the product's image with the App sandbox's container settings, on one x86_64 machine (Linux 7.3.7,
Landlock ABI 11) and on shared x86_64 and arm64 machines with 4 CPUs (Linux 7.0, and 6.7 and 7.1 in virtual machines):
the candidates one by one; a process's start, memory and idle cost, alone and a hundred at once; every attempt of one
app's process against another's, under each set of rules, under runc and inside gVisor; the per-app key; the memory
watch, the heap flag at five sizes and the data limit; the ceiling with idle and busy apps, in 1 and 2 GB and with three
workspaces; two builds at once; 50 to 200 calls in flight; all the memory rules together for 25 minutes, under heavy
load and an ordinary day's; the limit on computing and the sharing rule, on 4 and 8 CPUs with up to 100 looping apps,
what a kill costs the calls in flight, and three workspaces; gVisor as a Docker runtime under a container's memory and
CPU limits; a build's stages under both profiles; the gaps with and without their fixes (behind probes, none of 141
calls harmed in workerd and none of 141 changed in Node); the runtime part as one module beside the bundle and the
platform's own aliases; the preset with Bun's bundler; and an unofficial WhatsApp client library that loaded in a
confined process and dialled its service through the server's socket.

Real npm packages on the service as built, in a container of 2 GB, each installed from the public registry, built, and
asked something in workerd and in Node, talking to a stand-in. The times hold the download, and the peak is what all of
the build's processes held together. Once it had answered, the app's process held 59 MB of its own with the WhatsApp
client and 19 MB with Drive.

| Package | Packages, as packed | Bundle | Build | Peak | Asked |
| --- | --- | --- | --- | --- | --- |
| `zapo-js` 1.14.0, an unofficial WhatsApp client | 1, 1.5 MiB | 5.9 MiB | 2.9 s | 236 MB | makes keys that agree, writes and reads back a long message, makes a client; it never connects: as in Node. In the inbox of `docs/examples` it also pairs, reads a history, and gives and takes messages and files, against a stand-in for its service |
| `@googleapis/drive` 28.0.0 | 45, 2.4 MiB | 0.9 MiB | 3.3 s | 105 MB | lists, downloads, a missing file, an upload in two parts: as in Node, `node-fetch` replaced |
| `googleapis` 191.0.0, its Drive alone | 45, 24.9 MiB | 0.8 MiB | 4.1 s | 99 MB | lists: as in Node, `node-fetch` replaced |
| `googleapis` 191.0.0, all of it | 45, 24.9 MiB | 31.4 MiB | 3.8 s | 764 MB | refused, `googleapis` named with its 30.6 MiB |
| `@aws-sdk/client-s3` 3.1196.0 | 26, 1.4 MiB | 0.7 MiB | 4.3 s | 122 MB | puts and gets an object: as in Node |

`openai` 7.82.1, `axios` 1.23.0, `ky` 2.3.0, `ofetch` 1.5.1, `got` 16.3.2, `cheerio` 1.2.0, `pdf-lib` 1.17.1 and
`form-data` 4.0.7 under `node-fetch` answer as in Node too. `ws`, `undici`, `pg`, `ajv` and `axios` with its `http`
adapter build and then fail in use; `sharp` is refused as a native addon and `exceljs` for more than 100 packages. The
Building guide's topic holds that list.

Not yet measured: the CPU rules on arm64, under gVisor, with more than 8 CPUs, under real app code and under apps with
several threads; the small call beside many queued honest calls; the time let run, the small call and the least window
together; more than two apps growing at once; a replacement with a real WhatsApp account connected; the memory of the
real server's own process, where 30 MB more already decide whether 1 GB can build; the memory rules together under
gVisor, for longer than 25 minutes, or with a build on arm64; a kernel between 6.7 and 7.0; one gVisor sandbox per app;
and the supervisor as part of the real server. Every run used throwaway scripts.

## Alternatives turned down

- **An interpreter inside the server, as a routine's script has** (ADR 0317: QuickJS in WebAssembly with a 32 MiB
  memory). An app needs npm packages, open connections and far more than 32 MiB. The interpreter has no Node or web
  APIs, ran a plain loop 19 times slower than Bun, and its own memory limit did not hold when measured: with a
  32 MB limit a guest took 2 GB.
- **Every app in one workerd process**, each loaded as a worker. A loaded worker starts in 12 to 20 ms and costs
  about 2 MB. Run outside its maker's cloud it honoured no CPU or request limit, a loop in one worker stalled every
  other and only killing the process ended it, and one worker filling the heap ended the process. It is how the
  open-source app host that an app's source follows (ADR 0403) runs apps when self-hosted, where its own documents
  say to use apps one trusts. Its runtime and its way of sending everything outbound through the host are kept, and
  its shared process is not.
- **A Deno process per app.** With every permission denied nothing got through. It has no CPU or memory limit of
  its own, and no way of its own to send everything outbound through the server.
- **A Bun process per app under the same kernel rules.** It is the cheapest (8 ms, 3 to 15 MB) and open by default:
  the environment it is started with and `bun:ffi` stay available to the code under every rule tried.
- **`isolated-vm`.** Its stable release loads only under Node, and its author calls the rewrite that runs under Bun
  not ready.
- **gVisor or a micro-VM as the boundary.** Both need the host: a runtime installed in the Docker daemon, or
  `/dev/kvm`. Neither ships inside an image.
- **A sandbox of namespaces built inside the server's container.** The container's settings refuse it.
- **A connected computer as the place.** It lives outside the server's image, exists by default only on some
  self-hosted installs, and has no outbound filter by default. An app has to be up with no computer connected.
- **A data limit as the memory limit**, and **an address-space limit**. The first is coarse and absent inside gVisor.
  Under the second workerd does not start below tens of gigabytes.
- **A ping to find a process that holds the thread.** A ping waits in the same queue as honest work: it waited 230 to
  250 ms behind 16 honest callers of 10 ms, and 30 s behind 16 of 1 s. The small call of §10 is used only to spare a
  process, never to end one.
- **CPU used against finished calls, only while a call is in flight.** Beside 8 busy neighbours a looping process
  showed under half a thread and was never ended, and a loop that started after its call was answered was not seen.
- **Letting calls into a process one at a time.** It would let 16 callers of 1 s pass, and it would make every call
  that waits on a service block every other.
- **Stopping an app only once it used one second's worth of its share over its share.** It held the promise up to 93% of
  the share where the third holds up to 40%, but it once kept an honest app stopped for a whole run.
- **A higher memory limit for one process.** 512 MB was run beside the 384 with everything else alike. No honest app was
  ended and no call lost under either, so people would notice nothing in 2 GB. In 1 GB it was worse: its ceiling falls
  by 100 MB, 6 apps with a WhatsApp client fit where 8 did, and starts waited up to 4.5 s where 0.2 s was the longest.
- **Counting every answer a call was handed.** It would refuse a Step that reads page after page and keeps none.
- **Replacing the largest app in use when a build cannot start.** In 1 GB it let 25 of 25 builds run. An app with a
  WhatsApp client was ended nine times for it, and starts waited up to 4.5 s.
- **Not replacing an app again when its new process grows at once.** The watch then ended those apps instead.
- **Lowered priority, or a cgroup per app, for busy neighbours.** Lowered priority changed nothing, and the container
  may not make, freeze or limit a cgroup.
- **Each app carrying its own fixes, or a switch to leave one out.** The gap found hardest was silent in use. A fix
  that acts only where the runtime differs from Node needs no switch.
- **The fixes first inside every bundle.** In a 27 MB bundle they added about 200 ms to a load. Beside it they added
  nothing measurable.
- **The preset's twelve aliases.** They replace a package an app installed without saying so: `node-fetch` loses
  its error classes, and `whatwg-url` becomes stubs that throw where the real package works.
- **The workerd binary pinned per Version.** The compatibility date already pins behaviour, and the runtime's
  makers state that upgrading the binary never breaks code configured to an earlier date.
- **Telling authors the runtime is "Node, mostly".** Several of Node's modules load and then throw.

## Not in the first version

- Workspace apps in native mode, on the desktop app's own server, or on any system but Linux.
- One user per app, or one sandbox per app, under gVisor.
- Raw TCP from app code.
- Image, audio and video tooling inside the isolate, and native addons.
- Tests declared in an app's source that every build runs.
- Running an app's code anywhere but the App sandbox. So the opener behind `ctx.openSocket` needs no path for Node.

## Not decided here

- When the process of a Paused or Archived app is stopped once its work in flight is over. The idle rule of §7
  leaves out an app that has a Listener, and says nothing of one whose copies are all stopped.
- What proves to the App sandbox that a caller is the server when the two are on separate machines. In the compose file
  the network does it, and the self-hosting guide asks for a private one wherever it runs.
- Which real libraries make up the set run at each workerd upgrade. Two were tried so far.
- Whether a Docker install on a Mac, whose containers run on a Linux kernel in a virtual machine, has apps. The kernel
  floor is the rule, and nothing was run there.
