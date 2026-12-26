# 0413. Limits and meters for apps: Guards in code, two Instance settings and two new Workspace limits

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0079 (a workspace's limits through the operator API, with no plan or price), ADR 0056 (the operator
  API reads facts only), ADR 0401 (Workspace apps, their states and `manage_apps`), ADR 0005 (PostgreSQL only), ADR
  0060 (native mode)
- Code: the Guards are in `packages/adapters/src/app-guards.ts`: so far a call's time by its kind, the sizes of its
  input, its answer and its log, what a source and its build may take (ADR 0403), and what one app and all of them may
  hold and compute in the App sandbox (ADR 0402), whose ceiling is worked out from its container's limit in
  `apps/server/app-sandbox/memory.ts`. The words of `limit_reached` and of a kill there are `AppLimitInFlight` and
  `APP_KILL_REASONS` in `packages/adapters/src/app-sandbox/protocol.ts`. The 5 Drafts of one person are `APP_DRAFTS`
  beside the Guards, held by `createWorkspaceApp` (`packages/engine/src/workspace-apps/apps.ts`). So are the 200 people and roles an app's audience names (`APP_AUDIENCE`) and the
  500 characters of why it asks (`APP_REACH_WHY_CHARS`), held by `requests.ts`. What the manage page counts of an app's tables
  (`APP_TABLE_ROWS_COUNTED`, `APP_TABLES_LOOK_MS`) is held by `tables.ts`. The App database's (ADR 0404), `APP_SQL_*` and those beside them, are held by `packages/engine/src/workspace-apps/database/` and
  `packages/adapters/src/app-database.ts`, and its tables count in the workspace's stored bytes
  (`packages/engine/src/storage.ts`). A page's Guards (`APP_PAGE_*`) are held by the host around it,
  `packages/client/src/lib/workspace-app-bridge.ts` and `workspace-app-host.ts`, and those on what reaches the server
  also by `packages/engine/src/workspace-apps/page.ts`. Those of a Watch and of telling it (`APP_WATCH*`, `APP_CHANGE*`)
  are held by `packages/engine/src/workspace-apps/watchers.ts`, `database/changes.ts` and
  `apps/server/src/realtime/app-pages.ts`. Those of Durable executions (`APP_STEP*`, `APP_EXECUTION*`, `APP_START*`, `APP_HALTED*`)
  are held by `packages/engine/src/workspace-apps/executions/`, and what a person is shown of them at once by
  `packages/engine/src/workspace-apps/activity/`. What an agent is told of an app is cut at
  `APP_DESCRIPTION_CHARS` and `APP_LINE_CHARS`, and what it sends to a tool is held to a page's depth
  (`APP_INPUT_DEPTH`). The five kills in a row that pause an app are `APP_KILLS_IN_A_ROW`. What apps use is counted
  (§3) in `packages/engine/src/workspace-apps/usage/`: the App sandbox adds up computing, starts and kills
  (`packages/adapters/src/app-sandbox/used.ts`), the server the rest (`meter.ts`), `computing.ts` holds the workspace's
  day and `read.ts` is what every reader asks, in the tables `workspace_app_usage_days` and `app_sandbox_batches`. The
  two Workspace limits stand beside the others (`packages/engine/src/limits.ts`, `apps/server/src/operator/limits.ts`),
  and people read them in Settings › Apps and on an app's Usage tab (`packages/client/src/lib/workspace-app-usage.ts`).
  Visits and browser minutes are counted by `packages/engine/src/workspace-apps/visits/`, which with the runner
  (`apps/server/runner/visits.ts`) holds what a Visit may take (`APP_VISIT*`). Those of work that waits for a computer that is
  off (`APP_AWAY*`) are held by `executions/away.ts` and `halted.ts` beside them. Those of Test runs
  (`APP_TEST*`) are held by `packages/engine/src/workspace-apps/tests/`, a Test database's size by the database's service. Those of
  outside calls (`APP_HOSTS`, `APP_REQUEST*`, `APP_REACH_LOOK_MS`,
  `APP_OUTSIDE_CALL*`) are held by `packages/engine/src/workspace-apps/outbound.ts`, the last of them also by
  `while-allowed.ts` for a page's and an agent's calls, the count of hosts by the build. Those of sockets
  (`APP_SOCKET*`) are held by `packages/engine/src/workspace-apps/sockets/`, and what one message may be also in the app's
  own process, which refuses to send it. Those of accounts (`APP_ACCOUNT*`,
  `APP_SWAPPED_BYTES`, `APP_MASKED_CHARS`, `APP_VAULT_USE_MS`) are held by the build and by
  `packages/engine/src/workspace-apps/accounts/`, the 5,000 connected for one app (`APP_ACCOUNTS_KEPT`), everybody's own among them,
  with the app's row held, and beside them the 2,000 of one collection (`APP_ACCOUNTS_IN_ONE`) and a key's 200 characters. Those of
  a file that fills one (`APP_ACCOUNTS_FILE_BYTES`, `APP_ACCOUNTS_SENT_BYTES`, `APP_ACCOUNTS_TRIED_AT_ONCE`,
  `APP_ACCOUNTS_SILENT`, `APP_ACCOUNT_FILES_AT_ONCE`, `APP_ACCOUNTS_ARRIVE_MS`) are held by `several.ts` there and by its route. How
  many changes of its accounts an app is told of at once (`APP_ACCOUNT_CHANGES_AT_ONCE`) is held by `account-changes/`, with
  the tries that every handler has. Those of a sign-in at a service and of the clients it is made with
  (`APP_SIGN_IN_*`, `APP_REGISTRATIONS_*`, `APP_REGISTERED_MS`, `APP_RENEW_AHEAD_MS`) are held by the build and by
  `packages/engine/src/workspace-apps/sign-in/`, the tries at registering counted in the database for each app and service. Those of
  an App package (`APP_PACKAGE_*`, `APP_PACKAGES_AT_ONCE`) are held by `packages/engine/src/workspace-apps/app-packages/`, before anything of the file is
  unpacked. Those of
  App webhooks (`APP_WEBHOOK*`, `APP_HANDLER_WAITS_MS`, `APP_FAILED_IN_A_ROW`) are held by
  `packages/engine/src/workspace-apps/webhooks/`, the count of webhooks and what a body may be by the build. Those of
  schedules (`APP_SCHEDULE*`, `APP_SLOT_LATE_MS`, `APP_FIRING*`) are held by
  `packages/engine/src/workspace-apps/schedules/`, their count and what an interval may be by the build. Those of
  Listeners (`APP_LISTENER*`) are held by `packages/engine/src/workspace-apps/listeners/`, their count by the build, a
  copy's time to stop (`APP_COPY_STOP_MS`) by the App sandbox and the kills that halt them (`APP_KILLS_IN_A_ROW`) by
  `states.ts` beside it. Those of
  notifications (`APP_NOTICE*`, `APP_NOTICES_*`) are held by `packages/engine/src/workspace-apps/notices/`, the days' counts
  and the minute in the database for each person and app. Those of App files (`APP_FILE_*`, `APP_FILES*`, `APP_PACK_*`, `APP_PICK*`) are
  held by `packages/engine/src/workspace-apps/app-files/` and `page-files.ts` beside it, with the two of a page's files
  (`APP_PAGE_PICTURES_A_MINUTE`, `APP_PAGE_FILE_READS_A_MINUTE`). Those of the names a page asks for (`APP_PAGE_NAMES`,
  `APP_PAGE_LOOKUPS_A_MINUTE`, `APP_PAGE_PEOPLE`) are held by `page-lookup.ts` beside them, and what it reads of the workspace
  counts as the app's reads. Those of what an app reads of the workspace (`APP_PLACES`,
  `APP_READS_*`, `APP_READ_ITEMS`, `APP_SEARCH_FOUND`, `APP_CHANGED_DAYS`) are held by `packages/engine/src/workspace-apps/places/`, a day's
  reads counted in the database for each place, and those in people's names among them. The 200 Lent views of an app
  (`APP_VIEWS`) and the 90 days that what was read in a person's name is kept (`APP_VIEW_READ_DAYS_KEPT`) are held by
  `views/` beside it. Those of what it makes in the workspace (`APP_MADE_*`) are held by `made/state.ts`
  beside it, counted in the database in one row an app. Those of its posts (`APP_POST*`) are held by
  `packages/engine/src/workspace-apps/posts/`, their minute and their day counted over the posts themselves, and those of the
  messages it is told of (`APP_MESSAGE*`, with the tries and the five in a row that every handler has) by
  `packages/engine/src/workspace-apps/messages/`, which tells it of a place it lost with the same tries. The
  operator's read of one app (§9) is `packages/engine/src/operator-apps.ts`, with the most memory its processes held in a
  day (`workspace_app_usage_days`), and its event at a limit is `feedLimitMet` in
  `packages/engine/src/workspace-apps/operator-feed.ts`. Those of an app's folder on a computer (`APP_FOLDER_LIMITS`) are in
  `packages/adapters/src/app-folder.ts`, which the runner holds; what is submitted from one is held to a source's own.
  Those of an agent's look at a page (`APP_LOOK*`) are held by `packages/engine/src/workspace-apps/looks/`, its time and its
  picture by the runner; a source map's (`APP_MAP_BYTES`) by the build; and what is kept of a plain call (`APP_CALL_RECORD*`) by
  `call-records.ts` there.
  Those of what a release keeps serving (`APP_KEPT_*`, `APP_REBUILD_*`) are held by `packages/engine/src/workspace-apps/upgrades/`.
  What isn't written comes with its part. ADRs 0402 to 0416 name what each limit guards.

## Context

An app's code is written by an agent and read by nobody before it runs (ADR 0401). It runs with nobody watching, on
the server's side, and on a server with many workspaces it runs beside other workspaces' apps. A loop, a large answer,
a busy schedule or a hostile outside service must not take the server from everyone else.

The server already limits a workspace in one way. ADR 0079 gave it limits the operator sets per workspace through the
operator API, with no plan, price or currency in the server, where a limit that is not set is no limit. Today there
are five: people, stored bytes, bytes written a day, the platform's own AI a month and connector spend a month.

That one way does not fit most of what an app needs bounded. The size of an answer or the time a call may take is not
something a plan includes, and a self-hosted server sets no limit at all, yet a runaway app has to be stopped there
too. Each decision of this set also left numbers to set: sizes, time limits, counts and rates. Spread over sixteen
ADRs they would be hard to find and easy to state twice.

This ADR says what kinds of limit there are, what happens at each, who is told and what is counted. It also holds every
starting value of the set in one place.

## Decision

### 1. Three kinds of limit

- A **Guard** is fixed in code and the same on every server, a self-hosted one included. Sizes, time limits, counts
  and rates are Guards. A Guard may count one app, all of a workspace's apps, or all of the server's: 50 running
  Listener keys an app and 200 a workspace are both Guards, and so are the bytes the socket relay holds for the
  whole instance. What makes a limit a Guard is that nobody sets it, not what it counts. Changing a Guard is a code
  change, not a setting.
- An **Instance setting** is sized to the machine a server runs on, the same for every workspace on it. There are two:
  the ceiling on the sum of the App sandbox's processes' memory, taken from its container's limit (ADR 0402), and the
  number of connections in the apps' database pool (ADR 0404).
- A **Workspace limit** is set per workspace through the operator API (ADR 0079). A workspace with none set has none,
  as with the limits that exist. A Guard that counts a whole workspace is not one: the operator cannot set it.

### 2. Two new Workspace limits

Two join the ones ADR 0079 holds.

- **Apps.** The number of Workspace apps a workspace may have. Drafts and Paused apps count. Archived ones do not.
- **Computing a day.** The App sandbox CPU seconds a workspace's apps may use in a day. A day is a UTC calendar day,
  the same day the daily counts use. A build's computing counts in it, since it runs on the same CPUs. A rebuild the
  platform starts itself (ADR 0410) does not.

Nothing else of an app gets a Workspace limit of its own.

- **Every Guard counted "a day" turns at midnight UTC** too. The workspace's own limit on uploads a day stays the last
  24 hours, as it is (ADR 0079).
- Stored bytes already cover an app's data, its source and its built output: the App database with its Test
  databases, the source, built output and fetched npm packages of its Versions (ADR 0403), and its App files (ADR
  0415). App files also count in the workspace's bytes written a day.
- An App database counts there even where the workspace keeps its files in a bucket of its own, because the database is
  on the server. App files in that bucket do not.
- Agents' budgets already cover model spend. An app never calls a model provider, and an Assignment spends the
  agent's own budget under a share (ADR 0409).

### 3. What is counted

- **Per app and day:** calls by kind, CPU seconds, outbound requests, Durable executions started, Visits and browser
  minutes, recordings turned into words, builds, App sandbox starts, kills of its process by reason, and refusals by
  reason.
- **Storage** is read every hour: bytes for the database, the files and the source.
- The daily counts are kept 400 days.
- **Counting holds up no call, and each second counts once.** The App sandbox adds up what its processes used and hands
  it to whichever server asks, every 5 s, in a batch with a number. A server writes the number in the transaction that
  adds the counts, so a batch that two servers read, or one that is read again after an answer was lost, counts once.
  The sandbox gives the same batch until one of them says that it is kept, and another start of it begins another count.
- **What is lost is small.** A sandbox that dies takes with it what it used since it was last asked, 5 s where all goes
  well. A server that ends without closing loses up to 5 s of what it adds up itself: calls, outside requests,
  refusals and builds. The executions started are exact, for they are written with their start. Computing counts in the
  day it is read in, so the last seconds before midnight may count in the next one.
- **A limit may be passed by a little** for the same reason: the apps pause once a batch says that it is used up.
- **A refusal counts by its code**, and by which limit where a code has several. An App webhook's calls that are too
  large, too many or without room count too. Those with a wrong method or signature are on the webhook's own record
  alone.
- **A reset of a workspace keeps its counts**, so it gives no computing back.
- **An owner sees their app's counts.** The operator reads them per app and per workspace (§9). None of it holds
  content or a host's name.
- **A Test run spends the app's and the workspace's ordinary meters.** It has no allowance of its own (ADR 0412).
- Two counts belong to other ADRs. What an app read of the workspace is counted per place and day and shown on the
  app's Reach tab (ADR 0409). What it read in a person's name is one count per app, person, place and day, which only
  that person sees (ADR 0414).

### 4. What happens at a limit

- **A Guard on one call** refuses that call with its code (§5) and changes nothing else.
- **Two counts make the next one wait** instead: statements at once and Steps at once, each in its app's own line.
- **A rate** refuses with `rate_limited` and the seconds to wait. A schedule's, an App webhook's or an event's start
  is not refused: it waits in its queue.
- **A limit met while building** (files, bytes, npm packages, the size of a bundle) fails the build and names the
  limit. It is not a call's code.
- **A full App database** refuses writes with `store_full` while reads and deletes go on, and so do App files that
  are full.
- **At the workspace's computing limit** its apps are Paused by the platform until the day turns or the operator raises
  the limit, whichever comes first. They still answer people's reads, as any Paused app does (ADR 0401). At 80% of it,
  whoever manages apps is told, with the apps that used most named, once a day. The 80% is a starting value, chosen and
  not yet measured. Building goes on at the limit, under its own Guards, so an app can be mended meanwhile.
- **At the apps limit** a new app is refused and existing ones are untouched.
- **A sixth Draft** of one person is refused. Drafts also count toward the workspace's apps limit. Closing a shared app
  to everyone else is never refused, though it makes it a Draft again: its owner may hold more than five then, and makes
  no other while they do.
- **Two of the platform's reasons to pause a whole app are at a limit**: the workspace's computing for the day, and
  the app's process being killed again and again (§7). ADR 0401 holds the full list of five, and its other three are
  not limits. A schedule or an App webhook that keeps failing is paused by itself (ADR 0406).

### 5. The code a limit answers

Two codes join the closed list, for a page and for code alike (ADR 0403, ADR 0410): `rate_limited`, with the seconds
to wait, and `limit_reached`, with which limit as a word from a closed list.

| Limit reached | Code |
| --- | --- |
| An input too large | `message_too_large` |
| An answer too large | `answer_too_large` |
| A time limit, a wait on a lock | `timed_out` |
| A rate | `rate_limited`, with the seconds to wait |
| A count or a total, the bytes in flight | `limit_reached`, with which one |
| Statements at once, Steps at once | none: the next one waits, and a statement that waits 6 s for a connection gets `timed_out` |
| A statement's size, parameters or batch | `sql_refused`, with which |
| A full App database or full App files | `store_full` |
| Sockets open, Watches on a page, no free browser | `too_many_sockets`, `too_many_watches`, `no_browser` |

The last row's three keep a code of their own and do not answer `limit_reached`.

For App files: a file over the size limit answers `message_too_large`, refused from its size before any bytes move
where the size is known. The bytes one app writes in a day answer `rate_limited`. The workspace's bytes written a day
answer `limit_reached`.

### 6. Who is told

- **About one app:** its owner, by a notification, once per limit and day, and on the app's manage page.
- **About the workspace:** whoever holds `manage_apps`, by a notice and on the "Workspace apps" page of the workspace's
  settings, where the number of apps and today's computing stand on every server. The way to the plan shows there only
  where a billing service exists, and only to whoever manages billing.
- **The caller:** an agent or a page that made the call gets the code.
- "Guard" and "Instance setting" are never shown to people. "Workspace limit" is (ADR 0416).

### 7. Computing and memory

Three rules say how an app's computing and memory are bounded. ADR 0402 holds how each is enforced.

- **No CPU window per app.** What limits an app's computing is the rule against unbroken computing, the sharing rule
  (both ADR 0402) and the workspace's computing a day.
- **Kills in a row.** A kill is the App sandbox ending an app's process at a limit (ADR 0402). Five kills in a row,
  with no process lasting 5 minutes, first leave all the app's Listeners Halted together (ADR 0407). An app with no
  running Listener, or one killed five more times after that, is Paused by the platform and its owner is told. A
  Listener is the only thing that restarts a process by itself, so it is stopped first. Resuming the app starts the
  count over (ADR 0401).
- **Endings in a row are another rule.** An ending is one Listener copy returning or throwing. Five endings in a row
  of one key, none having run 5 minutes, leave that key Halted while the app's other keys keep running (ADR 0407).
- **No count of processes, per workspace or in total.** The memory ceiling alone decides how many run. Whenever the
  instance is over it, the idle process used longest ago is stopped, taken first from the workspace holding the most
  memory. A start has no room when nothing is idle, and also when its own workspace holds the most and has nothing idle.
  Any other workspace's may take of the 500 MB held back, down to the last line's 250.
  It waits up to 15 s and is then refused with `rate_limited`. A build waits until 900 MB can be freed for it, and gives
  up after 5 minutes (ADR 0402).
- **An app that has grown is moved to a new process** before it meets the limit. That is no kill, and neither is an
  ending because the whole container was short of memory (ADR 0402).

### 8. A self-hosted server

- Every Guard is on.
- The Instance settings are taken from the machine.
- No Workspace limit is set, so none is enforced.
- Usage shows as plain counts with no bars.
- Two Guards are what stop a runaway app there: the size of one App database and the bytes one app writes to its
  files in a day (§12).

### 9. The operator API

- A workspace's read gains the two limits and their meters.
- A read per app gives counts, bytes (database, files, source), CPU time, memory, starts, kills by listed reason
  and refusals by listed reason. It is what the app's owner sees as counts. ADR 0414 holds the whole read and its
  events.
- Facts only, as ADR 0056 rules: each reason is a word from a list in the code, and never a name or a host.
- The operator's feed gets an event when a limit is reached (ADR 0414).

### 10. Native mode

In the first version there are no Workspace apps in native mode (the server as Bun with the built-in database, ADR
0060), as ADR 0401 says. No Guard is met there. Neither Instance setting exists, because there is no App sandbox and
no apps' pool. The two new Workspace limits have nothing to count.

### 11. Where the numbers live

- Every Guard is a named constant in one file (`packages/adapters/src/app-guards.ts`), each with the measurement it came
  from. It is changed by an ordinary code change.
- §12 holds the starting values of the whole set. Another ADR names a limit in words, gives its starting value once
  where the reader needs it, and cites this one.
- Every number in §12 is a starting value. After each table a line says what was measured for it. A number with no
  measurement is chosen and not yet measured.

### 12. The starting values

Sizes are written in the units they were chosen in. On screen a size reads "MB" (ADR 0416).

#### The App sandbox (ADR 0402)

| Limit | Starting value |
| --- | --- |
| Memory of one process, read by the supervisor every 50 ms | 384 MB |
| A process is replaced by a new one past | 300 MB, at most once a minute per app |
| V8's heap, each isolate | 160 MB, with its early collection on |
| Far backstop on the process's data | 2 GiB |
| Sum of all processes' memory (Instance setting) | three quarters of the container's limit, at least 500 MB held back, counted as the container's own count less its file cache |
| The last line: with nothing idle, the process that holds the most is ended, what it gained in the last second or two counted twice | under 250 MB free of the container's limit |
| Then the supervisor also looks how full the container is | every 10 ms, and reads every process once 10 MB came to it |
| V8 collects in the app's isolate | after 200 requests in or out, at most every 250 ms |
| A start with no room waits | 15 s, then `rate_limited` |
| A new process that has not answered yet is ended after | 15 s |
| An idle process with no Listener is stopped after | 5 minutes |
| The App sandbox is told again which workspaces are suspended, by each server | every 10 s, and each second until it was reached |
| An old Version's process after a new one goes live | no new calls, ended with its last call, 30 minutes at most |
| Restart wait | 1 s doubling to 5 minutes, reset after 5 minutes up |
| Kills in a row before all of an app's Listeners are Halted together | 5, with no process lasting 5 minutes |
| Kills after that before the app is Paused | 5 more |
| Calls in flight at once per app, a Listener's apart | 100 |
| Bytes in flight per app: each call's input and the largest answer it was handed | 25 MiB |
| Unbroken computing before a process is ended | 5 s in which it was let run, at 0.9 of a thread |
| The supervisor's small call to each process that computes | once a second |
| The supervisor shares the CPUs | from 0.75 of the instance's CPUs, in periods of 100 ms and windows of at least 15 ms |
| An app is never stopped while it uses up to | a third of its fair share |

Measured: a memory read every 50 ms let a process pass its limit by up to 103 MB. With V8's heap at 256 MB and at 192
MB, an app with a WhatsApp client still met the watch before V8's own limit; at 160 MB it did not. Either way the
process ends. The runtime needs a data limit of 320 MB to start on arm64 and 576 MB on x86_64. A process holding an
unofficial WhatsApp client used 120 to 160 MB. An idle process costs about 13 MB of its own with its key and starts in
29 to 45 ms. Under the ceiling 35 small apps fit in a container of 1 GB, or 8 with a WhatsApp client, and in 2 GB 104 or
23. With 300 MB held back and idle apps stopped only before a start, the kernel ended a growing app in 5 of 5 runs in 1
GB; with the rules above in none. 100 calls that each held 1 MiB ended every app tried. 50 MiB in flight held one burst
and not a steady load, and 25 MiB held both. One reading of CPU and memory takes 0.53 ms for 100 processes and 1.84 ms
for 300. The whole supervisor at a pace of 50 ms used 2.6% of one CPU for 100 and about 7% for
300. A lone looping process was ended 4.6 to 5.1 s after it started. The 0.75 was measured on quotas of 4 and 8 CPUs,
     where it did better than one CPU held back, and at 1.0 the rule never acted. All the memory rules ran together for
     25 minutes in 2 GB, five times under heavy load and five on an ordinary day: no honest app was ended, no call of
     one was lost and no start was refused. On the ordinary day the longest wait for a start was 2.1 s, once, while two
     builds ran. The memory rules were then checked together on the service as built, in 1 GB and 2 GB, and no number was
     off (ADR 0402 §9 has what was held). With a limit of 512 MB nothing was better for people. Chosen and not yet measured: how
    often it is told of suspended workspaces, the idle time, the
     30 minutes, the restart wait and the kills in a row.

#### Time limits by kind of call

| Call | Starting value |
| --- | --- |
| A page's read, a Watch's re-run | 10 s |
| A page's action | 30 s |
| An agent's tool call | 60 s |
| A tool's approval function | 5 s |
| A schedule's handler, an App webhook's `handle`, `on.message`, `on.takenBack`, an App account's `onChange` and `check` | 60 s |
| An App webhook's `respond`, the start included | 5 s, then 503 |
| A Step | 5 minutes by default, 30 at most |
| One turn of a Durable function's body | 30 s |
| A cancelled Step's grace | 10 s |
| A Listener's `onMessage` | 30 s |
| The build's reading of the Declaration | 5 s |
| An App migration, in all | 10 minutes |
| The log-out handlers when an app is deleted, in all | 60 s |
| A Listener | none |

All chosen and not yet measured. A process starts in 29 to 45 ms, which the 5 s of `respond` includes.

#### Sizes of what a call carries

| What | Starting value |
| --- | --- |
| A call's input | 1 MiB |
| A message from a page to the host, a pasted or dropped file apart | 64 KB |
| An answer to a page | 256 KB |
| An answer to an agent | 50,000 characters, as every tool's |
| An answer between the app's own code, a `send` to a Listener | 1 MiB |
| A Step's result, a Durable execution's input and result | 1 MiB each |
| How deep an answer nests lists and objects | 100 |
| What one call writes to the console | 64 KiB, each line counted as 64 bytes more than its text, the rest dropped with a line that says so |
| The headers of a request the app's code makes | 256 KiB |
| An event handed to a wait | 256 KB |
| An outbound request's body | 101 MiB passed on as it comes, so a file of 100 MiB fits with its form; the response streamed with no limit of its own |
| Calls from one person's pages to one app | 600 a minute |
| Runs of one person's Watches of one app, counted apart from those calls | 1,200 a minute |

Measured: 100 rows of a 30-column table are 77 KB, and a Watch sends its whole answer again on every change. The largest
single call an unofficial WhatsApp client made to its store was 156 kB. A file of 99 MiB in a form the server put
together cost the app's process nothing and the server 18 MB, and one the code held whole took the process to between
390 and 471 MB. Writing a value nested 50,000 deep back to JSON held Bun for 8.5 s and then failed, and 20,000 deep took
8 ms. The 50,000 characters are the Tool Gateway's own (`MAX_RESULT_CHARS`). The rest is chosen and not yet measured.

#### The App database (ADR 0404)

| Limit | Starting value |
| --- | --- |
| A statement's time | 5 s in a call, 60 s in an App migration |
| Waiting on a lock | 2 s in a call, 10 s in an App migration |
| A call that arrives while the app is updating waits | 5 s, then `updating` |
| One file of App migrations | 1 MiB |
| App migrations at once | 4 connections per server process, for every app's together |
| Statements at once per app | 4, the rest wait in the app's line |
| Connections in the apps' pool (Instance setting) | 10 per server process, the last 2 for an app that holds none |
| One trip to the database, a batch's statements together | 5 s, an App migration apart |
| Waiting for a connection | 6 s, then `timed_out` |
| A statement with its values | 1 MiB, with no separate limit on one value |
| Parameters in a statement | 1,000 |
| A batch | 50 statements, 4 MiB |
| An answer to code | 10,000 rows, 4 MiB |
| Tables and indexes per app, columns per table | 200, 400, 200 |
| A `COMMENT` on a table, a view, a column, an index or a constraint | 1,024 bytes |
| One App database, one Test database | 5 GiB, 1 GiB |
| Size read again | after a write if the last read is over a minute old, and hourly |
| A Watch's re-run | once a second at most |
| Test databases | 3 per app, dropped when the Version goes live or after 7 days unused, the oldest first |
| A connection of the pool is retired after | 500 calls |
| Lock room in the compose file's PostgreSQL (`max_locks_per_transaction`) | 256 |
| The download of an app's tables | kept a day from when it is asked for, given up after 2 hours of writing |
| Deleting an app | 100 tables or 2,000 locks a batch, whichever comes first. A table still read is waited for 5 s, then tried again |
| Rows of an app being deleted | 1,000 a transaction, after the rows that hang on 500 of them at a time |

Measured: PostgreSQL's time limit is the only limit a statement meets. Inside 2 s one allowed statement took up to 2.2
GB of backend memory, 384 MB of temporary files, and wrote 59 MB of table and 71 MB of WAL before it was cancelled. A 30
s insert in a migration wrote 788 MB of table and 991 MB of WAL. So a size read after the fact is passed by hundreds of
MB in one statement. In the server's own process a statement costs about 25 ms per MB to check, 200,000 `OR`s took 716
MB to parse, and one 16 MB value in an answer costs up to 149 MB of database memory. An answer of 1,000 rows costs 44 ms
in the form that was chosen, one JSON list of strings per row, against 9.6 ms through a cursor (ADR 0404). One migration
that made 1,000 tables passed and one that made 2,500 failed for lack of lock room. The reset after each call adds 0.15
to 0.4 ms. A connection that had served every database grew to 257 MB. PostgreSQL's default lock room of 6,400 fails a
dump at 20,000 tables, and one schema of 500 tables takes about 5,000 locks to drop: about 10 a table, and one more for
each default, `NOT NULL` and constraint. The 256 and the 500 calls held as chosen. A quiet app beside ten busy ones
waited up to 20 s for a connection when the pool served whoever came first, and up to 245 s behind batches. Served in
turn it waited one statement, and three busy apps ran about 20% slower. A comment lives in the catalog: one of 8 MB grew
the catalog by 1.9 MB and the app's counted size by nothing. An app of 350 tables, 300,000 rows of its own and as
many Step receipts was deleted in 2.6 to 7.5 s: no transaction took over 436 ms or held over 2,147 locks, and another
app's slowest call meanwhile took 54 ms. Chosen and not yet measured: the 5 s and 60 s themselves,
the 5 s a deletion waits for a table, the 5 GiB and 1 GiB, the 5 s a call waits for an app that is updating, and the 1,024 bytes of a `COMMENT`.

#### Durable executions (ADR 0405)

| Limit | Starting value |
| --- | --- |
| A Step's retries by default | 3, starting at 10 s and doubling, 1 hour at most between |
| Retries a Step may ask for | 20 |
| Steps in one Durable execution | 10,000 |
| Events kept for one Durable execution | 1,000 |
| Longest sleep, wait and whole Durable execution | 1 year, then Halted |
| Durable executions in flight per app | 20,000 |
| Steps running at once per app | 10 |
| Starts per app | 10,000 a minute |
| The list of one `startMany` | 1,000 |
| The inputs of one `startMany` together | 8 MiB |
| A page of a list call | 100 |
| A start key; a Step's or an event's name; a title | 500, 200, 200 characters |
| Results handed to a body at once | 4 MiB, the rest in further pages |
| Tries of a Step kept, and the words of each failure | the last 30, 2,000 characters |
| Work that met no App sandbox asks again | after 10 s |
| A Step that runs as its execution is cancelled | 10 s from the signal until it is cut off |
| A Halted Durable execution | reminded after a day, cancelled after 30 days |
| The log | detail 30 days, the bare row one year |
| The lines executions logged and the counts of what they changed, per app | 256 MiB, the newest |
| Shown at once: executions, Steps, a Step's outside calls | 50, 200, 100 |
| Shown of an input or a result | 20,000 characters |
| Shown of the lines logged, on one page | 200,000 characters |
| Shown of what needs a person, rows of each kind | 50 |
| Executions of one state are counted up to | 10,000, then "10,000+" |
| Executions one search by title looks through | the newest 100,000, then further back on a press |

Measured: a history sync of an unofficial WhatsApp client delivered 5,658 messages, and such a sync arrives in the first
30 s after pairing. The start numbers are sized for it, as about 5,000 starts at once. A Step's write costs 190 bytes of
receipt. On 4 CPUs 10,000 starts in a minute, with Steps of 50 ms, use about one CPU of the database and 60 MB of WAL
and are done in about 100 s, and 20,000 in flight add about 50 MB. With 10 Steps at once, 10,000 Steps of a second take
17 minutes, and of 30 seconds over 8 hours (computed). 30 at once did not give three times the speed and slowed the rest
of the server's work. As built, on a real PostgreSQL held to 2 CPUs with one server process and a stand-in for the App
sandbox that takes 20 ms, on a busy computer (`packages/engine/test/app-database/executions.test.ts`): 10,000 starts by
one app took 3 to 5 s. While they were worked off, a person's message and an agent's reply were taken after 63 ms at the
median and 105 ms at p95, against 29 and 83 ms before. An execution of three jobs of another app of the same workspace
took 0.8 s at the median and 1.2 s at p95, against 0.2 and 0.3 s, and one of another workspace 0.7 and 1.1 s: it waits
behind the app's 10 places and never behind its line. The outbox never held more than 10 jobs of the app. A pass over
10,000 recorded Steps took 0.4 s in the App sandbox. Not measured: two apps that burst at once, and Steps that take
minutes, which hold background slots for as long until the lane grows (ADR 0163). The other rows are chosen and not yet
measured.

#### Schedules, App webhooks and messages (ADR 0406)

| Limit | Starting value |
| --- | --- |
| Shortest and longest schedule interval | 1 minute, 365 days |
| How long after its slot a schedule fires | up to 1 minute, always as long after |
| A slot counts as missed, and not as skipped, while a firing is open | once it is over 1 minute late |
| Firings of one app at work at once | 10 |
| Firings kept of each schedule, and for how long | 1,000, 30 days |
| Firings one page of a schedule's record lists, and executions it names of each | 50, 3 |
| Schedules, App webhooks per app | 50, 20 |
| An App webhook's body | what it declares up to 8 MiB, 1 MiB if it declares none |
| The answer of `respond` | a status, 10 headers of 8 KiB together, a 64 KB body |
| Calls accepted | 1,200 a minute per address, 3,000 per app, 6,000 per workspace, then 429 |
| Bad signatures | 30 a minute per caller's IP |
| How far the time in a Standard Webhooks signature may be from now | 5 minutes |
| What a service is told to wait past a rate or a limit | 60 s |
| Calls one page of a webhook's record lists | 50 |
| Bodies on their way in that one process of the server holds | 128 MiB, half of it for one app, then 503 |
| The time a body may take to come | 15 s, then 503 |
| Calls kept waiting per app | 10,000 or 256 MiB, then 503 |
| Kept calls handled at once per app after a pause | 10, oldest first, and 10 that arrive meanwhile beside them |
| A handler's attempts | 5, waiting 10 s, 1 minute, 5 minutes and 15 minutes between, then Halted |
| A Halted call | dropped after 30 days |
| A repeat of a declared delivery id is answered 2xx and not handled again | within 24 hours |
| Firings, calls or messages failing in a row before a schedule, an App webhook or a place's delivery is paused | 5 |
| Message deliveries per app | 600 a minute, 10 at once, the rest wait |
| An `on.takenBack` that failed all its attempts | tried again by a person or with the next Version, dropped after 30 days |
| Catch-up after a pause | 7 days back, older messages counted as a gap |

For a Paused app the server buffers only kept App webhook calls. Of a message that waits it keeps the id, and
reads the words again as it tells it (ADR 0406). There is no limit per caller's IP on good calls, because a service such as Meta sends everything from a few addresses.

Measured: WhatsApp sends bodies of 3 MB. For comparison, a routine's webhook today takes 256 KB, 60 calls a minute per
routine and 300 per IP (ADR 0106). The 24 hours of a repeat are a routine's webhook's own. 256 MiB of kept calls take 91
to 266 MB of table and as much WAL, and add up to 293 MB and 25 s to a dump. 10,000 are caught up in under 2 minutes
with a handler of 50 ms and in 17 with one of a second. The other rows are chosen and not yet measured.

#### Outbound calls, sockets, App accounts and Listeners (ADR 0407, ADR 0408)

| Limit | Starting value |
| --- | --- |
| Outbound requests per app | 1,200 a minute, 100 open at once in each server process |
| An outbound request's body | 101 MiB, passed on as it comes. The answer has no limit of its own and is never held |
| Outside hosts one Version declares | 100 |
| A request that is open to a host taken back is cut within | about 1 s |
| Outside calls written down | the newest 10,000 of an app and of each Step, for 30 days, and a Step's until 30 days after its execution ended |
| A request's body in which Stand-ins are swapped | 1 MiB. An answer in which an echoed secret is masked has no limit: it is masked as it passes |
| The shortest secret that is masked in an answer or a log | 6 characters |
| Sockets open | 50 per app, 4 per Listener copy, 200 per workspace, in each server process, a dial among them |
| A dial, until the service answered its handshake | 10 s |
| One message on a socket, either way | 8 MiB |
| The most the server takes of a service's message over that limit | 16 MiB |
| The relay stops reading one side | when 2 MiB waits for the other, and starts again at 512 KiB |
| A socket is closed as too slow | after 60 s in which the service took less than 512 KiB |
| A closing delivers what waits for the app | for 10 s, with 1 s of grace toward the service |
| Bytes the relay holds | 128 MiB per workspace, 512 MiB per instance, then it stops reading that workspace's services and its apps, and starts again at a quarter |
| Closed sockets written down | the newest 10,000 of an app, for 30 days, shown 20 at a time |
| Listeners one Version declares | 10 |
| Running Listener keys | 50 per app, 200 per workspace |
| A key, a copy's own line, why the app's code stopped one | 200 characters each |
| A key's lease, how often it is renewed, how long unrenewed before its server cuts its copy off | 20 s, 5 s, 15 s |
| Copies one server starts | 10 a second, 5 a second of one app |
| The wait before a copy that ended starts again | 1 s, doubling to 5 minutes, over once one ran 5 minutes |
| Endings in a row before a Listener key is Halted | 5, the count reset by 5 minutes up |
| A Listener's copy after its signal to stop | 10 s, then its sockets are closed |
| A test Listener | 15 minutes a start |
| Accounts one Version declares, fields in one | 50, 30 |
| An account's own check, as a person connects it | 60 s |
| What an app says of an account, or as whom it is connected | 300 characters |
| A Vault item's use by one app toward one host is written down | once in 10 minutes |
| App accounts | 5,000 per app, 2,000 in one collection |
| The key an app gives one of a collection | 200 characters |
| Accounts of a collection on one page of its list | 50 |
| A CSV file that fills a collection, with all the certificates sent beside it | 4 MiB, 32 MiB |
| Rows of it tried at once | 8 |
| A row that nobody answered is tried again after | 1 s, then 4 s; past the app's requests of the minute, in the next one, ten times at most |
| Rows in a row without an answer until the rest isn't tried | 10 |
| How long such files may take to arrive | 5 minutes |
| Whoever looks at the app hears of what such a file changed | once a second |
| Such files gone through at once | one of each workspace, 4 in a server's process |
| Changes of its accounts that one app is told of at once | 10, one at a time for each account |
| A field of an App account | 16 KB |
| A certificate file | 64 KB |
| Certificate files a server opens at once, and the time each has | 4, one of each workspace, 10 s |
| Signing calls per app | 600 a minute |
| What one of them signs | 1 MB |
| Sign-in clients saved for one app alone, one that registered itself apart | 20 |
| A Sign-in client registering by itself | 5 tries an hour per app and service, 8 an hour per service for the whole server |

Measured: a silent socket costs about 16 KiB in the relay and 60 to 73 KiB in the app's process, and 500 opened in about
570 ms. A hostile service can make the server hold an unfinished message of up to 8 MiB, 15 to 18 MB of memory a socket,
with no time limit. Fifty at once measured about half a GB, and at 18 MB each the fifty sockets of one app bound it to
about 0.9 GB. An unofficial WhatsApp client dials two sockets at once and keeps the first, so a count of open sockets
has to allow two per account for a moment. The relay's sum counts unfinished messages too: 200 of them had taken 1.7 GB
with a count of nothing. Past the sum another workspace's sockets stay open and in order, and slow down as they do
beside any busy neighbour. The relay's 2 MiB and 512 KiB held as chosen, and the 60 s passed services reading 64 and 100
KiB a second. The 16 MiB is a requirement and not a measurement: with the `ws` module the relay dials with (ADR 0408), a
service's message over the limit was refused in 0.06 s with under 2 MB of it taken. A signature with a 2,048-bit key
takes 0.5 to 0.9 ms, and opening a certificate file 10 to 17 ms, once. As built, two apps of one workspace with 50
sockets each poured messages at a service that read nothing and sent without end or without finishing: over several runs
the relay held 147 MiB of that workspace at most, the rest being what came between two looks 20 ms apart, and beside it
another's round trip stayed at 1 ms in the middle and 0.35 s at worst, against 0.03 s alone. Chosen and not yet
measured: the rates, the counts, the 1 MiB of a swapped body, the 10 s a Listener's copy has to stop, the relay's sum
for the instance and more than 500 sockets.
The lease of a Listener's key is measured (ADR 0407): 200 are renewed in 6 to 9 ms, and
a key of a server that was killed runs elsewhere after 19.6 to 19.9 s. The 8 an hour stay under the one number a service publishes, GitLab's 10 an hour for one address.

#### Reach, agents, posts and notifications (ADR 0409)

| Limit | Starting value |
| --- | --- |
| Default share of an agent's monthly budget an app's Assignments may spend | 10%, of the choices 5, 10, 25, 50 and 100 |
| An Assignment's own limit | any amount under what is left of the share |
| One app's Assignments one agent works on at once | 3, the rest wait in line, 1,000 at most |
| An Assignment's brief, its answer's schema, its answer | 100,000 characters, 32 KiB, 256 KiB |
| An answer sent back for not fitting its schema | twice, then `failed` |
| Posts per app | 30 a minute, 2,000 a day |
| A post's length | 100,000 characters, as a person's |
| Files, wiki pages and tasks an app makes, changes and deletes | 60 a minute |
| Files, wiki pages and tasks an app makes | 2,000 a day |
| A notification's title, line | 80, 200 characters |
| Notifications per app and person that only inform | 20 a day, then one merged row, and the owner is told once |
| Notifications per app and person that wait on the person | 200 a day, then the same |
| Pushes per app and person | one a minute, the next one saying how many wait |
| Reads of the workspace per app | 600 a minute, 50,000 a day |
| One read of a channel's history | 100 messages, as far back as was lent |
| What one search finds | 30, the best first |
| What changed in a place, kept to be told | 30 days, then the app reads the whole list again |
| Named places, Lent views per app | 50, 200 |

None measured. The posts' rate is the one Integration apps have (ADR 0251), and the post's length is a person's
message's own (`MAX_MESSAGE_LENGTH`).

#### Visits (ADR 0411)

| Limit | Starting value |
| --- | --- |
| Browsers at once per app | half of the computer's own limit, at least 2 where it allows 2, behind people's and agents' |
| A Visit's time | 15 minutes |
| A kept Visit's idle time | 10 minutes, 2 with a certificate |
| A kept Visit while a hand-off waits for a person | 24 hours, 10 minutes with a certificate |
| A certificate as it goes to a Visit's computer, packed anew and sealed | 192 KB |
| What a hand-off's card says to do | 500 characters |
| Whoever has control and doesn't look at the page, before another may come | 2 minutes |
| Between two looks at whether a browser that waits is still open | 30 s |
| An agent in a Visit: presses of a key at once, a button held, lines read of a page | 100, 30 s, 5,000 |
| Waiting for a free browser | 5 minutes, then `no_browser` |
| Commands in one Visit | 1,000 |
| Kept profiles per app | 500, or 5 GiB in all, the one used longest ago removed first |
| The key of a profile | 200 characters |
| An app's process with no browser open on a computer in system mode, before it ends | 10 minutes |
| Visits waiting for an offline computer before the owner is told | 1 hour, then again each day |
| Steps of an app called back at once as its computer is there again | 4 |
| A Step that found it off all the same, before it is called again | 10 s |
| A navigation | 30 s, then `navigation_stalled` |
| A download to begin | 30 s, up to 5 minutes with its `timeout`, then `element_not_found` |
| A file, for the site to send it, and again between the computer and the server | 5 minutes, then `navigation_stalled` or `unreachable` |
| Waiting for an element | 10 s, up to 5 minutes with `waitFor`, then `element_not_found` |
| A target, an address, a value filled in | 2,000, 8,000, 100,000 characters |
| Attributes one `all` asks for, sites of one browser | 20, 50 |
| Tabs a page may have open, frames of it looked in | 10, 50 |
| Commands kept in a try's log, of each element's name | the last 1,000, 200 characters |
| One `all` | 1,000 rows and 256 KB |
| A value typed with `fillSecret` | at least 4 characters, a shorter one is refused |

Measured: a Visit types and clicks as a person does, so fifty commands took 22 s. A browser is about 250 MB (636 MB
for three at once) and is up in 0.2 to 0.4 s. A profile is 2.7, 3.7 and 9.2 MB after 1, 10 and 100 Visits, and 1.4 MB once what isn't kept of it went. A list of
1,000 rows is 76 KB. A connected computer's own limit is 1 to 8 browsers by its memory. A page asking for a
certificate from an address outside the rule never loaded: the navigation failed by itself after 30 s, and each next
command then hung 20 s unless the navigation was stopped first, which took 5 ms. So the 30 s of a navigation is how
long the stall itself took, and no real portal has tried it. The four characters of a typed secret are the Vault's
typing's own today. A file of 256 MiB took at
most 12 s each way on one computer. Chosen and not yet measured: the Visit's time, the idle times, the waits, a file's 5
minutes over a slow link, a hand-off's times, the lengths and the counts.

#### App files (ADR 0415)

| Limit | Starting value |
| --- | --- |
| One file, also a Visit's download and upload | 256 MiB, as a file of the Drive |
| A zip `pack` makes | 1 GiB, 65,535 files |
| A file read whole with `bytes()` or `text()` | 50 MiB |
| An app's files in all | no limit of its own, the workspace's stored bytes bound it |
| Bytes one app writes | 20 GiB a day |
| Files per app | 1,000,000 |
| A page of `list` | 1,000 |
| The file picker, pasted and dropped files included | 10 files, 256 MiB each |
| One recording made with the recorder | 5 minutes |
| A recording whose words an app asks for | 25 MiB, and the workspace's voice minutes |
| Recordings of one app heard at once, on one server | 2, the rest wait in line. One is waited for 15 minutes at most |
| After every speech engine was away | 1 minute before the same recording is asked about again |
| A sound whose length a page shows before it plays | 25 MiB |
| Sounds whose length a person's pages of one app ask for | 300 a minute |
| A post | 10 files, 256 MiB each |
| An Assignment's brief, and its answer | 10 files, 50 MiB each |
| A path | 512 bytes |
| A reference handed to a page | 1 hour, then the page asks again. It ends on a step of 10 minutes, and a Watch that shows files is run again after 40 |
| Files shown in one call | 500 of the app's own, 100 of a place's |
| Small pictures a person's pages of one app draw | 600 a minute |
| Names a page asks for at once | 50 |
| Questions for names, or for people to pick, from a person's pages of one app | 120 a minute |
| People a picker is given at once | 50, and what is typed finds the rest |
| Files a person opens or downloads from one app | 300 requests a minute, each part of a video being one |
| Uploads a person starts for one app | 60 a minute, 30 open at a time, each kept 6 hours to finish |
| A deleted file | kept 7 days |
| Deleted files kept of one app | 1,000,000, the oldest go first |
| Deleted files one restore brings back at once | 10,000, and the page asks again for the rest |
| A page of the deleted files, of an app's folders | 50, 100 |
| The download of an app's files | kept a day from when it is asked for, given up after 6 hours of writing |
| One file on a server that keeps files in PostgreSQL | 8 MiB |
| Reading a workspace file | a stream, with no limit of its own |

Held for one app beside these: the parts of its files the server stores at once (`APP_FILE_PARTS_AT_ONCE`), 4 of 8 MiB,
and the rest wait in line, so code that feeds more than four in turn from one loop waits for itself until its call's time
is over; what a pack names, 16 MiB of paths; the bytes of a replaced file, 1 hour more for whoever reads
them; a write that got nothing, 1 hour before it is swept; and what a zip of its files reads side by side
(`APP_FILES_ZIPPED_AT_ONCE`), 8 files of 8 MiB together.

Measured: files of 256 MiB were written and read with the server's memory growing by at most 53 MB, on a folder and on a
bucket, and a pack near 1 GiB took 2 to 8 s. `bytes()` of a file that large took the process past its limit, and one of
50 MiB did not. One of 8 MiB in PostgreSQL took 166 ms and 106 MB. Chosen and not yet measured: the 20 GiB, the million
files, the page of 1,000, the 7 days, the 6 hours, the million deleted files, and what a page shows and takes in a minute. So are the 2 recordings at once, their 15 minutes, the minute after, and the 300 lengths. The 5 minutes and the 25 MiB are a voice message's own (ADR 0100). A download
of 100 MB from a connected computer took 1.2 s as a stream, with the sender near 50 MB of memory.

#### Source, builds and what an agent is told (ADR 0403, ADR 0409)

| Limit | Starting value |
| --- | --- |
| Files, source bytes, bytes a file per Version | 4,096, 16 MiB, 2,000,000 |
| TypeScript source per Version | 4 MiB |
| An app's folder on a computer: entries a listing tells, bytes read to tell files apart, bytes in one request | 6,000, 64 MiB, 4 MiB |
| npm packages per app, unpacked, as the registry packs them | 100, 512 MiB, 128 MiB |
| The server bundle, in plain ASCII | 12 MiB |
| One page's script, besides the App kit | 2 MiB |
| One source map, one file a stage of a build writes | 32 MiB, 64 MiB |
| Tools per app | 200 |
| A build's time, memory per stage | 120 s, 1.5 GiB or what the container has free if that is less, and never under 900 MB |
| Builds at once | 1 per workspace, 2 per instance, each once 900 MB can be freed for it, given up after 5 minutes |
| Builds | 60 an hour per app, 300 per workspace |
| Versions that keep built output besides the live one | the 5 newest |
| How long any other keeps it once it was live or was built again to go live | 30 minutes |
| One file of a source as a person reads it | its first 400,000 characters |
| An app's Versions, listed at a time | 30 |
| App skills per app | 20 |
| A tool's or an App skill's name, description | 64, 1,024 characters |
| Tools of one app past which it gets a find-and-use pair of its own | 40 |
| An app's description in the prompt | 300 characters |
| An App skill's body, one file read | 50,000, 40,000 characters |

Measured, each build stage as a confined process of its own on 4 CPUs: a build from a lockfile takes 0.24 s for a small
app, 2.2 s with an unofficial WhatsApp library and 3.4 s with a large API client. The type check's peak memory is 92,
348 and 818 MB for those three, and 16 MiB of TypeScript takes it to 2.4 GB. Their npm packages unpack to 5.9, 16 and
199 MB, and their server bundles are 170 kB, 5.8 MB and 27 MB. The first row is what the open-source app host whose
source shape ADR 0403 follows allows. A tool's name and description and the 40 tools are a Connector's, as the code has
them (`DIRECTORY_MAX_TOOLS`), and one file read is a skill's own today. Two builds of the largest app at once took 1.6
GB and 2.8 s, where one took 2.2 s. On the service as built 4 MiB of dense TypeScript held 1,040 MB and googleapis'
types with 1 MiB of source 1,049 MB, both past the 900 MB a build always has (ADR 0402 §11). A bundle of 12 MiB lived under a process's limit through every load tried, and one
of 16 MiB came within 26 MB of it. The rates and counts are chosen and not yet measured.

#### Pages (ADR 0410)

| Limit | Starting value |
| --- | --- |
| Watches a page | 20 |
| A Watch reads as slow after | 2 seconds |
| Watches of one app one server process runs at once, the rest in line | 3 |
| How long a Watch stands in that line before its host is told to ask again | 15 s |
| Watches of one app one server process says are out of date, the rest in the next seconds | 100 a second |
| How often the server's processes tell each other that one app's tables changed | every 100 ms at most |
| How long until a change that couldn't be written down is tried again | 1 s |
| What one tab's connection may say of the Watches it holds, past which they are run again and not held | 10 times a second |
| The same, past which the connection is closed before any more is read | 100 times a second |
| Pages one tab's connection may speak for, each app's screen counted beside its page | 8 |
| How often the host says it | every 500 ms at most |
| Names of tables kept of what a Watch read, past which any change of the app's runs it again | 1,000 bytes |
| The App kit's core | 500 KB of script, 120 KB of styles |
| The App kit's inlined font | 40 KB, outside the styles' budget |
| How deep what a page sends to a tool nests lists and objects | 100 |
| A route inside an app | 2,000 characters |
| How often a page may take the focus from a field outside it, with no press in it between, before it is closed | 2 times |
| How long a press in a page lets it open something or copy | 5 s |
| Messages from a page in a second, past which it is not heard until the second turns | 200 |
| A page that said nothing since its document was written has failed | after 15 s |
| Moves inside the app with a step of their own in the history; past them a move takes the last one's place | 20 in 10 s |
| Errors one opening of a page reports | 10 |
| Errors one person's pages of one app report | 30 a minute |
| What is kept of an error: what it says, and where | 1,000 and 4,000 characters |
| Different errors kept for one app, the newest | 100 |

A page's message, its answer and its calls a minute are in "Sizes of what a call carries", and how long an error is
kept is in "How long things are kept". Measured: the kit's styles are 111 KB and its font 38 KB, so the font counted
inside the styles would put the kit over its budget. Closed at the third time it takes the focus, a page heard up to 11
keys on a processor ten times slower. The rest is chosen and not yet measured. A page's input has a depth because the
server reads it against the tool's schema before the app's code sees it, and a text of 64 KB can nest some 30,000 lists.

Measured for the Watches: one server process, a PostgreSQL of 2 processors and tools that ask it for one short list,
with the App sandbox left out. 100 people with a page of 5 Watches open, and one write a second to the table that all of
them read, for 10 seconds:

| Told in a second, run at once | Runs a second | Of one processor | A change is seen after (median, 95%) | The write of a person's own press (median, longest) |
| --- | --- | --- | --- | --- |
| **100, 3** | 106 | 48% | 2.3 s, 4.7 s | 58 ms, 98 ms |
| no limit, 3 | 187 | 80% | 1.4 s, 3.0 s | 40 ms, 67 ms |
| no limit, 4 | 229 | 92% | 1.2 s, 2.6 s | 45 ms, 91 ms |
| 100, 1 | 107 | 49% | 2.4 s, 4.7 s | 17 ms, 51 ms |

A run cost the server about 4.5 ms of a processor. So with no limit one busy app takes nearly all of the one processor a
server process has, and at 100 a second it takes half. With 10 people and 5 writes a second a change was seen after 0.5 s
(1.0 s for 95%), at a third of a processor.

A press is answered once its own page's Watches are fresh. With reads that take 100 ms, 3 at once are 30 a second, so
the 500 Watches stand in line for longer than a Watch may, and are asked again. There a press took 0.3 s (0.4 s at most)
when the runs somebody waits for go first, and 6.7 s (15 s at most) when they stood in line with the rest. The machine was busy with other work, so the times are an upper bound. What
the app's own code costs in the App sandbox comes on top, and its Guards hold it. The other values of this table's
Watches are chosen.

#### Majors and protocol numbers (ADR 0403, ADR 0410)

| What | Starting value |
| --- | --- |
| App kit majors served at once | 2, the current and the one before |
| The App kit's major before is served, frozen | 12 months after the new one appears |
| The Authoring package's major before stays buildable | 12 months |
| A protocol number keeps working after its successor | at least 12 months |
| An owner is told again before a kit major or a protocol number is dropped | 3 months and 1 month before |

All chosen and not yet measured.

#### Building and tests (ADR 0401, ADR 0412)

| Limit | Starting value |
| --- | --- |
| Drafts one person owns at a time | 5 |
| People and roles one app's audience names, characters of why a request is made | 200, 500 |
| Test runs per app | 120 an hour |
| One file read by `read_app` | 40,000 characters |
| The answer of `query_app_test_data` | 200 rows, 50,000 characters |
| Pictures `look_at_app` takes per app | 30 an hour |
| One look: its time, its text, its address | 45 seconds, 20,000 characters, one opening within 2 minutes |

None measured. The 40,000 characters are what one read of a skill's file returns today (`fileReadChars`).

#### The sidebar and the request for Reach (ADR 0401)

| What | Starting value |
| --- | --- |
| Apps that start in sight in a person's sidebar | the first 6 |
| Pieces of a request for Reach past which they are grouped by kind | 6 |

Both chosen and not yet measured. The request was drawn with one to twenty pieces.

#### How long things are kept

| Record | Kept |
| --- | --- |
| A plain tool or page call's detail | 30 days, the newest 64 MiB of an app |
| An error of an app's page | 30 days after it last came |
| An App webhook call's record, never its body | 30 days, the newest 100,000 of an app |
| A Listener's log lines, a socket's closing | 30 days, the newest 16 MiB of an app's lines |
| How a Listener's copies ended | 30 days, the newest 1,000 of a key |
| A Test run's records | 7 days |
| What an app read in a person's name | 90 days |
| The daily counts | 400 days |
| Audit entries | no expiry |

All chosen. The operator's reveal door reads a Durable execution for a fault in its last 14 days, under the door's
own limits (ADR 0056, ADR 0414).

## Consequences

- A small server holds few busy apps: of 1 GB, 500 MB are held back, and a build there may find no room beside an app in
  constant use. The compose file gives the App sandbox 2 GB (ADR 0402). An operator who wants more gives it more.
- A self-hosted server is protected with nothing set. The cost is that its operator cannot raise a Guard without
  changing code.
- An operator with a billing service can include a number of apps and an amount of computing in a plan. The server
  still names no plan, price or currency (ADR 0079).
- One day of computing is shared by all of a workspace's apps. One app that computes much pauses every app of its
  workspace until the day turns. The notice at 80% names the apps that used most, so a person can pause one first.
- The size limits of an App database act after the fact. One statement can pass them by hundreds of MB before the
  next read of its size, and what a cancelled write left counts until PostgreSQL reclaims it (ADR 0404).
- An outside service meets the limits too: an App webhook answers 429 past its rate and 503 when too many calls are
  kept, and a slow service's socket is closed.
- The server now has two days. The workspace's bytes written a day are the last 24 hours, rolling (ADR 0079). The
  computing limit and the daily counts turn at midnight UTC.
- The numbers of sixteen ADRs sit in one place, so a starting value is stated once.

What was measured: the App sandbox's memory watch, its start time and idle cost, both CPU rules on 4 CPUs, a build's
time and memory for three sizes of app, what one statement can take inside its time limit, the cost of the App
database's pool and of an answer's size, the socket relay's thresholds and what a hostile service can make it hold, a
certificate's signature, a Visit's pace and what a browser and a profile cost a computer, the memory rules in containers
of 1 and 2 GB, two builds at once, a burst of starts and of kept calls, the pool with ten busy apps, a deletion's
batches and the lock room, App files at their sizes, and what the services that register a Sign-in client by themselves
say they allow. Not yet measured: the CPU rules on more than 8 CPUs, the pool with more than ten busy apps or two server
processes, the relay's sum for the whole instance, and all of it under real apps. Every time limit, rate and count that
no line above names as measured is a chosen value that no real workspace has tried.

## Alternatives turned down

- **A plan or a price in the server.** ADR 0079 already keeps them out. Apps add two numbers an operator sets, and
  nothing else.
- **A Workspace limit for an app's storage, or for its model spend.** Stored bytes already cover an app's data,
  source and built output, and agents' budgets already cover model spend.
- **A CPU window per app**, after which its process waits until the window passes. The rule against unbroken
  computing, the sharing rule and the workspace's day bound an app's computing without it.
- **A count of running processes, per workspace or in total.** The memory ceiling alone decides how many run.
- **Pausing an app after a number of kills in a window.** A Listener is the only thing that restarts a process by
  itself, so the Listeners are Halted first, and the app is Paused only if the kills go on.
- **A count of calls in flight alone.** It says nothing about what the calls hold. A hundred small ones cost nothing,
  and a hundred of 1 MiB end the process.
- **30 Steps of one app at once.** See the Durable executions' numbers.
- **A Guard as a setting.** A Guard is the same on every server, so changing one is a code change.
- **An allowance of its own for Test runs.** A Test run spends the ordinary meters.
- **A limit per caller's IP on good calls to an App webhook.** A service such as Meta sends everything from a few
  addresses. Only bad signatures are limited per IP.
- **A separate limit on one value in a statement.** The statement's own 1 MiB, values included, bounds it.
- **The App kit's font inside the styles' budget.** The kit would be over budget on the day it ships.

## Not decided here

- The rest of the closed list of words `limit_reached` carries, beside `calls_in_flight` and `bytes_in_flight`, and the
  list of reasons for a refusal. A kill's are `memory` and `computing` (ADR 0402).
- The names of the two new limits and of their meters in the operator API and in what the apps read.
- What the billing link is told when it is opened from the "Workspace apps" page, and what the phone shows there.
- Whether either Instance setting can be set by hand. Where the App sandbox's container has no memory limit, the ceiling
  is taken from the machine's memory.
