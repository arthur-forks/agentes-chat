# The App sandbox on arm64, beside x86_64

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never
merged. The question: do the decisions on confinement, on the build and on memory (ADR 0402 §3, §4, §5, §9, §11; ADR
0413 §7 and §12), all measured on one x86_64 machine, hold on arm64?

**In short.** The confinement holds: on the same kernel, arm64 and x86_64 gave the same answer to every attempt. One
number depends on the architecture, the smallest data limit workerd starts under. Several decided things turned out
wrong or incomplete on **both** architectures: section 7 lists them.

## Where the numbers come from

| Run | What | Output |
| --- | --- | --- |
| [49851423292](https://github.com/arthur-forks/agentes-chat/actions/runs/49851423292) | the first folder's whole suite (`../confinement`), runc and gVisor | `out/first-folder/` |
| [50951629248](https://github.com/arthur-forks/agentes-chat/actions/runs/50951629248) | the decided rules, the key, memory, the ceiling, the build | `out/<arch>/` |
| [50950614518](https://github.com/arthur-forks/agentes-chat/actions/runs/50950614518) | the build once more | `out/<arch>/build-other-run.txt` |
| [50952675508](https://github.com/arthur-forks/agentes-chat/actions/runs/50952675508) | kernels 6.7 and 7.1.13 in virtual machines | `out/<arch>/kernel-*.txt` |

**These are shared CI runners, so times are rough.** The build shows how rough: in one run x86_64 was the faster, in
the other arm64 was twice as fast. Compare what is refused, the sizes and the orders of magnitude, not the milliseconds.

- Runners: `ubuntu-24.04-arm` (Neoverse-N2) and `ubuntu-24.04` (Intel Xeon 6975P-C), 4 CPUs and 16 GB each, Linux 7.0,
  Landlock ABI 8: rights over files and TCP ports and the scopes, but not the right over Unix sockets (ABI 9).
- The product's image by its digest, workerd 2026-12-09, `--network none --cap-drop ALL --read-only`, no new
  privileges, user 1000, and Docker's default seccomp profile (the first folder ran with it off).
- The virtual machines have no Docker, so no filter of Docker's. **arm64 runners have no `/dev/kvm`: there the machine
  is emulated.** What is refused is a real arm64 kernel's answer, on an emulated processor. Times from it mean nothing.
- Two early faults, both fixed: a step's failure was hidden behind `| tee`, and the arm64 6.7 guest's clock stood at
  1970, which workerd refuses. Run 50951629248 is green although its arm64 6.7 job failed inside. Use 50952675508 for
  the kernels.

## 1. The rules, the key and every attempt (`a1-rules.ts`, `a2-key.ts`)

The rules are those of ADR 0402 §3, with no `/proc`. For each kernel, the arm64 and x86_64 tables are the same line by
line (a `diff` finds nothing). 16 KB pages change nothing either.

| Attempt, under the rules | 6.7 (ABI 4) | 7.0 (ABI 8) | 7.1.13 (ABI 9) | 7.1.13, 16 KB pages (arm64) |
| --- | --- | --- | --- | --- |
| Memory, `/proc`, `ptrace`, files, folder, `kill`, `pidfd`, IP, netlink and packet sockets | refused | refused | refused | refused |
| Another app's socket; the server under another app's name | **works** | **works** | refused | refused |
| The same two, with the key | 403 | 403 | refused | refused |
| An abstract Unix socket outside | **works** | refused | refused | refused |
| **A signal to another app or the supervisor by owning a socket** | **works, SIGKILL too** | refused | refused | refused |
| The same, with `--more` | refused | refused | refused | refused |
| `io_uring_setup` | **works** | refused by Docker's profile | **works** | **works** |
| The same, with `--more` | refused | refused | refused | refused |
| Its own socket, file and signal to itself | work | work | work | work |

- **The signal nobody had tried.** A process sets another process as the owner of a socket (`fcntl` `F_SETOWN`),
  chooses the signal (`F_SETSIG`) and makes the socket ready. The kernel then sends it. SIGKILL reached another app and
  SIGWINCH reached the supervisor. From 6.12 Landlock's signal scope stops it. Below, only the filter could, and the
  decided filter does not look at `fcntl`.
- `--more` (in `c/launcher.c`) refuses `F_SETOWN`, `F_SETOWN_EX`, `F_SETSIG`, the ioctls `FIOSETOWN` and `SIOCSPGRP`, and
  `io_uring_setup`. workerd starts and answers under it. No real app was run under it for long.
- `io_uring_setup` only shows that a ring can be made. Nothing was sent through one. A ring's operations do not pass
  the seccomp filter, so it should not depend on Docker's profile being there.
- **The smallest file rules** are the same five on both, and workerd does not start with any one left out: the
  system's libraries, workerd, `/dev/urandom`, the certificates, its own folder.
- **The launcher** builds from the same C file in a `debian:trixie-slim` container on both and runs in the image. The
  image has no compiler.

| | arm64 | x86_64 |
| --- | --- | --- |
| Launcher: compile time, size (static) | 161 ms, 598 kB | 110 ms, 680 kB |
| What it adds to a start | 0.39 ms | 0.22 ms |
| Start to first answer: no rules / rules / rules and `--more` | 20.9 / 20.6 / 20.8 ms | 25.3 / 24.0 / 24.6 ms |
| Start to first answer: no key / key | 20.6 / 29.2 ms | 24.8 / 31.0 ms |
| One call, median: no key / key | 0.195 / about 0.31 ms | 0.076 / about 0.125 ms |
| Idle, RSS: no key / key | 54.7 / 59.6 MB | 65.2 / 70.5 MB |
| Idle, its own (PSS, beside 10 others): no key / key | 12.5 / 16.4 MB | 14.3 / 18.3 MB |

The key works on both, for calls, for `fetch` and for a WebSocket. It costs 4 MB of a process's own memory, not the
19 MB first written.

## 2. The three memory numbers (`a3-memory.ts`)

| | arm64 | x86_64 |
| --- | --- | --- |
| **workerd starts under `prlimit --data`** | **not at 288 MB, at 320 MB** | **not at 544 MB, at 576 MB** |
| The same in the virtual machines, 64 MB steps | 320 MB | 576 MB |
| Under the 2 GiB backstop alone, typed arrays are refused at | 1,696 MB (process at 1,761) | 1,440 MB (process at 1,515) |

The key does not move the floor. 2 GiB is far above it on both.

**The heap flag at 256 MB does not come before the watch at 384 MB.** Peak of a process whose code fills the heap, with
no watch, the largest of 3 tries:

| `--max-old-space-size` | arrays, arm64 / x86_64 | objects | strings | All under 384 MB |
| --- | --- | --- | --- | --- |
| 256 (decided) | 329 / 341 | **425 / 432** | **394 / 406** | no |
| 224 | 297 / 308 | **397 / 403** | 363 / 374 | no |
| **192** | 264 / 275 | 358 / 380 | 335 / 347 | yes, by 4 MB at the tightest |
| 160 | 232 / 243 | 337 / 346 | 309 / 321 | yes |
| 128 | 199 / 211 | 300 / 313 | 279 / 291 | yes |

**And V8's limit is no error the code can catch.** workerd ends itself with exit code 1, no signal and "heap out of
memory" on its error output. Every call it held fails, on both architectures.

The three together, each app with its key:

| An app that fills | Ended by | Past 384 MB when killed, min / median / max: arm64 | x86_64 |
| --- | --- | --- | --- |
| the heap, arrays (10) | V8, at 329 / 340 MB | - | - |
| the heap, objects (10) | the watch | 3 / 12 / 15 MB | 9 / 18 / 25 MB |
| the heap, strings (10) | the watch | 1 / 4 / 5 MB | 0 / 12 / 17 MB |
| typed arrays, 16 MB at a time (20) | the watch | 4 / 75 / 83 MB | 2 / 20 / 72 MB |
| typed arrays, 256 MB at a time (20) | the watch | 50 / 71 / **103** MB | 2 / 15 / 43 MB |

The first write-up had 2 to 16 MB. How far a process gets in 50 ms is how fast the machine fills memory.

What an honest app may hold under the three: 288 MB of typed arrays on both; 320 MB on arm64 (382 MB, just under),
while x86_64 was killed; about 150 MB of small objects on both, and killed at 200 MB.

## 3. The ceiling (`a4-ceiling.ts`): a container of 1 GB, ceiling 724 MB (300 MB held back)

| | arm64 | x86_64 |
| --- | --- | --- |
| Idle apps with a key when the container's count reached the ceiling | 56 | 56 |
| Then: container's count / sum of PSS / sum of RSS | 732 / 739 / 3,398 MB | 731 / 756 / 3,950 MB |
| Idle apps if the sum of **RSS** is held to the ceiling | 11 | 10 |
| One of them fills its memory (typed arrays; objects) | the kernel ends it, both times | the kernel ends it, both times |
| Other apps ended | 0 | 0 |

- "The sum of its processes' memory" has to say which memory. RSS counts workerd's shared code once per process.
- An idle app with a key costs about 13 MB of the container's count, not 9.4.
- 300 MB held back is less than one process may take (384 MB and up to 103 past it). At the ceiling the kernel gets
  there before the watch, so the supervisor sees a process it did not end.

## 4. The build (`build.sh`, with the scripts of `research/app-sandbox-build`)

Everything passed on both, with the launcher of this folder and the image's own compiler.

- **The arm64 image carries TypeScript 7.0.2's own arm64 package** (26 MB; 27 MB on x86_64), React's and Node's types.
- **The install profile**: the mirror's port connects, another port and an address outside are refused.
  **The other profile**: no network at all. Same answers on both.
- Same answers too for install scripts, dependencies that are addresses or folders, a changed lockfile, a changed
  tarball and a macro that tries to leave.

| Run 50951629248 (the other run in brackets) | arm64 | x86_64 |
| --- | --- | --- |
| Install from the lockfile: small / large / deep / huge | 20 / 30 / 39 / 196 ms (30 / 40 / 58 / 240) | 53 / 74 / 91 / 328 ms (23 / 38 / 45 / 202) |
| Bundle | 18 / 98 / 35 / 173 ms (30 / 145 / 58 / 272) | 38 / 191 / 74 / 411 ms (25 / 124 / 50 / 251) |
| Reading the Declaration | 25 / 157 / 40 / 447 ms (40 / 222 / 60 / 652) | 51 / 263 / 73 / 807 ms (36 / 181 / 54 / 519) |
| Type check, one thread | 105 / 1,071 / 147 / 1,010 ms (159 / 1,577 / 227 / 1,441) | 200 / 2,157 / 291 / 1,915 ms (121 / 1,252 / 178 / 1,179) |
| Type check, peak | 93 / 355 / 113 / 822 MB | 93 / 354 / 113 / 816 MB |
| Bundle, peak | 48 / 144 / 79 / 447 MB | 49 / 144 / 81 / 448 MB |

A data limit on a build is erratic on both: on arm64 "large" does not bundle under 1,024 MB with a real use of 144 MB,
and "deep" bundles under 512 and fails under 768. Never setting one is right.

## 5. The first folder's suite on both (run 49851423292, kernel 7.0)

| runc | arm64 | x86_64 |
| --- | --- | --- |
| Start to first answer, median | 16 ms | 23 ms |
| 100 idle apps, PSS | 936 MB, 9.4 each | 953 MB, 9.5 each |
| 100 apps started 10 at a time | 580 ms | 849 ms |
| Watch at a limit of 256 MB, every 50 / 250 ms: past it by | 73 / 258 MB | 78 / 259 MB |
| A real library's build, confined | 94 ms | 124 ms |

**gVisor** is as bad on arm64 as on x86_64: no Landlock, a neighbour's memory, environment, files and sockets open
under the filter alone, and `prlimit --data` does nothing. A build that eats memory ended the whole container
(`[exit 137]` in `e8-build.txt`) on both. ADR 0402 §5 stands.

## 6. What was not measured

- An arm64 kernel 6.7 or 7.1 on a real processor. They ran emulated.
- Kernels between 6.7 and 7.0, 6.12 included. That the scopes close the signal from 6.12 is Landlock's documentation
  and what 7.0 showed.
- 64 KB pages. Memory, the ceiling and the build with 16 KB pages (only the start floor and the idle size were).
- Docker on a Mac. Other arm64 processors.
- Real app code for long under `--more`, and anything sent through io_uring.
- The ceiling with busy apps, or with a supervisor that acts on it. The script filled the container and watched.
- What an app's code can honestly hold with the heap flag at 192 MB.
- ADR 0402 §10, the CPU rules, on arm64 (`../cpu-rules` ran on x86_64 only).

## 7. What the decisions should change

All of it holds for both architectures except the second.

1. **ADR 0402 §3 and §4.** Add to the filter: refuse `F_SETOWN`, `F_SETOWN_EX`, `F_SETSIG`, `FIOSETOWN`, `SIOCSPGRP` and
   `io_uring_setup`. "Signals are then closed by the filter alone" is false below 6.12 without it.
2. **ADR 0402 §9.** "workerd does not start under 512 MB" becomes: it needs 320 MB on arm64 and 576 MB on x86_64.
3. **ADR 0402 §9 and ADR 0413 §12.** The heap flag goes from 256 to 192 MB (160 for a real margin), or the watch goes
   above 432 MB. "Fails as an error first" goes away: the process ends.
4. **ADR 0402 §8.** A process that ends itself with V8's out-of-memory is a kill of the app's, not the platform's fault.
   The same for one the kernel ends for memory. Today both would be excused and the app would never be Paused.
5. **ADR 0402 §9.** The watch lets a process pass its limit by up to about 100 MB, not 2 to 16.
6. **ADR 0402 §9 and ADR 0413 §12.** The ceiling counts PSS or the container's own count, not RSS. Hold back at least
   500 MB (384 and the 103 past it), or have the supervisor stop idle apps while a running one grows, not only before a
   start.
7. **ADR 0402 §2, §4 and Consequences.** An idle app with a key: about 13 MB of the container's count. The key: 4 MB.
8. **ADR 0402, "Not decided here".** The launcher can be one C file, built static per architecture in a stage of the
   image.

## How to run it

Push to `research/app-sandbox-confinement`: `.github/workflows/research-app-sandbox.yml` runs on both architectures.
`[only rules]`, `[only build]` or `[only kernels]` in the commit's message runs one job, `[first folder]` adds the old
suite. By hand: `./setup.sh`, then `./run.sh a1-rules.ts`, `./build.sh`, `./vm.sh 6.7`.
