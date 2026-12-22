# The App database's remedies, the second round

Throwaway measuring code and its outputs, beside the first two measurements in the folder above. Nothing here is product
code and nothing here decides anything. It answers seven questions that ADR 0404, 0413 and 0414 list as "not yet
measured": whether each decision stands as it is written, and which number the measurement gives.

Every group ran on both kinds of server user: the superuser the compose file makes ("super" in the file names, "Docker
install" below) and a user that may only create roles ("managed"). The two agree unless a line says otherwise.

## The answer

| | Decision | Stands as written? | The number it suggests | How sure |
| --- | --- | --- | --- | --- |
| 1 | Delete an app's tables 100 at a time | **No.** Locks follow columns, not tables: 100 tables can take 1,003 or 40,603 | A batch ends at 100 tables **or 2,000 locks counted from the catalog first**. Test databases go in batches too | Sure of the counts |
| 1 | A backup beside a deletion (no ADR speaks of it) | **Missing.** `pg_dump` failed in 12 of 20 and 20 of 20 tries | One lock that the dump holds and each batch takes: 0 of 40 failed | Sure that it fails and that the lock ends it; how often depends on the dump |
| 2 | 256 locks a transaction in the compose file | **Yes** | 256: 11 MB more than the default. The dump of 20,003 tables fails at 64 and passes from 96 up | Sure |
| 2 | The server reports past half the room | **Yes**, and it speaks early | Half the room, tables ÷ (`max_locks_per_transaction` × connections). At 256: 12,800 tables | Sure for a dump on its own |
| 3 | Retire a connection after 500 calls | **Yes** | 500: about 52 MB a connection in place of 490. 1,000 is also sound, at twice the memory | Sure of the memory, less so of the time |
| 4 | A keyed check on notifications | **Yes, with two rules to add** | 2 to 3 µs a notification sent and heard, 29 bytes | Sure |
| 5 | Find a transaction-mode pooler at start | **Yes, if the check uses three clients at once** | Three clients, three rounds: 10 to 25 ms | Sure for PgBouncer and PgDog |
| 6 | The product on the closed `public` | **Yes** | 11,087 tests: none was refused the schema | Sure |
| 6 | The documented restore, then a start | **Yes, with other flags than the guide's** | `--no-owner --no-acl`, and no `--exit-on-error` on a managed database | Sure |
| 7 | The login role set at every start | **No, in five details** | One advisory lock first; the stored form of the password; settings cleared per database | Sure |

### The two numbers for the limits question

- **Lock room: 256.** It carries a dump of 20,003 tables with an ordinary app being made or deleted beside it. What does
  not fit beside such a dump is one batch of 100 tables of 200 columns, which the lock count above cures.
- **Retiring a connection: 500 calls.** Ten connections then hold about 230 MB where they would hold 940.

## The sentences this changes

**ADR 0404**

| Where | Now | To |
| --- | --- | --- |
| §13, a deletion runs in stages | "then each Test database, the live tables in batches (100 tables as a starting value)" | "then the tables of each Test database and the live tables, all in batches. A batch ends at 100 tables or at 2,000 locks, whichever comes first. The locks are counted from the catalog before it: a table takes about 10, and one more for each default, each `NOT NULL` and each constraint" |
| §13, dumps | nothing | "The backup service holds one advisory lock while `pg_dump` runs, and each batch takes the same lock in its transaction. Without it a dump that lists its tables while an app is deleted fails. A backup the server does not take cannot be protected this way" |
| §13, the documented restore | "makes the apps' login role first, restores without owners, then starts the server" | add "The restore is `--no-owner --no-acl`. On a managed database it goes on past the one error that the server's user does not own the `vector` extension. The server's user makes the login role, not the database's admin" |
| §10, room for locks | "The server reports at start when the tables it holds pass half the room" | add "The room is `max_locks_per_transaction` times the connections" |
| §6, the password | "At every start the server sets that password, clears any setting on the role, and takes away its right to connect to the server's other databases where it may" | "At every start, in one transaction that first takes the lock app hand-overs take, the server sets that password in PostgreSQL's stored form, with a salt derived from the same key, and clears the role's settings, both for every database and for each database that has some" (the right to connect goes, see 7) |
| §6, notifications | "The server's notifications carry a keyed check, and one without it is dropped" | add "The outbox's wake is the exception: that one fixed payload is taken without a check. The check ships in two versions: the first signs, the next drops" |
| §6, a pooler | "The server checks at start" | "At start three clients at once ask for the number of their backend, three rounds. Each must keep its own, and no two may share one. No answer in 5 s also turns apps off, with a message that the pooler's pool is too small" |
| §5, the standing check | "a setting or a membership on the apps' login role" | "a setting on the apps' login role, also one for a single database, or a membership" |
| Not decided here, the outbox's wake | open | answered: left without a check (4 below) |
| Not yet measured | lists these seven | they go, apart from what "What was not measured" keeps |

**ADR 0413 §12**

- "Deleting an app: 100 tables a batch" becomes "100 tables or 2,000 locks a batch".
- "A connection of the pool is retired after 500 calls" and "Lock room 256" stay, and are now measured. The line after the
  table, "the last three rows, which wait on a measurement of their own", goes.

**ADR 0414**

- "each Test database is dropped, the live tables in batches" becomes "the tables of each Test database, then the live
  tables, in batches".
- "Not yet measured: the deletion in batches" goes.

**The self-hosting guide**: its restore command has `--exit-on-error` and keeps owners. With apps it would stop at the
first object of a role that is not there. That is read from the guide and was not run.

## Where the numbers come from

- **PostgreSQL 18.6** in the image the product's compose file pins (`pgvector/pgvector`, by digest in `up.sh`), with that
  file's settings: 100 connections, PostgreSQL's default 128 MB of shared buffers, archiving off. The lock room is the
  setting under test.
- **The product** at commit `bb88980b640b09b1f28151c65ac867d037ec339d` of its `main` (22 December 2026), 467 migrations.
- **PgBouncer 1.26.2** from PostgreSQL's package source, and **PgDog** by digest (`up.sh`); it names itself `198bec0`.
- **GitHub's machines**, 4 CPUs and 16 GB, a machine for each group. They are not all one model, so a time in one file is
  not held against a time in another. Counts and verdicts do not depend on that.
- **Two runs** of the workflow, on the fork this branch lives on: `51000504247` (all groups) and `51011243133` (`d1-delete` parts 4 and 6,
  `d4-notify`, `d7-login`, and the tests that had failed, each file alone). Where a group ran twice, `out/` holds the
  second.
- A time is a median with its smallest and largest, or a median with the 99th and 99.9th of a hundred. Each was taken at
  least 5 times, but for the starts of the product's server in 6, which are single times and say only that it starts.

Three faults of the probes themselves were found by reading the first run, which was green:

- The search for the password in the log skipped the very line it looked for. It said "no" where the answer is "yes".
- One arm of the notification timing always listened from a later place in PostgreSQL's row of listeners, which made the
  check look 1 ms slow. Each arm now runs with only its own two servers, and the arm without the check runs twice.
- The re-run of failed tests matched no file. Those empty lines were taken out of `suite-open.txt` and
  `suite-closed.txt`; `suite-again-*.txt` is the re-run done right.

Docker's download lines were taken out of the outputs too.

## 1. Deleting in batches (`out/d1-delete-*.txt`)

**Locks a batch holds at its end:**

| Tables of the batch | 25 | 50 | 100 | 200 | Locks a table |
| --- | --- | --- | --- | --- | --- |
| plain: three columns and a key | 253 | 503 | 1,003 | 2,003 | 10 |
| an app at its limits: two indexes, a foreign key, an identity | 454 | 904 | 1,798 | 3,593 | 18 |
| wide: 200 columns, each `NOT NULL` with a default | 10,153 | 20,303 | 40,603 | does not fit in 256 | 406 |

`DROP TABLE` locks every default and every constraint of a table, and since PostgreSQL 18 a `NOT NULL` is a constraint.
At the default room of 64, 50 wide tables ended in "out of shared memory". At 256, 100 of them pass alone (40,603 locks, more
than the 25,600 the setting promises, because PostgreSQL lends spare shared memory) and fail beside a dump.

**A batch that ends at a number of locks.** Counting them in the catalog first came close (500 counted for 503 held, 997
for 904). With "100 tables or 2,000 locks":

| | Batches | Locks held at most | The whole deletion | Alone at 64 | Beside a dump's 20,000 locks at 256 |
| --- | --- | --- | --- | --- | --- |
| 500 tables of an app at its limits | 5 | 1,798 | 0.56 s | ran | ran |
| 200 wide tables | 50 | 1,627 | 16 s | ran | ran |
| 200 wide tables, 100 a batch as decided | 2 | | | **failed** | **failed** |

At 1,000 locks the wide app takes 23 s, at 4,000 it takes 11 s. This probe counts the whole app again before every batch;
counting once would be quicker.

**Time, and what others see** (20 other apps, 4 callers at once; managed, and the Docker install within a tenth of it):

| | The whole deletion | One batch | Other apps' calls: median, 99th, longest | Their calls that failed |
| --- | --- | --- | --- | --- |
| no deletion | | | 1.5, 3.8, 15 ms | 0 |
| 500 tables, 100 a batch | 228 ms (226 to 243) | 42 ms | 1.8, 6.3, 16 ms | 0 |
| 5,000 tables, 25 a batch | 3.1 s | 11 ms | 1.8, 5.7, 41 ms | 0 |
| 5,000 tables, 100 a batch | 2.9 s (2.8 to 3.4) | 43 ms | 1.9, 5.8, 42 ms | 0 |
| 5,000 tables, 400 a batch | 2.5 s | 176 ms | 1.7, 5.1, 50 ms | 0 |
| 5,000 tables, one transaction | **failed**, 5 of 5 | | 1.7, 7.7, 46 ms | **13** (27 on the Docker install) |
| the largest app and its three Test databases, 800 tables | 710 ms | | 1.8, 5.0, 33 ms | 0 |

**A step that fails and is tried again.** Four ways: the connection ended after the drop and before the commit; a statement
of the app was still reading a table (the batch gave up after its 2 s); another session held every lock there was; two
workers deleted the same app at once. Each time only whole batches were gone (400 of 500 left), the second try ran to its
end, nothing of the app was left, and the other apps' rows were all there.

**A dump at the same time.** `pg_dump` lists the tables, then locks them. A table dropped in between ends it with "relation
does not exist", and the backup service then waits for its next scheduled dump. Dumps that ended well, of 20, on a
database whose dump takes 0.2 s and an app of 1,000 tables:

| The rule | The dump started first | The deletion started first |
| --- | --- | --- |
| as decided | 8 (8) | **0 (0)** |
| no batch starts while a session named `pg_dump` is connected | 14 (13) | 6 (8) |
| a dump that failed runs again at once, three times at most | 8 (8) | 0 (0) |
| **the dump holds one advisory lock, each batch takes it** | **20 (20)** | **20 (20)** |

In brackets, the Docker install. The window is the time between the dump's list and its locks, not the whole dump, so on a
database with much data and few tables it is a small part of the dump. With the lock, a deletion waits for the whole
dump. An App migration that drops a table, and a Test database that goes, open the same window.

## 2. Room for locks (`out/d2-locks-*.txt`)

500 apps with three Test databases each, 10 tables apiece: 2,000 databases, 20,003 tables, 687 MB.

| `max_locks_per_transaction` | Room it promises | One session alone really got | Dumps that passed, of 5 | Shared memory |
| --- | --- | --- | --- | --- |
| 64 (default) | 6,400 | 14,900 | **0** | 150 MB |
| 96 | 9,600 | 20,900 | 5 | 152 MB |
| 128 | 12,800 | 28,200 | 5 | 154 MB |
| 192 | 19,200 | 40,900 | 5 | 157 MB |
| **256** | 25,600 | 55,500 | 5 | 161 MB |
| 512 | 51,200 | 109,900 | 5 | 174 MB |
| 1,024 | 102,400 | 218,800 | 5 | 202 MB |

The dump held 20,161 locks and took 3.5 to 6 s, the same at every value. 96 passed with 700 locks to spare, which is luck
and no margin.

**Beside a dump's 20,010 locks at 256:** an App migration making 200 tables and 400 indexes passed (3,003 locks), so did
one making 200 tables of 200 columns (1,605), and a batch dropping 100 of the first (1,798). A batch dropping 100 of the
second failed.

**The rule for the report.** Tables outside the system's schemas, divided by `max_locks_per_transaction` × (connections +
prepared transactions). On these 20,003 tables it gave 313% at 64 (the dump fails), 156% at 128 and 78% at 256 (it
passes), 39% at 512 (nothing said). The dump really failed only somewhere past 208%, because PostgreSQL lends spare
memory. That memory is shared with everything else and is no promise, so half the promised room is a warning in good time
and not an alarm. Reading it took 10 to 14 ms. At 256 it speaks from 12,800 tables on: 320 apps of 10 tables with three
Test databases each.

## 3. Retiring a connection (`out/d3-retire-*.txt`)

**What a connection holds of its own**, one app's database after another, the reset after every call: 4 MB new, 14 MB after
100 databases, 53 MB after 500, 101 MB after 1,000, 197 MB after 2,000. Going through all of them again added nothing: it
grows by what it meets for the first time.

| Calls run, over | 100 | 500 | 1,000 | 2,500 | 10,000 |
| --- | --- | --- | --- | --- | --- |
| 1 database | 4.6 MB | 4.6 | 4.6 | 4.6 | 4.6 |
| 100 databases | 14 MB | 28 | 32 | 34 | 39 |
| 500 databases | 14 MB | 52 | 76 | 107 | 159 |
| 2,000 databases | 14 MB | 53 | 101 | 243 | 491 |

It is also the one thing that gives back what a large call left: one value of 16 MB leaves its connection at 51 MB.

**What closing one costs.** A new connection takes 47 ms (99th: 56), its first call 3.0 ms where the next takes 1.4. In
10,000 calls through a pool of 10 with 10 callers at once and nothing else to do, which is the worst case:

| Closed after | Over 2,000 databases: time added | 99th of a call | Memory of the ten at the end | Over 50 databases: time added | Memory of the ten |
| --- | --- | --- | --- | --- | --- |
| 100 | 52% | 63 ms | 71 MB | 82 to 100% | 61 to 70 MB |
| 250 | 16% | 26 ms | 113 MB | 34 to 40% | 75 to 87 MB |
| **500** | **6%** | **12 ms** | **230 MB** | **16 to 19%** | **85 to 98 MB** |
| 1,000 | 4% | 8.4 ms | 398 MB | 5 to 6% | 75 to 92 MB |
| 10,000 | 1% | 7.8 ms | 937 MB | 1 to 9% | 200 MB |
| never | | 7.5 ms | 937 MB | | 201 MB |

The first four number columns are the managed run. The Docker install's machine was too uneven for times over 2,000
databases (500 calls came out 7% *faster* than never closing, which is noise); its memory agrees, 228 MB. The price shows
in the slowest calls: one in a thousand waits about 90 ms at 500 and 11 ms with no closing, because the caller waits for
the new connection. Opening the new one before the old one closes would take that away. It was not tried.

## 4. The keyed check on notifications (`out/d4-notify-*.txt`)

The product's own pub/sub over a sender that adds 128 bits of an HMAC-SHA256 as the payload's last field.

| Payload | Signing | Checking | Refusing one with no check | Bytes added |
| --- | --- | --- | --- | --- |
| 184 bytes | 0.9 to 1.3 µs | 1.0 to 1.5 µs | 0.02 µs | 29 |
| 1,034 bytes | 1.5 to 2.4 µs | 1.8 to 3.0 µs | 0.03 µs | 29 |
| 7,834 bytes | 6.8 to 10 µs | 7.0 to 9.9 µs | 0.03 µs | 29 |

From sent to heard, 1.30 ms with it and 1.29 without. 10,000 at once were all heard after 147 ms with it and 94 without
(100 and 63 on the Docker install). So under a flood it adds 4 to 9 µs each, somewhat more than its two halves. The
29 bytes come out of the 7,900 the product lets a payload have.

**What is dropped:** every forged one. Sent by the login role, with no signature, a made-up one, another payload's or
another key's, and from a statement inside an app's function. A server without the check delivered all of them.

**What is not:** a right one heard by a connection signed in as the login role and sent again word for word. A statement
alone cannot hear one: `LISTEN` ran inside the function and gave it nothing, and other sessions' statements are not shown
to it. A time or a number inside what is signed would close it. That was not tried.

**The outbox's wake** is sent by a trigger that holds no key, so the check dropped 10 of 10. With that one fixed payload
let through, 10 of 10 arrived. An app sending the same payload 100,000 times in a statement woke the server once, since
PostgreSQL folds equal payloads in a transaction. The wake carries nothing and only makes the server look at its queue.

**Two versions during a deploy.** The old server reads the new one's signed payloads. The new one drops the old one's. So
one version has to sign without dropping before the next one drops.

## 5. A pooler, found at start (`out/d5-pooler-*.txt`)

Each check 40 times on a quiet pool and 40 with 8 other clients at work. "Wrong" is a check that took the pooler for the
other kind. Counts are of 80, managed and Docker install:

| In front | A caller met the last one's leftovers | One client asks its backend's number 5 times | One client leaves a setting | One listens, one notifies | **Three clients at once ask for their number** |
| --- | --- | --- | --- | --- | --- |
| nothing | 0 of 10 | right | right | right | **right** |
| PgBouncer, session | 0 of 10 | right | right | right | **right** |
| PgBouncer, transaction | 10 of 10 | wrong 40, 66 | wrong 41, 64 | right | **right** |
| the same, taking servers in turn | 9 and 10 of 10 | wrong 21, 43 | wrong 17, 34 | right | **right** |
| the same, `server_reset_query_always` | 0 of 10 | wrong 51, 61 | right | right | **right** |
| PgBouncer, statement | cannot run a call | wrong 45, 61 | wrong 41, 66 | right | **right** |
| PgDog, session | 0 of 10 | right | right | right | **right** |
| PgDog, transaction | 10 of 10 | wrong 44, 67 | wrong 41, 75 | right | **right** |
| PgDog, transaction, its relay of notifications on | 10 of 10 | wrong 43, 72 | wrong 41, 76 | **wrong 80, 80** | **right** |

(For the row with `server_reset_query_always`, "right" in the setting column means it said "not session".) A single client
is fooled because a quiet pooler gives it the same server connection each time. The three clients hold theirs at once: in
session mode each keeps its own number; in transaction mode two meet on one, or one's number changes. It took 10 to 25 ms.

- A session-mode pool of 2 gives no answer. The check gave up after 5 s, and the message should say that the pool is too
  small. The apps' pool needs ten anyway.
- PgBouncer names its mode at sign-in (`pgbouncer.pool_mode`), and PgDog does not. It is good for the message, not as the
  check.
- With `server_reset_query_always` no leftovers were met, and apps would still be off. That errs on the safe side.

## 6. The product on the closed `public` (`out/d6-product-*.txt`, `out/suite-*.txt`)

**The real server**, started from its own entry on both kinds of user: on a database closed before any migration (467
applied), on one that ran open, was closed while it ran and was started again, and after a restore. Each time a person
signed up or in, a workspace was made, a live socket heard a message, a search without the accent found it (`unaccent`
and `pg_trgm` live in `public`), a wiki page was found, and `ANALYZE`, `VACUUM` and `REINDEX` ran. The server's log had no
trouble. An app's call beside it ran.

**A restore with `--no-owner --no-acl`, then a start.** The Docker install restored with no error; the managed one with one,
"must be owner of extension vector", which does no harm. After it `public` was open again to everyone, every app's
function was the server's, and the login role could call none of them. An app's call was refused. The start's work closed
`public`, set the role and made every app again (28 to 36 ms for a few apps), and all ran.

**The product's tests that open a database**, 867 files, on a real server as a user that can only create roles, with
`public` open and closed:

| | Open, as today | Closed |
| --- | --- | --- |
| Tests that passed | 10,935 of 11,088 | 10,937 of 11,087 |
| Databases made | 9,252 | 9,252 |
| Refused the schema `public`, or a function in it | 0 | 0 |

About 150 fail in both, since these tests are written for PGlite: the driver hands some values over in another way, and
some tests ask for PGlite itself, a superuser or a database with no migrations in it. They were held against each other
in the two arms, not looked into one by one. Each of the 82 files with a failure ran again alone in both. Two tests failed twice in one arm and
never in the other: one with `public` closed, one with it open. The closed one said "permission denied to terminate
process": the tests' own helper drops a database `with (force)`, which a user that is no superuser is now and then
refused. The same refusal met 18 tests with `public` open and 16 with it closed. That file then passed 4 times of 4 in
each arm on another machine. No failure was found that comes from the closed schema. One file, the engine's
`machines.test.ts`, fails for the most part in both arms (84 and 87) and ran past its 15 minutes when alone. It tells
nothing here.

## 7. The login role at start (`out/d7-login-*.txt`)

**Servers starting together**, 100 rounds:

| Each start | Two servers: starts that failed | Eight servers |
| --- | --- | --- |
| statement after statement | 100 of 200 | 662 of 800 |
| in one transaction | 100 of 200 | 667 of 800 |
| **in one transaction that takes one advisory lock first** | **0 of 200**, 8 ms | **0 of 800**, 22 ms |

One of two fails every time, with "tuple concurrently updated". It must be the lock the hand-overs of apps take: with 50
apps made again and the role's part outside that lock, 20 steps failed, inside it none. No sign-in was refused meanwhile
(98 to 902 tries in each row).

**The password.** Sent as text it stands in PostgreSQL's log wherever statements are logged. Sent in PostgreSQL's stored form
(SCRAM) it does not. With a random salt that form changes at every start, and a pooler that was given the stored form is
then refused. With a salt derived from the same key it stays the same, and the pooler goes on. After a change of the
server's key, a server still on the old key keeps its open connections and cannot open new ones, so retiring them stops
its apps' calls until it too has the new key.

**Settings.** The role can set some on itself for every database, for one, and change its password. `alter role … reset all`
clears the first kind only. The rest needs `alter role … in database … reset all` for each database that has some, and the
standing check in its wider form did not see those.

**A role the server's user did not make** (made by the admin before a restore) cannot be altered on a managed database:
"permission denied to alter role". So the server's user makes it, or its maker gives that user the right to administer it.

**The right to connect to the server's other databases** comes from `PUBLIC`, not from the role:

- Taking it from the login role by name does nothing, on either kind.
- On a managed database the server's user can take it from nobody: "no privileges could be revoked".
- On the Docker install it can take it from everyone, which shuts out every other role that is no superuser and owns no
  part of it, and a database made later is open again.
- An app's statement cannot use the right: another database's table was refused, and so were `dblink` and `postgres_fdw`.

The clause protects from nothing seen here and can break a neighbour. Leaving it out is the simpler rule.

## What was not measured

- A real managed service. "Managed" is this image with a user that may only create roles.
- The backup service's script with the advisory lock in it. A session beside `pg_dump` held it here.
- A dump of a database with much data beside a deletion, and a base backup or its restore (ADR 0321).
- The product's own code for any of this: none exists yet. What ran is these probes' SQL, beside the real server.
- Opening a new connection before the old one closes; a replayed notification closed by a time or a number.
- Poolers other than PgBouncer and PgDog, and a pooler whose mode is changed while the server runs.
- The compose file started whole. Its image and its settings were used, the lock room set to each value.
- The load of the follow-up: 10,000 Durable executions started in a minute, 10,000 webhook calls kept for a paused app, a
  pool of 10 with 4 statements at once per app.

## How to run it

`./setup.sh` once (Bun, Docker; installs with scripts off), then one probe on one kind of server:

```sh
./run.sh d1-delete managed 1,3,5     # the parts that do not depend on each other; without the last word, all
SMALL=1 PG_LIMITS="--memory 1g --cpus 1.5" ./run.sh d7-login super    # small, to see that it works
PRODUCT_DIR=/path/to/a/checkout ./run.sh d6-product managed           # the product, installed
PRODUCT_DIR=/path/to/a/checkout ./suite.sh closed 0 10                # a tenth of its tests
```

`run.sh` fails unless the probe reached its end, and removes what it made, also after a failure. `CONTAINER_PREFIX` names it.
The workflow `research-app-database.yml` runs all of it on a push to this folder, a machine for each group. `[only
probes]`, `[only product]`, `[only suite]`, `[only again]` or `[no run]` in the commit's message narrow it.

| File | What it is |
| --- | --- |
| `up.sh`, `run.sh`, `setup.sh` | The servers and poolers, one probe from nothing, the packages |
| `lib.ts` | An app made as decided (`app`), the apps' pool with its reset and retiring (`AppsPool`), other apps' calls in the background (`traffic`), a restart with another lock room, memory of a connection, the SCRAM form |
| `poolers.ts` | PgBouncer and PgDog, their settings |
| `d1` to `d5`, `d7` | Points 1 to 5 and 7 |
| `d6-product.ts`, `suite.sh`, `suite-template.ts`, `suite-again.txt` | Point 6 |

**One more probe** is a file beside these that imports `lib.ts` and ends with `done()`, and its name in the workflow's `probes`
list. For load on the pool, start from `AppsPool` and `traffic()`.
