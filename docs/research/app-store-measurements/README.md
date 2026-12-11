# App store measurements: roles, timeouts and row-level security on PGlite and PostgreSQL

Throwaway measurements for the question "which of PostgreSQL's confinements hold on PGlite, where the unit tests and the
server's native mode run?". They try things; they decide nothing. Nothing here is product code.

- **PGlite**: `@electric-sql/pglite` 0.5.8 (PostgreSQL 18.3 in WebAssembly, 32-bit), in Bun 1.4.4, as the repository pins it.
- **PostgreSQL**: 18.6 in a throwaway container (3 GB, 4 CPUs, default settings), reached with `postgres` 3.4.9.
- **Parser**: `libpg-query` 17.7.4, the one `packages/engine/src/databases/guard.ts` uses.

Run a probe with `bun probe-<name>.ts <pglite|pg>`. The probes need the three packages above beside them and, for `pg`,
a server at `PG_URL`. Every output is in `out/`.

| Probe | What it tries | Output |
| --- | --- | --- |
| `probe-confine.ts` | leaving a role, timeouts, row-level security, what a confined role still reaches | `out/confine-*.txt` |
| `probe-wrapper.ts` | a `SECURITY DEFINER` function as the confinement: its weak points, a read-only way in, results, overhead | `out/wrapper-*.txt` |
| `probe-scale.ts` | 100, 1,000 and 5,000 schemas with one role and ten tables each | `out/scale-*.txt` |
| `probe-pgdump.ts` | PGlite's `pg_dump` as schemas are added | `out/pgdump-pglite.txt` |
| `probe-json.ts` | 100,000 records as JSON in one shared table against a table of their own | `out/json-*.txt` |

## 1. A role set with `SET LOCAL ROLE` does not hold, on either engine

The server opens a transaction, runs `SET LOCAL ROLE app_a`, then runs the app's SQL. Both engines gave the same answers.

| What the app's SQL runs | Result | What the parser's tree shows |
| --- | --- | --- |
| `RESET ROLE`, `SET ROLE NONE`, `SET LOCAL ROLE NONE`, `SET ROLE <session user>` | back to the session user, the server's table read | `VariableSetStmt`, name `role` |
| `SET SESSION AUTHORIZATION DEFAULT`, `RESET SESSION AUTHORIZATION` | escaped | `VariableSetStmt`, name `session_authorization` |
| `select set_config('role', 'none', true)`, also with the name built from two strings | escaped | a `FuncCall` of `set_config`; the built name is not readable |
| `DO $$ begin reset role; end $$`, also with the command built from strings | escaped | a `DoStmt` whose body is one string |
| a PL/pgSQL or SQL function made in the app's own schema, then called | escaped | a `CreateFunctionStmt` whose body is one string, then a call |
| `COMMIT; …`, `ROLLBACK; …`, `END; …` | escaped: the transaction ends and `SET LOCAL` with it | `TransactionStmt` |
| `RESET ALL` | stays `app_a` | |
| `COMMIT` inside a `DO` block, `DISCARD ALL` | refused inside a transaction block | |
| `ALTER ROLE app_a SUPERUSER`, `GRANT <session user> TO app_a` | refused | |

So a check on the parser's tree sees the direct statements, `set_config` by its name, and that a `DO` block or a function
is being made. It cannot see into a body: `libpg-query` 17.7.4 exports `parse` only, with no PL/pgSQL parser, and a command
built from strings at run time is not in any tree. A parser check therefore holds only if it refuses `DO`, every function
that is not plain SQL it can parse, every call to `set_config`, and every transaction statement.

**A session that starts as the app's role.** On PostgreSQL a login role per app holds: `RESET ROLE` and
`RESET SESSION AUTHORIZATION` leave it where it was, and `SET ROLE` to the server's role or to another app's is refused.
On PGlite it does not exist: opened with `username: "app_a"` the session reports `current_user = app_a` but
`session_user = postgres`, and `RESET ROLE` returns to `postgres` and reads the server's table. One PGlite instance is one
session, so there is no second connection to give an app either.

**A server role that is not a superuser** (`CREATEROLE` only, PostgreSQL): it can make an app's role, must grant itself
that role `WITH SET TRUE` before it can `SET ROLE` to it or make a schema owned by it, and then does the app's DDL as the
app's role.

## 2. A `SECURITY DEFINER` function owned by the app's role does hold, on both engines

The server calls a function owned by `app_a` and marked `SECURITY DEFINER`, which runs the app's SQL with `EXECUTE`.
Inside it `current_user` is `app_a`, and PostgreSQL itself refuses to change the role there.

| What the app's SQL runs inside the function | Result |
| --- | --- |
| `reset role`, `set role none`, `set local role none` | refused: cannot set parameter "role" within security-definer function |
| `set session authorization default` | refused, the same way |
| `set_config('role', …)`, also with a built name | refused |
| a `DO` block that resets the role | refused |
| a new function that resets the role, then a call to it | refused |
| `commit` | refused: EXECUTE of transaction commands is not implemented |
| two statements in one string | both run; the role still cannot be changed |

After the function returns the session is the session user again.

**Its weak point is the function itself**, which its owner may change:

| What the app's SQL does to the wrapper | That call | The next call, running `reset role` |
| --- | --- | --- |
| `ALTER FUNCTION … SECURITY INVOKER` | runs | **escaped** |
| `CREATE OR REPLACE` it as an invoker function, wrapper in the app's own schema | runs | **escaped** |
| the same, wrapper in a schema where the app has no `CREATE` | refused | holds |
| `ALTER FUNCTION … SET role` | refused | holds |
| `DROP FUNCTION` | runs | the server's next call fails |

With two event triggers made by the server (`ddl_command_end` and `sql_drop`, refusing anything in the wrappers' schema
when `current_user` is not the session user), all four are refused, ordinary DDL in the app's own schema still runs, and
the server itself can still replace a wrapper. Event triggers work on PGlite.

**A read-only way in.** In a `BEGIN READ ONLY` transaction:

| Write tried | Under `SET LOCAL ROLE` | Inside the wrapper |
| --- | --- | --- |
| `insert`, `create table`, a temp table, a sequence, a large object | refused | refused |
| `set transaction read write` or `set local transaction_read_only = off`, then `insert` | **runs** (nothing had been queried yet) | refused: the mode must be set before any query |
| `set_config('transaction_read_only', 'off', …)`, then `insert` | refused | refused |
| `pg_notify`, an advisory lock | run | run |

**Results and parameters.** `FOR r IN EXECUTE q USING p LOOP RETURN NEXT to_jsonb(r)` returns the rows of a `SELECT` and
of an `INSERT … RETURNING`. It refuses a statement that returns nothing ("cannot open UPDATE query as cursor"), which
needs a second function using plain `EXECUTE` and `GET DIAGNOSTICS`. One `jsonb` parameter passed with `USING` reaches
the app's SQL as `$1`.

**What one call costs** (a primary-key lookup, 2,000 calls, ms per call):

| | PGlite | PostgreSQL 18 |
| --- | --- | --- |
| the query as the session user | 0.25 | 0.18 |
| `BEGIN`, `SET LOCAL ROLE`, the query, `COMMIT`, four round trips | 0.55 | 0.40 |
| the same in three round trips | 0.43 | 0.34 |
| the wrapper, one statement | 0.32 | 0.24 |
| the wrapper, after a read of its own definition | 0.59 | 0.37 |

## 3. Timeouts and cancelling

| | PGlite | PostgreSQL 18 |
| --- | --- | --- |
| `statement_timeout` 300 ms, `pg_sleep(3)` | **ran 3,001 ms to the end** | stopped at 304 ms |
| `statement_timeout` 300 ms, a count over 20 million rows | **ran 4,711 ms to the end** | stopped at 304 ms |
| `transaction_timeout` 300 ms | **ran to the end** | the session is ended at 322 ms |
| the app's SQL runs `set statement_timeout = 0` as its own statement, then sleeps | allowed | allowed: the sleep runs to the end |
| the timeout set outside, then one outer statement in which the app's SQL sets it to 0 and sleeps | ran to the end | **stopped at 302 ms**: the timer armed for the outer statement stays |
| `lock_timeout` 300 ms on a locked table | no second session to wait on | stopped at 301 ms |
| `pg_cancel_backend` from a second connection | no second connection | stopped at 201 ms |

On PGlite nothing stops a statement. A 100 ms JavaScript timer set before a query of 4,645 ms fired at 4,658 ms, after
it: the query holds the thread, so the whole process waits. The instance has no method to cancel or interrupt one.

## 4. Row-level security under `SET LOCAL ROLE`

The same on both engines. The session user sees every row. With a policy on `current_user`, `app_a` sees its 2 of 3 rows
and an insert marked as another app's is refused. With a policy on a setting (`current_setting('app.id')`), the app's SQL
sets `app.id` itself and reads the other app's rows.

## 5. What a confined role still reaches

The same on both engines unless said.

| Reach | Result |
| --- | --- |
| an advisory lock, also on a key the server uses | runs; on PostgreSQL the server's try-lock on that key was then blocked |
| `pg_notify` on the server's channel (`agenteschat_events`), and `LISTEN` on it | run; a listener heard the forged payload |
| the names of other apps' schemas, and of their tables through `pg_class` | readable (`information_schema` hides them) |
| the source text of the server's functions (`pg_proc.prosrc`) | readable |
| role names; the database's size | readable |
| another app's column names, its table's size, its rows; the server's table | refused |
| password hashes, other sessions' queries, the data directory's path | refused or hidden |
| a table in `public`, a new schema, an extension, a C function | refused |
| a temp table filled with 100,000 rows | runs, also in the wrapper |
| a large object of its own | runs; reading the server's is refused |
| `pg_sleep`; a 200 MB string; `work_mem` raised to 2 GB | run |
| 20,000 advisory locks in one transaction | "out of shared memory", for that statement |
| files, `COPY` to a file or a program, `ALTER SYSTEM`, `CHECKPOINT`, a lock on a catalog | refused |
| ending another session (PostgreSQL) | refused |

## 6. The cost of schemas, one role and ten tables each

Each table: `id uuid primary key, org_id uuid, data jsonb, created_at timestamptz`, empty.

| | PGlite 1,000 | PostgreSQL 1,000 | PGlite 5,000 | PostgreSQL 5,000 |
| --- | --- | --- | --- | --- |
| making them, per schema | 20 to 33 ms | 9 ms | 18 to 22 ms | 9 ms |
| database size, from 7 MB | 264 MB | 264 MB | 1,291 MB | 1,287 MB |
| rows in `pg_class` | 41,415 | 41,415 | 205,415 | 205,415 |
| `pg_attribute` | 43 MB | 43 MB | 213 MB | 211 MB |
| one more schema | 22 ms | 10 ms | 26 ms | 10 ms |
| first query on a table not touched yet | 1 ms | under 1 ms | 1 ms | under 1 ms |
| `count(*)` over `information_schema.tables` | 27 ms | 15 ms | 133 ms | 65 ms |
| dropping one schema | 15 ms | 5 ms | 16 ms | 6 ms |
| a new connection and its first query | | 26 ms | | 97 ms |
| opening the data directory again | 208 ms | | 300 ms | |
| the data directory on disk | 473 MB | | 2.2 GB | |
| process memory | 2,700 MB | 235 MB (container) | 3,244 MB | 658 MB (container) |
| `pg_dump`, schema only | did not finish | 1.8 s, 4.7 MB | not tried | **failed**: out of shared memory, `max_locks_per_transaction` |

So an empty schema of ten tables costs about 0.26 MB of database on both engines, and on PostgreSQL nothing slows down
as they are added. PGlite's 1,000 run shared the machine with another probe, which is the likeliest reason its last
batch took 33 ms a schema where the 100 and 5,000 runs stayed between 18 and 22. PGlite's own process holds 545 to
662 MB with 2 to 60 schemas and 898 MB at 100; it is a 32-bit WebAssembly program, so 4 GB is its ceiling.

`pg_dump` is where a count of tables bites. On PostgreSQL with default settings it fails at 50,000 tables because it
locks every table (64 locks per transaction times 100 connections). On PGlite (`@electric-sql/pglite-tools` 0.4.8) it
takes a quarter of a second up to 60 schemas (600 tables) and never finishes from 100 schemas on: stopped after 150
seconds, and once after ten minutes at a full core. A dump of PGlite's data directory took 2.8 s at 1,000 schemas
(492 MB) and 12.2 s at 5,000 (2.3 GB).

## 7. The same records as JSON in one shared table

`app_docs(org_id, app_id, coll, id, doc jsonb)` with 300,000 rows, 100,000 of them one app's collection; against the same
100,000 records in a table of their own with typed columns. The page is: one status, newest first, 50 rows. Median of 15.

| | PGlite | PostgreSQL 18 |
| --- | --- | --- |
| JSON, primary key only: the page | 46 ms | 99 ms |
| JSON, primary key only: one record by id | 0.4 ms | 0.3 ms |
| JSON, expression index `(app_id, coll, doc->>'status', doc->>'createdAt' desc)`: built in | 1,049 ms | 879 ms |
| … the page | 0.6 ms | 0.4 ms |
| … the page 5,000 rows in | 2.2 ms | 1.8 ms |
| … count of the filtered rows (about 28,600) | 7.4 ms | 6.6 ms |
| JSON, partial index for that app's collection: built in | 236 ms | 283 ms |
| … the page | 0.6 ms | 0.3 to 0.5 ms |
| JSON, GIN index, containment filter, then sort: the page | 50 ms | 98 ms |
| typed table, no index: the page | 17 ms | 12 ms |
| typed table, index `(status, created_at desc)`: built in | 192 ms | 76 ms |
| … the page | 0.6 ms | 0.3 ms |
| … the page 5,000 rows in | 1.5 ms | 0.9 ms |
| insert one record, JSON / typed | 0.28 / 0.25 ms | 0.42 / 0.47 ms |

Sizes: the JSON table takes 87 MB for 300,000 rows, 29 MB per 100,000; the typed table 16 MB for 100,000. The expression
index over the whole table adds 22 MB, the partial one 5 MB, the GIN one 34 MB; the typed table's index 3 MB.

With an expression index the JSON table answers the page as fast as the typed table. Without one it reads every row of
the collection. A GIN index did not help a filtered, sorted page. An index is over an expression, so each page an app
wants fast needs an index somebody declared.

## Not tried

- Managed PostgreSQL services, and whether each grants `CREATEROLE`.
- `pg_dump` on PostgreSQL with `max_locks_per_transaction` raised, and its time at 5,000 schemas.
- Concurrent load: every number is one session, one call at a time.
- Quotas: nothing here limits the size of a schema or of an app's rows in a shared table.
- Whether an event trigger is allowed to the server's role on managed PostgreSQL, where it needs a superuser.
