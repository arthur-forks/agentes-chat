# 0402. The App sandbox: an app's code runs in workerd, one confined process per Version, beside the server

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps), ADR 0005 (PostgreSQL as the only required dependency), ADR 0002 (optional
  services behind adapters), ADR 0060 (native mode), ADR 0066 (the desktop app's own server)
- Code: none is written yet. Where the decision already names a place: one more service in `docker-compose.yml` that
  runs the server's image in another role, one env var for its address in `packages/config/src/schema.ts`, an adapter
  with a fake in `packages/adapters/src`, workerd in the image (`Dockerfile`), a launcher and a supervisor that are
  the server's own code, the runtime part of the Authoring package (ADR 0403), a topic of the Building guide (ADR
  0409) and a CPU quota for the service in `SELF_HOSTING.md`. Every number below is a named constant in one file
  (ADR 0413).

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

Measured, under the rules of §3: a process answers its first call 26 to 28 ms after it is started. An idle one
shows 54 MB, of which 9.4 MB is its own, so a hundred idle processes took 943 MB and used 60 to 100 ms of CPU in
10 s. A hundred started ten at a time were all up in under a second. A call to a quiet app took a median 0.19 ms.

### 3. What closes a process from outside

The isolate is the first layer. The second is the kernel's, applied to each app's process before workerd starts:

- **Landlock with every right the kernel has**: the file rules, the scopes (signals and abstract sockets) and the
  right over Unix sockets.
- **A seccomp filter** that refuses every socket family but Unix and every call that sends a signal. A thread may
  signal only itself.
- **No `/proc` at all.**
- **The smallest file rules workerd starts under**: execute on itself and the system's libraries, read on
  `/dev/urandom` and the certificates in `/etc/ssl`, read and write on its own folder. Each process has a folder of
  its own.
- A process talks only over Unix sockets, and only to the supervisor.
- **A launcher of the server's own** applies them. The image's `setpriv` knows Landlock's file rules only, not its
  scopes or the socket right.
- **The App sandbox is never root.** Its container runs as the server's does: a non-root user, every capability
  dropped, no new privileges and a read-only root.

What the rules are for is code that has escaped the isolate and makes system calls of its own. With nothing applied
it could read another app's memory, environment and files, signal every process, call another app's tools on its
socket and speak to the server under another app's name. Docker's default seccomp profile refuses none of that.
With all of the rules above every measured attempt was refused, and the app's own things still worked: its socket
to the supervisor, a file in its own folder, a signal to itself. The launcher added 0.18 ms to a start.

### 4. The kernel floor

The floor is **Linux 6.7**, the first kernel with Landlock's rule for a TCP port, which the install stage of a build
needs (§11). What keeps apps off each other's sockets depends on the kernel:

| Kernel | What keeps apps off each other's sockets |
| --- | --- |
| 7.1 and later | Landlock's right over Unix sockets |
| 6.7 to 7.0 | a key per app, which every call into the process and everything it sends out must carry |
| below 6.7, or no Landlock | the App sandbox refuses to start; apps are off and the screens say so |

- The key is checked by two small workers of the platform in each process's config. One refuses any call that does
  not carry the key. The other adds it to everything outbound. The key sits in the process's own folder, which the
  file rules keep from every other app. Measured: it adds 0.07 ms to a call and 19 MB to a process, and a start
  takes 37 to 45 ms.
- Below 6.12 Landlock has no scopes. Signals are then closed by the filter alone, and nothing in the container
  listens on an abstract socket.
- The App sandbox reports which of these cases it runs under, to the server's log and to what the operator reads
  (ADR 0414).

### 5. The layers, and what an operator is told

- On agentes.chat Cloud the product guarantees two layers, the isolate and the kernel's confinement, in a container
  that holds no secrets.
- **The third layer an operator is advised to add is separate machines**: the App sandbox on a host or a VM of its
  own. That works because the server finds it by an address.
- **Not gVisor around the App sandbox.** Inside gVisor there is no Landlock, so the App sandbox refuses to start
  there. Measured inside it: two apps of one user could read each other's memory, files and sockets with only the
  filter between them, a data limit did nothing, and many small apps filling the container's memory limit ended the
  whole container at once.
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

- A process starts on the app's first call and serves all its calls at once, up to 100 in flight per app.
- It is stopped after 5 minutes idle, unless the app has a Listener.
- **Code must not count on memory kept between calls.** What it needs after a restart goes in the App database.
- When a new Version goes live, a new process takes the new calls. The old one gets no more, and is ended with its
  last call, after 30 minutes at most. An older Version's process is started again on demand for the Durable
  executions that stay on it.
- **A pause or an archive kills nothing** (ADR 0414). Steps and handlers that are running finish within their own
  time limit (ADR 0405), a Listener's copy gets its signal and its 10 s (ADR 0407), and nothing new starts. A Paused
  app's process still serves the reads of the people on its page (ADR 0401).
- **Processes are killed at once only where ADR 0414 says code is**: at a deletion, an App hold and a suspension.

The 100, the 5 minutes and the 30 minutes are Guards and starting values that nothing measured (ADR 0413).

### 8. Cutting off a call, and killing a process

- **A call has a time limit by its kind**, and its input and its answer have a size limit (ADR 0413). When a call
  or a Step passes its time, the App sandbox closes that call's connection. It alone stops and the app's other
  calls go on. Measured: a call given up by its caller sent nothing more, and a second call in the same process ran
  to its end.
- **A process is killed** when it passes the memory limit (§9) or the limit on computing (§10). Every call it held
  fails with an error that can be retried. Measured: a kill took 5 to 10 ms, and a new process answered 61 ms after its
  start.
- **The App sandbox cannot tell which call was at fault.** Tool calls and page reads fail and can be tried again.
  Steps that were in flight run again one at a time, and only a Step running alone when a kill happens again is
  charged a failed attempt (ADR 0405).
- **Kills in a row.** Five kills in a row, with no process lasting 5 minutes, leave the app's Listeners Halted
  together. An app with no running Listener, or one killed five more times after that, is Paused by the platform
  and its owner is told (ADR 0401, ADR 0407). A Listener is the only thing that starts a process again by itself, so
  it is stopped first. The numbers are starting values (ADR 0413).
- **A process that vanishes without the supervisor ending it is the platform's fault.** Its calls fail as
  retryable, it does not count toward the app's kills, and the operator is told.

### 9. Memory

- **The limit is the supervisor's watch.** It reads each process's memory every 50 ms and kills the process past
  384 MB. V8's heap is held to 256 MB by its own flag, so that code filling the heap meets V8's limit before the
  watch.
- A limit on the process's data (`prlimit --data`) stays only as a far backstop on app processes, at 2 GiB. It is
  never set on a build.
- **Why a watch.** A data limit is far from what it lets an app hold: under one of 1,024 MB an app filling typed
  arrays was refused at 400 MB and under one of 576 MB at 32 MB, workerd does not start under 512 MB, and inside
  gVisor the limit does nothing. V8's flag, with the heap at 128 MB, ended a process that filled its heap at 190 MB,
  and it does not count typed arrays. One read of a process's memory took 3.4 µs. Reading every 10 to 50 ms, the
  watch let a process pass its limit by 2 to 16 MB; reading every 250 ms, by up to 153 MB.
- **A ceiling on the sum.** The supervisor keeps the sum of its processes' memory against a ceiling under its
  container's limit: three quarters of the limit, with at least 300 MB held back. It is an Instance setting (ADR
  0413).
- Before starting or waking an app that would pass the ceiling, the supervisor stops the idle process used longest
  ago, taken first from the workspace that holds the most memory. With none idle it refuses the call with
  `rate_limited`, and the server can try another instance.
- **Nothing else counts processes.** There is no limit on running processes per workspace or in total. The ceiling
  alone decides how many run.
- **Why a ceiling.** At the container's own limit the kernel ended a few apps, not the newest, with nothing told
  first: 108 idle apps ran in 1 GB before it ended three.

The 384 MB, the 256 MB, the 2 GiB, the three quarters and the 300 MB are starting values. The watch and its pace
were measured, with a limit of 256 MB. These values were chosen after it and have not been run.

### 10. CPU

**A limit on unbroken computing.** A process is killed when its main thread was on a CPU or waiting for one for 0.9
of the last 5 s and it finished no call in that time. The time is wall time less the supervisor's own stops. It is
killed under the rules of §8.

- **What it counts.** Time on a CPU plus time waiting for one, read from the main thread. Counting CPU used alone
  killed nothing once CPUs were short.
- **What it is.** A limit on computing, not a rule against loops alone. An app may compute at most 5 s on end without
  finishing a call, with all its calls in flight counted together. An honest call longer than that is ended too,
  and so is a batch of honest callers whose work together is longer.
- **No call needs to be in flight.** The same limit holds for a call, a Listener and work left running after an
  answer.
- **Calls are not let into a process one at a time.** Every call that waits on a service would block every other,
  and a Listener's call is always in flight.
- **For authors.** The Building guide says: no more than 5 s of unbroken computing anywhere, and heavy computing
  belongs in a Step, where a retry runs alone (ADR 0409).

**Busy neighbours.** Once apps together use 0.75 of the instance's CPUs, the supervisor shares them: between
workspaces first, then between each workspace's apps. An app that asks for more than its share runs for one window
in every 100 ms, as long as its share allows, and is stopped for the rest.

- **The promise.** An app using up to a third of its fair share is never stopped. Above that it may be stopped for
  part of a period. No call fails because of a stop: it is answered on resume.
- **Workspaces share first**, by the same rule as apps. On a server with one workspace nothing changes.
- **How it acts.** By stop and continue signals only. The windows of the stopped apps follow one another round the
  period. Lowered priority is not used. The rule takes 0.3 to 0.55 s to start acting, which is accepted.
- **The container gets a CPU quota, not pinned CPUs**, and the self-hosting guide says so. The rule reads the
  instance's CPUs from the quota, or from the machine's count when none is set.

**What else limits computing.** A workspace's sandbox CPU seconds a day are a Workspace limit, at which its apps are
Paused until the day turns (ADR 0401, ADR 0413). There is no CPU allowance per app over a window.

The 0.9, the 5 s, the 0.75, the 100 ms and the third are starting values. Measured on 4 CPUs: a process looping
alone was killed 5,039 ms after it started, and counting time waiting for a CPU it was killed in 5 of 5 runs beside 8
busy neighbours and in 40 of 40 under the sharing rule. Processes that loop showed 0.99 to 1.00 of a thread and
honest waiting ones at most 0.57. Under a quota the sharing rule brought a quiet app's slowest calls from 53 to
71 ms down to 0.4 ms beside 8 and 20 looping apps, and on pinned CPUs about half of that. An honest busy app at a
third of the level was never stopped, and at the level it was stopped in 145 of 195 periods. At 1.0 of the CPUs the
rule never acted. A second workspace's busy apps got 0.11 of a thread where they wanted 0.4 when every app counted
alike, and 0.42 with workspaces sharing first. One reading of CPU and memory took 0.53 ms for 100 processes and
1.84 ms for 300. The whole supervisor, reading every 50 ms, used 2.6% of one CPU for 100 processes and about 7% for
300.

### 11. The build's confinement

A Version is built in the App sandbox, never in the server's process and never in a process that runs apps. Each
stage is a short-lived confined process of its own (ADR 0403 says what the stages do). There are two profiles:

- **The bundle, the run that reads the Declaration and the type check**: confined like an app, with execute
  narrowed to Bun and the system's libraries, no network, a time limit and the memory watch.
- **The install**: the same, plus stream sockets, one TCP port to the server's mirror, and write access to the
  working folder and the installer's cache. Landlock limits the port and the network limits the address. Lifecycle
  scripts never run.

A build runs the app's code: a macro in the source runs inside the bundler. Unconfined it read the server's
environment and another app's folder. Confined, each was refused, and running other programs was refused only once
execute was narrowed, which is also what stops a lifecycle script if the installer's flag is ever left out. A
build's memory limit is the supervisor's watch, since Bun's bundler aborts under a data limit several times its
real use. A stage's memory and a build's time are Guards (1.5 GiB and 120 s to start with,
ADR 0413). Measured: a build from a lockfile took 0.24 s for a small app and 3.4 s for the heaviest tried, with a
peak of 818 MB in the type check.

### 12. Gaps in Node compatibility: the platform answers

- **The platform answers, through the build.** Every app's build includes the platform's set of fixes, so an app
  carries none for a gap the platform already knows. An app may still patch something in its own source while the
  platform has no fix yet.
- **Where the fixes live.** In the runtime part of the Authoring package, built as one module beside the bundle,
  which the bundle imports first. An app's source never imports it. It is stored with the Version, so a Version
  keeps the fixes it was built with and gets newer ones at its next build. The same module holds the wrapper that
  makes the global `fetch` throw a `PlatformError` and the opener behind `ctx.openSocket`, one copy each (ADR
  0403).
- **A fix is one small file** that holds the gap it closes, a probe that applies the patch only where the runtime
  still behaves wrongly, a test that runs the same call in workerd and in Node and compares, and the address of the
  report made upstream. One is added by a change to the product and ships with a server release.
- **No switch.** An app cannot leave a fix out. In exchange a fix is accepted only if it acts solely where the
  runtime differs from Node. A fix that closes part of a gap is accepted as long as it harms no caller, and what it
  leaves open is written in its file and in the Building guide's list of known gaps, with the way around it.
- **What the build starts from.** The list of built-in names of the polyfill preset Cloudflare maintains
  (`@cloudflare/unenv-preset` over `unenv`), always. For aliases, a reviewed list of the platform's own and not the
  preset's twelve: the fetch family (`node-fetch`, `node-fetch-native`, `cross-fetch`, `isomorphic-fetch`) to a
  module of the platform's that keeps `node-fetch`'s error classes, and `inherits` and `fsevents` as the preset has
  them. There is no alias for `whatwg-url`. An app cannot leave one out, and the build's report names each package
  an alias replaced.
- **Two rules of the build stay beside the preset.** A `require()` of a Node built-in inside a CommonJS package
  becomes a one-line module that asks the runtime for the built-in. And every bundle is given a module address.
- **Six gaps are known**, closed by about 130 lines: `import.meta.url` undefined in a bundle;
  `promisify(generateKeyPair)` throws; `new WebSocket(url, { headers })` is not accepted;
  `buffer.utf8Write(text, offset)` throws where Node writes; a `require()` of a built-in is left as a call the
  runtime refuses; `rawHeaders` is empty in the runtime's `node:http`.
- **What two of the fixes do.** A `new WebSocket` that is given headers is opened by the opener behind
  `ctx.openSocket` (ADR 0408), so its headers are sent. The fix acts only when headers are asked for, and every
  other call stays the runtime's own constructor. An answer whose `rawHeaders` is empty while `headers` is not gets
  them built from `headers`, per answer.
- **Reporting upstream.** The runtime's stated policy is that Node is the source of truth, so a difference is a bug
  to report. Whoever writes a fix reports the gap before the fix merges. The six known gaps are reported as part of
  building the first version.
- **Checking an app** against the runtime gets no new check in the first version. The build loads the bundle once
  and reads the Declaration, and the real paths are exercised in a Test run (ADR 0412).
- **Checking the platform.** Before a server release that upgrades workerd, the fixes' own tests and a small set of
  real libraries run in workerd against Node. The run lists the probes that found nothing, and those fixes are
  removed.
- **What an author is told.** The Building guide gets a topic for what code runs on (ADR 0409). It describes the
  Workers runtime with Node's modules added, not "Node, mostly": libraries take their Node path, because the
  runtime reports a Node version; which modules are real, which load and then throw (`child_process`,
  `worker_threads`, `http2`, `cluster`, `vm`, `dgram`) and which are client-only (`net`, `tls`); the file system is
  in memory and forgets; and how to try a library, the build's own line first and then a Test run with realistic
  input, long strings included. The table of modules is generated at each server release by probing the shipped
  workerd. The platform keeps the list of known gaps and of the libraries it has tried in that topic.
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
- Steps stay queued and are tried again without counting as failures (ADR 0405).
- A schedule fires once when it is back, and what an App webhook keeps meanwhile is ADR 0406's.
- The server reports it.

### 15. Native mode

In the first version there are no Workspace apps in native mode (ADR 0060), nor on the desktop app's own server (ADR
0066), so no App sandbox runs there: nothing sets its address, and apps are off as ADR 0401 says. The App sandbox is
Linux only, and what closes an app's process is the Linux kernel's.

## Consequences

- An app can bring npm packages, keep a connection open and hold hundreds of megabytes, and an app that runs away is
  still one process to end. The cost is a process per Version: about 9 MB of its own while idle, and tens of
  milliseconds to start after it was stopped.
- The default compose file gains a service, and the image about 150 MB. A self-hosted server needs Linux 6.7 for
  apps. On an older kernel everything else works and apps are off.
- The second layer is the kernel's, so the product leans on Landlock and seccomp behaving as documented on the
  kernel it meets. That is why the App sandbox reports which case it runs under, and why an operator is advised to
  give it a machine of its own.
- The runtime is not Node. A library can load and then fail in use, as one did for every text of 40 characters or
  more. The platform now owns a set of fixes, a test of them against Node and a report upstream for each, and
  upgrading workerd is a release task of its own.
- An honest computation longer than 5 s is ended like a loop. Authors break their computing up or put it in a Step.
- One call's fault ends every call its process held. They fail as retryable, and a Step that was only a neighbour
  is not charged.
- Nothing kept in memory is safe: a process is stopped when idle, when the instance is full, at a new Version and
  at a kill.
- No raw TCP means an app talks to a database or a mail server only over HTTP or a WebSocket.
- While the App sandbox is down the server is up and every app is not.
- In the code "sandbox" already names the channel to an agent's computer (`SandboxProvider` in
  `packages/adapters/src/sandbox.ts`, and a section of the env schema). The App sandbox is another thing, with an
  adapter of its own.

What was measured, on one x86_64 machine (Linux 7.3.7, Landlock ABI 11) in the product's image with the App
sandbox's container settings and 4 CPUs: the candidates one by one; a process's start, memory and idle cost, alone
and a hundred at once; every attempt of one app's process against another's, under each set of rules, under runc
and inside gVisor; the per-app key; the memory watch at three paces and the data limit at six sizes; the limit on
computing and the sharing rule as first written, which is what rewrote them; gVisor as a Docker runtime under a
container's memory and CPU limits; a build's stages under both profiles; the six gaps with and without their fixes
(behind probes, none of 141 calls harmed in workerd and none of 137 changed in Node); the preset with Bun's bundler;
and an unofficial WhatsApp client library that loaded in a confined process and dialled its service through the
server's socket.

Not yet measured: anything on arm64, where the filter's system call numbers differ; any real kernel between 6.7
and 7.0, whose cases were read off one newer kernel with a right left unasked; the memory limit, the heap flag and
the backstop at their chosen sizes, and whether code that fills the heap fails as an error before the kill; the
ceiling with mixed and busy apps and with several workspaces; the limit on computing with no call in flight, and what
a kill costs the calls in flight; a higher line for the promise than a third; the sharing rule on more than 4 CPUs,
with more than 20 busy apps or with three workspaces, so the 0.75 stays a fraction on every machine until a larger
one is run; both CPU rules under real app code and under apps with several threads; several builds at once; a
hundred calls in flight in one process; the runtime part as one module, the platform's own aliases and the fix for
`rawHeaders`; one gVisor sandbox per app; and the supervisor as part of the real server. Every run used throwaway
scripts, and no run of the CPU rules lasted longer than 35 s.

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
- **A ping to find a process that holds the thread.** A ping waits in the same queue as honest work: it waited 230
  to 250 ms behind 16 honest callers of 10 ms, and 30 s behind 16 of 1 s.
- **CPU used against finished calls, only while a call is in flight.** Beside 8 busy neighbours a looping process
  showed under half a thread and was never ended, and a loop that started after its call was answered was not seen.
- **Letting calls into a process one at a time.** It would let 16 callers of 1 s pass, and it would make every call
  that waits on a service block every other.
- **Lowered priority, or a cgroup per app, for busy neighbours.** Lowered priority changed nothing, and the
  container may not make, freeze or limit a cgroup.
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
- The name of the env var that holds the App sandbox's address, and how the image is told to start in the
  sandbox's role. Today the image's roles are `all` and `worker`, chosen by `SERVER_ROLE`.
- What proves to the App sandbox that a caller is the server when the two are on separate machines. In the compose
  file the network does it.
- What the launcher is written in and how it is built for each architecture. The image has no compiler.
- Which real libraries make up the set run at each workerd upgrade. Two were tried so far.
- Whether a Docker install on a Mac, whose containers run on a Linux kernel in a virtual machine, has apps. The
  kernel floor is the rule, and nothing was run there.
- What changes if arm64 measures differently.
