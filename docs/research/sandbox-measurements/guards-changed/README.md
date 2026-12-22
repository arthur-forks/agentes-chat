# The App sandbox's changed memory rules, together

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never merged.
`../guards-together` ran five memory rules as one and found where they broke. The rules were changed. This folder runs the
**changed set** as one and asks two things: does it hold, and would the people who use the apps notice anything?

**Short answer: it holds, and at 384 MB people notice next to nothing.** The kernel ended nothing in any case. In 25 minutes of
everything at once, five times over, no honest app was ended and no honest call was lost, where the first set ended the busy
WhatsApp app 8 times in each run. A cap of 512 MB cures nothing that people see. It saves replacements nobody notices and
costs room, in 1 GB most of all. **Keep 384 MB.**

2 GB is comfortable. 1 GB runs the apps well, but it is too small to build in while a WhatsApp app is in everyday use. Three things
there go wrong as written:

1. **The last line ends an innocent app beside every build in 1 GB.** The build itself takes the free memory below 250 MB.
2. **A build can be ended for lack of memory it was promised,** when an app grows as the build begins.
3. **In 1 GB most builds never start while a WhatsApp app is in everyday use:** 16 of 25 waited 5 minutes and gave up.

Every case ran 5 times unless it says otherwise. Numbers are the median with [least to most]. "WA" is an app with the
WhatsApp library and a Listener. "Bare" is an app of 10 kB. "g12" is the largest app allowed, 12 MiB in plain ASCII.

## The rules

| Rule | Holds? | Number suggested | How sure |
| --- | --- | --- | --- |
| 1. End a process past 384 MB, read every 50 ms, with V8's flags | **Yes.** Runaways were ended at up to 462 MB. No honest app was ended in 25 minutes of heavy load | 384, and 465 in any sum | Measured |
| 2. Replace past 300 MB | **Yes.** No call lost in any replacement, never two copies of a Listener, which was away 1 to 13 ms. Old and new held at most 537 MB together, or 676 MB with a Listener that ignores its signal | 300. Say what happens to an app that keeps much (below) | Measured. The Listener here is a stand-in, not a WhatsApp account |
| 3. 12 MiB, unminified, plain ASCII | **Yes,** with the escaping done right. Three things an app can read do change | 12 MiB, counted after escaping | Measured with 34 snippets and two real bundles |
| 4. The ceiling, and a start with no room waits up to 15 s | **Yes.** No start was refused at 384 MB in the 25-minute runs. A sleeping app's first call waited 0.26 s at most under heavy load, 2.1 s once on an ordinary day | As it is | Measured |
| 5. The last line, under 250 MB free | **Against the kernel, yes. As worded, no:** beside a build in 1 GB it ended an innocent WA app 5 times of 5 | 250, with two sentences added (named changes `lastfix` and `lastwait`): 0 innocents in 80 runs beside one steady app. In 1 GB with several apps in use it still ends one beside some builds (D) | Measured |
| 6. A build needs 900 MB, two at most, gives up after 5 minutes | **Safe, yes.** In 2 GB every build ran. In 1 GB 9 of 25 did, beside one WA app in everyday use | 900. Let a build's stage hold the whole 900 (named change `floor`): 40 of 40 finished. For 1 GB: replace the grown app for the build (`buildswap`), or ask for 2 GB (D) | Measured |
| 7. 100 calls and 25 MiB in flight | **Yes for ordinary calls.** 100 callers with one answer of 256 kB sit exactly at the edge and pass. With three such answers each, 94 of 100 are refused | 100 and 25 MiB | Measured |

## What people notice, 384 beside 512

One app and one hour, worked out from the 25-minute runs: 5 runs a column in 2 GB, 3 in 1 GB. "Heavy" is the first run's mix:
three apps with 8 callers each that never pause, 30 sleeping apps, one runaway every 2.5 minutes and a build every minute.
"Ordinary" is a WhatsApp inbox and a 12 MiB app with a call every 0.2 to 0.5 s and bursts of 20, pictures of 5 to 15 MB,
long Steps, a quiet WhatsApp app, 16 sleeping apps and five builds in 25 minutes. The runaways are left out: they are meant to end.

| Per app and hour | Heavy, 2 GB, 384 | Heavy, 2 GB, 512 | Ordinary, 2 GB, 384 | Ordinary, 2 GB, 512 | Ordinary, 1 GB, 384 | Ordinary, 1 GB, 512 |
| --- | --- | --- | --- | --- | --- | --- |
| Times ended, any honest app | 0 | 0 | 0 | 0 | 0 | 0 |
| Calls lost, any honest app | 0 | 0 | 0 | 0 | 0 | 0 |
| Calls over 1 s: WhatsApp app | 0 | 0 [0 to 2.4] | 0 | 0 | 0 | 0 |
| Calls over 1 s: 12 MiB app | 0 | 0 | 0 [0 to 9.6] | 0 | 0 | **4.8 [2.4 to 24]** |
| Calls over 1 s: sleeping apps, together | 0 | 0 | 0 [0 to 2.4] | 0 | 0 | 2.4 [0 to 2.4] |
| Calls over 3 s, the worst app | 0 | 0 | 0 | 0 | 0 | 0 [0 to 12] |
| Starts that waited: 12 MiB app | 0 | 0 [0 to 2.4] | 0 [0 to 2.4] | 0 | 2.4 [2.4 to 7.2] | 9.6 [7.2 to 24] |
| Starts that waited: the app of long Steps | – | – | 0 [0 to 2.4] | 0 | 0 | **199 [113 to 238]** |
| Starts that waited: sleeping apps, together | 4.8 [0 to 9.6] | 9.6 [4.8 to 14] | 0 [0 to 2.4] | 0 | 4.8 [0 to 7.2] | **257 [103 to 269]** |
| The longest such wait of all runs | 0.26 s | 0.47 s | 2.1 s | none | 0.20 s | **4.5 s** |
| Starts refused | 0 | 0 | 0 | 0 | 0 | 0 |
| Minutes a Listener was away, the busiest | 0.003 | 0.000 | 0.000 | 0 | 0.000 | 0 |
| Replacements, not noticed: busiest WhatsApp app | 50 [46 to 55] | 9.6 [7.2 to 9.6] | 0 [0 to 4.8] | 0 | 4.8 [2.4 to 4.8] | 0 |
| Calls refused with `limit_reached`: the inbox | 0 | 0 | 2.4 [2.4 to 4.8] | 2.4 [2.4 to 7.2] | 2.4 [0 to 4.8] | 7.2 [4.8 to 7.2] |

- **The one thing seen at 384 in 2 GB:** in 1 of 5 ordinary runs the 12 MiB app had been stopped as idle while two builds ran
  at once, and its next caller waited 2.1 s. An earlier trial of 4 minutes had one such wait of 4.3 s. It comes from the
  builds' reserve, not from the cap: 512 makes the ceiling lower, not higher. That it did not show at 512 in 5 runs is chance (inferred).
- **`limit_reached` for the inbox** comes when three pictures of 5 to 15 MB are sent in at once: more than 25 MiB of input. It
  is rule 7 at work, at both caps. Ordinary calls of the same app are refused at that moment.
- Ten Steps started at once, each with much computing, took 1.2 to 1.6 s each in all columns. That is the processor, not a rule.
- **What 512 costs:** in 1 GB it lowers the ceiling from 524 to 424 MB, so the same apps are stopped and started all the time
  (the 12 MiB app 1,123 times in 25 minutes instead of 183).
- **Read the two 1 GB columns with care.** They have two WhatsApp apps in use, and the test itself held about 31 MB of pictures in
  the container, which presses on 512 more than on 384. With one WhatsApp app the 12 MiB app was still stopped far more often at
  512 (352 times beside 53), but no wait passed 0.3 s at either cap. No build ran in any of these runs; D has the ones where they did.

## What must change in the wording

- **Rule 5.** Add: "While a build runs, the 900 MB it was promised is not a shortage: the last line acts only when the *apps*
  hold more than that leaves them." And: "Before it ends anything, it also waits for the memory of a *build's* process that
  has just ended." The first alone still ended an innocent app in 1 of 5 runs in some cases.
- **Rule 6.** Add: "a build's stage may always hold 900 MB, even when less was free as it started". Say what a person is told
  when a build gives up, and that this is common in 1 GB beside a WhatsApp app.
- **Rule 4.** A start counts as 15 MB, but a WhatsApp app takes about 70 MB at once and the 12 MiB app about 100. Beside a build in 1 GB that
  matters: count a start as what that app really held the last time it was fresh. This remedy is inferred, not measured.
- **Rule 2.** Say that the limits on calls are the *app's*, over the old process and the new. Say that a Listener which ignores
  its signal is cut off at 10 s. Say that an app that keeps about 200 MB or more is replaced every minute for as long as it does.
- **Rule 3.** Say how the escaping is done, and what it changes (section "Plain ASCII").
- **Rule 7.** Say that pictures sent in count as input. Three large ones at once make the app refuse other calls.

## A. A replacement by itself

One app alone in 6 GB, so that nothing but the rule acts. No replacement lost a call. In 1 GB the WA app was replaced the same way, 0 lost.

| Case | Cap | Replaced | Slowest call as it happened, ms | 99th percentile otherwise, ms | Listener away, ms | Old and new together, MB |
| --- | --- | --- | --- | --- | --- | --- |
| bare, 8 callers without a pause, 2 min | 384 | 2 | 51 [48 to 67] | 45 | – | 376 [356 to 394] |
| g12, the same | 384 | 2 | 66 [54 to 75] | 48 | – | 486 [463 to 507] |
| WA, the same | 384 | 2 | 71 [67 to 87] | 50 | 4.8 [1.3 to 13] | 466 [431 to 475] |
| all three, the same | 512 | 0 | – | 45 to 50 | – | – |
| bare, ten kinds of calls, 10 min | 384 | 0 [0 to 1] | – | – | – | – |
| g12, the same | 384 | 3 [1 to 4] | 298 [274 to 373] | 254 | – | 471 |
| WA, the same | 384 | 6 [6 to 8] | 425 [421 to 440] | 496 | at most 6.8 | 464 |
| WA, the same | 512 | 1 | 413 to 566 | – | – | 541 [539 to 556] |
| WA whose Listener ignores the signal, 2 min | 384 | 2 | 69 [63 to 76] | 46 | 40 [33 to 52] | 660 [621 to 676] |
| WA on arm64, ten kinds of calls, 4 min | 384 | 2 [1 to 2] | 415 [404 to 447] | 466 | at most 5.4 | 441 [436 to 454] |

- **Without the rule** (`replace=0`) the same WA app was ended by the watch once in 10 minutes, 5 of 5: 2 [2 to 4] calls lost
  and its Listener away 229 ms.
- **An app that keeps 200 MB** is replaced every minute for ever. Its callers lose nothing, but once a minute each caller has
  one call of 0.6 to 0.8 s, while the fresh process loads again what the app keeps. That time is the stand-in's: a real app loads at its own speed.
- **An app that keeps 240 MB** sits at 368 to 384 MB. The watch ended the bare one 2 [0 to 3] times in 4 minutes as well,
  with 4 calls lost in 2 of 5 runs. At 512 none was ended.
- **Tried and dropped:** `settle=1`, not to replace an app again when a fresh process passes the mark at once. It is worse: the watch
  then ends those apps 2 to 4 times in 4 minutes, and a Listener is away 250 ms each time.
- In 1 GB at 512 the ceiling (424 MB) is hardly above the mark (400 MB), so an app there could seldom get room for its
  replacement. That is arithmetic. No run hit it.

## B. A full server with nothing idle

WA apps until one is refused, then one or two apps grow as fast as they can. 100 cases on x86_64 and 15 on arm64: **0 ended by the
kernel, 0 innocent apps ended, 0 calls lost next door**. The slowest 1 % of calls next door stayed at 48 to 57 ms.

| Least free memory, two growing, MB | 384, last line 250 | 512, last line 330 |
| --- | --- | --- |
| 1 GB | 182 [134 to 204] | 241 [205 to 269] |
| 2 GB | 229 [194 to 236] | 286 [249 to 311] |
| 1 GB, arm64 | 173 [168 to 233] | 294 [210 to 311] |
| 2 GB, arm64 | 194 [126 to 197] | not run |

An ended process is really gone after 20 to 57 ms, up to 148 ms in the 25-minute runs. The watch ended growers at up to 462 MB
(cap 384) and 582 MB (cap 512): count on 80 MB above the cap.

**An app growing beside a build in 1 GB**, with one WA app that does nothing wrong. The kernel ended nothing.

| Set | Innocent WA app ended | Builds that finished |
| --- | --- | --- |
| As written, app grows fast, or once the build is under way | **5 of 5** | 5 of 5 |
| As written, app grows slowly from the build's start | **5 of 5** | **0 of 5**, ended by the build's own limit |
| As written, nothing grows | **5 of 5** | 5 of 5 |
| As written, cap 512, last line 330 | 1 to 4 apps a build | the same |
| `lastfix` | up to 1 of 5 | the same |
| `lastfix`, `lastwait` | **0 in 80 runs,** 60 of them with the WA app | the same |
| `lastfix`, `lastwait`, `floor` | **0** | **40 of 40**, least room 143 MB |

Each such ending took the Listener away for about 0.26 to 0.3 s and lost about one call.

## C. Everything at once, 25 minutes

What people notice is in the table above. The rest, in 2 GB:

| | Heavy, 384 | Heavy, 512 | The first set, before the change |
| --- | --- | --- | --- |
| Busy WA app ended by the watch | **0** | 0 | 8 [8 to 10] |
| Busy WA app replaced | 21 [19 to 23] | 4 [3 to 4] | – |
| g12 replaced | 18 [15 to 19] | 0 | – |
| Slowest call during a replacement, ms | 482 [452 to 535] | – | – |
| Builds that finished | 32 of 32 in each run | 32 of 32 | – |
| Least free memory, MB | 127 [122 to 131] | 120 [100 to 122] | – |
| Ended by the kernel | 0 | 0 | 0 |

- The second of two builds asked for at once waited 3.5 to 7.2 s in the heavy mix and up to 4.2 s on the ordinary day.
- **Lost calls, checked on both sides.** Only runaways lost calls, 9 in each run. The server counted 5 of them in the first round,
  because a call that failed as V8 gave up had already left the server's list. That was mended for the second round. For honest
  apps both sides say 0. In the case without replacement, where honest calls are lost, both say 2.
- The second round ran both loads again with all four named changes, 3 runs each: nothing ended, nothing lost, all builds done.

## D. How many apps fit, and a build in 1 GB

Apps started one after another until the first is stopped or refused.

| | 1 GB, 384 | 1 GB, 512 | 2 GB, 384 | 2 GB, 512 |
| --- | --- | --- | --- | --- |
| Bare apps | 35 | 28 | 104 | 98 |
| WA apps | 8 | 6 | 23 | 21 |
| WA and bare | 5 and 11 | 4 and 9 | 14 and 39 | 13 and 37 |

**What 1 GB can do with a build in it.** Beside a build 124 MB are left for apps and the server.

- One WA app that has just started (about 72 MB), or two busy bare apps: the build finishes, 5 of 5, in 2.5 to 4.6 s.
- Sleeping apps meanwhile: their callers wait 0.2 s at most, or about as long as the build (2.3 to 4.4 s) when a WA app runs too.
- Two builds asked for at once run one after the other.
- Two WA apps in use: no build starts, not even a small one. Giving up works, and nothing else suffers.

**The ordinary day in 1 GB with one WA app in use,** 25 minutes and five builds a run, with `lastfix`, `lastwait` and `floor` on.
`buildswap` is a fourth change: a build that has waited 2 s has the app in use that holds the most replaced, because a fresh process holds less.

| | 384 | 384, `buildswap` | 512, `buildswap` (3 runs) |
| --- | --- | --- | --- |
| Builds that finished | **9 of 25,** the others gave up after 5 min | **25 of 25** | 15 of 15 |
| Wait before a build | up to 258 s | 1.3 to 2.9 s, the second of two up to 7.2 s | 2.3 to 2.8 s, up to 7.4 s |
| WA app ended by the last line, all runs | 2 | 9 | 7 |
| 12 MiB app ended by the last line, all runs | 1 | 2 | 2 |
| Calls lost, all runs | 26 | 8 | 11 |
| Per hour: calls over 1 s, 12 MiB app | 9.6 [0 to 26] | 41 [36 to 98] | 43 [36 to 58] |
| Per hour: calls over 3 s, 12 MiB app | 0 | 7.2 [2.4 to 14] | 12 [4.8 to 14] |
| The longest wait for a start | 3.2 s | 4.5 s | 4.1 s |
| Per hour: minutes the Listener was away | 0.012 [0 to 0.043] | 0.037 [0 to 0.119] | 0.050 [0.020 to 0.116] |
| Ended by the kernel | 0 | 0 | 0 |

- What blocks a build is the WA app alone: it holds 95 to 120 MB after some use, the server here another 20, and only 124 are left.
  Fresh, it holds about 67 MB.
- `buildswap` gets every build done, but with twelve builds an hour the WA app is ended beside about one in three of them. Most of those endings come
  about 3 s into a build. The 12 MiB app was ended within 0.05 s of its own start, holding about 100 MB although it counted as 15 (so the cause named under rule 4 is
  inferred from this).
- 512 changes nothing here.
- **A correction.** In the second round none of 45 builds started in this same load. The test held about 31 MB of its own pictures inside
  the container then. In the third round they lie on the disk. A real server that holds 30 MB more than this stand-in would see the second round's result.

## E. 25 MiB with ordinary calls

100 callers at once, 5 runs each for bare, WA and g12.

| Each call | One burst | 10 s without a pause |
| --- | --- | --- |
| One answer of 77, 200 or 256 kB | 0 refused | 0 refused, none ended |
| Three answers of 77 kB | 0 refused | 0 refused, none ended |
| **Three answers of 256 kB** | **94 to 95 of 100 refused** at a statement | 1,100 to 2,900 refused, none ended |
| 256 kB of input | 0 refused | 0 refused. **WA ended in 4 of 5 runs and g12 in 5 of 5,** once or twice, 100 to 200 calls lost |

- The number to remember: `callers × (input + largest answer)` has to stay **below** 25 MiB, and 100 × 256 kB is exactly 25 MiB.
  Once the count is full, everybody who waits in line is refused, not only the few over it, as a refused call gives its share back only when it has
  returned (the reason is inferred).
- About 280 calls a second with 256 kB of input grow a process faster than one replacement a minute can follow. That is far above
  the heavy mix (about 40 a second for each app). The watch does its work there and the next caller gets a new process.

## Plain ASCII

34 snippets ran in workerd as written, and again with each letter outside ASCII written as `\uXXXX`.

- **The same:** strings, emoji, U+2028, templates, tagged templates, regular expressions with and without `u`, with `v`, classes and
  ranges, group names, names of variables and properties, private names, JSON.
- **Silently different:** `String.raw` and any tag that reads `.raw`, a regular expression's `.source`, and a function's `toString()`.
- **Fails loudly, at the start:** a variable's name with a letter outside the basic plane (it needs `\u{…}`), and a space outside ASCII between
  tokens (gone once Bun has printed the code).
- **A plain search and replace is wrong** where a letter already has a backslash before it (`"a\é"`): the backslash has to go
  with it. Escaping what Bun printed avoids it.
- The real bundles: g12 has 6 such letters and WA 16, none after a backslash and none in a raw template. Both work. g12 is 12,581,723
  bytes, just under 12 MiB.
- An accented letter grows from 2 to 6 bytes. An app with much text in Portuguese or Chinese reaches 12 MiB sooner (inferred).

## The named changes

All are off unless a line says so, and none is needed for the first table's numbers in 2 GB.

| Name | What it does | Verdict |
| --- | --- | --- |
| `set=cap512` | cap 512, replace at 400, 600 held back, last line 330 | Not worth it |
| `lastfix=1` | while builds run, the last line acts only when the apps hold more than the builds' reserve leaves them | **Take it** |
| `lastwait=1` | the last line also waits for the memory of a build's process that just ended | **Take it** |
| `floor=1` | a build's stage may hold 900 MB, even when less was free as it started | **Take it** |
| `settle=1` | an app that passes the mark within 10 s of a fresh start is not replaced for an hour | Drop it |
| `buildswap=1` | a build that waited 2 s has the biggest app in use replaced, once a minute each | Take it if 1 GB has to build beside a WhatsApp app. It costs waits of up to 4.5 s |

## How to run it

A push to this branch that touches this folder (not `out/` or this file) runs every line of `jobs.txt` on GitHub's machines, one
job each. `[only <regular expression>]` in the commit's message picks jobs by name; the expression cannot hold a `]`. A job
fails when a case left no result.

By hand: `./setup.sh` once (it needs a C compiler and Docker), then for example
`./run.sh 2048 c-all.ts load=day minutes=5`. Jobs with a build also need `BUILD` and `LOCKS`, as the workflow sets them.
`bun sum.ts out/*.txt` writes the medians, `python3 -I people.py "a name=out/day-changed-*.txt"` the table per hour.

| Run | Commit | What | Result |
| --- | --- | --- | --- |
| 51140996669 | 799086cd2f | a trial of 7 jobs | green |
| 51145530828 | 1e049344be | a mistake in `[only …]`, nothing ran | failed, no measurement |
| 51145603500 | 23ad86ffb8 | the first round, 50 jobs | green |
| 51165999674 | c73ef715e0 | the second round, 18 jobs, the named changes | green |
| 51175690400 | cd0e968356 | the third round, 13 jobs, builds in 1 GB | green |

`out/` holds the raw lines, one file a job (`2-` the second round, `3-` the third), and `out/summary.md` the medians.

| Files | |
| --- | --- |
| `sup.ts`, `stages.ts`, `lib.ts`, `gate.ts` (from `../guards-together`) | the server's side with the changed set |
| `apps/work.js`, `standin.ts`, `loads.ts` | the app, what it reaches, and its callers |
| `a-replace.ts`, `b-full.ts`, `b-build.ts`, `c-all.ts`, `d-fit.ts`, `e-calls.ts`, `ascii.ts` | the measurements |

**Faults found in these scripts.** Deleting a build's folder held up the whole server for 0.5 to 0.7 s; it no longer does. It
probably also explains the "reading late by a second" of the first run (inferred). The server's count of lost calls was too low
when V8 gave up, as said above. And the ordinary day's own pictures took about 31 MB of the container in the first two rounds (see D).

## Not measured

- A real WhatsApp account. Here a Listener is back within milliseconds, as it only opens a socket to a stand-in. A real one connects
  and signs in again, at up to 50 replacements an hour under heavy load. **This is the first thing to try with a real account.**
- The memory of the real server process. The stand-in here holds about 20 MB. In 1 GB, 30 MB more already decided whether any build starts.
- The set under gVisor.
- A start counted as what the app really takes, the remedy named under rule 4.
- Days on end. The longest run is 25 minutes.
- More than two apps growing at the same moment.
- Pictures decoded or resized inside an app. Here they are only passed on.
- Builds on a slow disk or network, and other libraries' bundles in ASCII.
- On arm64 only a replacement and a full server ran, not a build beside a growing app.
