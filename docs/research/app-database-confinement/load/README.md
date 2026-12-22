# What apps' bursts cost the product's PostgreSQL

Throwaway measuring code and its outputs, beside the earlier measurements in the folder above. Nothing here is product
code and nothing here decides anything. It answers three questions that ADR 0413 lists as "not yet measured": a burst of
starts, the webhook calls kept for a Paused app, and how long a quiet app waits for the apps' pool.

## The answer

| | Decision | Stands as written? | The number it suggests | How sure |
| --- | --- | --- | --- | --- |
| 1 | 10,000 starts a minute per app (ADR 0405 §4, 0413) | **Yes** | 10,000. With their Steps of 50 ms they use about one CPU of the database, and add about 20 MB of tables and 60 MB of WAL. Everyone else waits 10 to 30 ms more | Sure |
| 1 | 20,000 executions in flight per app | **Yes, if they wait in a line of their own** and not as 20,000 jobs of the outbox. The decisions leave that open | 20,000 | Sure |
| 1 | 10 Steps of one app at once (ADR 0405 §2) | **Yes, and it is the number that hurts.** Sane for 50 ms, slow for 1 s, not sane for 30 s | 10. At 30, only 16.6 ran, and everyone else's background work waited 0.4 to 0.7 s | Sure up to 1 s; the 30 s drain is computed |
| 1 | "Each workspace and each app gets a fair share" (ADR 0405 §5) | **Yes, and the share for each app cannot be left for later** | At most 10 of an app's jobs in the outbox | Sure |
| 2 | 10,000 calls or 256 MiB kept per app (ADR 0406 §7) | **Yes** | The same: at most 274 MB of WAL, 266 MB of table and 25 s of dump | Sure |
| 2 | "They are handled on resume" (ADR 0406 §7) | **No, it is too little.** Without a rule the app's live calls and its workspace's other apps wait out the whole catch-up | 10 kept calls at once, and live calls do not wait behind them | Sure |
| 3 | 10 connections, 4 statements at once per app (ADR 0404 §6, §10) | **The two numbers yes, alone no.** Nothing bounds the wait. Beside ten busy apps it is four times the length of a statement, up to 20 s | Keep both. Serve apps in turn and keep the last 2 connections for an app that holds none | Sure |
| 3 | A batch of 50 statements, 5 s each (ADR 0404 §10) | **No.** One call can hold a connection for 250 s, and a quiet app waited 245 s | 5 s for a call's whole time on a connection | Sure |

Which number hurts, in one line each:

- **The burst:** the 10 Steps at once, not the 10,000 starts and not the 20,000 in flight.
- **The kept calls:** the missing rule for the catch-up, not the 10,000 or the 256 MiB.
- **The pool:** the order in which apps are served, not its size.

## Where the numbers come from

- **The machine.** GitHub's `ubuntu-24.04`: 4 CPUs, 16 GB, one machine a group. The server, PostgreSQL and the load
  share the 4 CPUs, and the processor differs from machine to machine (AMD EPYC and Intel Xeon). Cases are compared only
  within a group. Each group's processor is at the end of its file in `out/`.
- **PostgreSQL 18.6** as the compose file runs it, with `max_locks_per_transaction` 256.
- **The product.** Its real server and migrations at one commit of its main (the workflow holds it), one process, the
  default settings: 48 jobs at once, 12 of them quick, and at most 18 for background work. `product.patch` adds two
  kinds of job to the background lane and, where a case says so, a share per app in the claim.
- **Repeats.** Five, the cases taking turns in a new order each time. Three for the long ones: 10,000 and 20,000 Steps
  of 1 s, Steps of 30 s, 10,000 calls of 1 s, and the batches. A cell is the median of the runs, with the lowest and the
  highest in brackets.
- **Three runs:** [the pool and the claim](https://github.com/arthur-forks/agentes-chat/actions/runs/51020698487),
  [the burst and the kept calls](https://github.com/arthur-forks/agentes-chat/actions/runs/51029777231),
  [batches and a limit on waiting](https://github.com/arthur-forks/agentes-chat/actions/runs/51037464787).
- **What of those runs is not used.** The first run's burst and kept calls: a fault of the probe put all four workspaces
  in one. The first run's batches: the probe took ten seconds to replace a connection PostgreSQL had ended. Both were
  mended and measured again.

**Stand-ins**, because no app code exists yet:

- An app's code is a wait of so many ms in the server and one write to its database through the apps' functions and
  their pool. There is no App sandbox, so no CPU of its own.
- The tables of executions, Steps, receipts and kept calls are the simplest that follow the ADRs (`server.ts`).
- The rates (10,000 starts, 3,000 calls a minute) are not enforced. Reaching them is the test.

**Two shapes for what the ADRs leave open**, which is how executions and kept calls ride the outbox:

- **All jobs:** each one is a job of the outbox from its start, or from the resume. For a burst the claim takes at most
  10 of an app. For kept calls this was tried with that share and without it.
- **A line of its own:** they wait in their own table, and at most 10 of an app are in the outbox. Each that ends brings
  the next.

How much the answer depends on the shape is said where it does.

## The numbers

### 1. A burst of starts (`out/p1-*.txt`)

**How long it takes to drain.** "Ended" and "began" count from the first start.

| Starts | A Step | All ended, all jobs | All ended, a line | The last one waited to begin |
| --- | --- | --- | --- | --- |
| 5,000 in 30 s | 50 ms | 36.3 s (35–36.7) | 40.4 s (40–40.9) | 6 to 10 s |
| 5,000 in 30 s | three of 50 ms | 112 s (111–116) | 116 s (114–117) | 34 s as jobs, 85 s in a line |
| 10,000 in 60 s | 50 ms | 87.4 s (85.5–91.7) | 101 s (99.3–103) | 33 to 47 s |
| 5,000 in 30 s | 1 s | 8.6 min (513–539 s) | 8.6 min (511–534 s) | 8 min |
| 5,000 in 30 s | 1 s, 30 at once | not run | 5.0 min (298–320 s) | 4.5 min |
| 10,000 in 60 s | 1 s | 17.2 min (1,029–1,042 s) | 17.0 min (1,021–1,031 s) | 16 min |
| 20,000 in 120 s | 1 s | 35.4 min (2,082–2,154 s) | 34.4 min (2,048–2,123 s) | 33 min |
| 5,000 | 30 s | 4 h 10 min, computed | the same | |
| 10,000 in 60 s | 30 s | 8 h 20 min, computed | the same | |

- The 30 s Steps were watched for ten minutes with 9,990 in flight, not drained. 9.5 to 9.8 ran at once, which is what
  the computed hours rest on.
- For the case the number was sized for, 5,000 messages of a history, 10 at once is sane while a Step only writes
  (36 to 40 s). If each message asks a slow service for a second it is 8.6 minutes.
- With Steps of 50 ms the 10 is not reached: 5 to 7 run at once, because taking and ending a job costs about as much as
  the Step. This part is set by the 4 shared CPUs.
- **30 at once does not give three times the pace.** Background work has 18 slots, so 16.6 ran. Meanwhile routines
  waited 357 ms and other apps 424 to 656 ms (medians), against 14 and 72 ms at 10.

**What it costs**

| | Database CPU in all | Database CPUs in use | WAL | Tables grew by |
| --- | --- | --- | --- | --- |
| 5,000 × 50 ms, all jobs / a line | 38.9 / 47.4 s | 1.07 / 1.17 | 28 / 31 MB | 11 / 10 MB |
| 10,000 × 50 ms | 83.3 / 112 s | 0.95 / 1.12 | 57 / 63 MB | 23 / 21 MB |
| 10,000 × 1 s | 322 / 221 s | 0.31 / 0.22 | 227 / 242 MB | 26 / 23 MB |
| 20,000 × 1 s | 971 / 478 s | 0.45 / 0.23 | 513 / 470 MB | 51 / 47 MB |

- **A start call:** 2.5 to 4.4 ms alone. A list of 1,000 takes 22 to 48 ms into a line and 82 to 155 ms as jobs. A
  start writes 1.7 to 5.6 KB of WAL, with what drained meanwhile in it.
- **Dead rows** at most 25,500. **Connections** 33 or 34 in all, the probe's own included. The server stayed under
  781 MB and the database's own memory near 700 MB. Both hold most of that at rest.
- Counting an app's executions in flight, which each start does, takes 0.12 ms at 10 and 0.73 ms at 20,000.

**Why the backlog should not be jobs**

- Each claim reads and ranks every job that is due. One claim of all three lanes took 6.6 ms of database CPU with 10
  waiting, 12.9 with 10,000 and 17.0 with 20,000. With a share per app it took 8.2, 16.6 and 25.1. (As it is today a
  claim took 8 jobs and with the share 1, so compare down a column and not across.)
- The server reads the backlog as a lack of slots. It grew its long slots from 36 to 148, which helped nobody.
- After five minutes it logged the error **"Routines waited over 5 minutes for a slot: add a worker process"** in all
  6 runs of 10,000 and 20,000 Steps of 1 s. It was false: routines waited 34 to 59 ms (medians). In a line this never happened.

**What everyone else felt**, median / 99th of the runs' medians, ms, while the burst drained:

| | A person posts | The outbox's quick jobs | Routines | Another app, same workspace | Another workspace's app |
| --- | --- | --- | --- | --- | --- |
| Before (10,000 × 50 ms) | 42 / 69 | 64 / 90 | 17–27 / 37–107 | 76 / 87 | 76 / 81 |
| 10,000 × 50 ms, all jobs | 52 / 69 | 95 / 122 | 50 / 72 | 105 / 127 | 107 / 130 |
| 10,000 × 50 ms, a line | 56 / 77 | 85 / 110 | 30 / 45 | 92 / 107 | 91 / 107 |
| 20,000 × 1 s, all jobs | 35 / 57 | 88 / 178 | 59 / 151 | 114 / 192 | 123 / 192 |
| 20,000 × 1 s, a line | 35 / 58 | 51 / 86 | 16 / 236 | 82 / 149 | 76 / 97 |

"Another app" is one execution with a Step of 50 ms, start to end. Nobody was starved in either shape.

### 2. Kept webhook calls (`out/p2-*.txt`)

**What keeping them costs**

| Calls | A call answered | Table | WAL | Database CPU a call | `pg_dump` without → with them |
| --- | --- | --- | --- | --- | --- |
| 10,000 of 2 KB | 10 ms | 14 MB | 15 MB | 3.0 ms | 0.8 → 5.7 MB, 0.3 → 1.4 s |
| 10,000 of 26 KB (both limits at once) | 13 ms | 102 MB | 105 MB | 4.1 ms | 90 MB, 18.5 s |
| 85 of 3 MB, text | 246 ms | 91 MB | 92 MB | 86 ms | 84 MB, 15.7 s |
| 85 of 3 MB, not compressible | 119 ms | 256 MB | 261 MB | 19 ms | 281 MB, 16.4 s |
| 32 of 8 MiB, text | 563 ms | 94 MB | 97 MB | 200 ms | 87 MB, 12.4 s |
| 32 of 8 MiB, not compressible | 536 ms | 266 MB | 274 MB | 96 ms | 293 MB, 24.8 s |

- The calls came from eight senders at once, as fast as they were answered. Every spread is in the files.
- **Memory.** Small calls: the server grew by about 40 to 180 MB and the database by about 20. **Eight bodies of 3 or
  8 MiB arriving at once took the server from about 400 MB to 1.1 to 1.3 GB (1.56 at most)**, and the database from 666
  to at most 897 MB. That comes from receiving them and not from keeping them. It depends on how the server hands a body
  to PostgreSQL, which here is the simplest way.
- Once handled the bodies are gone, and a vacuum leaves 1 to 8 MB of table for the large ones. For 10,000 calls of 2 KB
  the rows stay: 15 MB in a line and 28 MB as jobs.
- At the 3,000 calls a minute an app may receive, 10,000 are full after 3 min 20 s (computed). Past it the 503 came.

**The catch-up, and who waits meanwhile.** One live call a second to each app. Median, with the longest in brackets.

| | Caught up in | Live calls, same app | Another app, same workspace | Another workspace's app |
| --- | --- | --- | --- | --- |
| **10,000, a handler of 50 ms** | | | | |
| all jobs, no share per app | 45 s | **22 s (43)** | **21 s (43)** | 0.11 s (0.15) |
| all jobs, 10 an app | 98 s | **48 s (95)** | 0.12 s (0.22) | 0.12 s (0.18) |
| a line, 10 at once | 109 s | 0.14 s (0.19) | 0.14 s (0.19) | 0.09 s (0.11) |
| **10,000, a handler of 1 s** | | | | |
| all jobs, no share per app | 3.0 min | **90 s (179)** | **90 s (180)** | 0.52 s (1.1) |
| all jobs, 10 an app | 17.4 min | **8.7 min (17.3)** | 0.09 s (0.34) | 0.09 s (0.20) |
| a line, 10 at once | 17.2 min | 0.13 s (0.18) | 0.13 s (0.18) | 0.07 s (0.10) |
| **85 of 3 MB text, 1 s** | | | | |
| all jobs, no share per app | 6.3 s | 2.5 s (5.2) | 2.4 s (5.2) | 0.25 s (0.83) |
| a line, 10 at once | 9.9 s | 0.17 s (0.36) | 0.16 s (0.31) | 0.09 s (0.15) |
| **32 of 8 MiB text, 1 s** | | | | |
| a line, 10 at once | 4.7 s | 0.30 s (0.32) | 0.14 s (0.22) | 0.10 s (0.11) |

- **Another workspace is not starved in any shape.** The outbox's turns between workspaces do that already.
- **The same workspace is starved without a share per app, and the app's own live calls are starved with it too**,
  unless they are let past the kept ones.
- The price of letting them past: a live call is handled before older kept ones, and it runs beside the 10. No ADR
  promises an order. Code that needs one has to read the time in the call.
- A person's own messages were untouched: 32 to 58 ms (median) in every shape.

### 3. The apps' pool (`out/p3-*.txt`)

Ten connections, and each busy app has 100 calls waiting, the most it may have. Nothing in ADR 0404, 0405, 0406 or 0413
says who is served next. Two things follow from the text as it is:

- **By its letter the fifth statement is refused**, because ADR 0413 §5 answers a count with `limit_reached`. A page
  with five reads would then fail alone on an idle server. What was measured is the kinder reading: it waits.
- **The wait is in no limit but the call's own** (10 s for a page's read, 30 s for its action, 5 s for `respond`). The
  statement's 5 s start only once it has a connection.

**A quiet app's wait for a connection**, median, with the longest of a run in brackets:

| Statements of | Busy apps | As decided: 4 an app, then one line | **Changed: in turn, 2 kept free** | In turn only | 2 an app |
| --- | --- | --- | --- | --- | --- |
| 5 ms | 2 | 0 (1.4 ms) | 0 (1.2 ms) | 0 (1.2 ms) | 0 (0) |
| | 3 | 2.0 ms (6.2) | 0 (1.0 ms) | 0.5 ms (5.1) | 0 (0) |
| | 10 | 19.9 ms (27.5) | 0.7 ms (7.0) | 0.8 ms (7.3) | 7.2 ms (13.5) |
| 500 ms | 2 | 0 (0.7 ms) | 0 (0.1 ms) | 0 (0.6 ms) | 0 (0) |
| | 3 | 337 ms (499) | 0 (0.2 ms) | 332 ms (499) | 0 (0) |
| | 10 | 1.8 s (2.0) | 338 ms (501) | 336 ms (501) | 841 ms (1,004) |
| 5 s | 2 | 0 (0.1 ms) | 0 (0.1 ms) | 0 (0.1 ms) | 0 (0.1 ms) |
| | 3 | 4.6 s (5.0) | 0 (0.1 ms) | 4.6 s (5.0) | 0 (0.1 ms) |
| | 10 | **19.5 s (20.0)** | **4.6 s (5.0)** | 4.6 s (5.0) | 9.6 s (10.0) |

- As decided, the wait is about (4 × busy apps ÷ 10) statements. From three busy apps on there is one.
- With ten busy apps and 5 s statements every wait passed the 10 s a page's read has: such a page fails. Five reads one
  after another took 94 s as decided and 25 s changed.
- A pool with one line by arrival, and no gate per app, is far worse: 48 s at 500 ms with ten busy apps.
- **What the change costs:** with three busy apps they get 8 connections and not 10. Calls ended 18 to 21% slower
  (1,223 against 1,493 a second at 5 ms, 1.59 against 2.02 at 5 s). With ten busy apps the cost was 0 to 8%.
- 2 an app is not the way: with two busy apps it halves their pace while connections stand idle.
- **Statements that compute** show the same on this machine, where ten of them share 4 CPUs. At 5 s with ten busy apps:
  16.3 s as decided and 4.7 s changed. At 500 ms: 6.7 s and 2.0 s, longer than above because the statements themselves
  take longer. Those two numbers are the machine's.

**Batches** of 50 statements of 4.9 s, which in a Step (5 minutes by default) every limit allows:

| Busy apps | Rule | The quiet app waited |
| --- | --- | --- |
| 3 | as decided | **245 s** (245 at most) |
| 3 | in turn, 2 kept free | 0 (0.1 ms) |
| 3 | as decided, a whole call held to 5 s | 4.3 s (5.0) |
| 10 | in turn, 2 kept free | **245 s** (245) |
| 10 | in turn, 2 kept free, a whole call held to 5 s | 4.6 s (5.0) |

So both are needed: the turn for many busy apps and the 5 s for a long call. It was done with PostgreSQL's
`transaction_timeout`, which ends the session. The pool must then replace the connection at once and not try to reset
it: the driver tried for ten seconds.

**A limit on waiting is a net and not a cure.**

- As decided, with ten busy apps and a limit of 5 s, single calls got through just under it, but 43 of 45 reads made of
  five calls had one refused. A limit as long as the longest statement is a coin toss.
- In turn, with 2 kept free and a limit of 6 s, none was refused.

## The sentences this changes

**ADR 0404**

| Where | Now | To |
| --- | --- | --- |
| §6 | "The pool's size is an Instance setting, 10 connections per server process as a starting value (ADR 0413)." | add "Apps are served in turn: a free connection goes to the app that holds the fewest, then to the one served longest ago. The last 2 free connections go only to an app that holds none." |
| §10 | "statements running at once for one app, 4" | add "The fifth waits in the app's own line. It is not refused. The wait counts in the call's own time limit" |
| §10 | "a statement's time, 5 s in a call, and its wait on a lock, 2 s" | add "A call's whole time on a connection is 5 s too, a batch's 50 statements together. PostgreSQL ends the session at that limit, and the pool opens another in its place" |

**ADR 0405**

| Where | Now | To |
| --- | --- | --- |
| §5 | "A share for each app is new." | "A share for each app is new: an app's executions wait in a line of their own, and at most 10 of one app are in the outbox at once. Each that ends brings the next. What waits in that line is not counted as work waiting for a slot, so it neither grows the lanes nor raises their alarm." |
| §2 | "At most 10 Steps of one app run at once." | stays. Add "So 10,000 Steps of a second take 17 minutes, and of 30 seconds over 8 hours" |

**ADR 0406**

| Where | Now | To |
| --- | --- | --- |
| §7 | "They are handled on resume." | "On resume they are handled oldest first, at most 10 of one app at once. A call that arrives meanwhile does not wait behind them, so it can be handled before older ones." |

**ADR 0413**

| Where | Now | To |
| --- | --- | --- |
| §5 | "A count or a total: `limit_reached`, with which one" | add "Statements at once and Steps at once wait instead" |
| §12, App database, the table | "Statements at once per app: 4" | "4, the rest wait in the app's line" |
| the same | "Connections in the apps' pool (Instance setting): 10 per server process" | add "the last 2 for an app that holds none" |
| the same | nothing | two rows: "A call's whole time on a connection, a batch included: 5 s, an App migration apart" and "Waiting for a connection: 6 s, then `timed_out`" |
| the same, "Chosen and not yet measured" | "the 4 statements at once against a pool of 10" | goes: measured |
| §12, Durable executions | "Chosen and not yet measured: every row, and above all what 10,000 starts in a minute with 20,000 in flight cost the database." | "Measured on 4 CPUs: 10,000 starts in a minute with Steps of 50 ms use about one CPU of the database and 60 MB of WAL, and are done in about 100 s. 20,000 in flight add about 50 MB. With 10 Steps at once, 10,000 of a second take 17 minutes. The other rows are chosen and not yet measured." |
| §12, webhooks, the table | nothing | a row: "Kept calls handled at once per app: 10" |
| §12, webhooks | "Chosen and not yet measured: every row, and above all what 10,000 kept calls or 256 MiB cost the database and how long the catch-up takes." | "Measured: 256 MiB of kept calls take 91 to 266 MB of table, as much WAL, and add up to 293 MB and 25 s to a dump. 10,000 are caught up in under 2 minutes with a handler of 50 ms and in 17 with one of a second. The other rows are chosen and not yet measured." |
| Consequences, "Not yet measured" | "a burst of ten thousand starts with twenty thousand Durable executions in flight, ten thousand kept App webhook calls and their catch-up", "how long a quiet app waits on the pool while busy ones fill their share" | go |

## How to run it

On GitHub's machines: a push to this branch that touches this folder, `out/` and this file apart. `groups.txt` holds one
machine a line. `[load <pattern>]` in the commit's message runs only the lines that match, and `[no run]` runs none.

By hand, with Docker and Bun:

```sh
./setup.sh                        # installs, with scripts off
./run.sh p3-pool 500ms            # the pool needs nothing else
PRODUCT_DIR=… ./run.sh p1-burst 5000-50ms
bun tables.ts                     # every table again, from out/*.jsonl
```

`PRODUCT_DIR` is a checkout of the product at the workflow's commit, installed, with `product.patch` applied. `SMALL=1`
is a quick look that proves only that the probe runs: it does not wait out the server's first minute. `run.sh` removes
its container also after a failure, and fails when a case left no result. 18 of the files in `out/` had the driver's
reports of connections the probe ended on purpose. They were taken out, and each file says how many.

## What was not measured

- **The App sandbox.** Starting an app's process, passing the body of a Durable function again at each Step and the CPU
  of real code are not in any number. They can only make a drain longer.
- **Steps of 30 s to the end.** The hours are computed.
- **Two apps bursting at once**, in one workspace or in several, and more than one server process on one database. With a
  second worker process, "10 at once per app" has to be counted across both.
- **The first minute after a restart.** The server then starts about 4 long jobs a second (ADR 0163), and an app's work
  is among them. It showed in the small trials, and no full run measured it. A history that arrives right after a deploy
  waits for that minute too.
- **A database with a history.** The product's own tables were nearly empty, so the claim, the vacuum and the dump had
  little beside the apps' work.
- **More than ten busy apps.** In turn, the wait should grow by one statement for each ten more, and the 6 s limit would
  then refuse some.
- **A larger or smaller machine**, a managed database, and a network between the server and PostgreSQL.
- **Why the server needs 1 GB** for eight large bodies at once, and whether another way of storing them (no compression,
  or in the file store) is cheaper.
- **Retries.** No Step and no handler failed on purpose.
