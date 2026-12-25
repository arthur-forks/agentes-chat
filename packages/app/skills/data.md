# Data: what an app keeps

Read this before you write a statement with `ctx.sql`, plan an app around tables, or change the tables it has.

An app has a database of its own: PostgreSQL, shared by everyone who uses the app, and closed to every other app. Its
tables come from the app's migrations and from nowhere else: `create table` in a tool is refused.

## Tables: migrations

Files in the folder `migrations`, run in the order of their numbers when a Version goes live:

```sql
-- migrations/0001_visits.sql
create table people (id bigint generated always as identity primary key, name text not null, team text);
create table visits (id bigint generated always as identity primary key, person bigint not null references people, at timestamptz not null);
create index on visits (person);
```

- The name is four digits, `_`, a few words and `.sql`. Numbers start at `0001` and none is left out. Nothing else goes
  in the folder.
- A file may hold many statements: tables, indexes, views and enums, and `insert`, `update` or `delete` for the rows
  that are there. No functions, triggers, extensions, `begin` or `commit`.
- **Never edit, rename or remove a file that was applied.** It is refused. Write the change as a new file, after the last.
  `read_app` says which was applied last.
- All of a Version's new files run together: every one is kept, or none is.
- A value added to an enum with `alter type … add value` can be used from the next Version on, not in this one.

### Changing tables that people use

Add first and remove later, in two Versions. Nothing takes a removed column back: making an older Version live again
leaves the tables as they are, and its code then runs on them.

1. In one Version, add the new column or table, copy what is there into it, and have the code use it. Leave the old one.
   A new column is nullable or has a default, or the rows that are there refuse it.
2. In a later Version, once nobody needs to go back, drop the old one.

To rename a column, add the new name and drop the old one in the same two steps. Before you drop anything that holds
people's data, tell the person what goes and wait for their yes.

While the tables change, calls wait a few seconds and then answer `updating`, a page's and an agent's alike. The kit
tries a read again by itself, and an agent is told to call again. So keep a migration short, and split a copy of very many rows over several Versions.

### When one fails

- A wrong name, a changed file or a statement that isn't allowed is told before the build, and nothing is kept.
- What the database itself refuses comes back with the file, the line and its error. The Version is kept and **isn't
  live**, nothing was applied, and people go on with the one before. Mend that file and send it on the new
  `base_version`.
- What passes by itself (a busy table, a restart) says so and names the Version. Call `publish_app` with it later. It
  needs no new build.
- Rows that are there are the usual cause: `not null` or `unique` over data that doesn't fit. Put that data right in the
  migration, before the statement that needs it.

## Asking

```ts
const { rows } = await ctx.sql.exec<{ id: number; name: string }>("select id, name from people where team = $1", team);
await ctx.sql.batch([
  ["insert into visits (person, at) values ($1, now())", person],
  ["update people set visits = visits + 1 where id = $1", person],
]);
```

- Values go in `$1`, `$2`, never inside the text. One statement a text.
- `batch` is all or none, and one trip: use it for writes that belong together, and where a loop would ask one by one.
  What one of its statements answers can't be used by the next. A single statement with `with` can do that.
- Each `exec` and each `batch` is kept as it ends, also when the tool fails after it. So check first and write last.
- An open page hears of a write once it is kept, whichever tool made it, and reads again what came from those tables.
- A `query` only reads. A statement that changes something in one is refused with `read_only`.
- Every person's rows are in the same tables. Who may see which is your code's to check, by `ctx.caller`.

## Values

| You send | PostgreSQL gets |
| --- | --- |
| a list | an array: `where id = any($1)` |
| an object, or a list of objects | JSON, for a `jsonb` column |
| a `Date` | the moment, in UTC |
| bytes | `bytea` |

- A list of plain values for a `jsonb` column goes through `JSON.stringify` first, and so does one that may be empty.
- `bigint` and `numeric` come back as text, which keeps every digit. `count(*)` is a `bigint`: write `count(*)::int`.
- A `timestamptz` comes back as text, `2026-12-23T10:00:00Z`, and `bytea` as a `Uint8Array`.
- Two columns of an answer with the same name are refused (`ambiguous_columns`): give each its own with `as`.

## What a statement may be

`select`, `insert`, `update`, `delete`, `merge` and `truncate`, with joins, `with`, window functions, full-text search and
JSON. The rest is refused with `sql_refused`, which names it: `begin` and the like, `set`, the catalog's tables, functions
that reach outside the database, that wait or that lock, and every extension's. So is an argument given by its name: write
`$1::int * interval '1 day'`, not `make_interval(days => $1)`.

## Limits

| What | Limit |
| --- | --- |
| A statement, and a batch together | 5 seconds, 2 of them waiting for a lock |
| A statement with its values | 1 MB, 1,000 values |
| A batch | 50 statements, 4 MB |
| An answer, a batch's together | 10,000 rows, 4 MB |
| All of an app's data | 5 GB |
| Tables, indexes, columns of a table | 200, 400, 200 |
| A migration | 1 MB a file, 60 seconds a statement, 10 of them waiting for a lock, 10 minutes in all |

- Page through long lists with `where id > $1 order by id limit 100`, never `offset`.
- Files don't go in tables. They go in `ctx.files`, and a table keeps their paths (`files.md`).

## When it refuses

`ctx.sql` throws a `PlatformError`. Its `code` says why, `what` which part:

- `sql_error`: PostgreSQL's own refusal, with its state in `reason`. `23505` is a value that has to be unique and is
  there already: catch that one and say so with an `AppError`. `53100` or `53400` is a statement that sorts or gathers
  more rows than the server has room for: ask for less, or for a part at a time.
- `timed_out`, `answer_too_large`: ask for less, or for a part at a time. Nothing of a change was kept. Two changes that
  wait on each other's rows end as `timed_out` too: change rows in the same order everywhere.
- `unreachable`: with `retryable` the same call may work in a moment. Without it, nobody knows whether a change was kept:
  read before you write it again.
- `store_full`: the app's or the workspace's room is used up. Deleting still works.
