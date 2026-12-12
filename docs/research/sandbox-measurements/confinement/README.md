# The App sandbox's confinement, measured

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never
merged. The question: does one workerd process per app version, closed from outside by Landlock, a seccomp filter and
resource limits, hold against code that has escaped the isolate, and what does it cost?

Every number is from one machine: x86_64, 12 cores, 31 GB, Linux 7.3.7 (Landlock ABI 11), Docker 29.9.3 with runc, the
product's image (Debian trixie, Bun 1.4.4, user 1000) and workerd 1.20261209.1. The container has the App sandbox's
settings: `--network none --cap-drop ALL --security-opt no-new-privileges --read-only`, a tmpfs for `/tmp`, 4 CPUs.
Raw output: `out/x86_64-runc-here/` and `out/x86_64-gvisor-here/`.

## What was not measured

- **arm64.** There is no arm64 machine or emulation here, and the workflow that would run it
  (`.github/workflows/research-app-sandbox.yml` on this branch, runners `ubuntu-24.04` and `ubuntu-24.04-arm`) never
  started. The helpers build for aarch64 and the workflow is ready to run as it is.
- **gVisor through Docker with cgroup limits.** Docker here has no `runsc` runtime. gVisor was run without root
  (`runsc do`, release 20261207.4) over the image's files, with four cores given by `taskset` and no memory limit.
  What a memory or CPU limit of the container does inside gVisor is therefore not known.

## How to run it

`deps/` needs `bun install` (workerd and one real library). The two helpers in `c/` are built static into
`bin/cage-<arch>` and `bin/attack-<arch>`. Then `./run.sh <script.ts> [docker flags]` runs one script in the image,
`./ci.sh <label>` all of them, `./gvisor.sh <script.ts>` one inside gVisor (`RUNSC` and `ROOTFS` set).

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
