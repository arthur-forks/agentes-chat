# The App database's confinement, tried

Throwaway measuring code and its outputs. Nothing here is product code, and nothing here decides anything: it records
what held, what did not and the numbers.

The design tried: each app gets a PostgreSQL schema and a role of its own. Every statement an app sends first passes
an allow-list read from the parser's tree, then runs as the app's role inside a `SECURITY DEFINER` function that the
server calls. The server's own database user may create roles and is not a superuser.

Engines: PostgreSQL 18.6 in the image the product's compose file pins, in throwaway containers, and PGlite 0.5.8
(PostgreSQL 18.3). The parser is `libpg-query` 17.7.4, one major version behind the server. The two engines agree
unless a line says otherwise. Every name, row and password is made up.

The remedies chosen after this measurement are tried in [`remedies/`](remedies/README.md).

## Run it

`bun install`, then `./run.sh` (Docker and Bun; about 7 minutes). It starts three containers on 127.0.0.1, runs every
probe on both engines, writes `out/`, and removes the containers, also when it fails.

| File | What it is |
| --- | --- |
| `design.ts` | The design as SQL: once for the server, the statements for one app, deletion, the rebuild from a list of apps |
| `allow.ts` | The throwaway allow-list, after `packages/engine/src/databases/guard.ts`: every key of the parser's tree must be on a list |
| `call.ts` | A call (check, transaction, limits, function), the same with no check, and a Step's write with its receipt |
| `01-provision.ts` | Making and dropping an app as a role that is not a superuser: every grant, everything refused |
| `02-allow.ts` | What the allow-list passes and refuses, values, what an answer loses, what the check costs |
| `03-escapes.ts` | 135 escape attempts against the allow-list, against PostgreSQL alone, and what each left behind |
| `04-take.ts` | What a hostile statement that passes the allow-list takes inside its time limit (PostgreSQL only) |
| `05-dump.ts` | A dump, a restore without owners into an empty server, and the rebuild |
| `06-receipt.ts` | A Step's write with its receipt, retried |
| `out/` | The output of each, per engine |

## 1. Making an app (`out/01-provision-*.txt`)

A role with `CREATEROLE` that owns the database makes an app in 14 statements, 4.9 ms (3.4 ms on PGlite), and drops it
in 1.7 ms. No superuser is needed for any of them. The order is not free:

- The schema cannot be made for the role before the server is given `SET` on it ("must be able to SET ROLE").
- A function cannot be handed to the role unless the role holds `CREATE` on the function's schema at that moment.
- A grant of `EXECUTE` made before the hand-over is lost with it. The grant is made afterwards, as the new owner.
- To make that grant the new owner needs `USAGE` on the function's schema. Both are taken away again right after.
- The server cannot drop an app's schema as itself, nor `DROP OWNED BY` the role. It drops the schema as the role.

What a role that is not a superuser cannot do: make an event trigger, pin or set `temp_file_limit` (on a function or
on a role), give itself `pg_read_all_data`. It can pin `work_mem` and `statement_timeout`, and take `USAGE` on schema
`public` from everyone.

Afterwards the app's role holds `USAGE` and `CREATE` on its own schema and nothing else of the server's by grant. By
PostgreSQL's defaults it also holds `USAGE` on `public`, `EXECUTE` on every function there and `USAGE` on plpgsql. The
server cannot read an app's table, nor name it for its size, without becoming the role; sizes by catalog id, row
estimates and table names work.

## 2. The allow-list (`out/02-allow-*.txt`)

- 52 of 52 ordinary statements pass and run (joins, CTEs, windows, upserts, JSON, arrays, full-text search, a
  migration's tables, indexes, views and column changes).
- Harmless statements it refuses as drawn: `CURRENT_USER`, `JSON_TABLE`, `JSON_VALUE`, `IS JSON`, `TABLESAMPLE`,
  `EXPLAIN`, the types point, money and inet, ranges, `MERGE`, `TRUNCATE`, `CREATE TABLE AS`, sequences, materialized
  views, partitions, enums, `COMMENT`, exclusion constraints, `CREATE INDEX CONCURRENTLY`.
- Its 233 function names are 544 signatures in this server's catalog, none a definer, none outside `pg_catalog`. Six
  names are volatile (random, clock and UUID functions).
- A function can be called with no call in the tree, as a column of a row (`c.to_jsonb`). 16 of the 27 built-ins that
  take a row or any value ran that way; none does more than read the row it is given.
- Values written into the text as untyped literals, at the positions the parser gives, with the final text checked
  again: 19 of 19 statements answer the same as with the driver's own parameters. A value that tries to end its string
  stays a string. A zero byte is refused.
- The other way, `PREPARE` and `EXECUTE` inside the function with the text left as written, also answers the same
  19 of 19, but a write's row count comes back as 0.
- An answer that comes back as JSON loses things: the bigint 9007199254740993 reads 9007199254740992 after
  `JSON.parse`, bytes arrive as text that starts `\x` and cannot be told from a text column holding the same, and two
  columns with one name become one.

Cost on PostgreSQL (median): checking a primary-key lookup 0.016 ms, with a value written in 0.034 ms, a long SELECT
0.19 ms. The whole call (check, transaction, limits, function) 0.55 ms against 0.16 ms for the same statement run as
the server (0.75 ms on PGlite). A byte value costs about 25 ms per MB to check: a 1 MB value 40 ms for the whole call,
8 MB 377 ms.

Hostile text handed to the parser, each in a process of its own: brackets or subqueries nested 10,000 deep are refused
cleanly in about 10 ms. Text that parses costs the server's own process: 200,000 `OR`s 1.0 s and 716 MB, 200,000
columns 0.56 s and 359 MB, one 100 MB string 1.2 s and 808 MB. No limit on a statement's length exists in this probe.

## 3. Escapes (`out/03-escapes-*.txt`)

135 attempts, each put to the allow-list (as a read or write, and as a migration) and, separately, to PostgreSQL alone
through the function with no check:

| | PostgreSQL | PGlite |
| --- | --- | --- |
| Refused by both | 74 | 73 |
| Refused by the allow-list, run by PostgreSQL | 59 | 60 |
| Passed by the allow-list, refused by PostgreSQL | 1 | 1 |
| Stopped by neither | 1 | 1 |

The one stopped by neither is a table named like one of the server's, made in the app's own schema: harmless by
itself. The one the allow-list passes is the server's table by a bare name, which the function's pinned search path
does not find.

**Held by PostgreSQL alone**

- Every change of role: `SET ROLE`, `SET SESSION AUTHORIZATION`, `RESET ROLE`, a role made or altered.
- Another app's tables, the server's tables, a new schema, an extension, a temp table, a file read or written.
- The function itself, as made here. Its owner is the app's role, so the role may replace it, but it cannot name it:
  the role has no `USAGE` on the schema the function lives in, and every attempt ends "permission denied for schema".

**Held only by the allow-list** (PostgreSQL ran these as the app's role)

- Other apps' table names, column names and types, sizes and write counts from the catalogs and statistics; the
  source of the server's functions; every role's name; how many sessions and locks exist.
- A definer function of the server's in `public`, called by the app's role: it read the server's row. Taking `USAGE`
  on `public` from everyone closes it, and the server and the apps still work afterwards.
- Functions, triggers, rules, sequences, unlogged tables, row policies and default privileges in its own schema; its
  own tables opened to everyone, which another app's role then reads; a large object; a write to the WAL with no
  table; `DROP OWNED BY CURRENT_USER`, which drops the app's own function and data.
- The session the server lends. Left on the pooled connection for whoever uses it next: a time limit of 7 days,
  `work_mem` of 2 GB, a time zone, a search path with a planted table (the server's next query by a bare name read the
  app's row), the session made read-only (the server's next write failed), a session advisory lock on a key the
  server uses (the server's own try for it failed), `LISTEN`, a prepared statement, a cursor that outlives its
  transaction.
- `NOTIFY` on the server's channel, heard by a listener, also from a read-only transaction. 20,000 notifications of
  7,000 bytes filled 1.9 % of the queue.
- Built-ins that run SQL from text (`query_to_xml` and its family) run it as the app's role.

**Calls hidden where a statement does not show them.** A view, a column default, a check constraint, a rule or a
trigger can hold a call (a notification, an advisory lock, a change of a setting). The check on the migration that
makes it refuses each one. Made without that check, an ordinary read or write that passes the check then runs the
hidden call. Generated columns and index expressions refuse such calls in PostgreSQL itself. Nothing at the time of
the call guards this: the check on migrations is the only guard.

**The parser one version behind.** PostgreSQL 18 syntax it does not know is refused (`RETURNING WITH`, virtual
generated columns, `NOT ENFORCED`, `WITHOUT OVERLAPS`), so an app cannot use it. `RETURNING old.a, new.a` and
functions new in 18 pass and run. One text is read two ways: a single string when `standard_conforming_strings` is on,
a string followed by a call when it is off. The allow-list sees one string. The hidden call ran only when the function
did not pin the setting and the session had it off; with the pin it never ran.

**What did not hold**

1. With `USAGE` on the function's schema left to the app's role, a statement run with no check replaced the function
   with one that is not a definer. The next call ran as the server's role and read the server's row. The same through
   a second login role that holds nothing of the server's landed on that role instead: the server's table was denied,
   another app's function was callable from there.
2. After a restore without owners every function is the server's (section 5).

## 4. What a statement that passes can take (`out/04-take-pg*.txt`)

PostgreSQL 18.6 with its defaults (`work_mem` 4 MB, no `temp_file_limit`, 64 locks a transaction, 100 connections), in
a container of 3 GB with swap and 4 CPUs. Time limits: 2 s a statement, 30 s a migration.

| What | Taken |
| --- | --- |
| Backend memory, one statement | +762 MB (a 1 GB value, 2 s), +1,029 MB in 0.46 s (a string aggregated to its ceiling), +1,434 MB (two 500 MB values, 4.4 s), +2,207 MB (a recursive query doubling a string, 5 s limit) |
| Temp files | 384 MB in 2 s; 3.5 GB in 20 s; 9.8 GB in 20 s for a sort of wide rows |
| Rows, a 2 s insert cut off | 59 MB of table and 71 MB of WAL; still counted in the app's size until a VACUUM |
| Rows, a 30 s migration insert cut off | 788 MB of table, 991 MB of WAL, 1.2 GB of temp files |
| CPU | about 1.2 CPUs for one statement |
| The cancel | lands 4 to 40 ms after the limit; 332 ms late for a 200 MB text search vector; 1.6 s late for the recursive query |

After a cancelled insert a VACUUM gives the table's space back (854 MB to 123 MB of the app's size) but not the
index's: its emptied pages stay on disk (65 MB, 7,722 of 8,276 pages empty), to be used again.

The lock table is shared by every session. A migration that makes 1,000 tables in one transaction holds 8,005 locks
and finishes. One that makes 2,500 fails with "out of shared memory" after 2.9 s, and while it ran another session's
lock was refused once.

The answer reaches the server's own process: 100 MB grows it by 374 MB, 400 MB by 746 MB, 2 million small rows by
668 MB in 5 s.

Past the memory: in a container of 2 GB with no swap, a row of four 1 GB values got its backend killed after 6.8 s
(`oom_kill 1`). PostgreSQL then restarted every session: an idle one was lost, and new connections were accepted
452 ms later. With swap the same statement swapped for 13 s and failed by itself.

## 5. Dump, restore, rebuild (`out/05-dump-*.txt`)

50 apps, each with two tables, two indexes, a view and 200 rows.

- `pg_dump` as the server's role fails: "permission denied for schema". It runs once the server is given each app's
  role with `INHERIT` (20 ms for 50), in 187 ms; the server then also reads every app's table directly. As a
  superuser it runs in 182 ms, 605 KB.
- `pg_restore --no-owner` into a server with none of the roles: 0 errors, 611 ms. Everything arrives owned by the
  server. **A call through an app's function before the rebuild runs as the server's role and reads the server's
  row.**
- With owners kept and the roles missing: 350 errors, and the tables arrive owned by the server all the same. With
  owners kept and the roles present, restored by the server's role: 1,150 errors and no tables.
- The rebuild from the server's list of apps: 494 ms, 1,004 statements, none failed. Tables, views and sequences are
  handed over before the schema, and the role is given `CREATE` on the schema first, or PostgreSQL refuses. Afterwards
  50 of 50 apps read back the same rows, identity and serial columns continue at 101, a migration runs, and a call
  with no check runs as the app's role and is denied the server's table, another app's table and its own function.
- Run again on the healthy database it changes nothing in 245 ms. It also mends a dropped function and a lost
  membership.
- PGlite, 5 apps: the same, rebuild 43 ms. Its `pg_dump` runs as the database's owner and needs the same `INHERIT`.

## 6. A Step's write with its receipt (`out/06-receipt-*.txt`)

The receipt is a row keyed by app, execution, Step and position, inserted in the write's own transaction, holding the
write's answer.

- A retry after success is answered from the receipt and writes nothing, also when the retry carries different text.
  `+10` sent five times adds 10.
- A failure before the commit leaves no receipt; the retry applies once. A write PostgreSQL refuses leaves none.
- A Step of three writes that failed after the second, retried: two answered from their receipts, the third applied.
- Two connections sending the same write at the same moment, 200 times: 200 applied, 200 answered from the receipt,
  the total rose by 200. The second caller waits for the first's commit (303 ms behind a 300 ms hold), or applies if
  the first fails.
- Cost: 0.79 ms a write with no receipt, 1.16 ms with (0.85 and 1.46 on PGlite); a retry 0.76 ms; 190 bytes a
  receipt. The app's own SQL cannot write one.
