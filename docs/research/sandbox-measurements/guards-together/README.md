# The App sandbox's five memory rules, together

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never merged.
Each of five memory rules had been tried apart (`../guards`). Here the accepted set runs as one, in the product's image,
with the launcher, the stricter filter (`--more`) and the per-app key on both sides. Where a rule fails it says so, and a
different value was only tried as a named change, with its own numbers.

**Short answer: the set does not hold as written.** The ceiling, the builds and the limit on calls do most of what they
were chosen for. Two things break it:

1. **Every process grows with each call it answers, whatever the app keeps.** Under steady heavy load it goes past 384 MB
   with any bundle, even one of 10 kB. No rule in the set is about this.
2. **When nothing is idle and two apps grow at once, the kernel ends both,** in 1 GB and in 2 GB.

## The answers

| Decision | Holds as written? | Number suggested | How sure |
| --- | --- | --- | --- |
| 1a. End a process past 384 MB, read every 50 ms | **Yes as a guard.** It ended every runaway it met, at 384 to 463 MB, so count on 80 MB more than the cap | 384 MB, and 465 MB in any sum | Measured, 5 of 5 in each case |
| 1b. V8's heap at 160 MB | **Half.** V8 comes first for arrays, objects, strings and rows up to 14 MiB of bundle. From 16 MiB the watch comes first for objects and strings. The flag is per isolate, and a process has three | 160 MB *with early collection* (named change `early`): V8 then comes first in all sizes tried, up to 20 MiB | Measured, 5 of 5 |
| 1c. Both, over many calls | **No.** 384 MB is passed after about 30,000 calls of 1 MiB with `bare`, 20,000 with `wa`, 15,000 with 16 MiB, 8 callers without a pause | `early`: the small ones level off below the cap | Measured, 5 of 5. Why is partly inferred |
| 2. The bundle's limit, 16 MiB | **No as it stands.** It starts at 211 MB and passes 150 s of mixed work, but 8 callers without a pause end it after 8 s | **8 MiB** with `early`. **16 MiB only with `early` and the bundle written in plain ASCII.** Minified code needs its own, lower number | Measured for these bundles. Another 16 MiB of code can differ by 50 MB |
| 3a. The ceiling, and stopping idle apps when a reading passes it | **Yes while something is idle:** one or two apps growing, 1 GB and 2 GB, no kill by the kernel, no call lost next door | As it is | Measured, 5 of 5. In 1 GB with two growing beside WhatsApp apps the room left fell to 34 MB, on arm64 to 0, so it is close |
| 3b. The same with nothing idle | **One growing app yes, two no:** the kernel ended both in 24 of 25 runs | A last line: with less than 250 MB free and nothing idle, end the process that holds the most (named change `last`) | Measured: 0 kills in 70 runs. In 11 of the 70 it ended an app that did nothing wrong |
| 3c. The asker is refused, the others lose nothing | **Refused, yes. "Nothing", no:** the next workspace lost 4 to 31 idle processes, never a call | Say "no call", or count a start as what the app really takes (72 MB for a WhatsApp app, not 15) | Loss measured. The remedy is inferred |
| 4a. 900 MB for a build, counted against the container's limit | **Yes, it is safe:** 260 cases and 25 minutes, no kill by the kernel | 900 MB | Measured. Not with an app growing beside it in 1 GB |
| 4b. Otherwise it waits in line | **It can wait for ever.** Two busy WhatsApp apps in 1 GB, or fifteen in 2 GB, and it never started | Say how long it waits and what the person is told | Measured for 25 s, the rest is arithmetic |
| 4c. App starts while a build runs | **Not said, and it matters in 1 GB:** a quarter are refused. Three apps that start then and stay busy make the build fail, 5 of 5 | Starts count the build's 900 MB and wait up to 15 s instead of being refused (named changes `reserve`, `wait`) | Measured: none refused, start 29 → 81 ms. With `reserve` alone and those three apps a build still failed in 1 of 5 |
| 5a. 100 calls in flight | **Yes** | 100 | Measured |
| 5b. 50 MiB in flight | **For one burst, yes. Under steady load only for small bundles** | **25 MiB** | Measured: 5 of 5 alive with 1 MiB rows or input, `wa` and 16 MiB |
| 5c. A call counts its largest single answer | **No.** A call that keeps four answers counts as one: the app ended in most runs | Count its input plus *every* answer it was handed (named change `count=all`) | Measured. Needs 25 MiB and `early` as well |

## What must change in the wording

- **Rules 1 and 2.** Say that a process grows with the calls it answers, and what stops that: V8's flags
  `--initial-heap-size=8 --max-semi-space-size=2`. Say that 160 MB is each isolate's, not the process's.
- **Rule 2.** Say what is measured: the bundle as V8 gets it, unminified, with every letter outside ASCII written as
  `\uXXXX`. One letter outside ASCII makes V8 keep the whole source at two bytes a letter.
- **Rule 3.** Say what happens with nothing idle. Change "the others lose nothing" to "the others lose no call".
- **Rule 4.** Say what a start does while a build runs, and when a waiting build gives up.
- **Rule 5.** Say "is held against the limit *when its turn comes*". Read as "when it arrives", 100 statements all pass
  while the count is still zero, and the 16 MiB app died in 7 of 10 runs. Say "every answer", not "the largest single one".

## A. Bundles

`bare` is 10 kB, `wa` the WhatsApp library (5.5 MiB), `g8` to `g24` import APIs one by one out of googleapis until the
bundle is that many MiB. `-ascii` is the same bundle with its few letters outside ASCII escaped. `tight` is all of
googleapis minified, 11.07 MiB instead of 26.5.

**The accepted set.** Memory in MB. "Without a pause" is 8 callers for 20 s reading 1 MiB each time. "Mixed" is ten kinds
of ordinary calls, 4 at a time, for 150 s.

| Bundle | Idle | Rows / objects / typed arrays an app can keep | Who ends objects | Without a pause | Mixed |
| --- | --- | --- | --- | --- | --- |
| wa | 135 | 136 / 130 / 256 | V8 | alive 5 of 5, peak 359 | ended 1 of 5 |
| g8 | 145 | 132 / 140 / 240 | V8 | ended 5 of 5, at 19.6 s | not run |
| g12 | 182 | 124 / 110 / 240 | V8 | alive 5 of 5, peak 377 | alive 5 of 5, peak 355 |
| g14 | 196 | 120 / 120 / 224 | V8, at 384 MB | ended 1 of 5 | alive 5 of 5, peak 360 |
| **g16** | **211** | 116 / 90 / 224 | the watch | **ended 5 of 5, at 8.4 s** | alive 5 of 5, peak 359 [351 to 372] |
| g18 | 228 | 112 / 90 / 208 | the watch | ended 5 of 5, at 8.3 s | ended 1 of 5 |
| g20 | 245 | 104 / 80 / 192 | the watch, rows too | ended 5 of 5, at 12.7 s | ended 2 of 5 |
| g24 | 286 | 56 / 50 / 192 | the watch | ended 5 of 5, at 0.3 s | not run |
| google, 26.5 MiB | 288 | 60 / 50 / 176 | the watch | ended 5 of 5, at 0.3 s | not run |
| g16 on arm64 | 200 | 116 / 120 / 240 | the watch | ended 5 of 5, at 10.2 s | alive 5 of 5, peak 366 |

These times depend on how fast the machine is, because it is the number of calls that ends a process: about 8,000 for g8,
4,300 for g16. That is also why g8 looks worse than g12, whose machine had answered fewer calls when the 20 s were over.

**The climb.** Calls that keep nothing, 8 at a time without a pause, 1 MiB each. Ended at 384 MB after:

| | bare | wa | g16 | g16 on arm64 |
| --- | --- | --- | --- | --- |
| accepted set, 1 MiB rows | 29,548 calls | 20,008 | 15,193 | 15,883 |
| accepted set, the smallest call | 123,668 | 95,639 | 68,121 | not run |
| `early`, 1 MiB rows, 120 s | alive after 164,000, peak 212 | alive after 164,000, peak 322 | ended after 26,180 | see below |

At a slower pace V8 does collect: `wa` with 4 callers that wait 50 ms between calls rose to 308 MB in ten minutes, then
fell to 238 (2 runs). So a quiet app does not get there. A busy one does.

With the cap out of the way (900 MB) the climb shows where it would stop. Highest reading in 120 s, about 150,000 calls:

| | accepted flags | `early` | `early`, plain ASCII |
| --- | --- | --- | --- |
| wa | 683 | 369 (322 in the round before) | 309 |
| g8 | – | **325** | – |
| g12 | – | 408 | 314 |
| g14 | – | 443 | – |
| g16 | 711 | 448 | **358** (arm64 332) |
| g18 | – | 448 | 412 |
| g20 | – | 449 | 415 |
| tight, 11 MiB minified | – | 455 | 444 |

So under 384 MB the largest that lives without end is **8 MiB as built, 16 MiB in plain ASCII**, both only with `early`.
With the accepted flags none does. A heap of 128 MB with `early` brought g16 to 385, not under the cap.

- `early` costs nothing that showed: the same calls in the same time (154,600 and 152,400 for g16), and an honest
  app keeps the same or about 10 MB less.
- With `early` all of wa, g12, g14, g16, g18 and g20 pass 30 s without a pause (5 of 5). In the mixed work wa, g12 and g14
  pass 5 of 5, g16 4 of 5, g18 2 of 5, g20 2 of 5: for the large ones that is no better than without it, since what ends them
  there is a few heavy calls at once, not the climb. In plain ASCII g16 and g20 pass 5 of 5.
- **Idle memory does not predict it.** `tight-ascii` idles at 165 MB, 29 less than `g16-ascii`, and climbs 86 MB higher. A
  check at publishing that only reads idle memory would let it through.

*Inferred:* what climbs is garbage in the two small isolates that check the keys and in the app's own. V8 traces showed
only its small collections there, never a whole one, and without the key checks a call left 2.8 kB instead of about 5.
Starting from a small heap makes V8 begin whole collections sooner. Why 18 MiB jumps past 16 is not known.

## B. The ceiling

Apps that fit before the first refusal or stop, whole set on:

| | bare apps | WhatsApp apps with a Listener | mixed |
| --- | --- | --- | --- |
| 1 GB, ceiling 524 MB | 35 | 7 | 5 WhatsApp + 9 bare |
| 2 GB, ceiling 1,536 MB | 105 | 21 | 13 WhatsApp + 37 bare |

Kills by the kernel, and the least room left in any run (MB). "Growing" is typed arrays, the worst shape.

| Beside the growing apps | 1 GB, one | 1 GB, two | 2 GB, one | 2 GB, two |
| --- | --- | --- | --- | --- |
| idle bare apps | 0, 426 | 0, 207 | 0, 430 | 0, 355 |
| busy and idle bare apps | 0, 427 | 0, 165 | 0, 437 | 0, 361 |
| WhatsApp, busy and idle | 0, 385 | 0, **34** | 0, 434 | 0, 352 |
| 5 or 13 WhatsApp, the rest idle | 0, 335 | 0, **36**. arm64: 0 kills, but the limit itself was reached | 0, 441 | 0, 376 |
| **only WhatsApp, nothing idle** | 0, 186 | **killed 9 of 10. arm64 5 of 5** | 0, 141 | **killed 10 of 10** |

- Calls lost by apps that did nothing wrong: 0, and no Listener ended (second round, whose callers are right). p99 next
  door stayed at 48 to 67 ms.
- It does cost starts. In 1 GB, while one bare app holds an honest 250 MB, a busy neighbour that was stopped between two
  calls is refused again and again (47 refusals).
- An honest 250 MB fits in a bare app and not in a WhatsApp one: the watch ends it at 395 MB.
- **`last=250`**: no kill in 70 runs, least room 161 MB in 1 GB and 180 in 2 GB. In 11 of the 70 the process it picked was
  not a growing one, because the watch had just ended that one and its memory was not back yet. Then one Listener and at
  most one call are lost. The rule should wait until an ended process is gone.

A workspace that has only running apps asks for ten more. Another has mostly idle ones, a third is small:

| | It ran | Started / refused | Idle processes the next workspace lost |
| --- | --- | --- | --- |
| 1 GB, WhatsApp | 3 | 1 / 9 | 4 of 13 |
| 1 GB, WhatsApp | 1 | 2 / 8 | 9 of 23 |
| 1 GB, bare with 60 MB | 1 | 2 / 8 | 10 of 23 |
| 2 GB, WhatsApp | 8 | 1 / 9 | 4 [4 to 9] of 49 |
| 2 GB, WhatsApp | 3 | 6 / 4 | 29 of 74 |

The refusal comes when the asker is the one that holds the most, as the rule says. Until then each start is let in as 15 MB
and turns out to be about 72, and the next reading takes the difference from the others. The small workspace lost nothing.
Counting what the app's last process held (`weigh`) changed nothing here, because these apps had never run before.

## C. Builds

The large app is the one whose type check takes 800 MB. No build and no app was ended by the kernel.

| | 1 GB, one | 1 GB, two at once | 2 GB, one | 2 GB, two at once |
| --- | --- | --- | --- | --- |
| Finished, beside a full instance (idle, or some busy) | 5 of 5 | 5 of 5, one after the other | 5 of 5 | 5 of 5, together |
| Waited | 0.07 s | the second 4.4 s | 0.08 s | 0.2 s |
| Took | 4.3 s | 4.3 s each | 4.1 s | 5.2 s |
| Most the container held | 818 MB | 816 MB | 1,571 MB | 1,601 MB |
| Starts refused meanwhile | 9 of 39 | 17 of 76 | 0 | 0 to 2 of 41 |

A small app takes 0.5 s in 1 GB and 75 MB.

- **Counting against the limit is safe.** With one busy WhatsApp app in 1 GB the container reached 888 MB. A build that runs
  away was ended by its stage's own limit, 5 of 5 (the least room 72 MB).
- **Apps that already run lose no call.** With one build p99 stays at 57 ms. But in 1 GB idle ones are stopped, and so is a busy
  app caught between two calls. Its next start is then refused, about 18 times during one build, 34 during two.
- **Two busy WhatsApp apps in 1 GB block every build**, a small one too: they hold 72 MB each and only 124 may stay. In 2 GB
  twelve still leave room and fifteen do not.
- **Three bare apps that start during the build and keep 60 MB each**, in 1 GB: the type check is ended by its own limit,
  "what is free if that is less", 5 of 5. With `reserve` 4 of 5 finish, with as little as 10 MB of room. In 2 GB all finish.
- `reserve` and `wait=15000`: no start is refused. A start takes 81 ms instead of 29. Beside a WhatsApp app the slowest took
  3.4 s.

## D. Calls in flight

Peak memory in MB for a hundred at once, with 1 MiB each, held for a second. "Steady" is the same callers for 6 s.

| | bare | wa | g16 |
| --- | --- | --- | --- |
| No rule 5, rows | 380, alive | ended 5 of 5 | ended 5 of 5 |
| **50 MiB, rows, one burst** | 245 | 282 | 307 |
| **50 MiB, input, one burst** | 244 | 277 | 310 |
| 50 MiB, rows, steady | 364 | 368 | **ended 4 of 5** (200 callers: 5 of 5) |
| 50 MiB, input, steady | 341 | 373, ended 1 of 5 | **ended 5 of 5** |
| 50 MiB and `early`, rows / input, steady 10 s | 332 / 361 | 343 / **ended 5 of 5** | 351 / **ended 5 of 5** |
| 25 MiB, rows / input, steady 10 s | not run | 356 / 331 | 366 / 362 |
| 25 MiB and `early`, rows / input, steady 10 s | not run | 315 / 323 | 339 / 353 |

- Of a hundred with rows 53 are answered and 47 get `limit_reached` at a statement, after up to 0.15 s in line. With input 50
  are answered and 50 are refused in under a millisecond, before they run. Of 200, a hundred more are refused by the count.
- **An ordinary load never meets it.** A hundred calls with 77 kB count as 7.6 MiB, with 256 kB as 25. At 25 MiB the second
  would touch the limit, which was not run. A steady hundred with 256 kB still brings g16 to 374.
- **Four answers of 1 MiB kept by each call.** As written: `bare` and g16 die in 4 of 5 bursts of a hundred, `wa` survives the burst and
  dies in steady load. With `count=all` at 50 MiB every burst lives and steady load still ends all three. With `count=all`,
  25 MiB and `early`: 5 of 5 alive, `wa` 371, g16 378 [369 to 381], which is close.
- Fifty Listeners and a hundred calls: all answered, the next refused at once. A Listener counts toward neither.
- What rule 5 cannot see is what an app makes by itself. See E.

## E. Everything at once, 25 minutes in 2 GB

A busy WhatsApp app with a Listener, a 16 MiB app and a bare one under the same mixed load, a calm WhatsApp app, 32 sleeping
apps, an app that grows without end every 150 s and a build every minute, every third time two.

| | Accepted set, 5 runs | `early`, 5 runs | `early`, `last`, `reserve`, `wait`, 3 runs |
| --- | --- | --- | --- |
| Kills by the kernel | 0 | 0 | 0 |
| Most held, room left (MB) | 1,589, 459 | 1,618, 430 | 1,929, **119** |
| **Busy WhatsApp app ended** | **8 [8 to 10]**, about every 3 min | 5 [4 to 8], about every 5 min | 7, once by `last` |
| 16 MiB app ended by the watch | 2 [2 to 4] | 0 [0 to 1] | 0 to 1, once by `last` |
| Calm WhatsApp app | never, peak 166 | never | never |
| Calls lost, busy WhatsApp app | 32 of 58,595 | 14 of 62,134 | 28 of 62,509 |
| Sleeping apps: calls lost / starts refused | 0 / 56 of 9,900 | 0 / 51 | 0 / 0 |
| Builds finished | 160 of 160 | 160 of 160 | 96 of 96 |
| Second of two builds waited | 5.5 s | 4.9 s | 5.0 s |

**What ended it.** Always the watch, at 384 to 398 MB, 43 times. In 37 of them two or more calls that fill 20 MB of typed
arrays each were running, on top of the climb. Rule 5 had counted 2 to 4 MiB: typed arrays an app makes are neither its
input nor an answer. Building had no part in it (6 of 43). So the app is ended as often as before with 192 MB of heap.
`early` makes it rarer and does not end it. The set has no rule for this. *Inferred:* the honest choices are a higher cap,
or stopping a grown process between two calls. Neither was tried.

The named changes together are not simply better: with starts let in during a build the container came within 119 MB of its
limit. The supervisor's 50 ms reading was once late by a whole second, with a build on the same four processors (99 of 100 were late
by under 3 ms).

## Faults of these scripts

- **First round, cases with busy apps:** the callers did not wake an app that had been stopped between two calls. `lost`,
  `lostTo` and `workingEnded` there are no real losses. The second round repeats them, and only its counts are quoted here.
- **First round, `last=250`:** it counted the memory of a process that had just been ended, and so ended an innocent one in up to
  5 of 5. The 70 runs above are the second round's.

## How to run it

```sh
./setup.sh                                   # the launcher, the packages (install scripts off), the bundles
./job.sh bundle-g16                          # one line of jobs.txt, into out/bundle-g16.txt
bun sum.ts out/*.txt                         # median [least to most] of every case
```

It needs Docker. Builds also need `BUILD=` and `LOCKS=`, see `cases.sh` and the workflow. Containers are named `together-*`
and removed at the end. `.github/workflows/research-app-guards-together.yml` runs every line of `jobs.txt` in parallel on
`ubuntu-24.04`, the arm64 ones on `ubuntu-24.04-arm`. `[only <regular expression>]` in a commit's message picks some. A job
fails when a case left no result. None did.

| Run | What | Result |
| --- | --- | --- |
| 51113016257 | the accepted set, and first named changes | green, 44 jobs |
| 51116129631 | the busy cases again, `early`, 25 MiB, builds that never start | green, 48 jobs |
| 51123327484 | where the climb stops, `count=all` | green, 16 jobs |
| 51127949046 | the same in plain ASCII | green, 9 jobs |

Raw lines are in `out/`, all medians in `out/summary.md`. The supervisor, the server and the database here are stand-ins
(`sup.ts`, `standin.ts`, `gate.ts`): 5 ms a statement, 4 to 8 MB of their own.

## Not measured

- A real supervisor's own memory. Whatever it holds comes off every number in B and C.
- gVisor for the set. A process read 70 MB more there when tried apart, so 384 MB would leave far less.
- A real WhatsApp account with its history. The library is real, the peer is a stand-in.
- An app growing beside a build in 1 GB, more than two growing at once, and builds with a slow disk or network.
- `early` for days. The longest are 25 minutes and 170,000 calls.
- A higher cap with this set, and stopping a grown process between two calls.
- `last` without `early` after its fault was mended, `count=all` and 25 MiB in the 25 minutes, and 25 MiB with 256 kB calls.
- The bundle in plain ASCII beside other apps. It ran alone.
- Bundles of other libraries. All but `bare` and `wa` are googleapis, whose code is alike throughout.
