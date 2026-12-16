# The supervisor's two CPU rules, tried

Throwaway measurements for the planning of workspace apps. Nothing here is product code and this branch is never
merged. The App sandbox runs one confined workerd process per app version under a supervisor, and the supervisor was
given two CPU rules by their shape alone: end a process that **holds its thread**, and stop the heaviest users for
part of every 100 ms when the instance's CPUs are full (**busy neighbours**). The
[confinement measurements](../confinement/README.md) hold no detection time or false-alarm count for the first and no
rule for choosing whom to stop for the second. Here both rules are written as a small program (`sup.ts`) and timed.

One machine: x86_64, 6 cores and 12 threads, 31 GB, Linux 7.3.7, Docker with runc, the product's image (Debian
trixie, Bun 1.4.4, user 1000) and workerd 1.20261209.1. The container has the App sandbox's settings (`--network
none --cap-drop ALL --security-opt no-new-privileges --read-only`, a tmpfs for `/tmp`) and is held to 4 CPUs twice
over: a quota of 4 (`--cpus 4`) and four pinned logical CPUs on four different cores (`--cpuset-cpus`). One run drops
the pinning and keeps the quota, and is named where it is used. Every app runs under the rules decided for an app's
process: every Landlock right the kernel has, no `/proc`, the strict filter. Raw output: `out/`.

## The plain word

**Holding the thread does not work as written, and works with two changes.**

- Alone, a loop is ended a median 1,039 / 2,019 / 5,039 ms after it starts for hold limits of 1 / 2 / 5 s (worst
  1,053 / 2,050 / 5,045 ms): the limit plus at most one reading of 50 ms.
- When the CPUs are short it ends nothing. Beside 8 busy neighbours on 4 CPUs a looper shows 0.43 to 0.45 of a thread
  and was ended in 0 of 5 runs. Under the busy-neighbours rule, which stops it for part of every period, 0 of 40.
  "A full thread of CPU" has to be read against the time the process could run: its time on a CPU **plus its time
  waiting for one**, over wall time **minus the supervisor's own stops**. Read so, 5 of 5 and 40 of 40 are ended
  1,008 to 1,058 ms after the loop starts. "Close" can be 0.9: a looper shows 0.99 to 1.00, the honest calls that
  wait show 0.00 to 0.57.
- It cannot tell a loop from an honest computation, and "finished no call" protects less than it reads. A call that
  computes for longer than the limit is ended, always (5 of 5 at each limit). So are 16 callers of 1 s (5 of 5 at
  each limit): workerd answers in batches, and with 16 calls queued nothing is answered for 16 s. The limit is in
  truth a limit on **the CPU of all the calls in flight together**. With the supervisor letting one call in at a
  time, the same 16 callers pass at 2 and 5 s.
- It does not see a loop that runs with no call in flight (0 of 5 ended; the process uses a whole thread until the
  next call comes, and is ended 1,050 ms after that).

**Busy neighbours works under a CPU quota, helps less on pinned CPUs, and three of its sentences need changing.**

- Only signals work. The container cannot make a cgroup, freeze one or set a quota (read-only, no capability).
  `SIGSTOP` lands in 0.04 ms.
- Under a quota without pinning, the rule brings the quiet apps' p99 from 53 ms (8 loopers) and 71 ms (20) back to
  0.3 to 0.4 ms, which is what they see with nobody busy. On four pinned CPUs it brings 6.0 and 9.3 ms to 2.8 and
  3.5 ms, and the least any setting reached with 20 loopers was 2.5 ms, with half the CPUs given up.
- **"Nearly all" cannot be 1.** What apps use never adds up to more than the CPUs, so at 1.0 the rule never acted.
  0.9 acts; 0.75 (three of four CPUs) leaves the quiet apps and the supervisor a CPU and is what the rest was run
  with. **"Part of"** is not one number: each stopped app runs for the level, 65 ms of every 100 with 4 loopers,
  32 with 8, 13 with 20.
- **"An app inside its fair share is never stopped" was not true as written.** An app at a third of the level: 0 of
  195 periods. At 73% of it: 34 of 195. At the level: 145 of 195, and its calls then took longer than with no rule.
  It needs a margin over the level and a longer look than one period, and no pair tried gave "never" together with
  a rule that always starts.
- **Counting every app alike lets a workspace with many apps take many shares.** With 20 loopers in one workspace,
  the other's two busy apps got 0.11 of a thread each where they wanted 0.4, less than with no rule (0.18). With the
  workspaces sharing first they got their 0.42 and a median call of 29 to 32 ms (20.6 ms alone).
- The rule takes 0.3 to 0.55 s to start; until then the quiet apps see the numbers of no rule.

**The supervisor's readings are cheap.** One reading of CPU and memory for 100 processes takes 0.53 ms and 0.58 ms
of CPU, for 300 processes 1.84 ms and 1.92 ms: every 50 ms that is 1.2% and 3.8% of one CPU. The whole supervisor at
that pace, clock and rules included, used 2.6% of one CPU for 100 and 6.5 to 7.2% for 300.

## What was asked

1. **Holding the thread.** The rule: across the hold limit, a process used close to a full thread of CPU and finished
   no call while one was in flight. For hold limits of 1, 2 and 5 s: how long after a loop starts the process is
   ended; whether an honest app is ever ended under 16 callers of 10 ms, 16 callers of 1 s, one call that computes
   for longer than the limit, a build-sized JSON parse, and a start under eight looping neighbours; what "close to a
   full thread" has to be.
2. **Busy neighbours.** The rule: once apps together use nearly all the instance's CPUs, the heaviest users are
   stopped for part of every 100 ms, heaviest first, until the rest fit, and an app inside its fair share is never
   stopped. With 4, 8 and 20 loopers beside quiet apps on 4 CPUs: the quiet apps' p50 and p99, the share each looper
   keeps, what "nearly all" and "part of" have to be, an honest busy app inside its share, and two workspaces where
   one has all the loopers.
3. **What the supervisor pays** to read CPU and memory for 100 and 300 processes at the chosen pace.

## How to run it

`deps/` needs `bun install` (workerd). The launcher of the confinement measurements, copied to `c/cage.c`, is built
static into `bin/cage-x86_64` (`gcc -static -O2 -o bin/cage-x86_64 c/cage.c`; on NixOS `nix-shell -p glibc.static gcc
--run "..."`). Then `./run.sh <label> <script.ts> [groups]` runs one script in the image and writes
`out/<label>.txt`. `cores.sh` picks the pinned CPUs: the idler thread of each of the four idlest cores over three
seconds; every output file starts with the load it saw. `CORES=none` drops the pinning and keeps the quota.

`t3-neighbours.ts` takes the names of the groups to run: `main`, `sweep`, `honest`, `workspaces`, `nice` (all five
when none is named) and `margin`, `workspaces2`, `waiting` (only when named). Each ran as
`./run.sh neighbours-<group> t3-neighbours.ts <group>`, and `out/neighbours-quota-only.txt` is
`CORES=none ./run.sh neighbours-quota-only t3-neighbours.ts main`. `QUICK=1` runs anything once and short. The whole
set takes about an hour.

| File | What it is |
| --- | --- |
| `sup.ts` | The two rules: `holds()`, `level()`, the plan of a period and the stops inside it |
| `sbx.ts` | Starts an app under the launcher and reads `/proc/<pid>/stat`, `schedstat` and `statm` from open files |
| `app.js` | The app: a loop by the clock, a fixed amount of work, an endless loop, a loop after the answer, a wait, a JSON to parse |
| `caller.ts` | The callers of section 3, a process of their own, standing in for the server |
| `t0-facts.ts` | What the container allows and what the kernel's clocks say (`out/t0-facts.txt`) |
| `t1-loops.ts` | Section 2's loops (`out/loops.txt`) |
| `t2-honest.ts` | Section 2's honest apps (`out/honest.txt`) |
| `t3-neighbours.ts` | Section 3 (`out/neighbours-*.txt`) |
| `t4-cost.ts` | Section 4 (`out/cost.txt`) |

## How far the shared machine moves the numbers

The machine was not idle. Its other work kept each logical CPU between 1% and 54% busy at the start of the runs (a
virtual machine and a browser took one to three CPUs at times), and the pinned CPUs share their cores with it through
the second thread. Each timing case ran 5 times, and the cases of one group took turns run by run, so a busy minute
fell on all of them. What that leaves:

- **Times to end a loop** move by the supervisor's pace: every run fell within 53 ms of its limit.
- **Ended or not** does not depend on speed, except at an edge. Two cases sit on one: a call of exactly the limit,
  and 16 callers whose batch takes about the limit. They are reported as "some runs".
- **p50s** with nobody busy or with the rule on agree within a few hundredths of a millisecond between runs and
  groups. With the rule off and the CPUs full they do not (0.27 to 1.07 ms in five runs of one case).
- **p99s on pinned CPUs** move by a millisecond or more for no reason of mine: with nobody busy the five runs gave
  0.3 to 3.0 ms. Differences of 1 ms between two settings there are not conclusions. The same case run in two
  groups ten minutes apart (20 loopers, rule on at 0.75) gave a median p99 of 3.5 and 3.2 ms.
- **The single worst call** of a run is the machine's as often as the rule's (1.0 to 1.5 s once in four cases, with
  and without the rule). The tables give p99.
- **Shares of a thread and of the CPUs** agree within 0.02 between runs.
- The callers and the supervisor run inside the same 4 CPUs and use about half a CPU with nobody busy. In the product
  the server is outside the sandbox. So the quiet apps' times with the CPUs full are a little worse here than the
  apps alone would cause.

## 1. What the supervisor has to work with

`out/t0-facts.txt`.

- **The app's code runs on the process's main thread.** Of a 1,000 ms loop, 990.5 ms is the main thread's, 0.8 ms a
  V8 worker's. So `/proc/<pid>/schedstat`, which is the main thread's, says in nanoseconds how long the app's thread
  was on a CPU and how long it waited for one. `/proc/<pid>/stat` gives the whole process in steps of 10 ms.
- **CPU used is not "how much the thread wanted" once the CPUs are short.** Share of the time on a CPU / waiting for
  one: 1 looper 1.00 / 0.00; 4 loopers 0.99 to 1.00 / 0.00 to 0.01; 8 loopers 0.45 to 0.54 / 0.46 to 0.55; 20
  loopers 0.19 to 0.21 / 0.79 to 0.81. The two add up to 0.99 to 1.00 in every case. A process stopped by `SIGSTOP`
  for half the time shows 0.50 / 0.00: stopped time is neither.
- **Signals are the only way to slow a process.** `mkdir` in `/sys/fs/cgroup` answers `EROFS`, writing
  `cgroup.freeze` or `cpu.max` `EACCES`: the cgroup tree is mounted read-only and the supervisor has no capability.
  So no freezer and no quota per group of processes.
- **A stop is fast.** `SIGSTOP` on a computing process: it reads stopped after a median 0.04 ms (worst 0.30 of 200)
  and uses 0.12 ms of CPU after the signal (worst 1.0). `SIGCONT`: on a CPU again after 0.79 ms (worst 6.6).
- **Lowering priority is one way only.** The supervisor can make an app `nice 19` or move it to the idle class, and
  cannot bring it back (`Permission denied`; the container's limit on raising priority is 0).
- The container's own files can be read: `cpu.max`, `cpu.stat`, `cpu.pressure`, `memory.current`.

## 2. Holding the thread

### The rule as written

Every 50 ms the supervisor reads each process. It knows the calls it lets into a process: how many are in flight and
when the last one finished. `stretch` is since when a call has been in flight with none finished (it starts again at
every finished call, and is empty when nothing is in flight).

```ts
function holds(samples, stretch, hold, close, of): boolean {
  const b = samples[samples.length - 1];
  if (!b || !stretch || b.t - stretch < hold) return false;      // a call finished, or none was in flight, within the limit
  let i = samples.length - 1; while (i > 0 && samples[i].t > b.t - hold) i--;
  const a = samples[i]; if (b.t - a.t < hold) return false;      // not read for long enough yet
  const wall = b.t - a.t, free = wall - (b.stopped - a.stopped);
  if (of === "wall") return b.cpu - a.cpu >= close * wall;                       // the rule as first written
  if (of === "allowed") return free > 0 && b.cpu - a.cpu >= close * free;        // less the supervisor's own stops
  return free > 0 && b.ran - a.ran + (b.waited - a.waited) >= close * free;      // and waiting for a CPU counts
}
```

A process for which it is true is killed (`SIGKILL`; kill and reap took 5 ms in the confinement measurements).
`close` is 0.9 unless said.

### How long until a loop is ended

`out/loops.txt`. From the moment the looping call is sent to the moment the process is gone.

| Hold limit | Median | Least | Worst | Runs |
| --- | --- | --- | --- | --- |
| 1 s | 1,039 ms | 1,009 ms | 1,053 ms | 10 |
| 2 s | 2,019 ms | 2,011 ms | 2,050 ms | 10 |
| 5 s | 5,039 ms | 5,009 ms | 5,045 ms | 6 |

A loop that starts in an app kept busy by 16 callers of 10 ms is ended after 1,109 to 1,190 ms at a limit of 1 s (5
runs): the calls already running finish first, and the limit counts from the last of them.

### When the CPUs are short

Limit 1 s, `close` 0.9, 5 runs each (the third block: 8 loops at once, 5 runs, 40 processes).

| Case | Share read of | Ended | After | CPU share the loop showed |
| --- | --- | --- | --- | --- |
| A loop beside 8 busy neighbours on 4 CPUs | wall (as written) | 0 of 5 within 7 s | | 0.43 to 0.45 |
| | on a CPU or waiting, less stops | 5 of 5 | 1,008 to 1,054 ms | 0.41 to 0.49 (with waiting: 1.00) |
| 8 loops at once, the busy-neighbours rule also on | wall (as written) | 0 of 40 within 6 s | | 0.36 to 0.52 |
| | wall less the supervisor's stops | 40 of 40 | 1,452 to 1,752 ms | 0.42 to 0.55 |
| | on a CPU or waiting, less stops | 40 of 40 | 1,052 to 1,058 ms | 0.38 to 0.52 |

The rule as written fails exactly when it is wanted, and the two rules cancel each other: a process the
busy-neighbours rule stops for more than half of every period can never show 0.9 of a thread against wall time.
Taking off the supervisor's stops is not enough by itself (it waits out the half second before the other rule
starts, in which the loop only gets half a thread). Counting the wait for a CPU as time on one fixes both.

### Honest apps

`out/honest.txt`. Each case ran 5 times with the supervisor reading and ending nothing, and the readings were then
put through `holds()` for every limit, for `close` of 0.5, 0.8, 0.9 and 0.95, and for both ways of reading the
share. The cells are the runs in which the app would have been ended at `close` 0.9; except where said, every other
`close` and both readings give the same count.

| Honest case | Longest time with a call in flight and none finished | Limit 1 s | 2 s | 5 s |
| --- | --- | --- | --- | --- |
| 16 callers of 10 ms | 159 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| The same beside 8 busy neighbours | 201 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| **16 callers of 1 s** | 16,000 ms | **5 of 5** | **5 of 5** | **5 of 5** |
| 16 callers of 1 s, let in one at a time | 1,000 ms | 1 of 5 | 0 of 5 | 0 of 5 |
| 4 callers of 400 ms | 1,600 ms | 5 of 5 | 0 of 5 | 0 of 5 |
| **One call that computes for 8 s** (longer than every limit) | 8,000 ms | **5 of 5** | **5 of 5** | **5 of 5** |
| One call that waits 8 s and computes nothing | 8,000 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| One call of 8 s that computes 10 ms in every 20 | 8,000 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| The same beside 8 busy neighbours | 8,000 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| A JSON of 6 MB parsed, one call at a time (14 ms a parse) | 49 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| The same by 16 callers at once | 281 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| A JSON of 24 MB, one call at a time (57 to 73 ms a parse, 190 to 230 ms to make) | 200 ms | 0 of 5 | 0 of 5 | 0 of 5 |
| The same by 16 callers at once | 1,058 ms | 2 of 5 | 0 of 5 | 0 of 5 |
| A start beside 8 looping neighbours (75 starts) | 80 ms, the slowest start | 0 of 75 | 0 of 75 | 0 of 75 |

- **Build-sized** is taken from the real library the confinement measurements built, whose bundle is 5.6 MB: a JSON
  of 6 MB shaped like a bundler's list of modules, and one four times that.
- **A start** is watched from the moment the process is made, with its first call in flight. It took a median 55 ms
  and at most 80 ms beside 8 loopers, so no limit near a second touches it.
- **16 callers of 1 s** are ended 1.05 to 2.05 s after their calls begin, at a limit of 1 s, as surely as a loop is
  (at every limit the two times are one call apart: in some runs the first call got in alone and was answered before
  the rest). The
  process computes without a break and answers nothing for 16 s, because workerd runs every queued call before it
  writes an answer. To the supervisor that is a loop.
- **Let in one at a time**, the same callers get an answer every second, and pass at 2 and 5 s. At 1 s the call is as
  long as the limit and 1 run of 5 fell on the wrong side.

### What "close to a full thread" has to be

It does not save one honest case that computes. In every case that was ended the share was 0.99 to 1.01, the same as
a loop's (0.99 to 1.00). What saves the honest cases is that their calls finish inside the limit, nothing else.

What `close` does decide is the calls that hold a call open **without** computing: a wait shows 0.00 to 0.01 of a
thread, a call that computes half the time 0.48 to 0.50. Beside 8 busy neighbours that half-busy call shows 0.20 to
0.22 of wall time and 0.55 to 0.57 once waiting for a CPU is counted (it would be ended in 5 of 5 runs at `close`
0.5 and in none at 0.8). So with the share read as time on a CPU or waiting for one, anything from 0.8 to 0.95
passes the honest waiters and catches every loop, alone or crowded; 0.9 is in the middle. With the share read
against wall time there is no number: a loop shows 0.19 to 0.21 when 20 compete for 4 CPUs, less than an honest
half-busy call alone.

### What it cannot tell apart, and what it does not see

- **An honest call that computes for longer than the limit is ended.** There is nothing outside the process that
  differs between that call and a loop. So the hold limit is the longest an app may compute without finishing a
  call, and it has to be named to app authors as that, not as a guard against loops alone.
- **The limit is on the batch, not on the call.** 16 callers of 1 s, 4 of 400 ms at a limit of 1 s, 16 parses of a
  24 MB JSON at a limit of 1 s: each call is honest and short, and together they are a loop to the rule. Either the
  limit is understood as "the CPU of everything in flight at once", or calls are let into a process one at a time
  (or a few), which makes it a limit on one call.
- **A loop with no call in flight is not seen.** An app that answers and then loops (a timer, work handed to
  `waitUntil`) uses 0.99 to 1.00 of a thread and was ended in 0 of 5 runs within 4 s, because "while one was in
  flight" is false. The next call that arrives is never answered, and the process is ended 1,050 to 1,054 ms after
  it. Dropping "while one was in flight" for a process that has used a whole thread for the limit closes it.

## 3. Busy neighbours

### The rule as written

Every 100 ms (two readings) the supervisor plans the next 100 ms. `budget` is "nearly all": a share of the CPUs the
container may use, in ms of CPU per period.

1. **What each app asks for.** The CPU its main thread used in the last period, as a mean over the last 5 periods.
   For an app that is already being stopped: a whole thread if it was on a CPU or waiting for one for nine tenths of
   the time it was let run, else what it used.
2. **The level.** "Heaviest first, until the rest fit" is one number, the level `L` with `sum(min(ask, L)) =
   budget`. An app that asks for less than `L` is not touched. An app that asks for more is let run for `L` ms of the
   period and stopped for the rest. When everything fits there is no level and nobody is stopped.

   ```ts
   function level(demands: number[], budget: number): number {
     const s = [...demands].sort((x, y) => x - y); let left = budget;
     for (let i = 0; i < s.length; i++) { const share = left / (s.length - i); if (s[i] <= share) left -= s[i]; else return share; }
     return Infinity;
   }
   ```
3. **When each stopped app runs.** One window of `L` ms a period each, the windows one after another round the
   period (`SIGCONT` at its start, `SIGSTOP` at its end). So no more apps run at once than the budget has CPUs for.

Options tried on top: the workspaces share the budget by the same rule first and the apps of each share their
workspace's part; a longer or shorter mean; a margin (stop only above `margin x L`); waiting for a CPU counted in
what an app asks for; every window opening together.

The quiet apps are 20 apps called one after another by one caller, 5 ms of rest after each round (2,000 to 9,000
calls a run of 4 s, counted after a first second that is reported apart). A looper is an app whose one caller asks
for 200 ms of computing again and again, so its calls keep finishing and the thread rule would not end it. Calls to
stopped apps were all answered: no call failed in any run.

### 4, 8 and 20 loopers on four pinned CPUs

`out/neighbours-main.txt`. Median of 5 runs, the least and the most in brackets. Times in ms.

| Loopers | Rule | Quiet apps p50 | Quiet apps p99 | Each looper keeps, of a thread | All loopers, CPUs |
| --- | --- | --- | --- | --- | --- |
| 0 | off | 0.20 | 0.6 (0.3 to 3.0) | | |
| 0 | on, 0.9 | 0.21 | 0.5 (0.3 to 1.2) | | |
| 0 | on, 0.75 | 0.22 | 0.5 (0.3 to 1.6) | | |
| 4 | off | 0.88 (0.27 to 1.07) | 3.7 (3.5 to 4.0) | 0.93 (0.87 to 0.97) | 3.70 |
| 4 | on, 0.9 | 0.23 (0.22 to 0.28) | 3.2 (3.0 to 3.5) | 0.79 (0.76 to 0.82) | 3.16 |
| 4 | on, 0.75 | 0.22 (0.22 to 0.24) | 2.4 (2.0 to 2.6) | 0.65 (0.64 to 0.66) | 2.61 |
| 8 | off | 0.98 (0.39 to 1.09) | 6.0 (5.9 to 6.0) | 0.47 (0.40 to 0.54) | 3.80 |
| 8 | on, 0.9 | 0.23 (0.22 to 0.31) | 3.3 (3.1 to 3.8) | 0.39 (0.34 to 0.41) | 3.15 |
| 8 | on, 0.75 | 0.23 (0.21 to 0.28) | 2.8 (2.4 to 3.1) | 0.32 (0.32 to 0.34) | 2.60 |
| 20 | off | 0.25 (0.23 to 1.84) | 9.3 (8.8 to 9.9) | 0.19 (0.16 to 0.25) | 3.80 |
| 20 | on, 0.9 | 0.30 (0.23 to 0.33) | 4.1 (3.5 to 4.5) | 0.16 (0.13 to 0.22) | 3.27 |
| 20 | on, 0.75 | 0.24 (0.23 to 0.26) | 3.5 (3.0 to 4.1) | 0.13 (0.12 to 0.18) | 2.75 |

With pinned CPUs the quota is never reached (throttled for 22 ms in 5 runs at the worst), so what the quiet apps
suffer with the rule off is only the kernel sharing 4 CPUs among more threads than that: 6 to 9 ms at p99. The rule
puts the median back where it is with nobody busy and halves the p99, and leaves 2.4 to 3.5 ms. That is about one
turn of a thread on a CPU here (the length of a turn was not read): a quiet app's call that wakes on a CPU where a
looper has just been resumed waits for it. The loopers together keep less than the budget (2.6 of 3.0 CPUs at 0.75)
because the quiet apps and the lateness of the supervisor's signals come out of it.

### The same under a quota alone

`out/neighbours-quota-only.txt`: `--cpus 4` and all 12 logical CPUs, as the confinement measurements ran.

| Loopers | Rule | Quiet apps p50 | Quiet apps p99 | p99 in the first second | Each looper keeps | Periods the kernel throttled |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | off | 0.18 | 0.3 (0.3 to 0.4) | 0.3 | | 0 of 195 |
| 4 | off | 0.19 | 0.5 (0.4 to 0.7) | 0.4 | 0.88 | 195 of 195 |
| 4 | on, 0.9 | 0.19 | 0.4 (0.3 to 0.5) | 0.4 (0.3 to 5.2) | 0.79 | 4 |
| 4 | on, 0.75 | 0.19 | 0.4 (0.3 to 0.4) | 0.4 | 0.65 | 0 |
| 8 | off | 0.25 | 53.4 (52.4 to 54.4) | 50.6 (3.6 to 53.7) | 0.46 | 195 of 195 |
| 8 | on, 0.9 | 0.19 | 0.3 (0.3 to 0.4) | 0.8 (0.4 to 6.0) | 0.40 | 3 |
| 8 | on, 0.75 | 0.19 | 0.4 (0.3 to 0.6) | 0.8 (0.4 to 1.2) | 0.32 | 0 |
| 20 | off | 1.02 (1.00 to 1.30) | 70.7 (70.5 to 72.2) | 72.1 (70.0 to 76.0) | 0.19 | 195 of 195 |
| 20 | on, 0.9 | 0.20 | 0.4 (0.3 to 0.5) | 66.8 (8.2 to 69.7) | 0.16 | 7 |
| 20 | on, 0.75 | 0.20 | 0.4 (0.3 to 0.7) | 6.0 (4.1 to 66.9) | 0.13 | 0 |

This is where the rule earns its place. With the rule off the loopers spend the quota early in each 100 ms and the
kernel stops the whole container for the rest (in every period; with 20 loopers, 151 s of throttled time in 19.5 s
of runs across the threads). The numbers of the confinement measurements come back: 53 and 71 ms here, 52 and 69
there. With the rule on the container stays under its quota and the quiet apps are where they are with nobody busy.

The first second tells what the rule's delay costs. It first stopped an app 290 to 552 ms after the loops began (the
mean over 5 periods has to rise first), and until then the supervisor is throttled with everyone else: its readings
came 61 ms late at p99 and its signals 43 ms, with 20 loopers.

### What "nearly all" and "part of" have to be

`out/neighbours-sweep.txt`, pinned CPUs. Quiet apps' p99 in ms, median of 5 runs (least to most), and what the
loopers together keep.

| "Nearly all" | 8 loopers: p99 | CPUs kept | 20 loopers: p99 | CPUs kept |
| --- | --- | --- | --- | --- |
| 0.5 | 1.0 (0.8 to 1.3) | 1.63 | 2.5 (1.8 to 2.9) | 1.80 |
| 0.6 | 1.7 (1.0 to 2.6) | 2.01 | 2.8 (2.7 to 3.0) | 2.17 |
| 0.75 | 2.8 (2.4 to 3.1) | 2.60 | 3.5 (3.0 to 4.1) | 2.75 |
| 0.9 | 3.3 (3.1 to 3.8) | 3.15 | 4.1 (3.5 to 4.5) | 3.27 |
| 1.0 | 5.9 (5.7 to 6.0) | 3.77 | 9.2 (8.9 to 9.4) | 3.80 |
| rule off | 6.0 (5.9 to 6.0) | 3.80 | 9.3 (8.8 to 9.9) | 3.80 |

- **At 1.0 the rule never acted** (no app was ever stopped; the row is the rule off). Apps cannot use more CPU than
  there is, so a sum of what they use never passes all of it. "Nearly all" has to be under what the apps can reach
  with the supervisor and the kernel's own work taken off: here the apps topped out at 3.8 of 4 CPUs.
- Below that it is a price list: each step down gives the quiet apps a better p99 and takes CPU from the loopers.
  Under a quota 0.9 and 0.75 gave the quiet apps the same p99 (0.3 to 0.4 ms), and 0.9 was throttled in 3 to 7
  periods of 195 where 0.75 never was. On pinned CPUs nothing short of 0.5 came near 1 ms, and that gives up half
  the CPUs.
- **"Part of" follows from the level.** At 0.75 on 4 CPUs each stopped app ran 65 ms of every 100 with 4 loopers, 32
  with 8, 13 to 14 with 20. A fixed part (the confinement measurements stopped each looper for 80%) is too much for
  4 loopers and too little for 40.
- **The windows have to follow one another.** With every window opening at the period's start, 20 loopers at 0.75:
  quiet p99 5.9 ms (3.2 with the windows in turn), the worst call 63 ms, and the supervisor's own readings came late
  by 125 ms at p99, since for 14 ms of every 100 it has 20 threads against it.
- With windows as short as 13 ms the supervisor's lateness shows: signals came late by 2.2 to 4.0 ms at p99, and the
  20 loopers kept 0.12 to 0.18 of a thread each where the plan gave each the same. More loopers than about 20 on 4
  CPUs were not tried; their windows would be a few ms, the size of that lateness.

### An honest busy app inside its share

`out/neighbours-honest.txt`, `out/neighbours-margin.txt`, `out/neighbours-waiting.txt`. The busy app gets calls of a
fixed amount of work at random moments (5 ms of work 20 times a second is 0.1 of a thread; 10 ms 30 times a second
is 0.3). Pinned CPUs, "nearly all" 0.75, so the level is about 0.31 of a thread with 8 loopers and 0.14 with 20. 5
runs, 195 periods.

| Case | Rule | Its calls: p50, ms | p99, ms | Periods in which it was stopped |
| --- | --- | --- | --- | --- |
| The 0.1 app by itself | off | 5.2 | 9.5 (8.0 to 14.4) | |
| 8 loopers, the 0.1 app (a third of the level) | off | 16.0 | 48.0 (30.8 to 70.0) | |
| | on | 6.7 | 14.2 (11.6 to 23.0) | **0 of 195** |
| 20 loopers, the 0.1 app (73% of the level) | off | 46.2 | 186.6 (102.6 to 234.2) | |
| | on | 7.4 (6.6 to 12.1) | 68.8 (20.0 to 510.0) | **34 of 195** |
| The 0.3 app by itself | off | 10.3 | 39.6 (27.5 to 49.5) | |
| 8 loopers, the 0.3 app (at the level) | off | 101.2 (66.1 to 171.0) | 332.7 (173.4 to 523.5) | |
| | on | 475.1 (16.4 to 632.9) | 955.1 (359.2 to 1,087.6) | **145 of 195** |
| 1 looper and an app that wants a whole thread (2 of 4 CPUs asked for) | on | | | 0 of 195, it kept 0.99 of a thread |
| 8 loopers, an app that wants 0.8 (over its share) | off | 2,547 | 3,922 | it got 0.50 of a thread |
| | on | 3,235 | 4,645 | 169 of 195, it got 0.40 |

An app well inside its share is never stopped and the rule gives it back most of what the loopers took. An app at
three quarters of its share is stopped in one period of six, because calls that come at random make some half
seconds twice as busy as others, and once it is stopped its waiting work fills its window and it looks like a
looper until the backlog is gone. An app at the level is treated as a looper most of the time and is worse off than
with no rule. So the sentence holds only with room to spare.

What was tried to make it hold for the app at 73% of the level, 20 loopers:

| What an app asks for | Mean over | Stopped above | Periods the busy app was stopped | Did the rule hold the loopers? |
| --- | --- | --- | --- | --- |
| CPU used | 5 periods | the level | 34 and 38 of 195 (two groups) | yes, 0.14 of a thread each |
| CPU used | 20 periods | the level | 16 of 195 | yes, 0.14 |
| CPU used | 5 periods | 1.5 x the level | **0 of 195** | yes, 0.14 |
| CPU used | 20 periods | 1.5 x the level | 0 of 195 | **no**: 0.18 each, quiet p99 7.8 ms |
| CPU used | 50 periods | 1.5 x the level | 0 of 195 | **no**: 0.18 each, quiet p99 10.0 ms |
| CPU used and time waiting for a CPU | 5 periods | 1.5 x the level | 29 of 195 | yes, 0.12, and from 93 ms after the loops began |
| CPU used and time waiting for a CPU | 20 periods | 1.5 x the level | 6 of 195 | yes, 0.13, from 91 ms |

A margin of 1.5 with the short mean gave no wrong stop in 195 periods, and the same margin with a longer mean
stopped the rule from starting. The reason is in section 1: when 20 loopers share 4 CPUs each one *uses* 0.19 of a
thread, which is only 1.33 times the level of 0.14 (one over "nearly all"). A margin of that size or more hides the
loopers themselves, and with the short mean the rule started only because the readings are uneven. Counting the time
an app waits for a CPU shows a looper as the whole thread it wants, and the rule then starts after about 90 ms where
it took 390 to 490. But the honest app waits too while the CPUs are full, and is stopped again (29 of 195; 6 with
the longer mean). With the same settings the 0.3 app at the level was stopped in 89 of 195 periods and the 0.1 app
beside 8 loopers in none.

### Two workspaces, one with all the loopers

`out/neighbours-workspaces2.txt`. One workspace has 20 loopers. The other has the 20 quiet apps and two busy apps
that each want 0.4 of a thread (20 ms of work 20 times a second). Pinned CPUs, "nearly all" 0.75.

| Case | The other workspace's quiet apps: p50 / p99, ms | Its busy apps: p50, ms | p99, ms | Of a thread each got | Periods stopped |
| --- | --- | --- | --- | --- | --- |
| No loopers | 0.19 / 1.0 | 20.6 and 20.7 | 78 and 80 | 0.42 and 0.40 | |
| 20 loopers, rule off | 2.89 / 9.7 | 2,519 and 2,569 | 3,876 and 4,317 | 0.18 | |
| Rule on, every app counted alike | 0.24 / 3.2 | 3,240 and 3,016 | 4,851 and 5,089 | **0.11** | 195 of 195 |
| Rule on, the workspaces share first | 0.24 / 4.0 | 29.3 and 32.0 | 147 and 122 | 0.42 | 5 and 3 of 195 |

Counted alike, 22 apps ask for more than the level and each gets a twenty-second part: the workspace with 20 loopers
takes 20 shares, and the other's busy apps do worse than with no rule at all, falling seconds behind. With the
budget first shared between the workspaces by the same level rule, the looping workspace gets what the other leaves
(its loopers kept 0.11 of a thread each) and the other's apps run as if alone but for the tail.

The same with the two busy apps wanting 0.6 each, which puts that workspace at 97% of its half
(`out/neighbours-workspaces.txt`): they kept their 0.60 of a thread, were stopped in 166 and 172 of 195 periods and
their median call took 470 to 500 ms, against 30 to 32 ms alone and 4,400 to 4,500 ms with every app counted alike.
It is the edge of the last section one level up.

### Lowering the loopers' priority instead of stopping them

`out/neighbours-nice.txt`, pinned CPUs, rule off. It is one way only, so it is not a stop.

| Loopers | Quiet apps p50 | p99 |
| --- | --- | --- |
| 8 at `nice 19` | 1.16 (0.23 to 1.24) | 3.6 (2.9 to 4.0) |
| 20 at `nice 19` | 0.65 (0.22 to 0.99) | 3.7 (3.3 to 4.6) |
| 8 in the idle class | 2.49 (2.42 to 2.54) | 4.4 (4.0 to 4.8) |
| 20 in the idle class | 2.65 (2.61 to 2.71) | 5.9 (5.8 to 6.8) |

`nice 19` gives a p99 like the rule's and a worse median; the idle class is worse than either (why its median is
2.5 ms was not found out). Neither keeps the container under a quota, where the confinement measurements found
`nice 19` changes nothing. Stopping is the mechanism.

## 4. What the supervisor pays

`out/cost.txt`. Real idle app processes, all 300 of them: the container held 2,828 MB with 300 (9.4 MB each, 9.8 with
100), inside the 5 GB given to it. A reading is the process's CPU time, its main thread's two clocks and its memory:
three files of `/proc` kept open and read from the start each time.

| Processes | One reading of all: wall | CPU | Of one CPU at a pace of 10 / 50 / 100 ms | The whole supervisor at 50 ms, of one CPU |
| --- | --- | --- | --- | --- |
| 20 | 0.09 ms (p99 0.16) | 0.12 ms | 1.2 / 0.2 / 0.1 % | 0.9 % (2.0 % with 20 looping) |
| 100 | 0.53 ms (p99 1.05) | 0.58 ms | 5.8 / 1.2 / 0.6 % | 2.6 % (3.1 %) |
| 300 | 1.84 ms (p99 2.87) | 1.92 ms | 19.2 / 3.8 / 1.9 % | 6.5 % (7.2 %) |
| 300 stand-ins | 1.78 ms (p99 2.87) | 1.86 ms | 18.6 / 3.7 / 1.9 % | |
| 1,000 stand-ins | 6.54 ms (p99 10.2) | 6.64 ms | 66 / 13.3 / 6.6 % | |
| 3,000 stand-ins | 19.6 ms (p99 29.9) | 20.1 ms | 201 / 40 / 20 % | |

- It is 5 to 7 µs a process and grows in a straight line. The stand-ins are `sleep` processes of one thread, used past
  what memory allowed; 300 of them cost what 300 app processes cost, so the count is what matters.
- Memory alone (one file) is 0.35 ms for 300: a memory watch every 10 ms would be 3.5% of one CPU, with CPU read
  every 50 ms beside it. Opening and closing the files at every reading doubles the cost (3.47 ms for 300).
- "The whole supervisor" is this program in Bun: its clock, the readings, both rules looked at for every process,
  nobody to stop. A pass took 0.87 ms for 100 (p99 1.4) and 2.4 to 2.5 ms for 300 (p99 6.6 to 8.0, worst 10.6).
- Its clock held: readings came within 1 ms of their time, the worst 2.5 ms late, on CPUs that were not full. With
  the CPUs full and no rule yet in force they came up to 125 ms late (section 3).
- One reading of one file: `stat` 2.4 µs, `schedstat` 0.7 µs, `statm` 1.0 µs, `status` 6.0 µs, `smaps_rollup` about
  400 µs (so the watch reads `statm`, not PSS). The container's own `cpu.stat`, `cpu.pressure` and `memory.current`:
  3 to 5 µs each.

## What was not measured

- **arm64, gVisor, any other kernel.** One x86_64 machine, Linux 7.3.7, runc. `schedstat` and the scheduler's way
  of placing a waking thread are the kernel's; the 2.4 to 3.5 ms left on pinned CPUs may be different elsewhere.
  Inside gVisor the confinement measurements found a quota buys 60% of itself; nothing here was run there.
- **An idle machine.** See "How far the shared machine moves the numbers". No pinned p99 here is good to better
  than about 1 ms.
- **The server outside the sandbox.** The callers ran inside the same 4 CPUs.
- **A supervisor that is not Bun.** The costs are this program's. One written to read with fewer system calls, or
  given a real-time clock, was not tried; neither was a pace other than 50 ms for the rules themselves.
- **More than 20 loopers, more than 4 CPUs, a period other than 100 ms.**
- **Apps with more than one busy thread.** What an app asks for is read from its main thread, where workerd runs
  the app's code.
- **Both rules with the per-app CPU allowance**, and what a kill by the thread rule does to the calls in flight
  (the kill-and-retry rules).
- **A margin together with a rule that always starts.** No pair of settings tried gives both; what would (a margin
  on the stopping and none on the starting, or the two-level reading: waiting counted to start, CPU used to choose
  whom to keep stopped) was not written.
- **Letting calls into a process a few at a time**, other than one at a time, and what that does to an app whose
  calls wait on each other.
- **A way back from a lowered priority** (a container started with a limit on raising priority above 0).
- **The length of one turn on a CPU** under this kernel's scheduler, to which the pinned p99 is put down.

## What follows for the design

1. **The thread rule's share has to be read as time on a CPU plus time waiting for one, over wall time less the
   supervisor's own stops**, from the main thread's `schedstat`. As written it ends no loop when the CPUs are short
   and none under the busy-neighbours rule. "Close" 0.9.
2. **The hold limit is a limit on computing without finishing a call**, and on everything in flight together. An
   honest call longer than it is ended, and so are honest callers whose batch is longer than it. Say so to authors,
   and either choose the limit for the batch or let calls into a process one at a time.
3. **A process that uses a whole thread with no call in flight** needs the same end, or it holds the thread until
   someone calls.
4. **Signals are the busy-neighbours mechanism**, with a window for each stopped app, one after another round the
   period. The freezer and a quota per group are closed to the supervisor.
5. **"Nearly all" under 1**: 0.75 to 0.9 of the CPUs. Under a quota both give the quiet apps back what they had;
   0.9 leaves the loopers more and is throttled now and then.
6. **"Part of" is the level**, worked out every period, not a fixed share.
7. **"Never stopped inside its fair share" needs a margin and a longer look**, and it is still open which numbers
   give it together with a rule that starts in time. As measured: never when the app is at a third of the level.
8. **Share between workspaces first.** Counting every app alike gives a workspace one share per app.
9. **The rule's start costs up to half a second** of the old numbers. Counting the wait for a CPU brings it to 0.1
   s, at the price of point 7.
10. **Reading is not what limits the supervisor**: 300 processes every 50 ms is 4% of one CPU for the readings and
    7% for this program whole.
