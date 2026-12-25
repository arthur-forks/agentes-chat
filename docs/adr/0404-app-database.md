# 0404. The App database: a schema and a role per app, its SQL checked against a list and run in a definer function

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps), ADR 0005 (PostgreSQL is the only required dependency), ADR 0039 (the SQL
  guard and its parser), ADR 0002 (`org_id` on every tenant-owned table), ADR 0010 (the server's notifications), ADR
  0003 (tests on PGlite), ADR 0060 (native mode)
- Code: `packages/engine/src/workspace-apps/database/` holds an app's schema, role and functions (`shape.ts`), the list
  (`statement.ts`), the standing check (`check.ts`), the making and dropping with the app's record (`records.ts`) and
  the service itself (`service.ts`, `openAppDatabases` in `open.ts`). App migrations (§7) are
  `packages/engine/src/workspace-apps/migrations.ts` (the files, what was applied, the mark and the lock) and `live.ts`
  (`makeLive`), run by the service's `migrate`. The apps' own connections are
  `packages/adapters/src/app-database.ts`, `ctx.sql` is `packages/app/src/sql.ts`, and `answerApp` in
  `packages/engine/src/workspace-apps/ask.ts` answers it. Whether this server can keep apps is told by
  `apps/server/src/app-database.ts`. What §12 shows is the Data tab of the app's manage page (ADR 0401 §5): the tables
  with their rows, counted up to `APP_TABLE_ROWS_COUNTED`, and their bytes are `packages/engine/src/workspace-apps/tables.ts`,
  and the download is `packages/engine/src/workspace-apps/download.ts`. Settings, Import and export, has the download only
  where that page can't be opened: apps are turned off on the server, or the workspace is being deleted. Tried on a real PostgreSQL
  by `scripts/app-database-test.sh`. The revisions (§9) are
  `packages/engine/src/workspace-apps/database/changes.ts` over table `workspace_app_revisions`, with the names of
  `statement.ts`, and what compares a Watch with them is `packages/engine/src/workspace-apps/watchers.ts`. The deletion in stages (§13) is
  `packages/engine/src/workspace-apps/deletion/`, its batches of tables `tables.ts` there. A
  Test database (§8) is one like an app's, of the row of `workspace_apps` that a test of a Version is
  (`packages/engine/src/workspace-apps/tests/state.ts`, ADR 0412 §5); the builder's SQL on it is `data.ts` there, and `EXPLAIN` the
  function `plan` of `shape.ts`. The operator reads each app's size (`packages/engine/src/operator-apps.ts`, ADR 0414 §9). The turn a dump and a deletion take (§13) is `BACKUP_LOCK`
  in `shape.ts` and `dump_database` in `deploy/backup/backup.sh`; whatever drops an app's schema takes it
  (`takeBackupTurn`), and a job that meets a dump goes back in the line without counting a try. The restores of the guide
  are tried by `packages/engine/test/app-database/restore.test.ts`. The server signs its
  notifications (ADR 0010), and the next version drops the ones that aren't.

## Context

A Workspace app needs data of its own that it can query. An inbox keeps conversations, a regulatory process keeps its
history and the documents it sent for years, and a second brain keeps what it read. Nothing gives code an agent wrote
such a place today.

PostgreSQL is the only required dependency (ADR 0005), so the place is inside PostgreSQL or is something the server
keeps by itself. Three ways were compared: a PostgreSQL schema per app behind a restricted role, one shared set of
tables holding documents as JSON behind a query API, and a SQLite database per app. Services that hand a tenant raw
SQL give each tenant a database or an instance of its own. Services that share tables do not hand out raw SQL.

The rest of the design asks five things of it:

- App code runs in the App sandbox, which has no route to PostgreSQL (ADR 0402). So the database is calls to the
  server, never a connection or a driver in app code.
- A library that keeps a paired device's keys and sessions reads and writes them on every message. That takes byte
  values, several writes that commit together and low delay per call.
- A write made in a Step commits together with the Step's record (ADR 0405).
- A tool declared a read is held to reading while it runs (ADR 0409).
- A page keeps a read fresh with a Watch, so the server must know when an app's data changed (ADR 0410).

The question this ADR answers is what an app keeps its data in, and what keeps SQL an agent wrote away from every
other app's data and from the server's own tables, which sit in the same database.

## Decision

### 1. What an App database is

- An **App database** is real SQL in a PostgreSQL schema of its own, with a role of its own, in the server's own
  database. There is one per app.
- It is shared by everyone who uses the app. There is none per person. What belongs to whom is rows the app's code
  keeps apart: every call tells the code who is asking. The platform adds no row-level security.
- Its shape is made only by App migrations (§7), so the server always knows every table an app has.
- App code reaches it only through calls to the server (§4). A page reaches it only through the app's tools.
- The data opens only to the app's audience, through the app's pages and tools. There is no data browser (§12).
- An App account's secrets are never rows in it. The app's data holds only the key of an account (ADR 0408).
- Having one is not a piece of Reach and is never asked (ADR 0401).

### 2. Two layers keep a statement in

- **The list.** Every statement an app writes passes PostgreSQL's own parser and an allow-list before anything runs
  (§3). The parser is `libpg-query`, the one the guard for agents' database queries uses (ADR 0039).
- **The function.** The statement then runs as the app's role, inside a function that runs as its owner (a
  `SECURITY DEFINER` function owned by the app's role). Inside such a function PostgreSQL itself refuses a change of
  role and every transaction command.
- The app's role holds its own schema and nothing else of the server's by grant. It cannot log in.
- A call is one transaction on the apps' own connections (§6). The time limits are set outside the function, where
  the statement cannot lift them.
- The list refuses functions, so no body is hidden from the parser. It refuses changes to functions. The server
  needs no event trigger and no superuser for any of this.
- **Where the list is the only layer.** This is accepted, and said plainly:
  - PostgreSQL alone lets any role read other apps' table and column names, their sizes and write counts, the source
    of the server's functions and every role's name. Names in a database are not secret from a statement that gets
    past the list. Rows are.
  - A view, a column default, a check constraint, a rule or a trigger can hold a call that an ordinary statement then
    runs unseen. The check on App migrations is the only guard against that (§7).

Tried together on PostgreSQL 18.6, of 135 escape attempts 74 were refused by both layers, 59 by the list alone, 1 by
PostgreSQL alone and 1 by neither. The one is a table named like one of the server's, made in the app's own schema,
which reaches nothing. On the apps' own connections with `public` closed (§5, §6) the counts are 77, 56, 1 and 1.

### 3. The SQL an app may write

- **What the list is.** Every key of the parser's tree is on a list, or the statement is refused. Syntax the parser
  does not know is refused until it knows it.
- **The parser stays on version 17** in the first version, one behind the server. It is the same package and version
  the existing guard uses, and the two move together. A move up is a change of its own: the list is rewritten for
  the renamed tree, and the escape attempts and the ordinary statements are both run as its test.
- **Statements:** `select`, `insert`, `update`, `delete`, `MERGE` and `TRUNCATE`, with joins, aggregates, window
  functions and CTEs, recursive ones too, over the app's own tables and views only. `TRUNCATE` answers a count of 0.
- **Functions:** a list of built-ins that grows. It starts from the computing built-ins `guard.ts` keeps, plus the
  safe writing ones (`gen_random_uuid`, `now`, JSON and text functions). The list measured held 233 names, all of
  them PostgreSQL's own.
- **A name after a dot is held to that list too.** Where `x.name` and `(x).name` name no column, PostgreSQL calls the
  function of that name with `x`: `(30::float8).pg_sleep`, and `x.ts_stat` where `x` is a function in `from`. The parser
  reads a column there. So such a name is refused where the server has a function by it that one value is enough to
  call, but for the list's and a few that only compute and that people call columns by (`name`, `area`, `host`).
- **Column types:** text, integers, numeric, boolean, dates and timestamps, uuid, `jsonb`, `bytea`, arrays,
  `tsvector`, and the built-in range and multirange types.
- **JSON:** `JSON_TABLE`, `JSON_VALUE` and `IS JSON`. `JSON_QUERY` and `JSON_EXISTS` stay refused.
- **Full-text search** is in (`tsvector`, GIN indexes).
- **Enums**, in App migrations only. A type's name is taken when it is written with the app's schema or is one the
  server knows as the app's, never when it is a catalog type's name. A value added to one that was there
  cannot be used until the next Version, since a Version's migrations are one transaction. An app cannot drop an enum
  in the first version.
- **`COMMENT`** on a table, a view, a column, an index or a constraint of the app's own, up to 1,024 bytes.
- **`EXPLAIN`** is not something app code runs. It is the builder's SQL tool's alone, on a Test database (§8): a
  fixed set of options, never `ANALYZE`, `SERIALIZE` or `SETTINGS`, with a way back of its own, since PostgreSQL
  will not prepare it.
- **Refused:**
  - functions, procedures, triggers and `DO`
  - `SET`, `RESET` and transaction statements
  - `COPY`, `LISTEN`, `NOTIFY` and `LOCK`
  - advisory locks, large objects, temporary tables and extensions
  - the catalogs and `information_schema`, and any name outside the app's schema
  - `CURRENT_USER`, `TABLESAMPLE`, `CREATE TABLE AS`, materialized views, partitions, exclusion constraints and
    `CREATE INDEX CONCURRENTLY`
  - the types point, money, inet and citext
  - sequences, which identity columns cover
- Each addition to the list is made only after the escape attempts are run again with it. The nine additions named
  above (`MERGE`, `TRUNCATE`, ranges, the three JSON forms, enums, `COMMENT` and `EXPLAIN`) changed no verdict on the
  135, and of 83 attempts written for them one harmless one passed both layers.
- A refusal names what was refused. App code gets `sql_refused` with what, `sql_error`, `ambiguous_columns`,
  `store_full` or `read_only` (ADR 0403). A statement stopped at its time limit, or at its wait on a lock, answers
  `timed_out` (ADR 0413).
- **An error of PostgreSQL's reaches the app in its own words only where it speaks of the statement.** Its words may
  name the server's files, roles and databases, so the classes that pass are a list, and one PostgreSQL adds later does
  not pass by itself.

  | What PostgreSQL's code says | The app gets |
  | --- | --- |
  | The statement is wrong: classes 0A, 10, 21, 22, 23, 27, 2B, 42, 44 and 54, and 25001 and 55P04 | `sql_error`, with the words and the code |
  | 25006, a write where only reading goes | `read_only` in a read; in a call that may write it is the server that only reads: `unreachable` |
  | 55000 and 55006, about a view that takes no writes or a table a migration still uses | `sql_error`, with the words and the code |
  | 53100 and 53400, for the files and shared memory a statement sorts and gathers in | `sql_error`, with the code and words of ours that say to ask for less |
  | 57014, 55P03 and 25P04, a limit of time; 40P01 and 40001, two changes in each other's way | `timed_out` |
  | 42501, a right the server gave or took | `paused`, and the standing check runs at once |
  | Everything else: the connection (08, 28, 3D), the rest of 53, 55 and 57, 54 for the server's transaction ids, files (58, F0), PostgreSQL's own faults (XX), and what only the server's functions and transaction can meet (24, 25, 26, 2D, 2F, 34, 38, 39, 3B, 3F, 40, P0) | `unreachable`, which can be tried again; the server's log has the words |

  Where one code is used for both, PostgreSQL's source file, sent with every error, says which it is: the words may be
  in another language.

### 4. How code reaches it

- `ctx.sql.exec(query, ...params)` returns `{ rows, count }`, with `$1` placeholders. `ctx.sql.batch` takes a list of
  `[query, ...params]`, commits all of them or none, and returns one answer for each.
- **No transaction stays open between two calls.** Read-then-write safety comes from the write itself: a condition
  on the row, a unique constraint, `on conflict`.
- **The database gives no lock that outlives a call.** A single writer is a guarantee of whatever runs the code, as
  a Listener's lease is (ADR 0407), never of the database.
- **A read stays a read.** In a tool declared a read only `select` passes, inside a read-only transaction that the
  app's SQL cannot switch back.
- **Values** are written into the statement's text as literals, at the positions the parser gives, and the final
  text is checked again. This answered the same as the driver's own parameters in 19 of 19 cases, keeps a write's
  count of rows and leaves nothing on the session. A value costs about 25 ms per MB to check.
- **An answer** is handed over by the function as one JSON list of strings per row, with the column types apart.
  Five settings are pinned on the function (`bytea_output`, `TimeZone`, `DateStyle`, `IntervalStyle`,
  `extra_float_digits`) so the text is the same on every session.
- **What app code gets:** rows as objects, `bigint` and `numeric` as strings, bytes as `Uint8Array` and timestamps as
  ISO strings. A statement that returns two columns of one name is refused, with an error that says to name one.
- **A write made inside a Step** commits together with a receipt that names the Step and the write's position. A
  retried Step skips the writes already applied and gets the same answers back, and the later ones run. Each write
  happens exactly once, and a Step that failed halfway keeps its first writes. `batch` is how code gets all or
  nothing. The receipt is a row of the server's, which the app's SQL cannot write, and it holds the write's answer.
  It added 0.4 ms to a write and takes 190 bytes. The function that writes it, `agentes_apps_run.receipt`, is the
  login role's alone, and takes the mark of the try that holds the Step, which no app is told. The standing check looks
  at it with the others (ADR 0405).

### 5. How an app's database is made and kept right

- **The server's database user needs to create roles, and nothing more.** No superuser is needed, so a database
  someone else runs will do. It never inherits an app's role, so it reads no app's table directly.
- **The functions live in a schema of the server's that no app's role may look into.** An app's role owns its
  function and so could replace it. It is stopped because it cannot name it.
- **The hand-over is one transaction.** Handing a function to its app's role takes a grant on the functions'
  schema. The grant is given and taken back inside one transaction, so no other session sees the role with access
  (0 of 1,011 looks). The transaction takes one advisory lock first, so two hand-overs at once do not fail each
  other. The role is given only `CREATE` there, and nothing where the server's user is a superuser.
- **The function checks itself.** It refuses to run unless it is running as its app's role. The check is written
  with PostgreSQL's own operator named in full (`operator(pg_catalog.<>)`): written with a cast, an app's own
  operator got round it. It costs a third of a microsecond.
- **Two settings PostgreSQL leaves open are closed.** `standard_conforming_strings` is pinned on the function, so
  the server reads a text as the parser did. `USAGE` on schema `public` is taken from everyone, by the server
  itself, at start and after every rebuild. The self-hosting guide says never to do it by hand.
- **A standing check** runs at start, after every create or rebuild, and hourly. It reads the catalog, for
  every app:
  - each function's owner, its pinned settings, and its source against what the server would write
  - functions in the functions' schema that belong to no app
  - the grants of the functions' schema and of `public`
  - an app's role given a login or a membership
  - an app's schema opened to another role or owned by one
  - what an app's schema holds that no App migration makes: a function, a trigger, a rule, a policy, a type that is no
    enum, a table others were let into or that another schema's refers to, and a default, a check or a view that uses
    something outside the schema or calls a volatile function off the list. The list keeps an app from making these, so
    a restored dump somebody changed is how they come. It doesn't find changed rows, nor a change to the server's own
    tables, functions and records: whoever writes to a dump can write those too, and restoring it runs what they wrote
  - a setting on the apps' login role, also one made for a single database, or a membership
  - the right to make temporary tables given back
- **An app that fails the standing check has its database calls refused and is Paused by the platform** (ADR 0401). Its
  owner and the operator are told (ADR 0414). Its page opens with the notice, and its data cannot be read. When the
  check passes, the platform resumes it by itself.
- **When a function's name leaves the list,** the server checks every live app's applied App migrations again. An
  app that fails is stopped in the same way. Beside each app the server keeps a digest of the lists its migrations last
  passed. A start and the hourly check read again those of every app whose digest isn't the server's own, from the
  Version's stored source. Files that can't be read count as a failure.
- **The start repairs before it judges.** What the server writes itself (roles, owners, rights, functions) it writes
  again, and a function of the server's among the apps' that it never wrote, or no longer writes, is dropped. What it
  can't know the right form of, in an app's schema, leaves the app Paused, with all that was found in the log.
- **The server drops an app's schema as the app's role.** It cannot as itself.
- **Checked at start.** A server whose database user cannot create roles, or cannot close `public`, has no apps,
  with a message that says why. There is no weaker fallback.

### 6. The apps' pool and login role

- **A pool of their own.** App calls never use the server's own connections, so nothing a statement leaves behind
  meets the server's own queries.
- **A login role of their own**, which the server's user creates besides the apps' roles. It is given nothing but
  the right to call apps' functions. On the Docker install the server's user is a superuser, and this role is what
  keeps a statement that got out of the function from running as one. It can still call any app's function.
- **Its password is derived from the server's own key**, so every replica knows it and none stores it. At every start,
  in one transaction, the server sets that password and clears the role's settings, those for every database and those
  for each single one. PostgreSQL lets any role change its own password and settings, which is why they are put right at
  each start.
  - That transaction first takes the lock the hand-overs of §5 take. Without it, one of two servers starting together
    failed in 100 of 100 rounds.
  - The password is sent in PostgreSQL's stored form (SCRAM), with a salt derived from the same key. As text it would
    stand in PostgreSQL's log wherever statements are logged, and with a new salt at each start a pooler that was given
    the stored form would be refused.
  - The server's own user makes the role. One an admin made cannot be altered by it on a managed database.
- **A reset after every call**, before the connection serves another app. It is two messages: `ROLLBACK`, then
  `DISCARD ALL`. Nothing that 23 statements left on a session survived it.
- **A connection is retired after a set number of calls**, 500 as a starting value. That is the only thing that gives
  back the memory a connection grew by: over 2,000 databases one stays near 52 MB instead of 490, for 6% more time.
- **The pool's size is an Instance setting**, 10 connections per server process as a starting value (ADR 0413).
- **Apps are served in turn.** A free connection goes to the app that holds the fewest, then to the one served longest
  ago. The last 2 free ones go only to an app that holds none. Served by arrival, a quiet app waited 20 s beside ten
  busy ones. The cost: three busy apps get 8 connections and run about 20% slower.
- **Waiting for a connection ends after 6 s** with `timed_out`. The wait counts in the call's own time limit as well.
- **It needs a direct connection or a pooler in session mode.** In transaction mode a pooler let the next caller in
  before the reset arrived. An optional setting gives the apps' pool an address of its own. The server checks at start:
  three clients at once ask for the number of their backend, three rounds, and each must keep its own and share it with
  nobody. One client alone is fooled, because a quiet pooler gives it the same connection each time. Where the check
  fails apps are off, and the screens say so. No answer in 5 s turns them off too, with a message that the pooler's pool
  is too small.
- **What a statement that got out could still disturb:**
  - The server's notifications carry a keyed check, and one without it is dropped. Any role may `NOTIFY` any channel,
    and a listener heard a forged payload on the server's. **The outbox's wake is the exception** (`outbox_wake`, ADR
    0005): a trigger sends that one fixed payload and holds no key, so it is taken without a check. It carries nothing
    and only makes the server look at its queue.
  - The check ships in two versions of the server, because an old and a new one share the database during a deploy. The
    first signs, and the next drops what is not signed.
  - Holding one of the server's advisory locks is accepted. The reset after the call lets it go.

### 7. App migrations

- **Numbered files in the source**, `migrations/0001_name.sql`: numbered from 1, with no gaps, forward only.
- They are the only place tables, indexes and views are made, changed or dropped, and enums made or changed. A
  tool or a page never changes the shape.
- **One list for both.** A migration's check is never looser than a statement's.
- **They run in one transaction when a Version goes live.** If one fails nothing is applied and the previous Version
  stays live. The failure comes back naming the file, its line and the database's error.
- **The Version whose migration failed is kept, and is not live.** The next one is made on it. What was never applied
  may still be mended where it stands.
- **What can be told without running anything is told before the build**, and keeps nothing: a wrong name, a number left
  out or used twice, a statement that is not on the list, and an applied file that changed, moved or is gone.
- **A file already applied may not change.** What was applied is the `migrations` folder of the Version the server has on
  record as the one the tables are of, whose stored files never change. It is never read from the source a change was
  made on: a Version that never went live says nothing about the tables.
- **The migrations and the going live end together, though they are on two connections.** The migrations' transaction
  runs as the app's role on the apps' connection, and which Version is live is in a table that role can't reach. So the
  transaction also writes a mark, a comment on the app's schema that names the Version, which is kept with the tables or
  not at all. The list has no `COMMENT` on a schema, so no app writes one. Then the server puts the Version on record and
  makes it live, in one transaction of its own. A server that ends between the two leaves a mark that names another
  Version than the record does. Whoever comes next finishes it: a start, the hourly check, the app's next change, or an
  agent that reads the app. A server that ends before the mark is kept leaves nothing.
- **For the moment between the two the old Version runs on the new shape**, as it does after going back. After a server
  ended there, that lasts until someone finishes it.
- **One change of an app's tables at a time, across every process**, by an advisory lock the migrations' transaction
  takes. PostgreSQL lets it go with the transaction, so a server that ends leaves no app "updating". Whoever had to wait
  finds another mark than it knew and begins again from what is applied by then. A Version with nothing to apply goes
  live only while no change runs and the mark is the one it was held to, so one that was built without a file another
  Version has just applied is held back. All apps' migrations together wait in
  one line of the pool (§6), so they hold 4 of a process's connections at most.
- **While they run the app is "updating", and a call that arrives waits up to 5 s** (a starting value, ADR 0413) and then
  runs on the Version that is live by then. So nobody notices a short change. Past it the call is refused with
  `updating`, a code that can be tried again and that the App kit handles by itself (ADR 0410). Opening the page never
  waits. A call that was already running goes on: one statement of it may meet a changed table, or end as `timed_out`.
- A statement of a migration has a longer time limit than a call's: 60 s a statement, 10 s waiting on a lock and 10
  minutes for a Version's migrations in all, as starting values (ADR 0413).
- **Going back reverses nothing.** Making an older Version live again leaves the shape as it is. Old code, and
  Durable executions left on an old Version, run against the newer shape. A statement that no longer fits fails and
  ends in a Halted Step. The go-live warning names the executions left behind (ADR 0405).
- Agents are taught to change shape in two Versions: add first, remove later (the Building guide, ADR 0409).
- A newer App package imported as a new Version keeps the app's database. One imported as a separate copy starts
  empty. An App package holds no data (ADR 0403).

### 8. Test databases

- A Test run of a Version that is not live works on a **Test database**. It is built empty by running that Version's
  App migrations from the start, and it never touches live data.
- **It is a schema, a role and a function of its own**, made exactly as an app's are. So PostgreSQL itself keeps a
  test's statement off the live tables: of 18 ways tried to reach them, none reached a live row. Made as a second
  schema of the app's own role, the live table was read.
- An app keeps at most 3, the oldest dropped first. One is dropped when its Version goes live or after 7 days
  unused. Both are starting values (ADR 0413).
- The builder's SQL tool runs on a Test database only: its tables, columns and row counts, and any statement the
  list permits, never a change of shape. The builder gets no SQL on the live App database (ADR 0412).
- A Draft its owner uses for real is on its App database, like any app.

### 9. Watches

- The server keeps a revision per table. It knows which tables a write names and which tables a Watch's read
  touched.
- A write runs again only the Watches that read those tables, each at most once a second as a starting value, as
  the person who is watching.
- **What a write changed is more than what it names.** The rows a foreign key deletes, clears or follows, the tables
  under a view written through, the views over any of them and the sequences of their columns count too. PostgreSQL's
  own catalog is asked for them. It is counted by table and never by row, so a write may wake a Watch whose answer stays
  the same, and its page then hears nothing. An `insert`, `update`, `delete` or `merge` that changed no row wakes
  nobody. A `truncate`, or a write inside `with`, always counts: PostgreSQL doesn't say how many rows it changed.
- **Only what was kept counts.** The revision is written once the write's transaction has ended, in the server's own
  table, so every process sees it whichever ran the write, and an agent's call counts as a page's does. A write nobody
  knows the end of (the connection was lost at its commit) counts as kept. A Version that goes live, with or without App
  migrations, counts as a change of the whole app.
- **A Watch is compared with what its last run read,** from the revision the app had before that run began. One whose
  last run failed, or read no table, is run again after any change of the app's, and after any changing call of its
  own page: nobody can say what would change its answer.
- **The gap that is left.** The revision isn't in the write's own transaction, because an app's role may not write in
  the server's tables (§2). A server process that dies between the two loses that one wake-up, and a page then shows the
  old answer until the next write to those tables or until it is opened again. No data is lost.
- An answer has a limit on its size. A read over it fails with a clear error and is never cut short (ADR 0410).

### 10. Size and limits

- **An app's size** is the sum of its tables and indexes, its Test databases included. It is read again after a
  write when the last reading is over a minute old, and every hour. The server reads sizes by catalog id, since it
  cannot name an app's table without becoming its role.
- It counts in the workspace's stored bytes, beside files (ADR 0413).
- **Each app has a Guard on its size**: 5 GiB for an App database and 1 GiB for a Test database, as starting values.
  It is what stops a runaway app on a server with no Workspace limit set.
- **The Guard acts after the fact.** Past it `insert` and `update` are refused with `store_full`, while `select` and
  `delete` run. App migrations that insert, update, make an index or alter a table are refused too, and one that only
  drops or deletes runs. One statement can overshoot within its time limit.
- **The other Guards**, each a starting value that ADR 0413 holds:
  - a statement's time, 5 s in a call, and its wait on a lock, 2 s
  - one trip to the database, 5 s too, with a batch's 50 statements together. As 5 s for each statement one batch could
    hold a connection for 250 s, and a quiet app waited 245. PostgreSQL ends the session at that limit, and the pool
    opens another in its place. An App migration is apart.
  - statements running at once for one app, 4. The fifth waits in the app's own line and is not refused
  - a statement with its values, 1 MiB, and its parameters, 1,000. One value has no limit of its own.
  - a batch, 50 statements and 4 MiB
  - an answer to code, 10,000 rows and 4 MiB
  - tables and indexes per app, 200 and 400, and columns per table, 200
- **What PostgreSQL does not limit:** a backend's memory, temporary files and the shared lock table. The server's
  user cannot set a limit on temporary files without being a superuser.
- **Room for locks.** The compose file's PostgreSQL gets more lock room than the default, 256 a transaction as a
  starting value. The guide tells operators of their own database to raise it. The room is that setting times the
  connections. The server reports at start when the tables it holds pass half of it, which at 256 is 12,800 tables. A
  dump of 20,003 tables failed at PostgreSQL's default of 64 and passed from 96 up.

### 11. `org_id`

- An app's tables carry no `org_id` column. The app's row in the server's own tables carries it.
- The rule of ADR 0002 now reads "every tenant-owned table of the server's own schema". The test that enforces it
  already reads the `public` schema alone.
- A new test holds the other side: every app schema belongs to a registered app, and nothing an app owns lives
  outside its schema.

### 12. Who reads the data

- The app's audience, through its pages and tools, and nobody else.
- The Data tab of an app's manage page shows table names, row counts and bytes (ADR 0401).
- The operator sees counts and bytes, never names or rows (ADR 0414).
- **The one way around the pages** is a download of all the app's tables by its owner or by someone who holds
  `manage_apps`, in the audience or not (ADR 0401). It is a zip with one JSON-lines file per table, made as a
  background job, and an audit entry.
- A Durable execution's log keeps each change to the App database as a count per table (ADR 0405).

### 13. Deletion, backups and a restore

- Archiving keeps the data. Deleting an app is the permanent act (ADR 0401).
- **A deletion runs in stages**, each a transaction of its own: the app is marked deleted first, then the tables of each
  Test database and the live tables, all in batches, the roles, the records, and the Step receipts in batches. A failed
  stage is tried again. In one transaction, an app and its three Test databases ran out of lock room and another app's
  statement failed with it. A dropped table gives its disk back at once. The room the receipts took is used again, not
  given back to the disk.
- **A batch ends at 100 tables or at 2,000 locks**, whichever comes first, starting values. The locks are counted from
  the catalog before it, by what each thing was seen to take on PostgreSQL 18: a table 8, a foreign key 5 on the table that has it and 6 on the one it
  points at, an identity column 2 more, a view 4, and one for each index, default, `NOT NULL` and other constraint. So
  100 wide tables can take 40,603. A table that takes more than a batch by itself goes alone.
- **A backup and a deletion take turns.** The backup service holds one advisory lock while `pg_dump` runs, and each
  batch takes the same lock, as does the end of a Test database. So a deletion waits for a dump to end. Without it a
  dump that had listed a table an app then dropped failed, in up to 20 of 20 tries, and the next one came a day later. A
  backup the server does not take cannot be protected this way.
- "For good" means gone from the live database at once, and from backups when they age out (14 days by default for
  the daily dumps).
- A workspace's purge, and its reset (ADR 0201), drop each app's schema and role before its rows go (ADR 0414). A
  sweep removes any schema left without an app.
- **App schemas are in the database's ordinary dump.** The dump is taken by a user that can read everything. The
  server's role is not made one by inheriting apps' roles. On the Docker install that user is the backup service's,
  as it is. On a database someone else runs it is that operator's own backup, or a user given `pg_read_all_data`.
  The guide says to check that the service lets its admin grant it.
- **Roles do not travel in a dump.** At start the server rebuilds each app's role, its ownership and its function
  from its own records. The same rebuild repairs a restored database, and changes nothing on a healthy one.
- **No app is served until the rebuild at start has ended.** After a restore without owners every function is the
  server's, and before the rebuild a call through one would run as the server's role. The function's own check (§5)
  refuses such a call too.
- **The documented restore** restores without owners and without grants (`--no-owner --no-acl`), then starts the server,
  which makes the apps' login role and closes the functions' schema to everyone else before any app runs. On a managed
  database the server's user does not own the `vector` extension, so the guide leaves that one entry out of the restore
  and still stops at the first error: going on past errors would hide a real one.
- **Without the old `AGENTES_SECRET`** an App database is whole: nothing in it is sealed, and the login role gets the
  password the new secret gives.
- **Several servers may start on a restored database.** Each looks at an app again under the lock before it rebuilds it,
  so an app one of them already serves is never taken apart by the next.
- **After a rebuild the server looks for the files its records name.** A dump and a copy of the files may come from two
  moments. What a build left is built again from the Version's source. Where that is gone too, the app is Paused until
  the files are back (ADR 0414 §1), and an execution on an older Version is Halted (ADR 0405 §6).

### 14. Where there is no App database, and native mode

In the first version there are no Workspace apps in native mode, so there is no App database there (ADR 0401). A
login role does not exist on PGlite, which has one session whose user stays the superuser, and nothing stops a
statement there: no time limit fires and there is no cancel. PGlite is the engine of the unit tests only. The list
and the function held on it when measured. Time limits are tested on a real server, as today's timeout tests are
(`packages/db/test/timeouts.test.ts`, ADR 0003).

On PostgreSQL, apps are off, with a message that says why, wherever the server's user cannot create roles, cannot
close `public`, or reaches the database through a pooler that is not in session mode.

## Consequences

- An app gets real PostgreSQL: joins, aggregates, window functions, full-text search and App migrations in one
  transaction. Nothing of a query language is the platform's to invent.
- **SQL an agent wrote runs in the server's own database.** That is the cost of the design, accepted. PostgreSQL
  limits a statement's time and not its memory, there is no quota per schema, and each app adds to the catalog: about
  0.26 MB for ten empty tables, with nothing slowing as schemas are added.
- **What one statement that passes the list can take**, measured on PostgreSQL's defaults in a 3 GB container, with
  limits of 2 s a statement and 30 s a migration:

  | What | Taken |
  | --- | --- |
  | A backend's memory | 762 MB to 2,207 MB more, in 0.5 to 6.6 s |
  | Temporary files | 384 MB in 2 s, 9.8 GB in 20 s |
  | An insert cancelled at 2 s | 59 MB of table and 71 MB of log, counted in the app's size until a vacuum |
  | A migration's insert cancelled at 30 s | 788 MB of table and 991 MB of log |
  | The shared lock table | 2,500 tables in one migration ended in "out of shared memory" |
  | The server's own process | 374 MB more for a 100 MB answer, 716 MB to parse 200,000 `OR`s |
  | Past the memory (2 GB, no swap) | the backend killed and every session restarted, back 452 ms later |

  The Guards on a statement's length, on an answer and on tables per app bound what the lock table and the server's
  own process give up. Nothing bounds a backend's memory or its temporary files but the time limit.
- **A call costs more than the server's own statement:** 0.55 ms against 0.16 ms for a primary-key read. Through a
  pooler it is 0.15 ms more, and the reset adds 0.15 to 0.4 ms.
- **An answer as JSON lists of strings costs more than a cursor would:** 44 ms against 9.6 ms for 1,000 rows,
  584 ms against 198 ms for 16 MB of rows, and up to 149 MB of database memory for one 16 MB value. These are the
  figures of the form chosen (§4). The limit on an answer's size has to know it.
- **An app cannot use PostgreSQL 18 syntax the parser does not know.** It is refused, not run unchecked.
- **A change of shape that removes something takes two Versions**, because old code may still be running.
- **The server asks more of its database than it did.** A user that may create roles, a direct connection or a
  session-mode pooler for the apps' pool, and more lock room. Where the first two are missing apps are off and the
  rest of the server runs as before, so PostgreSQL stays the only required dependency.
- **The server's role cannot take a dump once one app exists.** A self-hosted server on its own database needs a
  backup user that can read everything.
- **Test databases multiply tables.** Three per app at 500 apps is 2,000 schemas and 20,000 tables: the empty database
  grows from 180 to 683 MB, a connection that served every one grew to between 200 and 490 MB, and `pg_dump` fails on
  PostgreSQL's default lock room.
- An enum's labels and a comment live in the catalog, outside what is counted as the app's size.
- The providers' own documents say the database user may create roles on RDS, Aurora, Cloud SQL, Azure Flexible
  Server, Supabase, Neon and DigitalOcean. Event triggers, which this design does not need, are allowed on only
  some of them.

What was measured, on PostgreSQL 18.6 in the image the compose file pins and, for the first round, on PGlite 0.5.8: the
two layers against 135 escape attempts and 83 more for the additions; making an app as a user that is no superuser (4.9
ms) and the hand-over in one transaction (3.6 ms, 6.5 ms on a managed database's kind of user); the function's own check
in every wrong-owner state and after a real restore; the standing check, which finds 20 of 20 planted changes in 5.7, 22
and 94 ms for 50, 500 and 5,000 apps; the reset; closing `public` on the product's schema of 416 migrations, where the
server's own statements, pgvector and an app's statements still ran; a restore without owners with 0 errors and the
rebuild of 50 apps in under a second; a Step's write with its receipt under every retry tried and 200 races; and a 5 GB
app of 500 tables dropped in 0.6 s with the disk back at once. A later round deleted 5,000 tables in batches of 100 in
2.9 s beside 20 other apps with none of their calls failing, ran the product's own 11,087 tests on the closed `public`
with none refused the schema, and tried the login role with two and eight servers starting together, the notifications'
check (2 to 3 µs each) and the pooler check against PgBouncer and PgDog. Another ran the pool with two, three and ten
busy apps. Times came from shared machines, so the counts and verdicts hold and the times are rough.

Not yet measured: any real managed service, and whether its admin may grant `pg_read_all_data`; the remedies on PGlite;
more than ten busy apps, or two server processes on one database; the rewrite of the list for the parser's next version;
and backups ageing out after a deletion. The sizes, the counts and the time limits of §10 are chosen values that no real workspace has tried.

## Alternatives turned down

- **Documents as JSON in shared tables behind a query API.** It runs no untrusted SQL and keeps every existing
  invariant. But the query language would be the platform's to invent and grow, a join would be several round trips
  from the App sandbox, and its indexes would be an engine to build. A page of 50 from 100,000 records took 0.4 to
  0.6 ms with an index someone declared and 46 to 99 ms without one.
- **A SQLite database per app.** It keeps untrusted SQL off the main database. But Bun's SQLite exposes no
  authorizer, no limits and no interrupt, a file does not span replicas, and a blob in PostgreSQL is rewritten whole
  on each save.
- **A role per app set inside a transaction, with no function.** The app's SQL left the role fifteen ways on both
  engines: `RESET ROLE`, `set_config`, a `DO` block, a function, `COMMIT` followed by anything.
- **Taking away the login role's right to connect to the server's other databases.** By name it does nothing, since the
  right comes from `PUBLIC`. An app's statement cannot use it, and taking it from everyone shuts out the operator's own
  roles.
- **2 statements at once for an app.** With two busy apps it halves their pace while connections stand idle.
- **A login role per app.** It holds on PostgreSQL and does not exist on PGlite, where the tests run.
- **Event triggers to guard the function.** They need a superuser and only some managed services allow them.
  Refusing changes to functions, and keeping the functions where no app's role can look, closes the same gap.
- **Row-level security added by the platform.** A policy that reads a setting is defeated, because the app's SQL
  sets it. What belongs to whom is rows the app's code keeps apart.
- **The server's own pool for app calls.** A statement left a 7-day time limit, a search path with a planted table,
  a read-only mode and an advisory lock on the pooled connection, and the server's next query met them.
- **Values as parameters of a statement prepared inside the function.** A write's count of rows comes back 0.
- **An answer as JSON objects.** It loses a `bigint`'s digits past 2^53, cannot tell bytes from text, and merges two
  columns of one name.
- **An answer through a cursor.** Its statement runs when the server reads it, as the reader. `INSERT … RETURNING`
  was refused, late values ran as the reader, and another app's rows came through.
- **The server's role inheriting every app's role, to take the dump.** It would also read every app's table.
- **A Test database as a second schema of the app's own role.** The live table was read from it.
- **Deleting an app in one transaction.** It ran out of lock room at about 14,000 locks.
- **The parser's PostgreSQL 18 build now.** No escape opens, but 11 of 52 ordinary statements are refused until the
  list is rewritten, and the build comes from its publisher's own branch, not from a release of the parser's authors.
- **A weaker App database where the server cannot create roles.** Apps are off there instead.

## Not in the first version

- Vector search in an App database.
- A Test database made from a copy of live data.
- SQL for the builder on the live App database.
- Dropping an enum.
- Moving an app's data between workspaces. The tables download is how a person takes data out.

## Not decided here

- **Continuous backups.** The self-hosting guide now has a second way to back up, which copies the data directory
  and the write-ahead log and takes no dump (ADR 0321). §13 was decided for the dump. What a restore, the rebuild and
  "who takes the backup" mean in that mode is open, and so is the lock room a dump needs there. Its backups age out
  after 7 days, not 14.
- **How an app comes back after a function's name left the list** (§5). Its applied App migration no longer passes, and
  an applied one may not change (§7). Which code a database call answers while either check fails is open too.
- **Two versions of the server on one database.** During a deploy an older and a newer server share the database
  (ADR 0005). The standing check compares each function with what the server would write, and each start rebuilds.
  What happens when the two versions would write different functions is open.
- **The operator's database health read** gives an app's id in place of a table's name (ADR 0414). Decided as it was
  built: a statement on an app's tables is shown by that id and its counts, with no text and no fingerprint, for its text
  holds the names the app's code gave (`packages/engine/src/operator-db-health.ts`).
- **An App migration that drops a table while a dump runs.** It can fail the dump as a deletion could (§13). Whether it
  waits for the dump to end, or the dump is taken again, is open.
- The way back `EXPLAIN` has in the builder's SQL tool, and whether `COMMENT` runs only in an App migration.
- The names of the settings: the apps' pool's own address is an environment variable named when it is built.
