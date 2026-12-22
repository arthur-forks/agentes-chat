# The App sandbox's confinement, measured

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never
merged. The question: does one workerd process per app version, closed from outside by Landlock, a seccomp filter and
resource limits, hold against code that has escaped the isolate, and what does it cost?

Every number is from one machine: x86_64, 12 cores, 31 GB, Linux 7.3.7 (Landlock ABI 11), Docker 29.9.3 with runc, the
product's image (Debian trixie, Bun 1.4.4, user 1000) and workerd 1.20261209.1. The container has the App sandbox's
settings: `--network none --cap-drop ALL --security-opt no-new-privileges --read-only`, a tmpfs for `/tmp`, 4 CPUs.
Raw output: `out/x86_64-runc-here/` and `out/x86_64-gvisor-here/`.

## What was not measured

- **arm64.** Measured since on GitHub's runners: `../arm64/README.md`. When this was written: there is no arm64 machine here and no emulation (an arm64 binary answers `exec format error`; emulating
  the processor in user space would not exercise an arm64 kernel's Landlock or seccomp anyway). The workflow that
  would run the suite on `ubuntu-24.04` and `ubuntu-24.04-arm` (`.github/workflows/research-app-sandbox.yml` on this
  branch) never started on a push, and starting it by hand was refused by GitHub with `HTTP 422: Actions has been
  disabled for this repository`, while the repository's and the organization's Actions settings both read enabled.
  The helpers build for aarch64 and the workflow is ready to run as it is.
- **gVisor on the machine's own Docker.** The machine's Docker has no `runsc` runtime and its configuration was left
  alone. Section 9 ran gVisor as a Docker runtime inside a second Docker (the `docker:dind` image, privileged, started
  with `--add-runtime runsc=...`), so its containers sit one cgroup level deeper than they would on a host. Sections 1
  to 8 ran gVisor without root (`runsc do`, release 20261207.4) over the image's files, with four cores given by
  `taskset` and no memory limit.

## How to run it

`deps/` needs `bun install` (workerd and one real library). The two helpers in `c/` are built static into
`bin/cage-<arch>` and `bin/attack-<arch>`. Then `./run.sh <script.ts> [docker flags]` runs one script in the image,
`./ci.sh <label>` all of them, `./gvisor.sh <script.ts>` one inside gVisor (`RUNSC` and `ROOTFS` set).
`./docker-gvisor.sh` and `./docker-gvisor-fit.sh` are section 9's runs, for a Docker that has the `runsc` runtime.

- `c/cage.c`: the launcher. Applies Landlock by the kernel's ABI, no-new-privileges and a seccomp filter, then runs
  the command. It stands in for what the server's supervisor would do before it starts workerd.
- `c/attack.c`: code escaped from one app, as plain system calls against another app's process.
- `sbx.ts`: starts an app (a folder with its config, its code, the server's socket and its own socket) under a named
  set of rules.

## 1. gVisor and arm64

gVisor has **no Landlock**: `landlock_create_ruleset` answers `ENOSYS` (it reports kernel 4.19). Inside one gVisor
sandbox, what separates two apps is only the seccomp filter and whatever the users and file modes give. The whole
suite ran inside it; its numbers are beside runc's below. arm64: not measured (above).

## 2. What one app's process can do to another's

The attacker and the victim are two app processes of the same user in one container. `out/*/e1-attack.txt` holds the
whole table. With nothing applied every attempt works, Docker's default seccomp profile included (it refuses none of
them).

| Attempt | Closed by |
| --- | --- |
| Read the victim's memory: `/proc/<pid>/mem`, `ptrace`, `process_vm_readv` | Landlock, any ABI: a process in one Landlock domain may not trace one in another. The filter refuses the system calls too |
| `/proc/<pid>/environ`, `maps`, `cwd`, `root`, and the supervisor's `environ` | The same Landlock rule |
| `/proc/<pid>/cmdline` and the list of its open files | No read rule on `/proc`, or one on the process's own `/proc/<pid>` only. workerd runs without `/proc` |
| The victim's code, config and folder (read, create, move its socket) | Landlock's file rules: one folder per process |
| Signals to the victim, the supervisor, or every process (`kill`, `tgkill`, `pidfd_send_signal`) | Landlock's signal scope (ABI 6, Linux 6.12), or the filter: `kill`, `tkill`, `pidfd_open` and the rest refused, `tgkill` allowed only at itself |
| **Calling the victim's tools on its socket, and speaking to the server as the victim** | Landlock's right over pathname Unix sockets (ABI 9, which this kernel has), or one user per app with the folder at mode 0700, or a key (below). The file rules of older ABIs do not cover `connect` |
| An abstract Unix socket outside | Landlock's abstract-socket scope (ABI 6) only. Nothing in the container listens on one today |
| `socket(AF_INET)`, `AF_INET6` | The filter (as first measured) |
| `socket(AF_NETLINK)` and every other family | A stricter filter: any family but `AF_UNIX` refused |

With all of it (`best` in the scripts: every Landlock right the kernel has, the process's own `/proc` only, the
strict filter) every attempt is refused and the app's own things still work: its socket to the server, a file in its
own folder, a signal to itself.

**The two socket attempts are the finding.** Under the rules first measured, an escaped app could call another app's
tools and speak to the server under the other app's name. On a kernel older than Landlock ABI 9 the file rules do
not stop it. Two closures were measured for those kernels:

- **A key.** Two small platform workers in each app's config: one refuses any call that does not carry the app's key
  and strips it, the other adds the key to everything outbound. The key is in the config file, which Landlock keeps
  from the other apps. An attacker reaching either socket gets "refused: no key". Cost: a call goes from 0.096 to
  0.163 ms (median), about 19 MB more RSS, a start takes 37 to 45 ms instead of 26 to 28, outbound WebSockets
  still work
  (`e2-gate.txt`).
- **One user per app**, the supervisor being root: folders at 0700 refuse both sockets and the files with no Landlock
  at all (`e10-uids-*.txt`). Users alone leave a signal to "everything it may signal" returning success (by the
  kernel's rule it reaches its own user's processes only, which was not checked here), `pidfd_open`, `cmdline` and internet sockets, which the filter closes.

**Inside gVisor** the filter closes signals, `ptrace`, `process_vm_readv` and the socket families, and nothing else:
the victim's memory through `/proc/<pid>/mem`, its environment, its files and both its sockets stay open to another
process of the same user. The key does not help there by itself, since the config file that holds it can be read.
One user per app plus the filter closes everything but `cmdline` (24 attempts refused). So under gVisor the apps
need one user each, or one gVisor sandbox each.

The smallest file rules workerd starts under: execute on itself and the system's libraries, read on `/dev/urandom`
and the certificates in `/etc/ssl`, read and write on its own folder. The launcher adds 0.18 ms to a start; a start
to the first answer is 26 to 28 ms under every set of rules (`e9-minimal.txt`). The image's `setpriv` knows
Landlock's file rules only, not its scopes or the socket right, so the launcher has to be the server's own.

## 3. A hundred processes at once

`e3-hundred.txt`, runc unless said.

- **Memory.** Each idle process shows 54 MB RSS, but 9.4 MB of it is its own (PSS): a hundred grew the container by
  943 MB. Inside gVisor each shows 136 MB; from the host, a hundred cost about 3.0 GB of PSS over the empty sandbox's
  0.14 GB, and the host's available memory fell by about 1 GB (`e11-host-memory.txt`).
- **Idle cost.** A hundred idle processes use 60 to 100 ms of CPU in 10 s (290 ms inside gVisor). Three threads each.
- **Start.** One after another: 26 to 28 ms each (37 ms in gVisor). A hundred, ten at a time: all up in 0.8 to
  0.95 s (1.8 s in gVisor). All at once: 1.0 s (2.1 s). One started while eight neighbours loop: 91 ms (365 ms).
- **Busy neighbours.** Calls to 20 quiet apps take a median 0.19 ms, p99 0.4 ms. With as many neighbours looping as
  the container has CPUs (4), p99 is 2 ms. Past that the container's CPU quota throttles everyone: 8 looping, p99
  52 ms; 20 looping, p99 69 ms, the worst 95 ms. `nice 19` on the loopers changes nothing. A supervisor that pauses
  each looper 80% of the time brings p99 back to 0.8 to 3.7 ms.

## 4. The memory cap

`e4-memory.txt`, `e5-cpu.txt`.

- workerd does not start under `prlimit --data` of 512 MB (V8 cannot reserve its code range) and starts at 576 MB.
- The data limit is far above what it lets the app hold, and not by a fixed amount: a typed-array bomb is refused
  (`RangeError`, the process lives) at 32 MB under 576, 80 MB under 640 and 704, 144 MB under 768, 400 MB under
  1,024. With no limit it held 2,048 MB.
- A heap bomb ends the process either way (V8 aborts), at a peak of 71 MB RSS under 576, 217 under 768, 448 under
  1,024. V8's own `--max-old-space-size=128` ends it at 190 MB with or without a data limit.
- **A supervisor reading RSS and killing is the better cap.** One read is 3.4 µs. Killing past 256 MB, it overshoots
  by 2 to 16 MB reading every 10 or 50 ms, and by up to 153 MB at 250 ms, because a typed-array bomb grows about
  1.2 GB a second. It gives one number that means what it says, and it works inside gVisor.
- **Inside gVisor `prlimit --data` does nothing**: workerd starts under 512 MB and the typed-array bomb holds
  2,048 MB under any limit. Only the watch (over by 8 to 147 MB) and the V8 heap flag work there.

So: the V8 heap flag for the heap, a watch every 10 to 50 ms for everything, and the data limit at most as a far
backstop on runc.

## 5. CPU: reading, pausing, resuming

`e5-cpu.txt`.

- A process's CPU time read from `/proc/<pid>/stat` is exact enough to meter: a 2,000 ms loop reads 1,990 ms; one
  read is 5.6 µs (14 to 19 µs in gVisor).
- `SIGSTOP` pauses it (state `T`, 0 ms of CPU while paused) and `SIGCONT` resumes it where it was.
- A call made while paused is answered on resume. If the caller gives up first, the next call after resuming works.
- Timers run on the wall clock: at resume, time has moved on for the app.
- An open outbound WebSocket across a 2 s pause loses nothing: 39 messages sent, 39 received, 21 of them together on
  resume, no close on either side. The server's side buffers, so a long pause is the server's memory to bound.

## 6. An outbound WebSocket after its call is given up

`e6-websocket.txt`, `e6b-more.txt`. **It is not closed.** A call that only awaits requests stops when its caller
gives up. A call that holds an outbound WebSocket keeps running to its own end: 40 messages over 40 s after the
caller left, then closed by the app itself, whether the call awaited it or handed it to `waitUntil`. Other calls to
the process change nothing. What ends it: the server closing its end (the app sees it at once and the process keeps
answering), or killing the process (the server sees the close in 2 to 7 ms). So the server, which is the other end of
every outbound connection, is what must close a connection whose call is over.

## 7. The thread rule

`e7-thread.txt`, `e6b-more.txt`. A ping is one more call, and workerd answers calls in turn on one thread. **A ping
measures how long the queue is, not who holds the thread.**

- An endless loop is found in a median 0.8 to 1.1 s with a ping every second and 250 ms of patience, 1.5 s with 1 s
  of patience, 5.2 to 5.8 s asking for three misses in a row. Kill and reap take 5 ms.
- An honest busy app trips it: with 16 callers of 10 ms of work each, or 4 of 50 ms, a ping waits 230 to 250 ms;
  with 16 of 50 ms or 4 of 200 ms, 1.2 s; with 16 of 200 ms, 5 s; with 16 of 1 s, 30 s. Nothing comes back at all
  for 3 s and 16 s in the last two, since answers leave in batches.
- What tells the two apart is the process's CPU time against its answers: an app that holds the thread burns CPU and
  finishes no call; a busy honest one keeps finishing calls. Both readings are cheap (section 5).

## 8. The build as a confined Bun child

`e8-build.txt`. `Bun.build` runs as a child under the same launcher: read on the source and Bun, write on the output
folder alone, execute on Bun and the system's libraries alone, the strict filter.

- A small app builds in 6 ms, a real 5.6 MB library in 130 to 150 ms with a peak of 120 MB RSS, the same confined or
  not (141 to 161 ms in gVisor).
- **A build runs the app's code**: a macro in the source runs at build time. Unconfined it read the server's
  environment and another app's folder, wrote where it liked, signalled the server and ran programs. Confined, each
  is refused. Running other programs is refused only when execute is narrowed to Bun and the libraries.
- Time: `prlimit --cpu=5` ends a looping macro at 5.0 s; the supervisor's own kill at 3 s works as well.
- Memory: Bun aborts under a data limit of 512 MB or less and builds under 768 MB and above; a macro that eats
  memory under a 2,048 MB data limit failed the build at 1.3 GB RSS. The RSS watch of section 4 is the tighter cap.
- Inside gVisor the build has no Landlock and the data limit does nothing: there the macro is confined only by what
  the sandbox itself holds. One memory-eating macro reached 19.5 GB of reported RSS before the wall-clock kill.

## 9. gVisor run by Docker, under the container's limits

`e12-container-limits.ts`, `e13-fit.ts` and the whole suite again, with `--runtime=runsc`. Raw output:
`out/x86_64-gvisor-docker/` (the suite, 10 GB and 4 CPUs), `out/x86_64-gvisor-docker-1g-4cpu/`,
`out/x86_64-gvisor-docker-1g-1cpu/`, `out/x86_64-gvisor-docker-2g-4cpu/`, and the same four under runc
(`x86_64-runc-docker-*`) run beside them. Docker 29.10.2, cgroup v2, gVisor release 20261207.4.

**What is the same as gVisor without root.** The attack table is line for line the same (38 lines): no Landlock, the
filter closes signals, `ptrace`, `process_vm_readv` and the socket families and nothing else. The gate, the WebSocket
rules, the thread rule, pausing and the build give the same answers. Times are the same or a little lower: a start
is 31 ms (37 without root), a hundred ten at a time are up in 1.5 s (1.8 s).

**What the driver can read.** Nothing of the cgroup: `/sys/fs/cgroup/memory.max`, `memory.current`, `memory.events`,
`cpu.max` and `cpu.stat` are not there. The limits show another way: `MemTotal` is the container's memory limit
(1,024 MB under `--memory 1g`, where runc shows the machine's 31,914 MB), `MemAvailable` falls as the limit fills and
reads 0 when it is full, and the CPUs seen follow the quota (2 under `--cpus 1`, 4 under `--cpus 4`, where runc shows
the machine's 12).

**The CPU quota holds, and gVisor's own work is charged to it.** Eight apps looping for 2 s at once:

| Quota | runc | gVisor |
| --- | --- | --- |
| `--cpus 1` | 2,020 ms of CPU between them (1.01 CPUs) | 1,250 ms (0.60 CPUs) |
| `--cpus 4` | 8,100 ms (4.05 CPUs) | 5,040 ms (2.46 CPUs) |

One app looping alone gets its whole second of CPU a second in both (1,910 to 1,990 ms of 2,000). So under gVisor the
apps get about 60% of the quota when they fill it. Calls to 20 quiet apps (4 CPUs): with nobody busy a median 0.27 ms,
p99 0.5 ms; with 4 neighbours looping p99 20 ms (runc: 2 ms); with 8, p99 64 ms (runc: 52 ms); with 20, a median
9.6 ms and p99 93 ms (runc: 0.84 ms and 69 ms). Pausing each looper 80% of the time brings the median back to 0.27 ms
and p99 to 3.7 to 16 ms. How often the quota throttled cannot be read from inside.

**One app that eats memory is ended alone.** With no limit of its own, beside a neighbour, in a 1 GB container:

| | runc | gVisor |
| --- | --- | --- |
| Typed-array bomb to 4,096 MB | ended by `SIGKILL` after 1.0 s | ended by `SIGKILL` after 1.2 to 1.3 s |
| Heap bomb | ended by `SIGKILL` after 4.8 to 12 s | ended by `SIGKILL` after 5.9 to 8.4 s |
| The neighbour and the driver | alive, the neighbour answers | alive, the neighbour answers |
| What the driver can read of it | `memory.events`: `oom_kill` counts up | nothing |

In both it is the kernel's memory cgroup that ends it. The kernel's log names the process it picked: under runc
`workerd`, under gVisor a process named `gvisor_sentry` with 40 kB of memory of its own and the app's memory mapped
as shared (1 GB of it for the typed-array bomb). That is read here as the host process gVisor keeps for the one app,
which is why the rest of the sandbox goes on; the log does not say so itself.

`prlimit --data` still does nothing inside gVisor: under any data limit the typed-array bomb to 2,048 MB runs until
the container's 1 GB ends it (1.1 to 1.2 s), and the heap bomb until 5.6 to 5.8 s. V8's `--max-old-space-size=128`
ends the heap bomb by itself at 274 MB (exit code 1, 1.6 to 1.9 s), and the watch on RSS kills a typed-array bomb at
263 MB reading every 10 ms, 281 MB every 50 ms, 398 MB every 250 ms: both as without a container limit. In the
suite's 10 GB container a build's macro that eats memory was ended at 10.4 GB after 5.1 s, the driver alive.

**Many small apps filling the limit end the whole container.** Idle apps started one after another until the limit:

| | runc | gVisor |
| --- | --- | --- |
| 1 GB | 108 running; the kernel ended 3 at once, none of them the newest (the first was the 21st started); the driver and the others went on | the container was ended (exit 137) between the 90th and the 100th |
| 2 GB | 217 running; 2 ended (the first was the 70th); the rest went on | the container was ended between the 200th and the 210th |
| Each idle app costs | 9.4 MB | 9.0 MB, over about 220 MB that the sandbox takes before any app |

Under gVisor the kernel's log names `gvisor_sentry` again, this time one with 46 to 82 MB of memory of its own where
an app's had 40 kB: read here as the sandbox's main process. With every app the same small size, no app is larger than
it. Whatever runs inside goes with it, the driver too, and nothing inside is told first.

The 9 MB an idle app costs under Docker is not the 30 MB that section 3 read from the host for gVisor without root
(3.0 GB of PSS for a hundred). The two runs differ in how the sandbox is started and in what is counted, and which of
them explains it was not found out. The limit's own count is the one that decides when a container ends.

## What follows for the design

1. The rules first measured were not enough: add the socket right and the scopes where the kernel has them, the
   stricter filter everywhere, and no `/proc`.
2. A kernel older than Landlock ABI 9 needs the key or one user per app to keep apps off each other's sockets. Which
   kernels are supported, and which of the two, is a decision.
3. gVisor does not carry this design as it is: no Landlock and no data limit inside it. Apps under gVisor need one
   user each plus the filter, or a sandbox each.
4. Memory is capped by a watch on RSS and V8's heap flag; CPU by reading the process's time, pausing and killing.
   A container's CPU quota is shared pain: past it every app slows, so loopers must be paused or killed by the
   supervisor.
5. The server must close an outbound connection when the call that owns it is over, and bound what it buffers for a
   paused app.
6. A ping alone is the wrong thread rule: read CPU time and finished calls together.
7. The build must run confined, with execute narrowed, a time limit and the memory watch.
8. Under gVisor in a container with a memory limit, the supervisor must keep the sum itself: read `MemAvailable`
   (or add up what it watches) and refuse to start or wake an app before the limit is reached, because reaching it
   ends every app at once and no cgroup file is there to read. Under runc the kernel ends a few apps, not the newest,
   and the supervisor must expect any app to vanish. A CPU quota buys about 60% of itself in app time under gVisor.
