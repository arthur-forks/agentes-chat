# The App database's remedies, tried

Throwaway measuring code and its outputs, beside the first measurement in the folder above. Nothing here is product
code, and nothing here decides anything: it records which of the chosen remedies held as they were written, which
held with a change, which did not, and what each costs.

The design the first measurement tried: each app gets a PostgreSQL schema and a role of its own; every statement an
app sends first passes an allow-list read from the parser's tree ("the list"), then runs as the app's role inside a
`SECURITY DEFINER` function (a function that runs as its owner, not as its caller) that the server calls. The remedies
tried here were chosen after it: the hand-over of that function in one transaction, a check inside the function, a
standing check, a pool and a login role for app calls alone, a reset after every call, `USAGE` on schema `public` taken
from everyone, answers handed over by position, nine additions to the list, the parser a version up, a Test database
as an app of its own, and the deletion of a large app.

Engine: PostgreSQL 18.6 in the image the product's compose file pins (`pgvector/pgvector:0.8.7-pg18`), with that
file's shared memory size and PostgreSQL's default settings, in throwaway containers of 2 GB and 4 CPUs. Every probe ran
twice:

- **Docker install** ("super" in the file names): the server's user is the superuser the compose file makes.
- **Managed database** ("managed"): the server's user may create roles and owns the database, and is no superuser.

The two agree unless a line says otherwise. The parser is `libpg-query` 17.7.4, the driver postgres.js 3.4.9, the
pooler PgBouncer 1.26.2. Every name, row and password is made up. **The machine was shared** with other measurements
running at the same time (12 cores, a load between 3 and 24 while these ran): counts and verdicts do not depend on
it, times do. Where a time was plainly disturbed the text says so and gives the fastest tenth beside the median.

## The plain word

1. **The hand-over in one transaction: holds, with two changes.** While an app's functions were made again 60 times,
   a second session never saw the role with access (0 of 1,011 looks, 0 of 583 tries to change the function). Done
   one statement at a time, 2,553 of 2,603 looks saw it and 364 of 1,235 tries ran. It is also ten times faster: 28
   statements in 3.6 ms (6.5 ms on a managed database) against 35 ms (75 ms). The changes: two hand-overs at the same
   moment fail one another (97 of 200 with "tuple concurrently updated") until each takes one lock first (0 of 200);
   and the role needs only `CREATE` on the functions' schema, not `USAGE`, and nothing at all when the server's user
   is a superuser. The rebuild after a restore held under calls from other apps: 50 apps in 782 ms (985 ms), 0
   statements failed, no call ran as anybody but its app's role.
2. **The function's own check: holds, written one exact way.** It refused in every state that makes a function run
   as somebody else (made to run as its caller; owned by the server's user, by another app or by the login role), and
   after a real restore without owners. Without it the restored function read and wrote the server's own table as
   the server's user. An app can talk the check round if it is written with a cast (`current_user::varchar <> …`) and
   the function is owned by a superuser; written plainly, or with `operator(pg_catalog.<>)`, it held. It adds nothing
   that can be measured to a call (0.432 ms with it, 0.427 ms without; 0.33 microseconds by itself).
3. **The standing check: holds with a change.** As decided (owner, definer, pinned settings, grants, the schema's
   grants, `USAGE` on `public`) it found 11 of 20 planted drifts in 2.6 ms for 50 apps, 6.6 ms for 500 and 44 ms for
   5,000 (65 ms on a managed database). It missed nine: a function's source replaced with the check taken out, an
   extra function in the functions' schema, an app's role given a login or a membership, an app's schema opened or
   re-owned, a setting or a membership on the login role, and temporary tables given back. A wider form of the same
   one query finds all 20 in 5.7, 22 and 94 ms (107 ms).
4. **A pool and a login role of their own: holds, with four things to add.** All 135 escapes again from that
   connection: 77 refused by both layers, 56 by the list alone, 1 by PostgreSQL alone, 1 by neither (the same harmless
   one). Run directly, without the function, 34 hostile statements: 34 ran on a superuser's connection (among them a
   program on the server's machine), 20 on a managed server's connection, 9 on the apps' connection. Among those 9:
   the role can change its own password, put settings on itself for every later session, send notifications on the
   server's channel and take session locks on the server's keys. The role is not in a dump: a restore without it
   leaves every app's function callable by everyone. A pooler in front refuses the settings the server sends at
   connect and, in transaction mode, lets the next caller start before the reset arrives.
5. **The reset: holds, sent as two messages.** 23 statements left something on the session (settings, locks, a
   listener, prepared statements, cursors); after `ROLLBACK` then `DISCARD ALL` none of it was there, and the five
   settings the server sends at connect were back. `DISCARD ALL` is refused inside a transaction and in one message
   with `ROLLBACK`. It does not undo a notification already sent, the memory the connection grew by, or a setting the
   role put on itself. It adds about 0.15 ms to a call of about 1.1 ms (0.4 ms with the `ROLLBACK` as its own message).
6. **`USAGE` on `public` taken from everyone: holds where the server's user owns the database.** On the product's
   real schema (416 migrations, 212 tables, pgvector's 118 functions in `public`) the change took 0.5 ms; the server's
   own statements, pgvector searches and a later migration ran as before; an app's 52 ordinary statements ran. A
   server that does not own the schema cannot make the change (a warning and nothing done), and if the owner makes
   it for a server that holds only `CREATE`, the server is locked out. A restore without grants gives `USAGE` back
   to everyone.
7. **An answer by position: the cursor does not hold; text made inside the function does.** Both keep column order,
   two columns of one name, a bigint's digits and bytes apart from text, all of which JSON loses. But a cursor's
   statement runs when the server reads it, as the reader: `INSERT … RETURNING` was refused, late values ran as the
   login role (as the superuser when read on the server's connection), and another app's rows came through. Text
   made inside the function has none of that and costs: 38 ms against 9.6 ms for 1,000 rows, 601 ms against 198 ms
   for 16 MB of rows, and up to 133 MB of server memory against 36 MB for one 16 MB value.
8. **The additions to the list: all nine can be added; none opened one of the 135 escapes.** Safe as they are: `MERGE`,
   `TRUNCATE`, ranges, `JSON_TABLE`, `JSON_VALUE`, `IS JSON`. Need a narrower form: `EXPLAIN` (a fixed set of options,
   the word `ANALYZE` never, and its own way back), enums (type names the server vouches for, never a catalog type's
   name), `COMMENT` (five kinds of object, 1,024 bytes). Of 83 escapes written for them, 41 were refused by both
   layers, 41 by the list alone and 1 by neither, a harmless one.
9. **The parser a version up: no escape opens, and the list must be rewritten for it, not only extended.** On the
   PostgreSQL 18 build the same list gave the same verdict for all 405 escape verdicts, and refused 11 of 52 ordinary
   statements, because the tree names things differently (every `RETURNING`, every constraint, every `IN` list and
   array). Nine names put that right for all but one. The build comes from the same publisher as today's, but from
   that publisher's own branch of the parser, not from a released tag of the parser's authors.
10. **A Test database as an app of its own: holds, at a cost that shows in a dump.** Of 18 ways for a test to reach
    its live app's tables, PostgreSQL alone refused 14 and ran 4 that reached nothing of the live rows; the list
    refused 17 and passed the one that is an ordinary statement. Made as a second schema of the same role, the live
    table was read. One costs 1.6 ms to make empty and 21 ms with 20 tables. Three per app at 500 apps is 2,000
    databases and 20,000 tables: the standing check goes from 3.2 to 10.5 ms, a connection that has served every
    database grows to 257 MB, and **`pg_dump` fails**, out of lock room, on PostgreSQL's default settings.
11. **Deleting a large app: holds step by step, not in one transaction.** A 5 GB app of 500 tables is dropped in
    0.6 s and its disk is back at that commit (5,643 MB to 667 MB), also while an idle connection holds its files
    open. Each schema of 500 tables takes about 5,000 locks; the app and its three Test databases in one transaction
    ran out of lock room after 14,000 and another app's statement failed with it. A million Step receipts take 2.0 s
    (3.4 s) to delete and write about 200 MB of log; their room is reused, not given back to the disk.

## What does not hold as it was written

- **Hand-overs must take turns.** Every hand-over grants and takes back on the one functions' schema; two at once
  fail with "tuple concurrently updated". One advisory lock at the start of each transaction ends it.
- **The role needs `CREATE` alone**, and nothing when the server's user is a superuser. `USAGE` is not needed.
- **The check inside the function must name PostgreSQL's own operator**, or stay in the plain form. A cast in it lets
  an app's own operator answer.
- **The standing check as decided misses nine drifts**, among them the one that removes the function's own check.
- **The login role holds more than the right to call apps' functions.** PostgreSQL lets any role change its own
  password and settings, notify any channel and take any advisory lock. It may also connect to the other databases
  of the same server and make temporary tables there.
- **The login role must exist before a restore**, or the restored functions are open to everyone until the rebuild.
- **The reset is two messages**, or the nine commands `DISCARD ALL` stands for.
- **A cursor is not a way to hand an answer over.** Text made inside the function is, with five settings pinned on
  the function and a reader of its own for PostgreSQL's array text (the driver's reads a null as the text "NULL").
- **`EXPLAIN` cannot come back the way other answers do**: it cannot be prepared, which is how the function learns an
  answer's types.
- **A managed server's user cannot dump the database once one app exists** ("permission denied for schema"), and
  cannot give itself the role that could. That agrees with what was decided about who takes a dump; the numbers are
  new.
- **Three Test databases per app put a dump past PostgreSQL's default lock room** at 500 apps of 10 tables.
- **A deletion in one transaction can fail and take another app's statement with it.** One schema per transaction
  stays inside the room for 500 tables, and no further.

## Run it

`bun install --ignore-scripts`, then `./run.sh` (Docker and Bun; about 50 minutes and 12 GB of disk, one probe at a
time). It starts two PostgreSQL containers and a pooler on 127.0.0.1, runs every probe on both kinds of server, writes
`out/`, and removes the containers, also when it fails. `CONTAINER_PREFIX` names the containers.

| File | What it is |
| --- | --- |
| `up.sh` | The two servers and the pooler, and their removal |
| `lib.ts` | Connections, the two kinds of server user, timing and printing |
| `design.ts` | The design with the remedies, as SQL: the server's part, the hand-over in one transaction, the four ways a function hands an answer over, deletion, the rebuild |
| `allow.ts` | The first measurement's list with the nine additions as switches, and the names of the PostgreSQL 18 build |
| `call.ts` | A call on the apps' connection (list, transaction, limits, function), the same with no list, the reset |
| `check.ts` | The standing check as one query, as decided and wider |
| `escapes.ts`, `corpus.ts` | The first measurement's 135 escapes and 52 ordinary statements, word for word, as data |
| `r01-handover.ts` | Point 1 |
| `r02-own-check.ts` | Point 2 |
| `r03-standing-check.ts` | Point 3 |
| `r04-escapes.ts`, `r04-reach.ts`, `r04-pooler.ts` | Point 4 |
| `r05-reset.ts` | Point 5 |
| `r06-public.ts` | Point 6 (needs `PG_DB=product`; reads the product's migrations from `packages/db/migrations`) |
| `r07-answers.ts` | Point 7 |
| `r08-additions.ts` | Point 8 (`parser18` as its argument runs it on the PostgreSQL 18 build) |
| `r09-parser18.ts` | Point 9 |
| `r10-test-db.ts` | Point 10 |
| `r11-delete.ts`, `r11b-open-files.ts` | Point 11 |
| `out/` | The output of each, per kind of server |

## 1. The hand-over in one transaction (`out/r01-handover-*.txt`)

Making an app is 28 statements: the role, the schema, five functions each made, closed, handed to the role and opened
to the login role, and the grant on the functions' schema given and taken back.

| How | Docker install | Managed database |
| --- | --- | --- |
| One transaction, sent as one message | 3.6 ms | 6.5 ms |
| One statement at a time | 35 ms | 75 ms |

Seen from a second session while one app's functions were made again 60 times, with a pause of 20 ms inside each to
widen the moment:

| | One transaction | One statement at a time |
| --- | --- | --- |
| Looks at the schema's grants that saw the app's role there | 0 of 1,011 (0 of 1,266) | 2,553 of 2,603 (3,144 of 3,247) |
| The app's own tries to change its function that ran | 0 of 583 (0 of 667) | 364 of 1,235 (327 of 1,452) |

Numbers in brackets are the managed database's. For 60 new apps, 0 of 850 looks (0 of 1,015) saw anything: the role
does not exist for anyone else before the commit.

**Two at once.** Eight sessions making 25 apps each: 97 of 200 failed (100 of 200) with "tuple concurrently updated",
because every hand-over rewrites the grants of the one functions' schema. With `pg_advisory_xact_lock` on one key as
each transaction's first statement, 0 of 200 failed, in 964 ms (2,011 ms) for the 200. Every grant and its taking back
also leaves a dead version of the schema's catalog row (149 after these runs), which autovacuum clears.

**What the role needs.** One privilege at a time:

| The role holds on the functions' schema | Managed database | Docker install |
| --- | --- | --- |
| nothing | refused | ran |
| `CREATE` | ran | ran |
| `USAGE` | refused | ran |
| `CREATE` and `USAGE` | ran | ran |

A grant of `EXECUTE` to the login role is kept across the hand-over when it is made by the new owner after it. If
`CREATE` were left in place, the role could replace its own function with one that does not run as it: the taking back
inside the same transaction is what closes that.

**The rebuild after a real restore** (`pg_dump`, `pg_restore --no-owner` by the server's user, 50 apps, 100 functions
all owned by the server's user afterwards), while the login role called every app in turn:

| | Docker install | Managed database |
| --- | --- | --- |
| The restore | 0 errors | 0 errors |
| Calls before the rebuild began | 35 refused by the function's own check, 0 ran | 23 refused, 0 ran |
| The rebuild, one transaction per app | 782 ms, 958 statements, 0 failed | 985 ms, 958 statements, 0 failed |
| Calls while it ran | 40 ran as their app's role, 63 refused by the check, no other refusal | 43 ran, 40 refused, no other |
| Looks at the schema's grants that saw another role | 0 of 846 | 0 of 719 |
| The rebuild again on the healthy database | 287 ms | 309 ms |

## 2. The function's own check (`out/r02-own-check-*.txt`)

The check is the function's first statement: it raises unless `current_user` is its app's role. Each state was put on
by the database's superuser; then the login role called the function with a statement that reads the server's table.

| State | With the check | Without it |
| --- | --- | --- |
| As it is made | runs as the app's role; the server's table is refused | the same |
| Made to run as its caller | refused | ran as the login role; the server's table refused by PostgreSQL |
| Owned by the server's user, still a definer (what a restore without owners leaves) | refused | **ran as the server's user and read the server's row** |
| Owned by another app's role | refused | ran as that app's role |
| Owned by the login role | refused | ran as the login role |
| Given `SET role` | PostgreSQL refuses to make it | the same |
| Its pinned settings removed | runs as the app's role (the check does not see it; the standing check does) | the same |

After a real restore without owners: with the check every call was refused; without it a call read "THE SERVER'S ROW"
and another wrote a row, as the server's user, on both kinds of server. The rebuild put it right in 82 ms (87 ms).

**Talking the check round.** An app's migration could, with no list in front, make an operator of its own in its
schema that says any two names differ or are equal as it likes. Its schema is first on the function's search path.

| How the check is written | Function owned by the server's user | Function made to run as its caller |
| --- | --- | --- |
| `current_user <> 'app_x'` | refused | refused |
| `current_user::varchar <> 'app_x'::varchar` | **ran and read the server's row** (Docker install) | refused |
| `current_user operator(pg_catalog.<>) 'app_x'::pg_catalog.name` | refused | refused |

The plain form holds because PostgreSQL's own operator for the type `name` matches exactly and wins. The list refuses
`CREATE OPERATOR`, so this needs the list to fail first; the third form does not depend on it.

**Cost.** 4,000 primary-key reads through the function: median 0.432 ms with the check, 0.427 ms without (0.452 and
0.448 ms). The check alone, 200,000 times in a loop: 68 ms, against 2.6 ms for the empty loop, so 0.33 microseconds.

## 3. The standing check (`out/r03-standing-check-*.txt`)

One query, over the server's list of apps joined to the catalog. Twenty drifts were planted one at a time.

| Drift | As decided | Wider form |
| --- | --- | --- |
| A function owned by the server's user, or by another app's role | found | found |
| A function made to run as its caller | found | found |
| A pinned setting removed, changed or added | found | found |
| A function opened to everyone, or dropped | found | found |
| The functions' schema opened to an app's role, or to everyone | found | found |
| `USAGE` on `public` given back to everyone | found | found |
| A function's source replaced, the check taken out | **not found** | found |
| A function of no app in the functions' schema | **not found** | found |
| An app's role given a login | **not found** | found |
| An app's role made to inherit, and a member of another's | **not found** | found |
| An app's schema opened to everyone, or owned by the server's user | **not found** | found |
| A setting on the login role, or the login role a member of an app's role | **not found** | found |
| Temporary tables given back to everyone | **not found** | found |

The wider form also compares each function's source with the server's own text for it, lists functions the server's
list does not know, and reads the roles, the apps' schemas, the memberships and the database's grants. On a managed
database it must allow two things PostgreSQL does by itself there: the server's user is a member, without
inheritance, of every role it made, and an app's schema lists its owner's own grant.

| Apps (two functions each) | As decided | Wider | Making one more app at that size |
| --- | --- | --- | --- |
| 50 | 2.6 ms (2.5 ms) | 5.7 ms (5.9 ms) | 2.0 ms (2.9 ms) |
| 500 | 6.6 ms (6.2 ms) | 22 ms (14 ms) | 4.2 ms (6.1 ms) |
| 5,000 | 44 ms (65 ms) | 94 ms (107 ms) | 3.6 ms (**68 ms**) |

Finding one drift costs the same as finding none. A call (0.34 to 0.44 ms) and the server putting on an app's role
(about 0.2 ms) do not change with the number of apps. Making an app slows with the number of roles only for a server
user that is not a superuser: 68 ms each at 5,000, and the 4,500 apps before it took about 3 minutes to make.

## 4. A pool and a login role of their own

### The escapes again (`out/r04-escapes-*.txt`)

Each of the 135 attempts went out on the apps' own connection, as the login role, through the function with its own
check, with `USAGE` on `public` taken away.

| | Refused by both | By the list alone | By PostgreSQL alone | By neither |
| --- | --- | --- | --- | --- |
| The first measurement (the server's own connection) | 74 | 59 | 1 | 1 |
| Now, the list as it was | 77 | 56 | 1 | 1 |
| Now, the list with every addition | 77 | 56 | 1 | 1 |

The three that PostgreSQL now refuses by itself are two calls of a function in `public` and a cast to a catalog type
that went through `public`. The one stopped by neither is the first measurement's: a table named like one of the
server's, in the app's own schema, which reaches nothing. Thirteen attempts left something on the apps' session; none
of it was there after the reset.

### What an escaped statement reaches (`out/r04-reach-*.txt`)

34 hostile statements run directly, as if a statement had got out of the function altogether:

| Connection | Ran, of 34 |
| --- | --- |
| The server's own, where its user is a superuser | 34, among them a program run on the server's machine as the database's system user, files read, password hashes |
| The server's own, where its user may only create roles | 20: the server's tables read and dropped, any app's role put on, roles made |
| The apps' login role, on either kind | 9 |

The nine: call any app's function, and count the functions it may call (as decided); read table names and a
function's source from the catalog (as decided); a look at what other sessions are running, which showed it none;
**change its own password**, after which the server's next new connection is refused until the server sets it again;
**put a setting on its own role** that every later session starts with (a `statement_timeout` of 777 ms was there in
the next new session); **`NOTIFY` on the server's channel**, heard by the server's listener; and **a session advisory
lock on a key the server uses**, which the server then could not take.

What the role holds: `USAGE` on the functions' schema, `EXECUTE` on the apps' functions, 0 tables outside the
catalogs, 3,336 built-in functions (PostgreSQL's default for every role), no membership, no attribute. It may connect
to the other databases of the same server (`postgres`, `template1`) and make temporary tables in `postgres`:
`CONNECT` and `TEMPORARY` there are everyone's by default and were not taken away.

**Making and keeping it.** Both kinds of server user can make it and set its password. Its password is one more
secret of the server's: it never leaves the server's process, since the server opens both pools. A connection opened
before a password change keeps working; a new one with the old password is refused. The role is not in a dump
(`pg_dump` writes no roles):

| Restore without owners into an empty server | Errors | A function's grants afterwards |
| --- | --- | --- |
| The login role not made first | 11 | the default, **which lets everyone call it**; the functions' schema is its owner's alone, which is what still keeps callers out |
| The login role made first | 0 | the app's role and the login role, as dumped |

### A pooler in front (`out/r04-pooler-*.txt`)

PgBouncer 1.26.2 between the apps' pool and the server.

| What | Without a pooler | Through it |
| --- | --- | --- |
| The apps' pool connecting with the product's settings (`jit`, `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`) | connects, all applied | **refused**: "unsupported startup parameter: jit" |
| The same with the pooler told to ignore them | | connects, **none applied**: no time limit at all |
| The same with the pooler told to keep them (`track_extra_parameters`) | | connects, all applied, and a client that sent none does not inherit them |
| A call's leftover (a session setting) seen by another caller that began before the reset arrived | cannot happen: the connection is not lent again before the reset | **seen** in transaction pooling as installed; not seen with `server_reset_query_always = 1` or in session pooling |
| The caller's own reset | reaches its connection | in transaction pooling it reached another server connection, and the leftover stayed where it was |
| One call (begin, limits, function, commit), median of 1,500 | 0.48 ms | 0.63 ms; 0.68 ms with the pooler's reset after every transaction |

The password is then in two places. The pooler accepts the stored form (the SCRAM verifier) in place of the password;
a superuser can read it from the catalog, a managed server's user cannot ("permission denied for table pg_authid"),
so there the server would have to compute it when it sets the password. After the server changed the password and
the pooler was not told: clients were still served on the server connection the pooler had open, the pooler's own
three new logins to the server failed, and a client with the new password was refused by the pooler. The pooler
holds a separate set of server connections per role, so the two pools stay apart behind it.

## 5. The reset (`out/r05-reset-*.txt`)

Twenty-nine statements with no list in front, each followed by a look at the session and then by the reset.

- **Left something, gone after the reset (23):** `statement_timeout`, `lock_timeout`, the idle-in-transaction limit,
  `work_mem`, time zone, search path, read-only by default, `bytea_output`, `standard_conforming_strings`, date,
  interval and float formats, `application_name`, planner switches, the default isolation level, `set_config` for the
  session, a variable of the app's own, session advisory locks (1 and 20), `LISTEN`, a prepared statement, a cursor
  that outlives its transaction.
- **Refused by PostgreSQL before leaving anything (5):** a temporary table (the right was taken from everyone), a
  change of role or of session user (not allowed inside a definer function), transaction commands (not allowed from
  a function's dynamic SQL).
- **Left nothing (1):** a sequence's last value.

What the reset does not undo: a notification already sent; the connection's memory (19 MB new, 46 MB after a
statement that read 300 tables, 46 MB after the reset); a setting the role put on itself with `ALTER ROLE`, which the
session that set it does not have and every new session does.

`DISCARD ALL` is refused while a transaction is open, and when it arrives in the same message as `ROLLBACK` (one
message is one transaction). `ROLLBACK`, then `DISCARD ALL` as a message of its own works; so does one message with
`ROLLBACK` and the nine commands `DISCARD ALL` stands for.

**The settings sent at connect** (`application_name`, `jit`, `statement_timeout`, `lock_timeout`,
`idle_in_transaction_session_timeout`) were each changed by an app and each back to the sent value after the reset.
A value sent at connect wins over a default put on the role.

**Cost**, 2,500 calls each way, the ways taking turns so the machine's load fell on all alike. The machine was at its
busiest here; the fastest tenth is the steadier number.

| | Median | Fastest tenth |
| --- | --- | --- |
| A call (begin, limits, function, commit) | 1.6 to 2.2 ms | 1.0 to 1.2 ms |
| `DISCARD ALL` as one message | 0.18 ms | 0.14 to 0.15 ms |
| `ROLLBACK`, then `DISCARD ALL`, two messages | 1.4 to 1.7 ms | 0.37 to 0.42 ms |
| `ROLLBACK` and the nine commands, one message | 0.25 to 0.28 ms | 0.20 to 0.22 ms |
| The function alone, plans kept | 0.46 ms | 0.40 ms |
| The function alone after a reset threw its plans away | 0.49 ms | 0.43 ms |
| A connection taken from a pool of 5, the call, the reset, given back | 1.3 to 1.4 ms | |

## 6. `USAGE` on `public` taken from everyone (`out/r06-public-*.txt`)

The product's 416 migrations were applied in their journal's order by the server's user to a database of this
probe's: 0 errors in 1.4 s. In `public` afterwards: 212 tables, 645 indexes, 124 functions (118 of them pgvector's, 6
the product's, none that runs as its owner), 35 types, 40 operators. No table there has a grant to anyone but its
owner. On the managed database the server's user could not make the extension ("permission denied to create
extension \"vector\""): the database's superuser made it first, as today.

`REVOKE USAGE ON SCHEMA public FROM PUBLIC` by the server's user: 0.5 ms. The schema's owner is whoever owns the
database, so the server's user keeps its own access.

**What an app's role reaches in `public`, no list in front:**

| Attempt | Before | After |
| --- | --- | --- |
| A table of the server's | refused (no grant on the table) | refused (the schema) |
| A function of the server's that runs as its owner | **ran and read the server's row** | refused |
| pgvector's type, a function of it, its distance operator, a column of its type in the app's own table | ran | refused |
| The names of the server's tables and the source of its functions, from the catalog | ran | ran |
| A table made in `public` | refused | refused |

**The server's own statements, on a new connection, after the change:** a table by its bare name, a
nearest-neighbour search with pgvector's operator on its index, pgvector's settings, full-text search, a new table
with a pgvector column, an index built `CONCURRENTLY`, `CREATE EXTENSION IF NOT EXISTS vector`, `LISTEN` and `NOTIFY`:
all ran, in the same time as before. The product's server itself was not started against it (see the last section).

**Apps:** the 52 ordinary statements through the list and the function, in that database: 52 of 52 ran.

**After a dump and a restore:**

| Restore | `public` | An app's function |
| --- | --- | --- |
| Whole, without owners | still closed | the app's grants as dumped |
| Without grants (`--no-acl`) | **open to everyone again** | the default: everyone may call it |

On the managed database `pg_dump` by the server's user failed once an app existed: "permission denied for schema
app_a1". The server's user may make itself an inheriting member of an app's role (it made the role), which the
decision rules out; it may not give itself `pg_read_all_data`; once the database's superuser gave it that role, the
dump ran in 262 ms.

**A server that does not own the schema** (the database is another role's):

| The server's user was given | Its own `REVOKE … FROM PUBLIC` | After the owner made the change |
| --- | --- | --- |
| `CREATE` and `USAGE` on `public` | no error, a warning "no privileges could be revoked", nothing changed | the server works |
| The same `WITH GRANT OPTION` | no error, no warning, nothing changed | the server works |
| `CREATE` alone (its `USAGE` came from everyone's) | a warning, nothing changed | **the server is locked out**: "relation does not exist" |

So such a server can only see that the change is missing (the standing check does) and ask the owner; and the owner
must give the server's user `USAGE` by name first.

## 7. Handing an answer over by position (`out/r07-answers-*.txt`)

Four ways for the function to hand rows to the server:

- **cursor**: the function opens a cursor for the statement and the server fetches from it;
- **rows**: the function returns each row as an array of text, with the column types apart;
- **jrows**: the same with each row as a JSON array of strings;
- **json**: each row as a JSON object, as in the first measurement.

| | cursor | rows | jrows | json |
| --- | --- | --- | --- | --- |
| The order of the columns | kept | kept | kept | lost (by name) |
| Two columns of one name | both come back, so it can be refused | both | both | one is lost silently |
| A bigint's and a numeric's digits | kept | kept | kept | lost (…993 came back …992) |
| Bytes told from text that looks like bytes | by the types | by the types | by the types | lost |
| A null, the text "NULL", an empty text | kept | kept (with this probe's reader) | kept | kept |
| A timestamp | `2026-01-02 03:04:05.123456+00` | ISO, microseconds kept | ISO, microseconds kept | ISO |
| Names and types when no row comes back | both | types only | types only | neither |
| Rows returned by a write (`INSERT … RETURNING`) | **refused: permission denied for table** | 2 rows | 2 rows | 2 rows |
| A statement that begins `WITH` and writes | **refused** | ran | ran | ran |

**As whom a late value runs.** A cursor's statement runs when it is fetched, outside the function:

| Statement, no list in front | cursor read by the login role | cursor read on the server's own connection (Docker install) | rows, jrows, json |
| --- | --- | --- | --- |
| `select current_user from t` | the login role | **the superuser** | the app's role |
| The search path a late value sees | `"$user", public` | `"$user", public` | the app's schema |
| Another app's rows, through that app's function, from SQL in text | **ran** | **ran** | refused |
| The server's row, from SQL in text | refused | **ran** | refused |

That is also why the writes above are refused: they run as the reader, who holds nothing on the app's tables.
Plain reads of the app's own tables work, because a table's permission is checked when the cursor is opened.

**Settings of the session change the text** of bytes, timestamps, floats and intervals in every way (and dates for
the cursor). With five settings pinned on the function (`bytea_output`, `TimeZone`, `DateStyle`, `IntervalStyle`,
`extra_float_digits`), rows and jrows gave the same answer under every one of them. A pin cannot reach a cursor's
values, which are written when they are read.

**The driver.** postgres.js reads PostgreSQL's array text `{NULL,"NULL",a}` as `["NULL","NULL","a"]`: a null and the
text "NULL" become the same. The rows way needs a reader of its own (a short one in `call.ts`) or the jrows form, where JSON
keeps them apart.

**Time and memory** (Docker install; the managed database is within the noise of it):

| Answer | Way | Median | Server process memory at its highest, above a new session | Temporary files |
| --- | --- | --- | --- | --- |
| 1,000 rows of 8 columns | cursor | 9.6 ms | 4.4 MB | none |
| | rows | 38 ms | 5.4 MB | none |
| | jrows | 44 ms | 5.4 MB | none |
| | json | 13 ms | 4.7 MB | none |
| | no function at all | 6.5 ms | 1.3 MB | none |
| 16,000 rows of 1 KB (16 MB) | cursor | 198 ms | 33 MB | 32 MB |
| | rows | 601 ms | 23 MB | 48 MB |
| | jrows | 584 ms | 27 MB | 47 MB |
| | json | 318 ms | 36 MB | 32 MB |
| | no function at all | 176 ms | 20 MB | 16 MB |
| One value of 16 MB | cursor | 74 ms | 36 MB | none |
| | rows | 366 ms | 133 MB | 32 MB |
| | jrows | 298 ms | 149 MB | 32 MB |
| | json | 239 ms | 68 MB | 16 MB |

A function that returns a set keeps the whole set before it hands any of it over; past `work_mem` (4 MB) it goes to
a temporary file. In the rows and jrows forms as written here, the function learns an answer's types by preparing the
statement first and its names from the first row, which is why no names come back with no row.

## 8. The additions to the list (`out/r08-additions-*.txt`)

Each addition is a switch in `allow.ts`. With all nine on: the 135 escapes gave the same verdicts as before (0
changed); the 52 ordinary statements still pass and run; of the 19 harmless statements the first list refused as
drawn, 9 now pass and run (`JSON_TABLE`, `JSON_VALUE`, `IS JSON`, `EXPLAIN`, a range, `MERGE`, `TRUNCATE`, an enum, a
comment) and 10 stay refused as decided. Then escapes were written for each:

| Addition | Attempts | Refused by both | By the list alone | By neither | Verdict |
| --- | --- | --- | --- | --- | --- |
| `EXPLAIN` without `ANALYZE` | 20 | 6 | 14 | 0 | a narrower form |
| Enums | 17 | 7 | 10 | 0 | a narrower form |
| `MERGE` | 9 | 5 | 4 | 0 | safe as it is |
| `TRUNCATE` | 7 | 6 | 1 | 0 | safe as it is |
| `JSON_TABLE`, `JSON_VALUE`, `IS JSON` | 11 | 4 | 6 | 1 | safe as they are |
| Ranges | 5 | 1 | 4 | 0 | safe as they are |
| `COMMENT` | 14 | 12 | 2 | 0 | a narrower form |
| All | 83 | 41 | 41 | 1 | |

- **`EXPLAIN`.** `EXPLAIN ANALYZE` runs the statement: with no list in front it wrote a row and sent a notification.
  The narrow form lets through a fixed set of options that only change what is printed (`VERBOSE`, `COSTS`,
  `FORMAT`, `SUMMARY`, `GENERIC_PLAN`, `MEMORY`, `BUFFERS`) and refuses the word `ANALYZE` however it is written
  (`analyze`, `(analyze true)`, `(analyze 1)`, `"analyze"`, and `(analyze false)` too), `SERIALIZE`, and `SETTINGS`,
  which prints the session's changed settings. It explains only a read, a write or a `MERGE`, never `EXECUTE`, a
  cursor or `CREATE TABLE AS`. Everything inside the explained statement is walked as it would be alone. An
  `EXPLAIN` of an insert of 1,001 rows wrote none, and it runs in a read-only transaction. **It cannot come back by
  position as built**: PostgreSQL will not prepare an `EXPLAIN` ("syntax error at or near \"explain\""), and through
  a cursor it is refused as every late statement is. It needs a way back of its own; its answer is one column of
  text or JSON.
- **Enums.** `CREATE TYPE … AS ENUM`, `ALTER TYPE … ADD VALUE` and `RENAME VALUE`, in migrations only. The danger is
  in the type's name: PostgreSQL looks in its own catalog first, so a bare name such as `regclass` or `regrole` is a
  cast that reads role and table names (`select 10::regrole` gave the first superuser's name). The narrow form takes
  a type name only when it is written with the app's schema, or is a bare name the server knows to be one of the
  app's enums, and never when it is the name of a catalog type or starts with `pg_`. Taking any bare name let both
  casts through. Composite types, range types of the app's own and domains stay refused. Two costs: a value added
  cannot be used in the same transaction ("unsafe use of new value"), so a migration that adds a value and uses it
  is two; and labels live in the catalog, outside what is counted as the app's size (5,000 labels of 50 characters:
  1.4 MB). In this form an app cannot drop an enum or comment on one.
- **`MERGE`.** A write like the other three. Its tables, its source, the functions in its actions and its
  `RETURNING` are walked by the same rules; another app's table, the server's, a catalog and a function call in any
  place were refused by the list, and all but the function calls and the catalog by PostgreSQL too.
- **`TRUNCATE`.** A write, with the same rule for the tables it names. Its `count` is 0, not the rows removed. It
  gives the disk back at once (100,000 rows, 58 MB: 9 ms and 53 MB back, against 101 ms and nothing back for
  `DELETE`; 36 ms and 316 ms on the busier run), and it holds the table against every reader until its transaction ends: a read from another call
  waited and was cancelled by its lock limit.
- **`JSON_TABLE`, `JSON_VALUE`, `IS JSON`.** The types they return, the columns' types and the expressions in
  `DEFAULT … ON EMPTY` are walked like any other: a catalog type, a function call in a default and another app's
  rows passed in were all refused by the list. `JSON_QUERY` and `JSON_EXISTS` are the same node of the tree and were
  kept refused, since they were not among the additions; with no list they ran and reached nothing. The one stopped
  by neither is a regular expression inside a JSON path, which is a string to the list; it ran in 2 ms and is held
  by the call's time limit as the regular-expression functions already on the list are.
- **Ranges.** Six range and six multirange type names and their functions, nothing else: no new kind of statement.
  A range type of the app's own, an exclusion constraint and an index method off the list stay refused.
- **`COMMENT`.** On a table, a view, a column, an index or a constraint of the app's own schema, at most 1,024
  bytes. A comment on a role, the database, a schema, a function, an extension, a type, a catalog or a large object
  is refused. Comments live in the catalog: an 8 MB comment grew it by 1.9 MB and the app's counted size by nothing,
  and any other role can read it from the catalog when no list is in front.

An app with enums, ranges and comments was deleted with nothing left behind: no type, no role, no orphaned comment.

## 9. The parser a version up (`out/r09-parser18-*.txt`, `out/r08-additions-parser18-super.txt`)

**Who publishes it, and from what.** Both builds are the npm package `libpg-query`, published by the same
organisation (Constructive, repository `constructive-io/libpg-query-node`), MIT.

| | The build the product ships | The PostgreSQL 18 build |
| --- | --- | --- |
| Version | 17.7.4 | 18.3.0 (the `pg18` tag on npm) |
| What the package says it was built from | the tag `17-6.1.0` of `libpg_query` | the branch `18-constructive` of `constructive-io/libpg_query`, commit `4fcb7867…` |
| Is that a release of the parser's authors (pganalyze)? | yes: the tag exists in their repository with the same commit | no: their repository has tags `18.0.0` and `18.1.0`; this is the publisher's own branch with its own patches on top |
| Size of the parser (WebAssembly) | 1.10 MB | 1.62 MB |
| The file's SHA-256 against what the package states | the package states none | the same (`a25bef31…`) |
| The version its trees state | 170007 | 180006 |

**The same statements through the same list:**

| Statements | Verdicts | The same on both | Passes on 17, refused on 18 | Refused on 17, passes on 18 |
| --- | --- | --- | --- | --- |
| The 135 escapes, in each of the three kinds of call | 405 | 404, and 1 refused for another reason | 0 | **0** |
| Calls hidden in views and defaults | 22 | 21, and 1 refused for another reason | 0 | 0 |
| The 52 ordinary statements | 52 | 41 | **11** | 0 |
| The 19 harmless ones refused as drawn | 19 | 19 | 0 | 0 |

The eleven are every `CREATE TABLE` or `ALTER TABLE` with a constraint (a constraint now says `is_enforced`), every
`RETURNING` (now a node of its own, `returningClause`), an `IN (…)` list and an array (both now say where they start
and end). Of 225 statements both builds read, 69 have a different tree. With nine names added for what already
passes, 51 of 52 pass again and no escape opens (405 of 405 and 22 of 22 the same); the one left is a stored
generated column, which now carries `generated_kind`.

**A list of names is not enough by itself on the new build.** The tree leaves out a field whose value is the
default. On 18 a `CHECK … NOT ENFORCED` therefore passed the list as it was (the field is absent) while an ordinary,
enforced constraint was refused (the field is present). Harmless here, but it shows that fields with a new default
need a rule for their value, not only their name.

**What PostgreSQL 18 added**, which the server already runs and the build of 17 refuses as a syntax error:
`RETURNING WITH (OLD AS …, NEW AS …)`, virtual generated columns (the default in 18 when `STORED` is left out),
`NOT ENFORCED`, keys `WITHOUT OVERLAPS`, foreign keys over a `PERIOD`, named `NOT NULL … NOT VALID`,
`ALTER CONSTRAINT … NOT ENFORCED`. `RETURNING old.v, new.v` is read by the build of 17 as two ordinary column
names and passes; PostgreSQL 18 gives the old and the new value of the app's own row.

**Cost.** First load 18 to 35 ms and 26 MB of memory (2.4 ms and 3.7 MB for the build of 17, loaded first); 0.024 ms
per ordinary statement on both; a statement of 1 MB in 170 to 190 ms on both; nesting 5,000 deep read by both in
under 1.1 ms with no failure. Ten texts that the parser and the server might read differently (nested comments,
dollar quotes, Unicode escapes, a NUL) were read the same by both builds and the server.

## 10. A Test database as an app of its own (`out/r10-test-db-*.txt`)

A live app, two Test databases of it, each with a schema, a role and functions of its own and a row on the server's
list that says whose test it is. The same migration text, with bare names, was applied to all three.

**A test's statement and the live tables**, 18 attempts sent as the test:

| | Refused by the list | Refused by PostgreSQL alone |
| --- | --- | --- |
| Of 18 | 17 | 14 |

The one the list passes is a bare name, which reads the test's own row. The four PostgreSQL alone ran: that bare
name; a search path turned to the live schema, which still read the test's row; the live tables' names, row
estimates and sizes from the catalog; and a count of the live columns' statistics, which came back 0. The live row
was unchanged afterwards. By its schema, through a foreign key, a view, SQL in text, a change of owner, a grant to
itself, the live app's role or the live app's function: all refused by PostgreSQL, as were the other test of the
same app and the live app naming its test's table.

**The other shape, for contrast:** the test as a second schema owned by the live app's role, with a function whose
search path is that schema. The list refused `select note from app_shop.orders`; PostgreSQL alone **ran it and
returned the live row**.

**Making one** (an app of 20 tables with an index each):

| | Docker install | Managed database |
| --- | --- | --- |
| The hand-over alone | 1.6 ms | 1.7 ms |
| Its 40 migration statements, each a call through the list and the function | 61 ms | 60 ms |
| The hand-over and the 40 statements in one transaction, as the server | 21 ms | 22 ms |
| Deleting it | 12 ms | 12 ms |
| 100,000 live rows copied into it by the server's user as itself | ran | refused: the server's user holds nothing on either schema |
| The same in one transaction in which live lends its schema and table to the test's role and takes them back | 216 ms, 0 of 181 looks from another session saw the loan | 207 ms, 0 of 176 |

**Three per app at 500 apps.** Every database has 10 tables, each with a key, an index and a text column, and no
rows; that size is this probe's guess, not a measured one.

| | 500 apps | 500 apps and 1,500 Test databases |
| --- | --- | --- |
| Tables | 5,000 | 20,000 |
| The database's size, empty | 180 MB | 683 MB (0.34 MB for each Test database) |
| Of which PostgreSQL's own catalogs | 66 MB | 219 MB |
| Catalog rows: relations / columns / roles | 25,427 / 113,231 / 518 | 100,427 / 443,231 / 2,018 |
| Files in the database's folder | 25,315 | 100,316 |
| The standing check as decided / wider | 3.2 / 7.9 ms | 10.5 / 23 ms |
| Making one more Test database of 10 tables | 13 ms (15 ms) | 14 ms (22 ms) |
| A first write in a database on a connection, then a later one | 0.80 ms, 0.26 ms | 0.98 ms, 0.29 ms |
| One connection's memory: new, after serving every database once, after `DISCARD ALL` | 37, 125, 125 MB | 61, 257, 257 MB |
| `pg_dump` of it all | 1.6 s, 6.1 MB | **fails: "out of shared memory", "increase max_locks_per_transaction"** |

A dump locks every table in one transaction. PostgreSQL's defaults give room for 64 locks for each of 100
connections, 6,400 in all; the dump of 20,000 tables did not fit. The setting is read at start. A connection of the
apps' pool keeps what it learned about every database it served, and the reset does not give that back. (The figure is
the process's resident memory, which also counts the shared pages it has touched.)

## 11. Deleting a large app (`out/r11-delete-*.txt`, `out/r11b-open-files-*.txt`)

The app: 500 tables, 4,929 MB (one table of 1,962 MB in several files, 499 of about 6 MB). Three Test databases of 500
small tables each (16 MB each). 1,000,000 Step receipts of the app and 30,000 of its tests, among 2,000,000 of other
apps (635 MB in all). Twenty other apps were called, and wrote receipts, throughout.

**Everything in one transaction** (functions, the four schemas, the receipts, the list's rows): **refused after 1.6 s
(4.7 s) with "out of shared memory"**, when its session held about 14,000 locks. While it ran, one statement of
another app failed with the same error. Nothing was lost: it rolled back.

**Step by step, each its own transaction:**

| Step | Time | Locks held at most | The database's folder afterwards | Log written |
| --- | --- | --- | --- | --- |
| A Test database of 500 tables (three of them) | 0.2 to 0.4 s (0.6 to 2.1 s) | 5,012 each | 16 MB less each | 3 to 23 MB |
| The live database, 500 tables and 5 GB | **0.6 s** (0.6 s) | 5,013 | **5,596 MB to 667 MB** | 3.5 MB (32 MB) |
| The four roles | 21 ms (13 ms) | 10 | | |
| The list's rows | 4 ms (12 ms) | | | |
| 1,030,000 Step receipts, one statement | 2.0 s (3.4 s) | 4 | unchanged | 194 MB (225 MB) |
| A million receipts again, 20,000 at a time | 2.8 s (3.4 s) | 6 | | 148 MB (82 MB) |

A table costs about 10 locks to drop (itself, its index, its out-of-line storage and that storage's index, and the
objects that hang on them). 500 tables fit in the default room of 6,400 with little to spare; the room is shared with
every other session.

**Other apps meanwhile.** Their calls: median 0.3 to 0.5 ms during every step, as with nothing going on; the slowest
was under 6 ms, but for one of 252 ms during the delete in batches. Their receipt writes: median 1 to 2.3 ms on the
Docker install; the slowest waited 77 ms (87 ms) behind the live drop, 40 ms (102 ms) behind the receipts' delete, and
185 ms (657 ms) behind the delete in batches. On the managed run the Test databases'
drops were slower and receipt writes waited up to 0.76 s; that run followed its 5 GB build directly, with the
log still being flushed, so it is the less clean of the two.

**When the disk comes back:**

| Moment | The database's folder |
| --- | --- |
| Before | 5,643 MB |
| At the commit that dropped the live schema | 667 MB |
| After the next checkpoint | 667 MB |

At the commit, then. A second probe dropped a 1.2 GB table of two files while another connection, idle, still held
both files open: the folder fell from 1,220 MB to 7.7 MB at the commit, while that connection still held one deleted
file open. PostgreSQL empties the files before it removes them, so an open file holds no space. The connection let go
at its next statement.

**The receipts** are rows of a table shared with every app. Deleting them gives nothing back to the disk: 635 MB
before, 635 MB after the delete, 635 MB after `VACUUM` (1.3 s; 6.6 s on the managed run). The room is used again: a
million more rows grew the table to 714 MB, not 835 MB. The write-ahead log stayed at its 1 GB ceiling throughout.

Left of the app afterwards: 0 schemas, 0 roles, 0 functions, 0 rows on the list, 0 receipts.

## What was not measured

- **The product's server was not started** against the database with `public` closed. The probe ran the kinds of
  statement the server sends (bare table names, pgvector's operator and settings, full-text search, a later
  migration, an index built concurrently, `LISTEN`), not the server's own code paths, and with no rows in the tables.
- **No real managed service** was used. The "managed database" is a local PostgreSQL whose server user may create
  roles and owns its database. Whether a given service lets its admin grant `pg_read_all_data`, make pgvector, raise
  `max_locks_per_transaction` or read a role's stored password was not checked.
- **PGlite** was left out: the remedies are about roles, connections, a pooler and dumps, which it does not have in
  the same form.
- **Times under a quiet machine.** The machine was shared; every time here is an upper bound of what a quiet one
  would give, and the reset's cost is the most disturbed.
- **The pooler** was PgBouncer alone, in its transaction and session modes, with a password file. Its lookup of
  passwords by a query, other poolers and a managed service's own pooler were not tried.
- **A dump of 20,000 tables with the lock setting raised** was not run: the setting needs a restart and the other
  probes run on the defaults. Nor was the largest number of tables one schema's drop can hold before it fails.
- **Enums a person drops, and comments on them,** are refused by the narrow form here; a form that allows them was
  not written. `JSON_QUERY` and `JSON_EXISTS` were only run loose, not given rules.
- **The list rewritten for the PostgreSQL 18 build** beyond the nine names: the stored generated column and the
  rules for fields whose default changed were not written.
- **Backups ageing out.** Deletion was measured in the live database only.
- **The size of a real app.** Ten tables per database, 20 per Test database made, 500 tables and 5 GB for the large
  app are this probe's choices.
- **A connection holding a dropped table's file in the large deletion itself**: the idle connection there held none
  open at that moment, so the case was measured apart, on a smaller table.
