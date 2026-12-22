# The two CPU rules as amended, tried

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never
merged. ADR 0402 section 10 holds two rules that were rewritten after the [first CPU measurements](../cpu-rules/README.md)
and never run in their new wording: a **limit on unbroken computing**, and the **sharing** of the CPUs between busy
apps. Here both run as worded, on 4 and 8 CPUs. Rules changed to make something pass are named as changed, with their
own numbers.

## The answers

| Decision | Stands as written? | The number it suggests | How sure |
| --- | --- | --- | --- |
| A loop is ended whether or not a call is in flight | **Yes** | 5.0 to 5.1 s after it starts | 15 of 15 runs alone or crowded |
| "At most 5 s on end" | **Almost**: 4.5 s is enough on a process that was idle before | 4.57 to 4.61 s | 5 of 5 |
| "0.9 of the last 5 s", next to the sharing rule | **No**, if the 5 s are read by the clock: an honest call of 1 s is ended beside 20 busy apps | Count 5 s of the time the process was let run | 5 of 5 against 0 of 5 |
| An idle process, or a Listener that waits, is never ended | **Yes** | It shows 0.00 of a thread; with 3 messages a second at most 0.10 | 0 of 250 process runs |
| A Listener that handles a burst with a database call between messages is never ended | **No** | Alone, ended once its work is about nine times the wait, or when it handles several at once. In a crowd already at four times, in some runs | 10 of 10 at 20 ms of work a message |
| A kill's calls fail as retryable, and honest ones pass one at a time | **Yes alone. In a crowd only with the changed reading of the 5 s** | Alone 145 of 145. Beside 20 busy apps 0 of 15, or 12 of 12 | 5 runs of each |
| "An app using up to a third of its fair share is never stopped" | **Yes** | 0 of 709 periods | 12 runs |
| ... and the line cannot sit higher | **It can**, with a changed rule | 93% of the fair share, the most that was asked for: 0 of 3,493 periods | 59 app runs, one app shape |
| 0.75 as a fraction, not a fixed reserve | **Yes**, for 4 and 8 CPUs | 0.75. One CPU left free of 8 is too little | 5 runs of each, on a shared machine |
| One window in every 100 ms, however many apps | **No**, once a window is about 6 ms | No window under 15 ms (a changed rule) | 5 runs each at 50 apps on 4 CPUs and 100 on 8 |
| Workspaces share first | **Yes for what it protects**, no for an even split between looping workspaces | A workspace at half its share: 0 stops, where counting apps alike stops it in 96% of periods | 5 runs, on a busy machine |

One point of the question was dropped: the CPU allowance per app over a window no longer exists, so the three rules
together were not tried.

## Where the numbers come from

- One x86_64 machine: 6 cores, 12 threads, 31 GB, Linux 7.3.7, Docker with runc. The product's image (Debian trixie, Bun
  1.4.4, user 1000) and workerd 1.20261209.1.
- The App sandbox's container has a CPU quota of 4 or 8, **no pinned CPUs** and 4 GB. Every app runs under the launcher of
  [`../arm64`](../arm64/README.md) with `--more`, and V8's heap flag at 192 MB. The platform's key was not used.
- The callers, and the database and socket that apps reach, are in a second container (`outside.ts`), as the server is in
  the product. In the first measurements they took CPU from the apps.
- The supervisor (`sup.ts`) reads every process each 50 ms and plans each 100 ms. The container's own count of memory never
  passed 2,155 MB (100 looping apps and 26 others).
- Each case ran 5 times and the cases of a group took turns. A `RAW` line in `out/` holds each run, with what everything
  else on the machine used (`others`, in CPUs) and the load.

**The machine was a person's working computer, and busy.** Other work used between 1 and 12 CPUs. A group waited for a
calmer moment, and later groups waited before every run, 40 s at most. What that means:

- A quota of 8 on 6 cores with 12 threads is not 8 cores. With 3 to 7 CPUs taken by others, the container could often not
  get its 8. The 8-CPU groups can show whether a rule starts, whether it holds, and which of two settings is better in the
  same minutes. They cannot show what 8 free cores would give, nor a p99 to better than a few ms.
- A quota of 10 was not run: with the second container it would have passed what was allowed on this machine.
- **Ended or not, stopped or not, and shares** held from run to run. **Latencies** moved by several times.

## 1. The limit on unbroken computing

### Loops

`out/computing-loops.txt`. From the call being sent to the rule being true, in ms: median (least to most).

| Case | 5 s by the clock | 5 s of time let run |
| --- | --- | --- |
| A loop with its call in flight, alone, on a process idle before | 4,580 (4,574 to 4,613) | the same |
| A loop begun 50 ms after its call was answered, alone | 5,062 (5,003 to 5,079) | the same |
| The same beside 8 busy apps, no sharing | 5,084 (5,068 to 5,100) | the same |
| The same beside 20 busy apps, sharing on | 5,083 (5,022 to 5,087) | **33,531 (24,272 to 35,427)** |
| 8 loops at once, both rules on | 4,829 (4,786 to 4,844), 40 of 40 | 11,435 (11,032 to 11,615), 40 of 40 |

The rule sees a loop with no call in flight. The 4.58 s is the 0.9: 4.5 s of computing fill nine tenths of a window whose
first half second was idle, if no call finished in the window.

### The sentence can be read two ways, and the difference decides

"0.9 of the last 5 s ... wall time less the supervisor's own stops":

- **By the clock.** Look back 5 s, take off the stops, ask for 0.9 of what is left. The first measurements did this.
- **Time let run.** Look back until the process was let run for 5 s in all, however long that took.

Under the sharing rule beside 20 looping apps, an app over its share runs about 13 ms of every 100. By the clock, what is
left of 5 s is then some 0.65 s, and any call longer than that is a loop to the rule. One call of a fixed amount of
work, 4 CPUs, `out/computing-calls.txt`, runs in which it would be ended:

| Work | Alone | Beside 8 busy apps: by the clock / let run | Beside 20: by the clock / let run |
| --- | --- | --- | --- |
| 300 ms | 0 of 5 | 0 / 0 | 0 / 0 |
| 600 ms | 0 of 5 | 0 / 0 | 1 / 0 |
| **1,000 ms** | 0 of 5 | 0 / 0 | **5 of 5** / 0 |
| 2,000 ms | 0 of 5 | **5 of 5** / 0 | **5 of 5** / 0 |
| 4,000 ms | 0 of 5 | **5 of 5** / 1 | **5 of 5** / 0 |

So by the clock "an app may compute at most 5 s on end" is false whenever the CPUs are shared. Read as time let run it
holds. A loop then lives longer by the clock, up to 35 s here, while the sharing rule holds it to its share. The one
ending of a 4 s call under that reading came in a run where it also waited 2.1 s for a CPU, which counts.

### Processes that wait

`out/computing-idle.txt`, 12 s a run, alone and beside 20 busy apps with sharing on. Idle processes (100 process runs)
and Listeners waiting on a WebSocket (100): 0.00 of a thread. Listeners with 3 messages a second, each with a database
call (50): at most 0.10. None was ended.

### A Listener with a burst

`out/computing-listeners.txt` and `out/computing-ping.txt`, 8 CPUs. Messages arrive at once. Each is some work, a
database call, and a tenth of the work again. The largest share over 5 s, and the runs in which it would be ended (time let
run). Where two groups ran the same case both are given.

| A message | Alone: share | Ended | Beside 20 busy apps: share | Ended |
| --- | --- | --- | --- | --- |
| 1 ms of work, call of 1 ms, one after another | 0.51 (0.38 to 0.56) | 0 of 5 | 0.63 (0.33 to 0.89) | 0 of 5 |
| 5 ms, call of 5 ms, one after another | 0.54 (0.00 to 0.63) | 0 of 5 | 0.69 (0.50 to 0.76) | 0 of 5 |
| 5 ms, call of 1 ms, one after another | 0.75 and 0.82 (to 0.93) | 0 and **1 of 5** | 0.92 and 0.82 (to 1.08) | **4 and 1 of 5** |
| 20 ms, call of 5 ms, one after another | 0.81 (0.80 to 0.85) | 0 of 5 | 0.88 (0.85 to 0.99) | **2 of 5** |
| 20 ms, call of 1 ms, one after another | 0.94 and 0.95 | **5 and 5 of 5** | 1.00 and 0.99 | **5 and 5 of 5** |
| 5 ms, call of 5 ms, several at once | 0.99 | **4 and 3 of 5** | 1.06 and 1.03 | **5 and 5 of 5** |
| Computes 5 ms, yields, computes again, without end | 0.99 | 5 and 5 of 5 | 1.01 and 1.02 | 1 and 0 of 5 |

- "A database call between them" saves a Listener only while the calls take over a tenth of the time. A Listener's call is
  always in flight, so nothing it does counts as a finished call.
- Handling several messages at once fills the thread, whatever the calls take. The runs that were not ended there had a
  burst that was over in less than 5 s.
- **A crowd makes it worse**, because waiting for a CPU counts: work that is let go passes between messages at 0.75 alone
  and reads 0.92 beside others.
- A Listener that computes without a break looks like the last row: 0.99, the same as a loop. In the crowd it ran 7 or
  12 s by the clock, which is less than 5 s let run, so that column says little.
- In 8 of the 10 "all at once" runs of the first group the app got "Network connection lost" at the end: over a thousand
  database calls at once were too many for the stand-in. The second group handled six at a time and had none.

**A changed rule that tells them apart** (`out/computing-ping.txt`): once a second the supervisor sends the process a
small call of its own, and an answer counts as a finished call. A loop (10 of 10) and one call of 7 s of work (10 of 10) were
still ended, at the same moment as without it. Every Listener above, 40 runs, answered and was not ended. Its price: code that computes for
ever but yields is never ended by this rule. The sharing rule and the workspace's CPU seconds a day are what bound it.
Whether 16 queued honest calls would answer in time was not tried; nothing suggests they would.

## 2. What a kill costs

`out/kill-reads.txt`, 5 runs, 100 calls that failed. From the kill, the callers read their error after 4.0 ms (3.4 to 14.5),
the process was gone after 4.2 (3.9 to 14.5) and a new one answered after 37 (35 to 67).

| In flight | What it reads |
| --- | --- |
| 16 calls that compute, or a call that waits | `ECONNRESET`, no status |
| An answer under way | Its status was 200. Reading the body then fails with `ECONNRESET`: it never ends as if complete |
| A Listener's call | An error (`ECONNREFUSED` here: Bun had sent it again by itself, see below). Its WebSocket's other end sees close code 1006 |
| A call sent right after the kill, before the new process | `ECONNRESET` here; `ECONNREFUSED` is possible |

**Bun's `fetch` may send a call twice.** When a connection used before closes with no answer, Bun sends a `GET` again by itself. With a
second process already listening at the same path, the call the first one held was answered by the second in 5 of 5 runs, and
the caller saw no error. With `keepalive: false` it read `ECONNRESET` in 5 of 5. Bun's documentation says it does this for
repeatable methods only and never for a `POST`; only `GET` was tried here. A supervisor that counts kills and tries
calls again one at a time must not have this underneath it.

**One at a time** (`out/kill-again.txt`, 5 runs each). 16 callers of 1 s of work are ended together. Then each call that
failed is made again alone.

| Case | Honest calls answered on the second try |
| --- | --- |
| 16 honest calls, nobody else | 75 of 75 |
| 15 honest calls and one loop, nobody else | 70 of 70, and the loop was ended alone in 5 of 5 |
| 16 honest calls beside 20 busy apps, 5 s by the clock | **0 of 15**, a kill for each |
| The same, 5 s of time let run | **12 of 12**, each after 5.9 to 8.4 s |

In the crowd, only the first 3 of each batch were tried again. By the clock, an honest Step of 1 s is charged a failed
attempt each time it runs alone, and its app gathers kills in a row until it is Paused.

## 3. Busy neighbours

### A higher line for the promise

`out/line-*.txt`. Four honest apps at once, meant to ask for a third, a half, 73% and 90% of the fair share, beside 8 and 20
looping apps on 4 CPUs and 20 on 8. Calls of 5 or 10 ms arrive at random moments. The fair share was 0.12 of a
thread with 20 on 4 CPUs, and 0.25 in the other two. Call sizes had not settled in the first run of some cases, which then asked
for much more than meant, so `asked.py` sorts every app of every run by **what it really asked for**. Periods in which it was
stopped, of all periods, and the runs that had any:

| It asked for | As decided | Margin | Waiting | One second |
| --- | --- | --- | --- | --- |
| up to 40% of its share | **0 of 709** (0 of 12 runs) | 0 of 709 | 0 of 531 | 0 of 770 |
| 40 to 60% | 3 of 770 (2 of 13) | 0 of 767 | 0 of 531 | 0 of 888 |
| 60 to 80% | **104 of 769 (13 of 13)** | 0 of 826 | 0 of 590 | 0 of 888 |
| 80 to 95% | 376 of 830 (14 of 14) | 23 of 886 (8 of 15) | 9 of 708 (6 of 12) | **0 of 947 (0 of 16)** |
| over 95% | 425 of 474 | 279 of 356 | none ran | 0 of 59 (one run, at 106%) |
| First stop after the loops began, ms | 299 to 419 | 299 to 495 | 296 to 534 | 294 to 314 |

Between 93% and the whole share the one-second rule has no numbers: no app happened to ask for that much under it.

The changed rules, all with the same fair share and the same windows. "Waiting" ran on 4 CPUs only.

- **Margin**: stop who asks for more than 1.5 times the share; if that is nobody and the line is crossed, who asks for more than
  the share. (A margin on whom to stop, none on when to start.)
- **Waiting**: to start, stop who was on a CPU or waiting for one for nine tenths of 3 periods in a row. After
  that, stop who used more than 1.5 times the share. (Waiting starts it, CPU used decides afterwards.)
- **One second**: the same start. After that every app has an account: what it uses over its share is added, what it
  leaves is taken off, and it is stopped once it owes one second's worth of its share. A stopped app is let go once it left some of its
  window unused in two periods running.

What the looping apps kept, together, in CPUs, and the honest app meant to ask for 90%:

| Case | Rule | Looping apps kept | Its calls: p50 | p99, ms |
| --- | --- | --- | --- | --- |
| 4 CPUs, 8 looping | none | 3.19 (2.77 to 3.21) | 71.5 | 191 |
| | as decided | 1.93 (1.60 to 2.02) | 15.1 | 150 |
| | one second | 1.92 (1.83 to 2.00) | 9.0 | 32 |
| 4 CPUs, 20 looping | none | 3.59 (3.44 to 3.60) | 97.4 | 379 |
| | as decided | 2.42 (2.22 to 2.47) | 930 | 1,706 |
| | one second | 1.71 (1.49 to 2.45) | 8.6 | 32 |
| 8 CPUs, 20 looping | as decided | 4.78 (4.42 to 4.94) | 14.9 | 156 |
| | one second | 4.60 (3.95 to 4.88) | 15.5 | 50 |

Where the looping apps kept 1.71, others on the machine used 8.8 CPUs, and the container did not get its budget. The quiet
apps' p99 was the same under all four rules within what the machine moves it (2 to 7 ms, against 56 with none on 4 CPUs).

As decided, an app near its share is worse off in the median than with no rule: once stopped, its waiting work fills its
window, and it looks like a looping one.

### The form of "nearly all"

`out/form-*.txt`, the rule as decided, looping and quiet apps only. Medians of 5 runs.

| CPUs, looping apps | From | Left free | Quiet p50 / p99, ms | Looping apps kept | First stop, ms | Throttled periods |
| --- | --- | --- | --- | --- | --- | --- |
| 4, 20 | none | | 1.16 / 67.1 | 3.92 | | 295 of 295 |
| | 0.75 | 1 | 0.35 / 4.3 | 2.69 | 399 | 18 |
| | 0.875 | 0.5 | 0.30 / 3.5 | 3.16 | 505 | 59 |
| 8, 20 | none | | 1.51 / 13.0 | 7.34 | | 175 of 295 |
| | 0.75 | 2 | 0.87 / 7.2 | 4.52 | 399 | 0 |
| | 0.875 | 1 | 1.98 / 9.8 | 5.65 | **498 to 5,899, and never in 2 of 5 runs** | 1 |
| | 0.9375 | 0.5 | 1.37 / 10.4 | 6.25 | **482 to 6,101, and never in 2 of 5 runs** | 3 |
| 8, 40 | none | | 1.98 / 23.5 | 7.80 | | 237 of 295 |
| | 0.75 | 2 | 0.30 / 3.6 | 5.71 | 401 | 1 |
| | 0.875 | 1 | 0.63 / 6.7 | 6.28 | 519 | 7 |
| | 0.9375 | 0.5 | 0.95 / 6.2 | 6.60 | 500 | 26 |

A fixed reserve of one CPU would be 0.75 of 4 and 0.875 of 8. On 8 it was worse for the quiet apps in both groups, and
beside 20 looping apps it often did not start: the machine never gave the container the 7 CPUs that would cross the line. So the
fraction stays, and there is a second reason to keep it low: **the line is on what apps get, and a quota is no promise of
CPUs.** On a host that is itself full even 0.75 can be out of reach. Waiting counted to start would not cure this as tried
here, since all three changed rules also need the line to be crossed by what is used.

### Many apps

`out/form-8cpu-40-100.txt`, `out/form-4cpu.txt`, `out/least-*.txt`. With 100 looping apps on 8 CPUs, or 50 on 4, a window
is about 6 ms. The changed rule here: **no window under 15 ms**. An app whose share is less gets its share of several periods in one of them.

| | Quiet p50 / p99, ms | Looping apps kept (0.75 is) | Throttled periods | Signals late by, p99 |
| --- | --- | --- | --- | --- |
| 8 CPUs, 100 looping, no rule | 2.57 / 22.6 | 7.70 | 187 of 295 | |
| as decided | 1.29 / 10.1 | **7.14** (6.00) | **121** | 12.3 ms |
| as decided, an earlier group | 0.57 / 24.8 | **7.69** (6.00) | **225** | 26.1 ms |
| no window under 15 ms | 0.54 / 4.6 | 4.75 (6.00) | 3 | 3.0 ms |
| 4 CPUs, 50 looping, no rule | 2.02 / 69.7 | 3.94 | 297 of 297 | |
| as decided | 0.27 / 4.5 | **3.47** (3.00) | **193** | 27.8 ms |
| no window under 15 ms | 0.25 / 1.9 | 2.50 (3.00) | 2 | 1.2 ms |

As decided, the supervisor's signals come later than a window is long. The apps then use more than the line, the kernel throttles the container, and
the supervisor with it, which makes its signals later still. That last step is my reading of the numbers; it was not traced.
With 14 ms windows (40 on 8 CPUs) there was none of this. The number may lie anywhere from about 10 to 15 ms.

### Three workspaces

`out/workspaces-4cpu.txt`, 4 CPUs. "Big" has 20 looping apps and an honest one, "mid" 4 looping apps, "small" the quiet
apps and two honest busy ones. A workspace's fair share is about 1.1 CPUs.

| Small asks for | Rule | Small's two busy apps stopped, of 295 periods | Their calls' p50, ms | Big / mid kept, CPUs |
| --- | --- | --- | --- | --- |
| half its share | none | | 2,088 and 2,319 | 2.93 / 0.58 |
| | every app alike | 285 and 282 | 4,052 and 4,321 | 2.09 / 0.41 |
| | **as decided, workspaces first** | **0 and 0** | 28 and 26 | 1.53 / 0.75 |
| | one second, workspaces first | 0 and 59 (one run, all of it) | 34 and 37 | 0.80 / 1.24 |
| three quarters | as decided, workspaces first | **213 and 219** | 1,689 and 2,042 | 1.23 / 0.77 |
| | one second, workspaces first | 0 and 0 | 24 and 25 | 0.58 / 1.18 |

- Sharing between workspaces first is what protects small. At three quarters of its share it meets the same edge as an app does.
- The promise has to be read twice. An app is safe up to a third of its share **while its workspace is under its own**.
- **Big and mid were owed the same and did not get it**, under either rule. A window is time by the clock, so late signals
  lengthen 5 ms windows a lot and 27 ms windows little, and a full host shortens whichever thread it leaves waiting. Others used about 9 CPUs here, so a calmer
  machine may split more evenly.
- The one-second rule once caught an honest app at the start and kept it for the whole run. An earlier group on a busier
  machine (`out/busy/`, where small asked for more: about 60% and 100%) had one such run too, and there the decided rule stopped small's apps in 29 and 23 of 296
  periods at 60%. So the changed rule still needs a way out for that case.
- ADR 0402 gives workspaces no weights. Tried once as a changed rule, 8 looping apps in each of three workspaces weighing 1, 2
  and 3 kept 0.64, 0.85 and 1.05 CPUs, where 0.5, 1.0 and 1.5 were due: the right order, not the right sizes.

## 4. What this changes in the ADRs

What to write if the changed rules are taken. Points 1, 3, 5 and 8 correct a sentence that is wrong or can be read wrongly,
whatever is decided about the rest.

1. **ADR 0402 section 10**, "A process is killed when its main thread was on a CPU or waiting for one for 0.9 of the last 5 s
   and it finished no call in that time. The time is wall time less the supervisor's own stops." Becomes: "... for 0.9 of the
   last 5 s in which the supervisor let it run, and it finished no call since those 5 s began. While the CPUs are shared those 5 s take longer by the
   clock."
2. **Same section**, to save the Listeners: add "Once a second the supervisor sends the process a small call of its own, and an answer counts as a finished
   call." Without it, "For authors" has to say that a Listener whose messages keep the thread nine tenths busy for 5 s is ended.
3. **Same section**, "An app may compute at most 5 s on end": "at most 4.5 s on end".
4. **Same section**, "An app using up to a third of its fair share is never stopped. Above that it may be stopped for part of a
   period." Becomes: "An app is stopped only once it has used one second's worth of its fair share more than its fair share. One that stays inside its share is
   not stopped." Measured up to 93% of the share. Keep the third if the rule stays as it is.
5. **Same section**, "runs for one window in every 100 ms, as long as its share allows": add "No window is shorter than 15 ms. An
   app whose share is less gets several periods' share in one window."
6. **Same section**, "The rule takes 0.3 to 0.55 s to start acting": it stands on 4 CPUs (0.3 to 0.5 s), took up to 0.7 s on 8, and add that it
   does not start on a host too full to give the instance 0.75 of its quota.
7. **ADR 0413 section 12**: "5 s at 0.9 of a thread" becomes "5 s let run, at 0.9 of a thread". "A third of its fair share"
   becomes "its fair share, and one second's worth over it". Beside "in periods of 100 ms" add "and windows of at least 15 ms".
   "The 0.75 was measured on 4 CPUs only ... until a larger machine is measured" becomes "0.75 was measured on quotas of 4 and 8 CPUs, where it did better than one CPU held back".
   Its line in "Not decided here" about the form of the 0.75 and the third can go.
8. **ADR 0402 section 8**, "Every call it held fails with an error that can be retried": add "The supervisor's own HTTP client
   must not send a call again by itself." An answer already under way has a status of 200 and breaks in its body.

## 5. How to run it

`deps/` needs `bun install --ignore-scripts`. The launcher is built static from the arm64 folder: `mkdir -p bin && gcc -static -O2 -s -o
bin/cage-x86_64 ../arm64/c/launcher.c` (on NixOS inside `nix-shell -p glibc.static gcc`). `./run.sh <label> <cpus> <script.ts>
[args]` starts both containers, writes `out/<label>.txt` and removes them with their volume. `IMAGE` names another
image. `queue.sh` runs lines of the same arguments one after another. `RUNS=1` runs anything once.

| Output | Arguments |
| --- | --- |
| `computing-loops`, `-idle`, `-calls` | `4 b1-computing.ts loops`, `idle`, `calls` |
| `computing-listeners`, `-ping` | `8 b1-computing.ts listeners`, `ping` |
| `kill-reads`, `kill-again` | `4 b2-kill.ts reads`, `again` |
| `line-4cpu-20`, `-8`, `line-8cpu-20` | `4 b3-sharing.ts line 20`, `line 8`; `HOWS=decided,margin,second` with `8 b3-sharing.ts line 20` |
| `form-4cpu`, `form-8cpu-20`, `form-8cpu-40-100` | `4 b3-sharing.ts form 20 50`, `8 b3-sharing.ts form 20`, `form 40 100` |
| `least-4cpu`, `least-8cpu` | `4 b3-sharing.ts least 50`, `8 b3-sharing.ts least 100` |
| `workspaces-4cpu` | `4 b3-sharing.ts workspaces` |

`computing-loops` ran in a local build of the product's image with the same Bun, the rest in the published one. In `workspaces-4cpu` the
"fair share" printed is a workspace's, so the per cent beside an app is of that.

**Thrown away:** the first two `line` groups. The script then made an app's calls larger when it got less CPU than it was
meant to, which drove apps that were being stopped into a backlog, and other work took 7 to 10 CPUs. Also the first
`kill-reads`, whose supervisor was not told of finished calls. The scripts were adjusted between groups (the wait for a
calm moment, one more settling run, the changed rules); the rule as decided was not touched.

## 6. What was not measured

- 8 free cores, more than 8 CPUs, a quota of 10, arm64, gVisor.
- Real apps. The honest ones make calls of one size at random moments. An app whose rare call is long, or that is quiet and then
  busy for seconds, was not tried under the one-second rule, nor was one written to use up its second again and again.
- The changed rules together (one second, windows of 15 ms, the small call), and any of them for longer than 7 s of sharing.
- The small call beside 16 queued honest calls, or answered by the platform's own worker in the process and not by the app.
- Windows between 6 and 14 ms, and a least window other than 15.
- Workspaces first on 8 CPUs or on a calm machine. A split counted in CPU used and not in time by the clock.
- A Bun `POST` whose connection breaks. The key's two workers in each process.
- Apps with more than one busy thread, builds beside apps, and either rule together with the memory watch.
