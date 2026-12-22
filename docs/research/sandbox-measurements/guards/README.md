# The App sandbox's guards, tried as numbered

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never
merged. ADRs 0402, 0403, 0408 and 0413 give the App sandbox a memory cap, a ceiling on the sum, two builds at once, a
sum for the socket relay and 100 calls in flight, and say none of them was run at its chosen size. Here each runs as
written. Rules changed to make something pass are named as changed, with their own numbers.

Three questions about PostgreSQL that belong to the same list are **not** answered here, because they were given to
somebody else: the burst of starts, the kept App webhook calls and the apps' pool.

## The answers

| Decision | Stands as written? | The number it suggests | How sure |
| --- | --- | --- | --- |
| V8's heap at 256 MB meets its limit before the 384 MB watch | **No** | 160 MB, for bundles up to about 6 MB under runc. At 192 MB the WhatsApp app still meets the watch first, 5 of 5 with objects | 5 runs a case |
| 384 MB for one process | **For a small app, yes. For the largest bundles, no** | A 27 MB bundle idles at 288 MB. 448 MB, the next cap tried, carried it. A made-up one of 43 MiB, under the 48 MiB allowed, idles at 493 MB and is ended at once | 5 of 5 |
| The same under gVisor | **No** | A process reads 70 MB more there: 144, 198 and 360 MB idle for the three apps | 5 of 5 |
| The ceiling with 300 MB held back, idle processes stopped only before a start | **No** | In 1 GB the kernel ended the growing app 5 of 5. In 2 GB one is held, two growing at once are not | 5 runs a case |
| 500 MB held back, nothing else changed | **Not enough**: covers one growing app, not two | 0 of 5 with two | 5 runs a case |
| *Changed rule:* idle processes are stopped while a running one grows as well | Holds with 300, 400 and 500 MB under runc | 500 MB, for the case where nothing is idle | 160 of 160 with one or two growing, idle or busy beside them |
| The sum counted by the container's own count | **Only without its file cache** | With the cache in it, reading one 700 MB file stopped all 43 idle apps | 5 of 5 |
| The sum counted by PSS | **No** | One reading took 91 to 107 ms for 105 processes, and gVisor doesn't give PSS | 5 of 5 |
| Stop first in the workspace that holds the most | **Yes while it has something idle** | With nothing idle there, the other two workspaces lost every process they had | 5 of 5 |
| Two builds at once | **Only with nothing else running, on disk, in 2 GB** | 800 MB a build. Beside a full instance even one build is ended by the kernel | 10 of 10 fail with one, 10 of 10 with two |
| 1.5 GiB a stage | **Yes in 2 GB, no in 1 GB**, where the kernel comes first | The most any honest stage took was 801 MB | 5 runs a case |
| 128 MiB in the relay for one workspace | **For whole messages from services, yes. Not for the rest** | 200 unfinished messages took 1.7 GB with the count at 0. Messages toward services reached 462 MB | 5 of 5 |
| Another workspace's sockets beside it | **Stay open and in order, but slow down** | p99 from 1 ms to 117 to 347 ms, with or without the limit | 5 of 5 |
| 100 calls in flight | **As a count, yes. It doesn't bound memory** | 100 calls with 1 MiB of rows each ended all three apps. 50 passed in all three | 5 of 5 with 192 MB of heap |
| What the hundred-and-first call gets | **The ADRs don't say** | `limit_reached` at once. Fifty Listeners already use half of the hundred | 5 of 5 |
| The stricter filter (`--more`) over a long run | **Broke nothing** | 25 minutes, 221,723 calls, no system call refused | One run of each app |

## What to change in the ADRs

Each line has the sentence as it is, then what these numbers support.

1. **ADR 0402 section 9**, "V8's heap is held to 256 MB by its own flag, so that code filling the heap meets V8's limit
   before the watch", and the 256 MB in the table of ADR 0413 section 12. → *160 MB. Typed arrays aren't in V8's heap and
   always meet the watch.* An honest app then holds 152 MB of rows instead of 212.
2. **ADR 0402 section 9**, "kills the process past 384 MB". → *Either a higher cap or a smaller bundle.* 448 MB carries a
   27 MB bundle, 384 MB doesn't. ADR 0403 section 14's "The server bundle | 48 MiB" can't stand beside 384 MB: a bundle that
   large is over the cap before its first call.
3. **ADR 0402 section 9**, "three quarters of the limit, with at least 300 MB held back". → *at least 500 MB held back,
   counted by the container's own count less its file cache.*
4. **ADR 0402 section 9**, "Before starting or waking an app that would pass the ceiling, the supervisor stops the idle
   process used longest ago". → *Also whenever a reading finds the sum past the ceiling.* This is the change that matters
   most. ADR 0413 section 7's "When the instance is full" needs the same words.
5. **The same sentence**, "taken first from the workspace that holds the most memory". → Say what happens when that
   workspace has nothing idle. As written, its next start empties the others. Refusing it instead is the changed rule tried.
6. **ADR 0403 section 14 and ADR 0413**, "Builds at once | 1 per workspace, 2 per instance". → *A build starts when 900 MB
   can be freed for it, counting idle processes, and waits otherwise.* In 1 GB one build at a time. Its files are on a disk,
   never in the container's memory.
7. **ADR 0402 section 11 and ADR 0413**, "1.5 GiB". → *1.5 GiB, or what the container has free if that is less.*
8. **ADR 0408 section 12**, "Past the bytes the relay may hold for a workspace, it stops reading that workspace's
   services". → *It stops reading its services and its apps, and unfinished messages count.* ADR 0413 says 50 unfinished
   messages took about half a GB and bounds one app at 0.9 GB; a workspace may have 200 sockets, and took 1.7 GB. No ADR
   says when reading starts again. A quarter (32 MiB) was used here and worked.
9. **ADR 0402 section 7**, "up to 100 in flight per app". → *Keep the 100, add a limit on the bytes in flight (about
   50 MiB), say that the next call gets `limit_reached`, and say whether a Listener's call counts.*
10. **"Not yet measured"** in ADR 0402 and ADR 0413 can lose: the memory limit with the heap flag, the ceiling with busy
    apps and with several workspaces, two builds at once, the relay's sum beside another workspace, and a hundred calls.

## Where the numbers come from

- GitHub's machines, x86_64, 4 CPUs, Linux 7.0, of seven processor models. Four runs of the workflow
  [`research-app-guards.yml`](../../../../.github/workflows/research-app-guards.yml):
  run 50998389974 (cap, ceiling, calls),
  run 50999746014 (relay, builds, the long run),
  run 51000186241 (gVisor's cap, a higher cap, the
  count without the file cache) and
  run 51001085358 (the 43 MiB bundle).
- The product's image by its digest, workerd 1.20261209.1, the launcher of [`../arm64`](../arm64/README.md) with `--more`,
  and the platform's key on both sides of every app. gVisor is release-20261222.0.
- **The supervisor is a stand-in** (`sup.ts`), not product code. It reads each process every 50 ms, as decided.
- Every case ran 5 times, except the long run. Cases of a group took turns within one job. The jobs ran on different
  machines, so compare cases within a table, not times across tables. Each `RAW` line has the load: median 1.0, at most
  13.4.
- Three apps: `bare` (no library), `wa` (an unofficial WhatsApp client, 5.5 MiB, dialling a stand-in) and `google` (a
  large API client, 26.5 MiB). `out/` holds every line, and [`out/summary.md`](out/summary.md) each case's median and spread.

**One fault of these scripts.** The workflow's check for a case that ended with no result never failed its job. It hid 8
timeouts, all gVisor counting by PSS while a file was read. They are counted below as PSS not working there. The check is
fixed, and no other output has such a line.

## The numbers

Median [least to most] of 5 runs, in MB of the process's memory (RSS), unless a line says otherwise.

### 1. The memory cap

**Who ends a process whose code fills memory.** "V8" is the failure the ADR wants.

| Heap flag | App | arrays | objects | strings | rows | typed arrays |
| --- | --- | --- | --- | --- | --- | --- |
| 256 | bare | V8 at 342 | **watch** | **watch** | V8 at 383 | watch |
| 256 | wa | V8 at 379 | **watch** | **watch** | **watch** | watch |
| 192 | bare | V8 at 278 | V8 at 372 | V8 at 347 | V8 at 327 | watch |
| 192 | wa | V8 at 314 | **watch 5 of 5** | V8 4, **watch 1** | V8 at 338 | watch |
| 160 | bare | V8 at 246 | V8 at 339 | V8 at 322 | V8 at 278 | watch |
| 160 | wa | V8 at 282 | V8 at 362 | V8 at 358 | V8 at 309 | watch |
| any | google | watch | watch | watch | watch | watch |

An earlier result, that every heap tried at 192 MB stayed under the watch by 4 MB at the tightest, held for the bare app
only. The watch let a process pass 384 MB by up to 85 MB. Under gVisor at 160 MB, V8 came first for arrays and rows, and
for strings in 4 of 5 with the bare app. At 192 MB it never did.

**What an honest app holds** before something ends it, in MB of its own data, under runc:

| App | Heap flag | Idle | Rows from a database call | Objects | Typed arrays |
| --- | --- | --- | --- | --- | --- |
| bare | 256 / 192 / 160 | 75 | 212 / 184 / 152 | 170 / 170 / 150 | 304 |
| wa | 256 / 192 / 160 | 134 | 180 / 168 / 136 | 150 / 150 / 130 | 256 |
| google | any | 288 | 60 | 50 | 176 |
| google, cap 448 | 192 | 288 | 120 | 80 | 240 |
| google, cap 512 | 192 | 289 | 120 | 110 | 304 |
| 43 MiB, made up | 192 | **493** | 0 | 0 | 0 to 16 |

- **A 27 MB bundle doesn't live under 384 MB.** Eight calls at a time, each reading 1 MiB of rows and letting it go, ended
  it in 30 of 30 runs, after 33 to 102 calls. Under 448, 512 and 640 MB it lived in 30 of 30, with at most 427 MB.
- The bare app did the same work at 247 to 279 MB and the WhatsApp app at 280 to 314 MB, with every heap flag.
- **WhatsApp clients are cheap here**: 134 MB with none, 149 with one, 156 with fifty (100 sockets). They dialled a stand-in
  and got no history. ADR 0413 has 120 to 160 MB from real use.
- **Under gVisor** idle is 144, 198 and 360 MB, and an honest app holds about 50 to 80 MB less.

### 2. The ceiling

Apps fill the container up to the ceiling, then one that runs grows. "Typed" grows without end, "file" is an honest call
that holds 250 MB. Under runc, 1 GB, with idle apps:

| Rule | One, typed | One, file | Two at once, typed | Most the container held, two at once |
| --- | --- | --- | --- | --- |
| **As decided**: 300 back, act before a start | **kernel 5 of 5** | answered, 53 left | **kernel 5 of 5** | 1,024 |
| 500 back, act before a start | watch 5 of 5, 155 left | answered | **kernel 5 of 5** | 1,024 |
| *Changed:* 300 back, act while one grows too | watch 5 of 5, 217 left | answered | watch 5 of 5 | 875 [872 to 889] |
| *Changed:* 500 back, act while one grows too | watch 5 of 5, 413 left | answered | watch 5 of 5 | 718 [677 to 780] |

- **With busy apps beside it** the endings were the same, but for one run of two growing at once, where the watch got one of
  the two. The kernel also ended another app in some runs, a busy one. Under the changed rule busy apps lost no call and no
  busy app was stopped.
- **In 2 GB**, three quarters is 1,536 MB, which already holds 512 back, so 300 and 500 are one rule. As decided it held one
  growing app 5 of 5, and with two at once the kernel ended at least one of them in every run. The changed rule held both.
- **With nothing idle** no rule can stop anything. With 300 back in 1 GB the kernel ended one growing app in 4 of 5; with 500
  the watch did in 5 of 5. That is why 500 is suggested and not 300. Two at once went to the kernel in both.
- **What it costs.** In 1 GB, 49 apps fit with 300 back and 35 with 500. Before one growing app was ended, 20 to 30 idle
  apps had been stopped, and each starts again in about 40 ms.

**Under gVisor** the kernel doesn't end one app but the **whole container**, supervisor included. As decided, in 1 GB, that
happened in 14 of 15 runs with two growing at once. The changed rule lost the container in **1 of 45** such runs in 2 GB and
0 of 45 in 1 GB. The count read inside the sandbox was up to about 190 MB too high in 1 GB and 160 MB too low in 2 GB,
against the one the machine read.

**What to count:**

| Count | One reading of everything | What went wrong |
| --- | --- | --- |
| The container's own | 0.6 to 1.0 ms for 49 apps, 1.8 for 105 | A 700 MB file read from disk stopped 43 of 43 idle apps in 1 GB, 50 of 99 in 2 GB |
| *Changed:* the same less its file cache | the same | Nothing: 1 or 2 stopped, no kill by the kernel |
| PSS | 22 ms for 33 apps, 91 to 107 for 105 | Slower than the watch's 50 ms. With two growing in 2 GB the kernel came first in 2 of 5 and one process reached 637 |
| PSS under gVisor | can't be read | The supervisor saw nothing, and 32 containers of 40 were ended, 8 timed out |

**Which workspace pays**, in 1 GB with 300 back. "Large" holds the most memory:

| Case | Order | Large lost | Middle lost | Small lost | Refused |
| --- | --- | --- | --- | --- | --- |
| Large has many idle apps, small starts 10 | **as decided** | 9 | 0 | 0 | 0 |
| | used longest ago, of all | 0 | 5 | 4 | 0 |
| Large has only running apps and starts 10 | **as decided** | 0 | **11 of 11** | **6 of 6** | 6 |
| | *changed:* refuse the one that holds the most | 0 | 0 | 0 | 9 |

2 GB gave the same picture. The ten started apps were kept busy too, so nothing became idle again.

### 3. Two builds at once

The largest app tried: 199 MB of packages, a 27 MB bundle. Each stage's peak hardly moved: install 66 to 90 MB, bundle 447,
the run that reads the Declaration 288, **type check 797 (783 to 801)**. One build took 2.2 s and two took 2.8 s.

| Container | Beside it | One build | Two builds | Most held, less file cache |
| --- | --- | --- | --- | --- |
| 8 GB | nothing | 5 of 5 | both, 5 of 5 | 810 and 1,597 |
| 2 GB, files on disk | nothing | 5 of 5 | both, 5 of 5 | 808 and 1,601 |
| 2 GB, files in memory | nothing | 5 of 5 | **none, 5 of 5** | 1,064 and 2,046 |
| 1 GB, files on disk | nothing | 5 of 5 | **never both** | 807 and 1,023 |
| 2 GB, **as decided** | 102 idle, or 93 idle and 4 busy | **0 of 10** | **0 of 10** | 2,048 |
| 2 GB, 500 back, act before a start | the same | **0 of 10** | **0 of 10** | 2,048 |
| 2 GB, *changed:* act while one grows too | the same | 10 of 10 | both, 10 of 10 | 1,535 to 1,773 |
| 2 GB, *changed:* 900 MB a build freed first | the same | 10 of 10 | both, 10 of 10 | 1,294 to 1,795 |

- Two builds take 1.6 GB, more than the whole ceiling of a 2 GB container, and stopped nearly every idle app.
- The kernel also ended an app that runs, in 3 runs.
- **A macro that fills memory** was ended by the 1.5 GiB watch in 2 GB with nothing beside it, and the other build finished,
  5 of 5. As decided beside idle apps the kernel ended it. In 1 GB the kernel always came first, and in 1 run of 5 it ended
  the supervisor itself, with 500 back and the changed rule.
- Busy apps answered as before: p50 42 ms, p99 from about 50 to 67 ms at worst.

### 4. The relay's sum

The relay is the one measured for ADR 0408, with the sum of 128 MiB added. Workspace A has 200 sockets (100 for the 8 MiB
messages). Workspace B sends a small message every 20 ms on two sockets and asks for 256 kB on a third.

| What A does | The rule | Most counted for A, MiB | Most the relay's process held | B's p99, ms | B's slowest, ms |
| --- | --- | --- | --- | --- | --- |
| nothing | | 0 | 100 | 1 | 2 |
| doesn't read, 1 MiB messages | none | 537 | 965 | 284 | 440 |
| | **as decided** | 129 | 427 | 329 | 534 |
| doesn't read, 8 MiB messages | none | 570 | 1,743 | 191 | 299 |
| | **as decided** | 135 | 1,161 | 166 | 205 |
| its services never finish a message | **as decided** | **0** | **1,723** | 117 | 193 |
| its services don't read | **as decided** | **462** | 1,044 | 320 | 469 |
| | *changed:* apps aren't read either | 129 | 831 | 347 | 508 |

- **Nothing of A was lost**: every message arrived whole and in order once it was read again. No socket of B closed.
- B slowed as much without the limit, so the limit isn't the cause and doesn't help. Relay, apps and services shared 4 CPUs.
- **Unfinished messages are inside the `ws` module**, which doesn't say how much it holds. Counting them needs the bytes
  taken from each socket less those handed over.

### 5. Calls in flight

Process memory with n calls at once, heap flag 192:

| Each call holds | bare, 50 | bare, 100 | bare, 200 | wa, 100 | google, 100 |
| --- | --- | --- | --- | --- | --- |
| nothing, waits for 1 s | 84 | 92 | 109 | 141 | 293 |
| 77 kB, a hundred rows | 105 | 127 | 170 | 159 | 308 |
| 256 kB | 129 | 182 | 280 | 229 | 336 |
| 1 MiB of rows | 250 | **ended, 5 of 5** | ended | **ended, 5 of 5** | **ended, 5 of 5** |
| 1 MiB of input, sent back | 237 | 381, alive 5 of 5 | ended | **ended, 5 of 5** | **ended, 5 of 5** |

- The bare app passed with 90 calls of 1 MiB (312 to 354 MB). With 50, every app passed, and google with 376 to 383 MB.
- 100 small calls cost nothing in time: a call that waits 1,000 ms took 1,037.
- **The hundred-and-first.** With no limit it was served in 0.9 ms. With one, refusing took no time, and waiting in line took
  701 ms, until the first ended. The others weren't touched.
- **Fifty Listeners and sixty calls**: 10 calls refused, because a Listener's call is always in flight.
- **Calls that compute.** The limit on unbroken computing would have ended a process with 100 honest calls of 200 ms each at
  4.85 s, 5 of 5. All of them would have been done at 8 s. With 100 calls of 120 ms the first ended at 4.77 s, just in time.

### 6. The stricter filter for 25 minutes

Three apps, each under the decided filter and the stricter one at the same time, 4 calls at a time and one socket kept open.

| App | Filter | Calls | Failed | Ended by the 384 MB watch |
| --- | --- | --- | --- | --- |
| bare | decided / stricter | 82,972 / 80,558 | 0 / 16 | 0 / 2 |
| wa | decided / stricter | 59,554 / 59,564 | 49 / 48 | 9 / 8 |
| google | decided / stricter | 81,396 / 81,601 | 184 / 146 | 27 / 20 |

- **No system call of an app was refused.** The kernel logged each refusal of the stricter filter, and the only ones came
  from the control, a program that tries the four things the filter forbids. Each of the four was logged.
- 50 processes started under the stricter filter during the run. All of them started and answered.
- Only the first failure of each kind of call was kept. Each was a refused connection, which is what a killed process
  gives. In all, the decided filter had more kills (36) than the stricter one (30). The bare app's 0 against 2 is one run,
  so it can't be told from chance.
- **The kills say something about the cap.** This load is honest, with at most four calls at once, and it ended the
  WhatsApp app every three minutes. Memory rose and fell and didn't climb steadily.

## How to run it

```sh
./setup.sh                                   # the launcher, workerd, the libraries (no install scripts), the bundles
./run.sh 6000 g1-cap.ts what=bombs apps=wa   # what=bombs|honest|churn|clients, heaps=192,160 cap=512
./run.sh 6000 g5-calls.ts what=many apps=bare # what=many|limit|computing
./cases.sh ceiling 1024 5 g2-ceiling.ts < cases/idle.txt   # RUNTIME=runsc for gVisor
./cases.sh spaces 1024 5 g2-workspaces.ts < cases/workspaces.txt
CASES=base,partial:services relay/run.sh <outbound-relay-amended>
./builds.sh builds 5 <build> <build-preset/apps/huge> < cases/builds-alone.txt
./run.sh 6000 g6-long.ts minutes=25
bun sum.ts out/<file>.txt                    # each case's median and spread
```

The relay's and the build's folders are on other research branches. The workflow names their commits. Containers and
networks are called `guards-*` and are removed at the end. `IMAGE`, `CPUS` and `NET` change the image, the CPUs and the
network of the builds. The case `grow=cache` needs a file of 700 MB at `/disk/big`.

## What was not measured

- **The three PostgreSQL questions** named at the top.
- **The numbers suggested here, together.** 160 MB of heap, a higher cap, 500 MB back, acting while a process grows and the
  count without the file cache were tried in part, never as one set. With a higher cap one app can take more, so the 500 MB
  would have to grow with it.
- The limit on bytes in flight, builds that wait for memory, a relay that counts unfinished messages, and ending the growing
  app itself when nothing is idle: these are proposals, not runs.
- **More than two apps growing at once**, and an app that grows faster than the watch reads.
- The relay at 512 MiB for the instance, more than one workspace over its sum, and other numbers for starting again.
- The WhatsApp client connected to WhatsApp, with a history. The 43 MiB bundle is made of copies, not a real app.
- arm64, machines with more than 4 CPUs, and one gVisor sandbox per app.
- The long run was one run, under runc, with the heap flag at 192 MB. The decided filter's refusals weren't logged.
- Whether a killed Listener's app really recovers, and what ending the calls costs their callers.
