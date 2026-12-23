# Data: what an app keeps

Read this before you write a statement with `ctx.sql`, or plan an app around tables.

An app has a database of its own: PostgreSQL, shared by everyone who uses the app, and closed to every other app. Its
tables come from the app's migrations, which **this server doesn't run yet**. Until it does, statements run and there is
no table to read or write, and `create table` in a tool is refused. Say so before you build an app that has to remember.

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
that reach outside the database, that wait or that lock, and every extension's.

## Limits

| What | Limit |
| --- | --- |
| A statement, and a batch together | 5 seconds, 2 of them waiting for a lock |
| A statement with its values | 1 MB, 1,000 values |
| A batch | 50 statements, 4 MB |
| An answer, a batch's together | 10,000 rows, 4 MB |
| All of an app's data | 5 GB |

- Page through long lists with `where id > $1 order by id limit 100`, never `offset`.
- Files don't go in tables. Keep what describes one.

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
