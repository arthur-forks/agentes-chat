# 0405. Durable executions: recorded Steps, one wait for an event, and Halted until a person decides

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps, Reach, the states and the manage page), ADR 0005 (the outbox, its leases and
  back-off), ADR 0163 (the lanes, and workspaces taking turns in each), ADR 0053 (background work, and how
  routines fail and pause), ADR 0218 (the inbox), ADR 0060 (native mode)
- Code: §1 to §8, §9 to §11 but for what is said below, and the names of §12 that go with them are written. What an app's process does is
  `packages/app/src/durable.ts` (a pass, a Step's call, `ctx.durable`) and `runtime.js` beside it (what a body is
  refused). The server's part is `packages/engine/src/workspace-apps/executions/`: `start.ts` (`startExecutions`, the
  one way an execution begins), `line.ts` (the app's own line and its 10 places in the outbox), `run.ts` (a pass, a try
  of a Step and what each came to), `events.ts`, `read.ts`, `ask.ts` (what the app's code asks for) and `state.ts` (the
  order of the locks, `standingStill`, `haltExecution`). What is decided on one is `decide.ts` (`decideExecutions` for a
  person, `decideOwn` for the app's code), `cancel.ts` (what a cancel takes along, and the clean-up as a Step of its own
  kind), `moving.ts` (what is in flight as another Version goes live, by function) and `halted.ts` (the notice, its
  reminder and the 30 days). A Step that runs is told through `AppCall.stop` (ADR 0402 §7). The route is
  `apps/server/src/routes/app/workspace-app-executions.ts`, and what a person reads and chooses at go-live is the part
  `flight` of `goLiveParts` (`packages/client/src/lib/workspace-app-versions.ts`). Its tables are in
  `packages/db/src/schema/workspace-app-executions.ts`, its Guards in `packages/adapters/src/app-guards.ts` and the
  receipts in `workspace-apps/database/{service,shape,check}.ts` (ADR 0404). A Step's outside calls go
  through `workspace-apps/outbound.ts` (ADR 0408 §4) and are written down with its name. The log (§10) is
  `executions/logs.ts` (written beside the work, table `workspace_app_execution_logs`) and `forget.ts` (the 30 days and
  the year). What a person reads (§11) is `packages/engine/src/workspace-apps/activity/`: `reader.ts` (who reads all of it
  and who the facts alone, and the platform's word for a failure), `needs.ts` ("Needs a person", a kind each),
  `read.ts` (the tab, the lists) and `execution.ts` (one, its Steps), over
  `apps/server/src/routes/app/workspace-app-activity.ts`. Its words are `packages/client/src/lib/workspace-app-activity.ts`,
  its hooks `packages/client/src/api/workspace-app-manage.ts`, the web's screens
  `apps/web/src/components/workspace-app/activity/*` and the phone's
  `apps/mobile/src/features/workspace-apps/{AppActivity,AppExecutions,AppExecution}.tsx`. Tests: engine
  `workspace-app-{executions,decisions,moving,halted,activity,execution-log}.test.ts`, `app-database/executions.test.ts` on a real PostgreSQL
  (`scripts/app-database-test.sh`), adapters `app-durable-contract.ts` on the fake and on the App sandbox. An
  Assignment that a cancelled execution waits on is stopped by `workspace-apps/assignments/` (§7, ADR 0409), and a Step that
  gave work leads to it (`activity/execution.ts`). A body waits with `step.waitFor` for what a Visit handed to a person
  answers, and a Step whose `failure` names an agent leaves it the page it failed on (`executions/failed.ts`, ADR 0411 §10). A Step whose computer is off waits for it out of the line, and is
  called back by `executions/away.ts` (ADR 0411 §12).
  Not written yet: of §9 the
  deletion of one app, and the notice on an app and on its executions that a suspension cut work of theirs (the Step's own
  page says which try was cut off and that it doesn't count, where that try had written or logged something), the count of starts per day (§4). Of
  §10 who reads from a dialog of their own what was read in their name (ADR 0409), the
  builder's reads (ADR 0412). The operator's reads and the App hold are ADR 0414's §9 to §11. Of §11 what comes with ADR 0412: a screen that lists a test's
  executions; the builder reads them in `test_app` (`packages/engine/src/workspace-apps/tests/look.ts`).

## Context

Some of what a team asks of an app does not fit in one call. A regulatory process starts on a schedule, fans out to
hundreds of pieces of work and a few thousand portal visits within a few days, retries over days, and waits hours for
a person and days for an outside answer. An inbox for a WhatsApp number copies a number's history by starting
thousands of pieces of work at once.

An app's code runs as short calls in the App sandbox, and a process there keeps no memory it can count on (ADR 0402).
The server carries work over a restart in two ways today, and neither is a function of an app's own code. A job in
the outbox retries with back-off until its attempts are spent and is then failed (ADR 0005). A routine's firing is an
agent's run, with a model in it (ADR 0053).

The open-source app host whose source shape an app follows (ADR 0403) has functions made of recorded steps, with
sleeping, retries and a start key. It has no wait on an event and keeps no input from a person.

The questions this ADR answers are what the platform gives an app's code for such work, what it promises about a
part that runs twice, what happens when a part keeps failing, and what people see of it. What a piece of work means
in an app, and what the app calls it, stay the app's own.

## Decision

Every number below is a starting value. The limits among them are Guards, whose tables ADR 0413 holds. Consequences
says what was measured.

### 1. A Durable function is a body that calls Steps

- A **Durable function** is the function in an app's code that a **Durable execution** is one call of. It is made
  of **Steps**. An app writes its Durable functions in its source, each with what it declares: whether its
  executions move to a new Version (§8), how many run at once (§4) and a clean-up (§7). The names code is written
  against are in §12.
- **The shape.** The function's body calls named Steps. The platform records each Step's result. After a restart, a
  sleep or a wait the body runs again from the top, and every recorded Step returns its saved result instead of
  running.
- **The body only decides, and only Steps act.** The body is handed the Steps and its input and nothing else.
  Outside its Steps it reaches nothing: no App database, no App accounts, no network and no clock of its own. The
  server refuses anything a body asks outside a Step, which is how the body is closed (ADR 0402).
- **The clock and chance are closed as far as a global gives them.** `Date`, `Temporal.Now`, `performance.now`,
  `Math.random`, the two random calls of `crypto` and the timers are refused in the body by the runtime part, inside the
  app's process, so that a mistake is told where it is made. In workerd that closes `node:crypto` and `process.hrtime`
  too. `node:timers`, `Intl` over the present moment and a variable outside the function stay open, and the Building
  guide says so. A body they lead another way is Halted, as any other.
- A body that takes a different path on a later pass than the one recorded is Halted (§6).
- One pass of the body has a time limit of 30 s.
- An execution's input, a Step's result and the execution's result are small JSON, at most 1 MiB each. Anything
  larger is written to the App files inside the Step, and the result names its path (ADR 0415).
- One execution has at most 10,000 Steps.
- **What an execution stands for is the app's.** One client for one period in one app is something else in another.
  The platform gives it no name, keeps no business state for it and keeps no record of evidence.
- An execution acts as the app, within its approved Reach, and asks nobody. Having Durable functions widens no Reach
  (ADR 0401).

### 2. What a Step promises

- **A Step can run more than once.**
- **A write to the App database happens exactly once.** A write made inside a Step commits together with a receipt
  that names the Step and the write's position. A Step that is retried skips the writes already applied and gets the
  same answers back, and the later ones run. A Step that failed halfway has kept its first writes. Code that needs
  all or nothing uses a batch (ADR 0404).
- **A write's position is its own text and its number among the same text**, not its number among all writes: two
  writes sent at once may arrive in either order, and a retry may take another branch. Its values don't count, so a write
  whose values hold the time of the try is the same write. The cost is a Step that picks its rows and writes them one by
  one: on another try it may pick others, and the first of those is taken for a write that was made. The Building guide
  has one Step pick and another write. A start and an event sent in a Step have a receipt too.
- **A receipt also proves who writes.** It is made by a function of the server's in the write's own transaction, which
  first checks that the try still holds its Step. A try that another one took the place of keeps nothing from then on.
  The receipts of a Step go once it succeeded or its execution ended. Those of a Step that failed for good stay with it,
  for a retry by a person.
- **An outside call may repeat.** The Step is given a stable key, the same on every attempt, which the app can send
  so that the other side ignores the repeat. The same key makes an Assignment only once (ADR 0409).
- **A file is a path.** A Step that writes a file again leaves no second copy (ADR 0415).
- **Retries and a time limit are the Step's own.** A Step declares its retries (a limit, a delay and a back-off) and
  its time limit. By default it is retried 3 times, starting at 10 s and doubling, with at most 1 hour between two
  attempts, and it may ask for up to 20 retries. Its time limit is 5 minutes by default and 30 at most. A Step past
  its time limit is cut off alone, and the app's other calls go on (ADR 0402).
- **What is retried.** Anything a Step throws is retried by its policy, except the app's own refusal (an `AppError`),
  which is final at once.
- **What the body may catch.** A Step that failed for good reaches the body as `step_failed`. The body may catch it
  and go another way, such as handing a Visit to an agent. Only a failure the body does not catch halts the
  execution.
- **When the fault is not the Step's.** When the app's process is ended under Steps in flight, they run again one at
  a time, and only a Step that was running alone when the process is ended again is charged a failed attempt. While
  the App sandbox is down, Steps stay queued and are tried again without counting as failures (ADR 0402). A Step
  whose Visit has no computer online waits and does not count as failed (ADR 0411).
- **Only in a Step.** An Assignment is made in a Step (ADR 0409), and a Visit is opened in one (ADR 0411).
- At most 10 Steps of one app run at once.

### 3. Sleeping and waiting

- **Sleeping.** A body sleeps for a length of time or until a moment.
- **One wait.** A body waits for a named event, with a time limit. Waiting for a person, for an agent's work and for
  an outside answer are the same wait. They differ only in who sends the event:
  - for a person, the app's page calls a tool and the tool sends it
  - for an outside answer, an App webhook's handler or a Listener sends it (ADR 0406, ADR 0407)
  - for an agent's work, the platform sends the Assignment's answer (ADR 0409)
- **Who sends.** Only the app's own code sends a named event to one of its executions. The platform sends the three
  other things a body can wait on: an Assignment's answer, the end of an execution the body started, and the outcome
  of a Visit handed to a person (ADR 0411).
- An event that arrives before the execution reaches its wait is kept for it. One execution keeps at most 1,000
  events, and an event is at most 256 KB. One more is refused to its sender with `limit_reached`, and the execution
  goes on.
- When the time limit passes, the wait answers nothing and the code decides what to do.
- **The platform draws no card for a wait.** What a person is asked, and where, is on the app's own page.
- The longest sleep, the longest wait and the longest life of a whole execution are 1 year. An execution past it is
  Halted.

### 4. Starting, fanning out and work for later

- **What starts one.** A tool called from a page or by an agent, a schedule's handler, an App webhook's handler, the
  message handler, a Listener, or another execution.
- **A start key** makes a second start with the same key do nothing. A schedule's firing that repeats, or a call an
  outside service sends twice, starts nothing twice. A key is its Durable function's and its app's. It holds for as long
  as the execution's row is kept (§10), also after it ended: the second start answers the first one's `id` and
  `started: false`.
- **One call can start many**, up to 1,000 in one list.
- **A start can carry a time.** That is how an app queues work for later. There is no separate queue.
- **A parent can wait** for the executions it started.
- **How many run at once.** A Durable function can declare how many of its executions run at once in total, and that
  only one runs at a time for each key of the app's own (a portal, a client, a computer). The rest wait in line in the
  order they were started. That is how an app keeps a few thousand Visits from crowding one computer. An execution
  holds its turn from when it begins until it ended, also while it sleeps or waits, and gives it back when it is Halted.
- One app has at most 20,000 executions in flight and starts at most 10,000 a minute. Past the rate, a start made by
  a schedule, an App webhook or an event waits in its queue, and any other is refused with the seconds to wait (ADR
  0413). The executions an app starts are counted per day, for its owner and for the operator (ADR 0413).

### 5. How it rides the outbox

- **An app's executions are always background work.** Their Steps share the background share of the workers with
  routines, so a burst never delays a person's message or an agent's reply. Today that share is the outbox's
  background lane, which holds at most half of the long slots (ADR 0053 §10).
- **Each workspace and each app gets a fair share.** Workspaces already take turns in each lane (ADR 0163). A share for
  each app is new: an app's executions wait in a line of their own, and at most 10 of one app are in the outbox at once.
  Each that ends brings the next. What waits in that line does not count as work waiting for a slot, so a long backlog
  neither grows the lanes nor raises their alarm.
- A tool call from a page or an agent stays immediate. Only the execution it starts is background.
- **How it is laid out.** One job kind, `workspace_app.execution`, runs one pass or one try of one Step. What an app has
  to do stands in a table of the server's (`workspace_app_execution_work`), and a row there gets its job when it gets
  one of the app's 10 places. The places are counted in the database, under a lock of the app's line, so they hold for
  every worker process together. A place and its job go in the transaction that writes what the try came to, and the job
  leaves no row behind. What began first ends first: the line is in the order the executions were started.
- **Nothing hangs on the process that runs it.** A try is known by a mark made as it is taken, and what it came to is
  written only under that mark. A process that ends leaves its job to the next one, once the outbox's lease has run
  out.
- **Between Steps an execution holds** its input, its recorded Step results, the events kept for it, its timers and
  the Version it is on. It holds no worker while it sleeps or waits.

### 6. Halted

- **What halts an execution:**
  - a Step's failure that the body does not catch: its retries are used up, or its code refused for good (§2)
  - a body that took a different path than the one recorded (§1)
  - an execution moved to a new Version whose code its recorded Steps do not fit (§8)
  - an execution older than the longest life (§3)
  - an execution that reached its 10,000th Step (§1)
  - an Archived app being restored, for every execution that was in flight (§9)
  - an execution on an older Version whose code the storage lost and that can't be built again (ADR 0404 §13)
- **A Halted execution never goes on by itself.** A person has two choices: retry it, or cancel it. There is no skip.
- **What a retry does.** After a failed Step it runs that Step again, and with it any that failed after it, for the body
  never came to see those. The body goes on as if it had never been told of the failure. A body may have caught it, run
  other Steps, and only then thrown it on. What it came to after it was told is set aside with how it ended. If the body
  comes to one of those again, it is handed that result, so nothing that ended runs twice. A sleep or a wait among them
  that was still open begins anew. A Step that runs again is given the retries and the time limit that the code it is on
  now declares. After a different path or a restore from Archived it runs the body again from the recorded Steps. An execution past its longest life or at its 10,000th Step
  offers only Cancel, because it would halt again at once.
- **Who decides.** In the platform's view (§11): the owner and whoever holds `manage_apps`. The app's own tools can also
  retry and cancel its executions, so its page can offer those buttons in its own words. A retry or a cancel by a person
  is an audit entry (ADR 0414).
- **Who is told.** The owner, in their inbox, grouped: forty executions Halted on one Step are one notice. It counts
  as waiting on the owner on the app's sidebar entry, and clears when the executions are retried or cancelled (ADR
  0409). Telling staff about the business is the app's job. It is the platform's own word, so muting the app silences
  none of it.
- **What is kept and told of a failure holds no secret of the app's.** What a Step, a body or a clean-up fails with, and
  the name of the Step an execution Halted on, have the values of the app's accounts taken out first (ADR 0408 §3).
- **When nobody decides.** One reminder after a day, grouped as the first notice was. After 30 days the execution is
  cancelled, its clean-up runs if it has one (§7), and the owner is told.
- **The platform does not pause an app for it.** A schedule or an App webhook is paused by itself after five firings
  in a row that failed or whose executions all Halted (ADR 0406). The platform never pauses a whole app for failing.
  The reasons it does pause one for are ADR 0401's.

### 7. Cancelling

- A running Step gets a signal to stop and is cut off after a grace of 10 s. No further Step starts.
- The executions it started are cancelled with it, unless the app said they stand alone.
- A Durable function can declare a clean-up, which runs once after a cancel, as a single Step. The execution is
  `cancelled` from the click on, and has ended once its clean-up has. A clean-up that fails for good is recorded and holds
  nothing up. One whose app is Paused waits for it to go on.
- An Assignment the execution waits on is stopped, and the agent's run with it (ADR 0409).
- A person cancels a running execution from the same view, as well as a Halted one.

### 8. Versions

- **By default an execution stays on the Version it started with.** A Durable function may declare instead that its
  executions in flight move to a new Version at their next Step.
- **At go-live.** The owner's one click for a new Version shows how many executions are in flight and what will
  happen to each group, and the owner can change that for this go-live. When go-live is automatic, the declared
  choice applies (ADR 0401, ADR 0403).
- **An old Version stays runnable** for as long as an execution is on it: its built output is kept (ADR 0403) and
  its process is started again when one of them has a Step to run (ADR 0402).
- **How it moves.** The Version that goes live says so in its own declaration. One that has no such function takes none
  over, and what is Halted never moves by a go-live. Each go-live decides anew: one that has executions stay, going back
  among them, also takes back a move that had not begun. A Step that waits for its next try keeps the retries and the time
  limit it was first given. A Version that an approval makes live does as it declares: whoever approves it is offered no
  choice.
- **An execution that moved** and whose recorded Steps do not fit the new code is Halted. The person puts it back on
  its old Version or cancels it.
- **Retry on the current Version.** A retry offers it, for one Halted execution or for all at once. It is the normal
  repair: a Step fails, the agent fixes the app, the new Version goes live, and the person retries on it.
- **When the App database's shape changes** while executions stay on an old Version, the go-live warns and names how
  many stay behind, with two choices: move them all, or go live and leave them. Nothing holds a new Version back
  until they end. Old code then runs against the newer shape, and a statement that no longer fits fails its Step,
  which ends Halted (ADR 0404).

### 9. When the app or its workspace is stopped

- **Paused**, by a person, by the platform for one of its reasons (ADR 0401) or by a workspace's hold. No new Step
  starts, and running Steps finish within their own time limit. Sleeping and waiting executions stay as they are,
  and events that arrive are kept. New starts are refused with the reason. On resume, everything that came due runs.
- **Assignments under a pause.** When one app is Paused, its Assignments in flight go on and their answers are kept
  (ADR 0409). A workspace's hold also stops the workspace's agents. An Assignment cut off because the hold stopped
  its agent is given again when the hold lifts (ADR 0414). That differs from a hold on one agent, whose Assignments
  answer `unavailable` (ADR 0409).
- **Archived.** The same freeze, with two differences: events that arrive are dropped, and Assignments in flight are
  stopped (ADR 0409). On restore, the executions that were in flight come back Halted.
- **A suspended workspace.** All app code is ended at once and nothing is cancelled. Executions freeze where they
  were, and a Step ended midway counts as not run and starts again from its beginning. When the suspension lifts
  they come back as from a pause, with a notice on the app and on each execution that was cut (ADR 0414). An
  Assignment the suspension cut off is given again, as after a hold (ADR 0409).
- **Deleted.** Everything in flight is cancelled, and no clean-up runs: a deletion runs no code of the app but its
  accounts' log-out. The executions, their logs and their Steps' receipts are gone at once (ADR 0414).
- **An App hold.** The app's code is killed at once. A Step that was running is killed with it and counts as not
  run (ADR 0414).
- What else an App hold does, and what the days before a workspace's purge do to an app, are ADR 0414's.

### 10. The log

- **What is kept for each execution:**
  - what started it, its Version and its input
  - each Step with its attempts, times, error and result
  - the lines the app's code logged
  - each outside call as host, method, status and duration, with no body and no header
  - each change to the App database as a count per table
  - a Visit's commands as verb, selector and duration, never a typed value or a page's content (ADR 0411)
- **It is not the audit log.** What an app does in its own App database and its outside calls are recorded here. An
  execution or a Step is never an audit entry (ADR 0414).
- **How long.** Everything is kept while the execution is in flight. After it ends, the detail (input, results, log
  lines) stays 30 days and the bare row (what, when, how it ended) a year. Anything an app must keep longer it keeps
  in its own App database.
- **Who reads:**
  - The owner reads everything, and so does whoever holds `manage_apps` and is in the app's audience.
  - Whoever holds `manage_apps` and is outside the app's audience reads the facts without the content: states, Step
    names, times, counts, an attempt's outcome as "Failed", the platform's word for the cause, hosts and statuses.
    Input, results, log lines, error text and what each command of a Visit aimed at are hidden. A notice says so and
    offers "Add me to its audience", which is an audit entry (ADR 0401). They keep Retry and Cancel.
  - Everyone else in the audience, people who hold the edit level included, does not see the platform's view. From their
    own list of what the app read in their name, a read made while they were away opens a small dialog and not the
    execution: what started the read, when, how it ended and what was read in their name (ADR 0409).
  - The builder reads everything, in a run where the person behind it owns the app or holds its edit level (ADR 0412).
  - The operator reads counts of executions by state, and failures by a listed class. The reveal door opens a log
    line or a Step's error under its own rules (ADR 0414).
- **Why a Step failed** is shown as the platform's word for the cause, from a list in the code ("An outside call
  failed", "The app's code threw"), beside the error itself for those who may read it.

- **As built.** The lines an app's executions logged are kept up to 256 MiB for each app, the newest, for one that logs in
  a loop would fill the server's disk. So an app past it loses its oldest lines, those of an execution in flight among
  them. Everything else of one in flight is kept. The row that stays a year keeps the title and why it Halted, and its
  start key, so a start with that key does nothing for as long. An execution that another in flight waits for, or was
  started by, is forgotten with that one.

### 11. The view

- **Where it lives.** On the Activity tab of the app's manage page (ADR 0401), not in the agents' task manager
  (ADR 0128). Whoever holds `manage_apps` also gets one list across every app, with a search by title, a pick of
  app, a filter by state and each app's mark.
- **The platform's states only:** Running, Sleeping, Waiting, Halted, Done and Cancelled. There is no "failed"
  state. An execution reads as "Execution" and a Step as "Step" on screen (ADR 0416).
- **A title and a link.** The app may give each execution a title and a link into its own page. The platform shows
  both and understands neither.
- **The Activity tab** is sections on one page. Counts of executions by state come first. "Needs a person" follows,
  across kinds: Halted executions, with what ADR 0406 and ADR 0407 put there. The tab's label carries the count.
  Then come the first few executions, with a way to all of them, before the sections of the other ADRs. As built the
  counts are one line of links, each to its list, so that "Needs a person" is the first section.
- **An execution opens as a page of its own**, with an address and a way back. A notification, a hand-off card and
  the list across every app link to it.
- **On that page:** the title, the state and which app it is an execution of. Retry, Retry on the current Version
  when a newer one is live, and Cancel on a Halted one, and Cancel alone on a running one. A line that says why it
  halted and that it never goes on by itself. What started it, when, its Version, its function, its input and the
  app's link. Then its Steps on the left and the picked Step on the right, with what §10 lists. A Step that made an
  Assignment links to the agent's work (ADR 0409).
- **Long ones.** The Steps scroll inside their own column, with a filter for those not plainly done. An error shows
  its first six lines, with a way to the rest.
- **Stopped.** A Paused app carries a notice with who paused it and Resume. Back from a suspension, the cut Step
  says it counts as not run.
- **The app's own view.** An app's code can list and read its own executions (state, the Step it is on, title, start and
  end), 100 a page, and read one's result. Where that Step waits for a computer that is offline or for a free browser
  (ADR 0411), the read says so, so an app can warn its own people. A page's Watch over them runs again when one changes
  state, and the App kit's part that shows an execution's state has the same six (ADR 0410). An app never sees another
  app's executions.
- **On the phone** the tab, an execution and a Step have twins: an execution is a row a Step with its buttons under
  the thumb, and a Step is a pushed screen. The phone leaves out the two columns, and the filters of the list across
  every app other than by state.
- **Test runs.** A Test run's executions really run, on its own Version and Test database. They are listed apart,
  behind a switch on the Activity tab, never counted with the live ones and never a notice in anyone's inbox. The
  builder can wake one that sleeps and answer its wait with a made-up event. They are cancelled when their Test
  database is dropped (ADR 0412).

### 12. The names code is written against

These names are the contract for Durable executions. The types of the Authoring package are written from them, and
the rest of its names are ADR 0403's.

- **Declaring one.** A Durable function is `durable(options, async (step, input) => …)`, under a name of the app's
  choosing in the `durable` part of `defineApp`. The body is `(step, input)` and gets no `ctx`. What it returns is
  the execution's result.
- **Its options:**

  | Option | What it declares |
  | --- | --- |
  | `input` | the schema of its input |
  | `atOnce: { total, per }` | how many run at once (§4). `per` is a function of the input that gives the app's key |
  | `moves` | whether its executions in flight move to a new Version (§8) |
  | `cleanup` | the clean-up after a cancel (§7), a function `(ctx, input)` with a Step's `ctx` |

- **A Step** is `step.do(name, options, async (ctx) => …)`. The options may be left out. They are
  `{ retries: { limit, delay, backoff }, timeout }` (§2). Inside the Step, `ctx.step` is `{ name, key, attempt }`,
  and `key` is the stable key of §2.
- **Sleeping** is `step.sleep(name, duration)` or `step.sleepUntil(name, date)`. A duration is written as ADR 0403
  says.
- **Waiting** is `step.waitFor(x, { timeout })`. `x` is the name of an event, or what a call in a Step handed back
  to wait on, as `assign` does for an Assignment (ADR 0409). It returns what arrived, or `null` when the time runs
  out.
- **Sending an event** is `ctx.durable.<name>.send({ key }, event, payload)`: the execution by its start key, or by
  `{ id }`, the event's name and what it carries. Where there is none or it has ended it is refused with `not_running`.
- **Starting one** is `ctx.durable.<name>.start(input, { key, title, link, at, alone })`, which returns
  `{ id, started }`. Every option may be left out. `key` is the start key (§4). `title` and `link` are the ones the view
  shows (§11). `at` is the time it starts, and `alone` says that an execution started in a Step stands alone (§7).
- **Starting many** is `ctx.durable.<name>.startMany(list)`, each entry `{ input }` with the same options. It returns
  what `start` does for each, in the list's order.
- **Waiting for an execution** a Step started is `step.waitFor` with what `start` returned. It answers
  `{ state: "done", result }` or `{ state: "cancelled" }`, or `null` when the time runs out.
- **An app's own executions** are read and decided on with `ctx.durable.<name>.list({ state, limit, cursor })`,
  `.get(id)`, `.retry(id)` and `.cancel(id)`. `get(id).result` is the execution's result. The states are `running`,
  `sleeping`, `waiting`, `halted`, `done` and `cancelled`.
- **The current execution.** `ctx.execution.describe({ title, link })`, called in a Step, changes its title and
  link. `ctx.execution.id` is its own.
- **A failed Step** reaches the body under the code `step_failed`. The app's own refusal is an `AppError` (§2, ADR
  0403).
- An Assignment and a Visit are made in a Step under their own names, `ctx.needs.<agent>.assign` (ADR 0409) and
  `ctx.needs.<browser>.open` (ADR 0411).

### 13. Native mode

In the first version there are no Workspace apps in native mode (ADR 0401 §10, ADR 0060). So there are no Durable
executions there: nothing starts one, the outbox carries none of their Steps, and the views have nothing to list.

## Consequences

- An app's long work survives restarts, deploys and weeks of waiting with nothing held in a process's memory. The
  cost falls on the author: the body must take the same path on every pass, and one that does not is Halted.
- Only a write to the App database is exactly once. An outside call can repeat, and whether the other side ignores
  the repeat depends on the app sending the Step's key.
- A failure stops and asks. Nothing is skipped and nothing is lost, and Halted executions wait on a person until the
  30 days cancel them. Grouping keeps a broken Step from being forty notices.
- A burst of executions cannot delay a person's message. The other side of it is that an app's Steps wait behind
  routines and behind other apps' Steps for the same background slots.
- An execution asks nobody while it runs. Approving the Reach was the approval (ADR 0401).
- A new Version never waits for executions to end, so an app can have more than one process, and an old Version's
  code can meet a newer shape of the App database.
- An execution can stand for weeks of someone's process, which is why a suspension freezes it where an agent's run
  is cancelled.
- The platform's view and the app's page are two places. The view says what the code did. What it means for a
  client or a deadline is only on the app's page.
- Opening each execution as a page costs a trip back to the list for someone going through several Halted ones.
  That is accepted.
- Waiting on an outside service by asking again and again is a Durable execution that loops over a Step. A socket
  held open is a Listener (ADR 0407).

What was measured: the view was drawn in three variants on worst-case data. An execution of 300 Steps stays usable with
the Steps in their own column and the filter, which puts the Step that took two attempts and the one still running two
clicks away. An error of 63 lines shows as its first six. A 90-letter app name, an app called "Q", Arabic, Japanese and
a title with no space all wrap inside their row at 1280 and at 390 wide. The App sandbox's measurements showed that
cutting off one call at its time limit leaves the app's other calls running (ADR 0402). The open-source host's steps
were read in its source and not run. Killing a server between a Step's write and its record, after a batch, after a
start and after the App sandbox's answer, on a real PostgreSQL, left every write and every start once. So did 200
executions whose every job was given to two servers at once. The burst's delay to others is in ADR 0413. The starts were sized by reasoning, from an inbox's history sync that starts about
5,000 executions at once, and then tried: on 4 CPUs 10,000 starts in a minute used about one CPU of the database, 20,000
executions in flight added about 50 MB, and another workspace was not slowed. With a line for each app its own workspace
was not either. Not yet measured: the same with the App sandbox running real code, two apps bursting at once, Steps of
many minutes in several apps, which may fill the background lane until it grows, the first minute after a restart, and
Steps that fail. The other numbers of this ADR are chosen values that nothing has tried.

## Alternatives turned down

- **The open-source host's functions as they are.** They cannot wait on an event and keep no input from a person,
  and the work a team asks for waits hours for a person and days for an outside answer.
- **A wait of its own for a person, for an agent and for an outside answer.** The three differ only in who sends
  the event, so one wait serves them all.
- **A card the platform draws for a wait.** An app's pages and statuses are always the app's own. The platform draws
  none of an app's business.
- **A separate queue for work for later.** A start that carries a time does the same.
- **A skip beside retry and cancel.** When a Step fails the work stops and asks, and never skips ahead. Going on
  after a failure is a path the app's code writes, by catching it.
- **One transaction around all of a Step's writes and its record.** No transaction stays open between two calls to
  the App database, so each write commits with its own receipt, and a batch is how code gets all or nothing (ADR
  0404).
- **Holding a new Version back until the executions on the old one end.** A fix has to go live for the executions it
  fixes to be retried on it.
- **Cancelling executions when a workspace is suspended**, as agents' runs are. An execution can stand for weeks of
  someone's process (ADR 0414).
- **Executions in the agents' task manager.** That list is of agents' runs. An execution is an app's, and the people
  who decide on it are the app's owner and whoever holds `manage_apps`.
- **A panel beside the list for an opened execution.** A panel has no address for a notification or a hand-off card
  to link to, a long error wraps at every line in it, and its table of calls is cramped.
- **One stream of everything that happened, unfolding in place.** It mixes kinds, so counts and bulk work have no
  steady place, and an execution of 300 Steps unfolding inside it pushes the rest away.
- **Folding runs of done Steps into one row.** The filter does the same job.
- **Opening the execution to a person who only uses the app**, from their list of what it read in their name. Its
  Steps, input and logs stay with the app's owner.

## Not in the first version

- A record of evidence that the platform keeps and an app cannot edit, and files the platform locks. History and
  proof are the app's own, in its App database and its App files.
- A status page the platform draws for an app's business. The platform's view is of executions only.

## Not decided here

- What a Step's slot is sized as, since the long lane's slots are sized for an agent's run.
- Whether more than one may run at a time for a key of `atOnce.per`. One does today.
- The full list of the platform's words for why a Step failed. They are written with the screens, under the rules of ADR
  0416.
- Whether an app's own `retry` may have an execution go on with the live Version, as a person's can. Today it goes on with
  the one it is on.
- Whether whoever approves a Version that waits is told what is in flight and may choose for each group, as somebody who
  makes one live is (§8).
- Whether the Halted notice is among what the inbox's summary of the day shows (ADR 0218, addendum of 2026-12-18).
