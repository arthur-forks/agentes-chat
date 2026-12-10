# A store of its own for each workspace app, with PostgreSQL as the only required dependency

Research note, 2026-12-10. Primary sources only: the PostgreSQL manual, PGlite's docs and source, SQLite's docs, Bun's docs and type declarations, vendors' own docs, and this repository's files. Nothing was run against any database: every behaviour below is read from a document or from source, and each one is cited. A sentence that starts with "Inference:" is a conclusion drawn from the cited facts, not a statement found in a source.

Versions read: `https://www.postgresql.org/docs/current/` served the PostgreSQL 19 manual on this date. The repository runs PostgreSQL 18 on a server (`docker-compose.yml:17`) and in PGlite 0.5.8 (`packages/db/src/pglite.ts:15-16`), Bun 1.4.4 (`package.json:69`) and libpg-query 17 (`packages/engine/package.json:28`).

## Summary

- **PGlite is not only the test database.** The server's native mode runs on PGlite in production (`docs/adr/0060-one-command-install.md:38`). Whatever store is chosen has to work there, on one connection, as a superuser session, with no working statement timeout that this research could confirm.
- **A. Schema per app with a restricted role** gives agents real PostgreSQL and transactional migrations. The role and privilege system separates apps' data. It does not by itself bound time, memory, disk, advisory locks, notifications or catalog reads, and `SET ROLE` can be undone by the SQL it is meant to confine, so a parser check or a login role per app carries part of the confinement. There is no per-schema quota. Thousands of schemas and roles have no documented limit, and no documented cost model either.
- **B. Shared tables with `jsonb` behind a query API** runs no untrusted SQL at all, keeps every existing invariant (`org_id`, cascade deletion, one pool, PGlite tests) and measures size exactly. Its cost is that the app's language is an API the product has to design and grow, not SQL.
- **C. SQLite per app** keeps untrusted SQL away from the main database entirely. `bun:sqlite` exposes none of the controls SQLite's own guide lists for untrusted SQL (authorizer, limits, progress handler), files do not work across replicas without shared disk, and keeping the database as a blob in PostgreSQL rewrites the whole image on each save.
- **D. Elsewhere**: vendors that hand customers raw SQL give each tenant a database or an instance (Neon, Supabase, Cloudflare D1 and Durable Objects). Vendors that share tables do not hand out raw SQL or schema definition (PostgREST's generated queries, Nile's tenant column, Convex's generic document tables). Citus documents schema per tenant for 1 to 10k tenants.

## Comparison

Cells summarise; the sections below carry the sources and the qualifications.

| | A. Schema + restricted role | B. Shared `jsonb` tables + query API | C. SQLite per app | D. Database per app (one cluster) |
| --- | --- | --- | --- | --- |
| What the agent writes | PostgreSQL SQL and DDL | Calls to a query API; schema as metadata | SQLite SQL and DDL | PostgreSQL SQL and DDL |
| Untrusted SQL reaches the main database | Yes | No | No | Yes (same cluster, other database) |
| Data separation between apps | Privileges on schemas and tables | `org_id` and app id in every statement the server writes | One file or blob per app | Database boundary |
| Undoing the confinement from SQL | `RESET ROLE` works under `SET ROLE`; not under a login role | Not applicable | `ATTACH` reaches other files unless prevented | Not under a login role |
| Time limit | `statement_timeout`, changeable by the session itself | The server's own queries | None exposed by `bun:sqlite` | As A |
| Memory and temp limit | `work_mem` per operation; `temp_file_limit` (not temp tables) | The server's own queries | None exposed by `bun:sqlite` | As A |
| Shared things an app can touch | Advisory locks, `NOTIFY`, catalogs, large objects, lock table | None | The process's CPU and memory | Roles and WAL are cluster-wide; advisory locks and `NOTIFY` are per database |
| Size per app | Sum of `pg_total_relation_size`; no quota | Exact, counted per row at write | File or blob length | `pg_database_size` |
| Migrations | Transactional DDL | Metadata change plus server-run transforms | In one SQLite transaction (Executor's model) | Transactional DDL |
| Connections | One pool with `SET LOCAL ROLE`, or a pool per login role | One pool | None on PostgreSQL | A pool per database |
| Catalog growth | Relations and roles grow with apps | Constant | One row per app | Databases and roles grow with apps |
| Workspace deletion | `DROP SCHEMA … CASCADE`, `DROP OWNED`, `DROP ROLE` per app | Row deletes, cascade | Row or file deletes | `DROP DATABASE`, `DROP ROLE` per app |
| Backup | In `pg_dump`; roles are not | In `pg_dump` | In `pg_dump` only when stored as a blob | A dump per database |
| Export of one app | `pg_dump -n` | Server-written JSON or CSV | The file itself | `pg_dump` of the database |
| On PGlite | Roles and privileges under `SET ROLE`: yes. RLS, timeouts, `RESET ROLE` refusal: not established | Unchanged | Independent of PGlite | `CREATE DATABASE` works; one instance connects to one database |

## Ground facts about this codebase

- Unit tests run on in-memory PGlite, or on a real server when `TEST_DATABASE_URL` is set, where each call creates and drops one database (`packages/db/test/pglite.ts:24-31`, `131-149`).
- Native mode is Bun plus PGlite, selected by a `pglite:///` database URL (`docs/adr/0060-one-command-install.md:38`). PGlite answers within the same turn of the event loop, and the adapter spaces queries a turn apart for that reason (`docs/adr/0060-one-command-install.md:43`).
- The server holds one pool of `DATABASE_POOL_MAX` connections per process, 20 by default, shared by requests and jobs (`packages/config/src/schema.ts:248-252`). Several replicas are supported (`docs/adr/0005-postgres-outbox.md:15`).
- The server already depends on advisory locks with keys it derives itself (`pg_advisory_xact_lock(hashtext('org-members:<org>'))` in `packages/engine/src/organizations.ts:1095`, the migrations lock `4_242_017` in `packages/db/src/client.ts:111`) and on one `NOTIFY` channel for its events (`packages/db/migrations/0364_outbox_wake.sql:8`, `packages/adapters/src/pubsub.ts:505`).
- The "every tenant-owned table has `org_id`" test reads only tables in schema `public` (`packages/db/test/schema.test.ts:26-43`).
- A workspace is purged in one transaction by deleting its row, what cascades from it and a list of tables deleted by hand (`packages/engine/src/workspace-deletion.ts:112-120`, `515-518`); its files leave storage through a separate job (`docs/adr/0019-file-storage-and-artifacts.md`, "Deleted workspaces").
- Backups on the Docker install are a daily `pg_dump` (`docker-compose.yml:36-38`). The compose file creates the server's database user with `POSTGRES_USER` (`docker-compose.yml:22`), which the image documents as "the specified user with superuser power" ([docker-library/docs](https://raw.githubusercontent.com/docker-library/docs/master/postgres/content.md)).
- The Postgres fallback blob store keeps content as base64 text and is described as "artifacts are small; big files belong in a bucket" (`packages/db/src/schema/storage.ts:22-41`).

### What `packages/engine/src/databases/guard.ts` already checks

It guards agents' read-only SQL against outside databases (ADR 0039), with PostgreSQL's own parser through libpg-query, before anything reaches the database (`guard.ts:4-12`).

- The text is at most 20,000 characters and parses to exactly one statement (`guard.ts:232-244`).
- The statement is a `SELECT`, or an `EXPLAIN` of a `SELECT` without `ANALYZE`; anything else is refused (`guard.ts:245-262`).
- No other statement node anywhere in the tree (data-changing CTEs), no `SELECT INTO`, no `FOR UPDATE`/`FOR SHARE` (`guard.ts:273-278`).
- No name with a database part (`guard.ts:280`, `302-308`).
- Functions refused by name: `pg_sleep*`, file readers, `pg_terminate_backend`, `pg_cancel_backend`, `pg_notify`, `set_config`, `dblink`, and functions that run SQL from text (`guard.ts:28-56`); by prefix: `lo_`, `dblink_`, `pg_advisory_`, `pg_try_advisory_`, XML-from-query functions, replication and file admin functions (`guard.ts:58-73`).
- Catalogs that hold data values or secrets are refused (`pg_statistic`, `pg_stats`, `pg_authid`, `pg_shadow`, user mappings), and on a whole-server connection also `pg_stat_activity`, `pg_database` and their function forms (`guard.ts:75-105`).
- Relations are resolved (CTE names scoped as PostgreSQL scopes them, unqualified names to `pg_catalog` or `public`) and checked against the agent's table rules; hidden columns are refused by name, through `*`, through whole-row references and through alias column lists (`guard.ts:188-221`, `320-372`).
- `provenReadOnly` additionally allows only a fixed list of built-in functions, built-in operators and casts to built-in types (`guard.ts:381-483`).
- Its own stated limit: what the database resolves by the values' types is not seen by the parser, such as a view that calls a writing function or a user-defined overload of a built-in name (`guard.ts:444-446`).
- The other layers it relies on are a read-only transaction and the role (`guard.ts:11`), plus `SET LOCAL` of `statement_timeout`, `lock_timeout` (2 s), `idle_in_transaction_session_timeout` (30 s), `standard_conforming_strings` and `search_path` (`packages/adapters/src/database.ts:65-80`).

Inference: this guard is an allow-list for read-only queries. Apps that write and define tables need a different allow-list (which statement kinds, which DDL), and the parser is one major version behind the server, so syntax added after PostgreSQL 17 fails to parse and is refused.

## A. A PostgreSQL schema per app, reached through a restricted role

### Roles, schemas and privileges

- No privileges are granted to `PUBLIC` by default on tables, sequences, schemas or large objects. `PUBLIC` does get `CONNECT` and `TEMPORARY` on databases, `EXECUTE` on functions and procedures, and `USAGE` on languages and data types; the owner can revoke these ([Privileges](https://www.postgresql.org/docs/current/ddl-priv.html)).
- "By default, users cannot access any objects in schemas they do not own"; `USAGE` on the schema allows lookup and `CREATE` allows creating objects in it ([Schemas](https://www.postgresql.org/docs/current/ddl-schemas.html)).
- "The right to modify or destroy an object is inherent in being the object's owner, and cannot be granted or revoked in itself" ([Privileges](https://www.postgresql.org/docs/current/ddl-priv.html)). Inference: a role that owns its schema's tables can alter and drop them, which is what an app that defines its own schema needs, and also means the role's own DDL cannot be narrowed by `GRANT`.
- Creating a schema needs `CREATE` on the database; creating one owned by another role needs the ability to `SET ROLE` to that role ([CREATE SCHEMA](https://www.postgresql.org/docs/current/sql-createschema.html)). `CREATE` on a database also lets trusted extensions be installed ([Privileges](https://www.postgresql.org/docs/current/ddl-priv.html)), so an app role should not hold it.
- Creating roles needs `CREATEROLE` or superuser. A non-superuser creator is granted the new role `WITH ADMIN TRUE, SET FALSE, INHERIT FALSE`, and can grant itself `SET` afterwards; `createrole_self_grant` automates that ([Role Attributes](https://www.postgresql.org/docs/current/role-attributes.html), [client settings](https://www.postgresql.org/docs/current/runtime-config-client.html)). `NOLOGIN` is the default for `CREATE ROLE` ([CREATE ROLE](https://www.postgresql.org/docs/current/sql-createrole.html)).
- "Roles are defined at the database cluster level, and so are valid in all databases in the cluster" ([CREATE ROLE](https://www.postgresql.org/docs/current/sql-createrole.html)). Inference: role names for apps are shared by every database on a server, including the per-test databases created on `TEST_DATABASE_URL`, so they need to be unique across them.
- Schema names cannot begin with `pg_`; identifiers are limited to 63 bytes ([CREATE SCHEMA](https://www.postgresql.org/docs/current/sql-createschema.html), [Limits](https://www.postgresql.org/docs/current/limits.html)).
- Object names stay visible without `USAGE`: "it is still possible to see the object names, e.g., by querying system catalogs" ([Privileges](https://www.postgresql.org/docs/current/ddl-priv.html)). Inference: every app role can read the names of every other workspace's schemas, tables, columns and functions unless a parser check refuses catalog reads.

### Becoming the app's role: two ways, with different strength

**`SET LOCAL ROLE` in a transaction on the server's pool.**

- The session user needs the `SET` option on the role, or to be a superuser ([SET ROLE](https://www.postgresql.org/docs/current/sql-set-role.html)). `SET LOCAL` lasts until the end of the transaction, committed or not ([SET](https://www.postgresql.org/docs/current/sql-set.html)).
- "`SET ROLE NONE` sets the current user identifier to the current session user identifier… These forms can be executed by any user", and the same holds for `RESET ROLE` ([SET ROLE](https://www.postgresql.org/docs/current/sql-set-role.html)). The manual's only restriction is that "`SET ROLE` cannot be used within a `SECURITY DEFINER` function".
- Inference: under this mode, untrusted SQL that can issue `RESET ROLE` or `SET ROLE` is back to the server's own role. The role confines only SQL that is prevented from containing those statements, at the top level and inside any function body or `DO` block it can create.
- "`SET ROLE` does not process session variables as specified by the role's `ALTER ROLE` settings; this only happens during login" ([SET ROLE](https://www.postgresql.org/docs/current/sql-set-role.html)). Per-role defaults such as a timeout therefore have to be set by the caller.
- PostgREST is the documented precedent: an `authenticator` login role created `NOINHERIT`, `SET LOCAL ROLE` per request inside a transaction, the target role granted to the authenticator, and the impersonated role's settings applied by PostgREST itself as transaction-scoped settings ([PostgREST authentication](https://docs.postgrest.org/en/stable/references/auth.html), [PostgREST transactions](https://docs.postgrest.org/en/stable/references/transactions.html)). Its "main query is generated" by PostgREST from the request, not written by the caller ([PostgREST transactions](https://docs.postgrest.org/en/stable/references/transactions.html)).

**A login role per app with its own connections.**

- Inference: with the app's role as the session user, `RESET ROLE` returns to that same role, so privileges alone hold.
- Per-role defaults from `ALTER ROLE … SET` apply at login, and "you can still alter this setting during the session; it will only be the default" ([Role Attributes](https://www.postgresql.org/docs/current/role-attributes.html)).
- `CONNECTION LIMIT` caps a role's concurrent connections and "is only enforced approximately" ([CREATE ROLE](https://www.postgresql.org/docs/current/sql-createrole.html)).
- A role may cancel or terminate backends of a role it is a member of ([Server Signaling Functions](https://www.postgresql.org/docs/current/functions-admin.html)). Inference: an app with a login role can cancel its own sessions and no one else's.
- The cost is connections: see "Connections and catalogs" below. It also cannot exist on PGlite, which has one connection.

### `search_path`

- `pg_catalog` "is always searched, whether it is mentioned in the path or not", before the path's schemas when not named; the session's temporary schema is searched first of all for relations and types; a name that is not a schema the user has `USAGE` on is silently ignored ([client settings](https://www.postgresql.org/docs/current/runtime-config-client.html)).
- "Adding a schema to `search_path` effectively trusts all users having `CREATE` privilege on that schema… a malicious user able to create objects in a schema of your search path can take control and execute arbitrary SQL functions as though you executed them" ([Schemas](https://www.postgresql.org/docs/current/ddl-schemas.html)).
- Inference: `search_path` decides what unqualified names mean, not what can be reached; a qualified name reaches any schema the role has privileges on. It also means the server's own privileged role should never run with an app's schema on its path, nor call an app's functions or read an app's views, since those run with the caller's privileges unless declared otherwise.
- `CREATE` on `public` is no longer granted to everyone in databases created on PostgreSQL 15 or later, but stays in databases upgraded from 14 or earlier ([Schemas](https://www.postgresql.org/docs/current/ddl-schemas.html)).

### Time, locks, memory and disk

- `statement_timeout` aborts a statement; `lock_timeout` aborts a wait for one lock; `idle_in_transaction_session_timeout` and `transaction_timeout` terminate the session ([client settings](https://www.postgresql.org/docs/current/runtime-config-client.html)).
- The manual marks restricted parameters with "Only superusers and users with the appropriate `SET` privilege can change this setting" (as on `temp_file_limit`, `max_stack_depth`, `deadlock_timeout`), and attaches no such sentence to the four timeouts or to `work_mem` ([client settings](https://www.postgresql.org/docs/current/runtime-config-client.html), [resource settings](https://www.postgresql.org/docs/current/runtime-config-resource.html), [lock settings](https://www.postgresql.org/docs/current/runtime-config-locks.html)). For settings of context `user`, "any user is allowed to change their session-local value" ([pg_settings](https://www.postgresql.org/docs/current/view-pg-settings.html)), and `set_config` is the function form of `SET` ([SET](https://www.postgresql.org/docs/current/sql-set.html)).
- Inference: a timeout or `work_mem` value set before untrusted SQL runs holds only while that SQL cannot run `SET`, `RESET` or `set_config`. A check outside the session (a timer that cancels the backend from another connection) does not depend on that.
- `work_mem` is per sort or hash operation, a query can run several at once, and "the total memory used could be many times the value of `work_mem`"; hash operations get `work_mem × hash_mem_multiplier` ([resource settings](https://www.postgresql.org/docs/current/runtime-config-resource.html)). The pages read name no per-query or per-role total memory limit.
- `temp_file_limit` cancels a transaction whose temporary files exceed it, can only be changed by superusers or holders of the `SET` privilege, and "disk space used for explicit temporary tables… does not count against this limit" ([resource settings](https://www.postgresql.org/docs/current/runtime-config-resource.html)). `TEMPORARY` on the database is a `PUBLIC` default ([Privileges](https://www.postgresql.org/docs/current/ddl-priv.html)).
- The lock table holds `max_locks_per_transaction` (default 128) objects per server process, shared by all transactions, and the setting changes only at server start ([lock settings](https://www.postgresql.org/docs/current/runtime-config-locks.html)).

### What a restricted role can still use

| Feature | What the manual says | Bound |
| --- | --- | --- |
| `pg_sleep` and its variants | No privilege is named; "make sure that your session does not hold more locks than necessary when calling `pg_sleep`" ([Delaying Execution](https://www.postgresql.org/docs/current/functions-datetime.html)) | Statement timeout, or refusal by name |
| `generate_series`, recursive queries, cross joins | Inference: ordinary queries that use CPU, `work_mem` and temporary files | Statement timeout, `work_mem`, `temp_file_limit` |
| Functions and `DO` | PL/pgSQL "is installed in all databases" and is trusted; `USAGE` on a language lets a user define functions in it and run `DO` blocks; new functions are executable by `PUBLIC` by default ([Installing Procedural Languages](https://www.postgresql.org/docs/current/xplang-install.html), [CREATE FUNCTION](https://www.postgresql.org/docs/current/sql-createfunction.html), [DO](https://www.postgresql.org/docs/current/sql-do.html)) | Revoking language `USAGE` from `PUBLIC`, or parsing bodies |
| Large objects | Stored in one system table, `pg_largeobject`, with an owner and privileges per object; server-side `lo_import`/`lo_export` are superuser-only by default ([Large Objects](https://www.postgresql.org/docs/current/lo-intro.html), [implementation](https://www.postgresql.org/docs/current/lo-implementation.html), [server-side functions](https://www.postgresql.org/docs/current/lo-funcs.html)) | Refusal by name; they sit outside the app's schema and outside `pg_dump -n` |
| `COPY` | Naming a file or program is "only allowed to database superusers" or members of the `pg_read_server_files`, `pg_write_server_files`, `pg_execute_server_program` roles; table privileges cover the rest ([COPY](https://www.postgresql.org/docs/current/sql-copy.html)) | Privileges |
| Extensions, `dblink` | A trusted extension can be installed by any user with `CREATE` on the database; others need superuser ([CREATE EXTENSION](https://www.postgresql.org/docs/current/sql-createextension.html)). Inference: functions of extensions already installed are executable by `PUBLIC` like any function | No `CREATE` on the database; refusal by name |
| Advisory locks | Keys are "application-defined"; "the system does not enforce their use"; a session-level lock "is held until explicitly released or the session ends" and survives rollback; "care must be taken not to exhaust this memory or the server will be unable to grant any locks at all" ([Advisory Locks](https://www.postgresql.org/docs/current/explicit-locking.html), [Advisory Lock Functions](https://www.postgresql.org/docs/current/functions-admin.html)) | Refusal by name. Inference: an app's SQL could take the keys the server itself locks on, and under `SET LOCAL ROLE` a session-level lock would stay on the pooled connection |
| `LISTEN`/`NOTIFY` | "Notifications are visible to all users"; no privilege is named; the queue is 8 GB and "no cleanup can take place if a session executes `LISTEN` and then enters a transaction for a very long time"; a payload is under 8000 bytes ([NOTIFY](https://www.postgresql.org/docs/current/sql-notify.html)) | Refusal by statement kind and name. Inference: an app's SQL could send on the server's own event channel |
| Temporary tables | `TEMPORARY` is a `PUBLIC` default and their space is outside `temp_file_limit` (above) | Revoking `TEMPORARY` |
| Catalog reads | Names are visible without `USAGE` (above) | Parser check on relation names |

### Row-level security

- "Superusers and roles with the `BYPASSRLS` attribute always bypass the row security system"; "table owners normally bypass row security as well", unless the table has `FORCE ROW LEVEL SECURITY`; with no policy "a default-deny policy is used" ([Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)).
- `TRUNCATE` and `REFERENCES` "are not subject to row security"; unique, primary key and foreign key checks "always bypass row security", with a warning about covert channels ([Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)).
- `COPY FROM` "is not supported for tables with row-level security"; `pg_dump` sets `row_security` to off and fails without the right to bypass it ([COPY](https://www.postgresql.org/docs/current/sql-copy.html), [pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)).
- Inference: with one schema and one owner role per app, privileges already separate apps, and an owner bypasses policies on its own tables, so row security adds nothing between apps. It matters where apps share tables the server owns (option D, the tenant-column designs), and there the app does not define its own schema.

### What a parser check adds

- Inference from the sections above: refusing `SET`, `RESET`, `SET ROLE` and `set_config` is what makes `SET LOCAL ROLE` and `SET LOCAL statement_timeout` hold; refusing `LISTEN`, `NOTIFY`, advisory lock functions, large object functions and `pg_sleep` closes what privileges leave open; resolving relation names keeps reads out of other schemas' catalogs entries.
- Inference: a top-level parse does not see SQL built as text inside a PL/pgSQL function or a `DO` block. Either those are refused, or language `USAGE` is revoked, or bodies are parsed too.
- The guard's own caveat applies: overloads and views resolve at run time, beyond the parser (`packages/engine/src/databases/guard.ts:444-446`).

### Size per app

- `pg_total_relation_size` gives one table with its indexes and TOAST data; the size functions listed are per relation, per database and per tablespace ([Database Object Size Functions](https://www.postgresql.org/docs/current/functions-admin.html)). No schema-size function is listed. Inference: a schema's size is the sum over its relations.
- Confirmed: the manual describes no per-schema or per-role quota. Its disk section offers only the operating system's quota on the server's own user ("exceeding the quota will have the same bad effects as running out of disk space entirely") and moving files with tablespaces; a full WAL disk can cause "database server panic and consequent shutdown" ([Disk Usage](https://www.postgresql.org/docs/current/diskusage.html)).
- `relpages` in `pg_class` is a cheaper estimate but "is only updated by `VACUUM`, `ANALYZE`, and a few DDL commands" ([Disk Usage](https://www.postgresql.org/docs/current/diskusage.html)).
- Inference: a cap is enforced after the fact (measure, then refuse further writes), so one statement can overshoot it, bounded by the statement timeout. Large objects, temporary tables and WAL are not attributed to a schema.

### Migrations

- PostgreSQL DDL is transactional: "this design supports backing out even large changes to DDL, such as table creation", with adding or dropping a database or tablespace as the exceptions ([PostgreSQL wiki](https://wiki.postgresql.org/wiki/Transactional_DDL_in_PostgreSQL:_A_Competitive_Analysis); the page is dated 2012).
- Exceptions in the current manual: `CREATE INDEX CONCURRENTLY` cannot run in a transaction block and a failed build leaves an invalid index behind ([CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html)); a value added with `ALTER TYPE … ADD VALUE` in a transaction block cannot be used until commit ([ALTER TYPE](https://www.postgresql.org/docs/current/sql-altertype.html)); `CREATE DATABASE` cannot run in one ([CREATE DATABASE](https://www.postgresql.org/docs/current/sql-createdatabase.html)).
- Inference: an app's migration can run as one transaction with `lock_timeout` set, and a failure leaves the schema as it was. Going back to an earlier version after a commit is not something PostgreSQL provides; it is another migration.

### Connections and catalogs

- With `SET LOCAL ROLE`, apps use the server's existing pool. With login roles, PgBouncer sizes pools "per user/database pair" ([PgBouncer config](https://www.pgbouncer.org/config.html)). Inference: thousands of login roles mean thousands of pools, or connections opened per use.
- In PgBouncer's transaction pooling, session-level `SET`, `LISTEN`, `PREPARE` and session-level advisory locks are listed as never supported ([PgBouncer features](https://www.pgbouncer.org/features.html)).
- Documented limits: 1,431,650,303 relations per database, 4,294,950,911 databases, no figure for schemas or roles ([Limits](https://www.postgresql.org/docs/current/limits.html)).
- "Each table and index is stored in a separate disk file", and a table with wide columns also has a TOAST table with its own index ([Disk Usage](https://www.postgresql.org/docs/current/diskusage.html)). Inference: file count grows by several per app table.
- Per-backend catalog caches: on pgsql-hackers, "the syscache/relcache bloat still remains a problem, when there are many live tables and application connections", with a request for a limit and the counter-argument that a limit "doesn't accomplish anything except to add cycles… or make performance fall off a cliff" ([message of 2019-01-15](https://www.postgresql.org/message-id/0A3221C70F24FB45833433255569204D1FB67733@G01JPEXMBYT05)).
- `pg_dump` requests `ACCESS SHARE` locks on the objects it will dump ([pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)). Inference: with the lock table sized by `max_locks_per_transaction`, a dump or a `DROP SCHEMA … CASCADE` that touches many relations in one transaction needs that setting raised, which takes a server restart.
- Vendor figures: Citus documents schema per tenant for "1-10k" tenants against "1-1 M+" for a tenant column, on a distributed cluster ([sharding models](https://learn.microsoft.com/en-us/azure/cosmos-db/postgresql/concepts-sharding-models)); Neon says of schema per user "we generally don't recommend this approach for SaaS applications" ([Neon multitenancy](https://neon.com/docs/guides/multitenancy)).

### Deleting a workspace

- "A schema can only be dropped by its owner or a superuser. Note that the owner can drop the schema (and thereby all contained objects) even if they do not own some of the objects within the schema"; `CASCADE` "might make the command remove objects in other schemas" ([DROP SCHEMA](https://www.postgresql.org/docs/current/sql-dropschema.html)).
- `DROP OWNED` drops a role's objects in the current database and revokes its privileges there and on shared objects ([DROP OWNED](https://www.postgresql.org/docs/current/sql-drop-owned.html)).
- "A role cannot be removed if it is still referenced in any database of the cluster"; memberships are revoked automatically ([DROP ROLE](https://www.postgresql.org/docs/current/sql-droprole.html)).
- Inference: the purge gains DDL per app (schema, owned objects, role) next to today's row deletes. Being transactional DDL, it can share the purge's transaction, subject to the lock-table point above.

### Backup, restore and export

- A `pg_dump` of the database contains every schema. "To export… global objects that are common to all databases in a cluster (such as roles and tablespaces), use pg_dumpall"; ownership statements "will fail when the script is run unless it is started by a superuser (or the same user that owns all of the objects in the script)" ([pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)).
- The native-mode dump passes `--no-owner --no-privileges` because roles "only exist where the dump was made" (`packages/db/src/pglite.ts:288-296`). Inference: after such a restore, app schemas belong to the restoring user with no grants, and ownership has to be rebuilt from the server's own records.
- One app: `pg_dump -n` selects a schema and its objects, does not dump what they depend on ("no guarantee that the results… can be successfully restored by themselves"), and leaves out large objects ([pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)).
- Point-in-time recovery "can only support restoration of an entire database cluster, not a subset" ([Continuous Archiving](https://www.postgresql.org/docs/current/continuous-archiving.html)).

### On PGlite

- PGlite runs PostgreSQL's single-user mode and "is single user/connection" ([README at 0.5.8](https://raw.githubusercontent.com/electric-sql/pglite/%40electric-sql/pglite%400.5.8/README.md)); its start parameters begin with `--single` ([pglite.ts at 0.5.8](https://raw.githubusercontent.com/electric-sql/pglite/%40electric-sql/pglite%400.5.8/packages/pglite/src/pglite.ts)).
- The default user is `postgres` (`PGUSER = options.username ?? 'postgres'`), and with the `username` option PGlite runs `SET ROLE <username>` after startup (same file). The repository's tests note that "PGlite's user is a superuser" (`packages/engine/test/database-tools.test.ts:41`).
- Supported, by upstream's own test at 0.5.8: `CREATE USER`, `ALTER TABLE … OWNER TO`, a session under that role reporting it as `current_user`, "permission denied for table test" on a table it has no rights on, reads of a table it owns, and `CREATE DATABASE … OWNER` with the `database` option ([user.test.ts at 0.5.8](https://raw.githubusercontent.com/electric-sql/pglite/%40electric-sql/pglite%400.5.8/packages/pglite/tests/user.test.ts)).
- Not asserted upstream: the same test's check that `SET ROLE postgres` is refused is commented out with "TODO!" (same file). Inference: since the `username` mode is itself `SET ROLE` over the `postgres` session, returning to `postgres` is expected to work there as on a server.
- Schemas and `GRANT`: no PGlite document read restricts them; the default start parameters set `search_path=public` (pglite.ts above).
- Row-level security: no upstream document or test was found that exercises it; see "What could not be established".
- Timeouts: PGlite accepts the settings (the repository sets and shows `statement_timeout` on it, `packages/db/test/timeouts.test.ts:31-43`), and the repository's timeout assertions run on a real server only, with the reason "PGlite is one session, and runs no timers" (`packages/db/test/timeouts.test.ts:45`). Emscripten emulates `setitimer` with timers fired from the JavaScript event loop or from `_emscripten_yield` ([setitimer.c](https://raw.githubusercontent.com/emscripten-core/emscripten/main/system/lib/libc/musl/src/signal/setitimer.c)).
- One session: locks between sessions cannot be exercised (`packages/engine/test/outbox.test.ts:833`, `packages/engine/test/lock-fixtures.ts:7`). Inference: a login role per app cannot be tested there, only the `SET ROLE` path.
- Inference for native mode: untrusted SQL runs on the server's only connection, in the server's process, as a session whose real user is a superuser, and a slow statement holds every other query until it ends.
- Dumps: PGlite's `pg_dump` takes pg_dump arguments, with `-U postgres` hard-coded ([pglite-tools](https://pglite.dev/docs/pglite-tools)).

## B. Shared tables keyed by `org_id` and app id, records as `jsonb`, with a query API

- Inference: the server writes every statement and binds every value, so none of option A's confinement surface exists; the app's schema is metadata the server validates.
- Inference from the codebase facts above: the tables are ordinary tenant tables. They carry `org_id`, pass the existing test, leave with the workspace by cascade, live in the existing migrations, use the existing pool and behave the same on PGlite.
- `jsonb` "is stored in a decomposed binary format… significantly faster to process" and supports indexing ([JSON Types](https://www.postgresql.org/docs/current/datatype-json.html)).
- The default GIN operator class supports key-exists, containment (`@>`) and jsonpath match operators; `jsonb_path_ops` supports fewer operators and "is usually much smaller"; "targeted expression indexes are likely to be smaller and faster to search than a simple index" ([JSON Types](https://www.postgresql.org/docs/current/datatype-json.html)).
- "Any update acquires a row-level lock on the whole row. Consider limiting JSON documents to a manageable size" ([JSON Types](https://www.postgresql.org/docs/current/datatype-json.html)); a field is at most 1 GB ([Limits](https://www.postgresql.org/docs/current/limits.html)); "most operations on a TOASTed field will read or write the whole value as a unit" ([Large Objects](https://www.postgresql.org/docs/current/lo-intro.html)).
- Precedent: Convex's open-source backend keeps every user table's documents in one `documents` table (`table_id`, `id`, `ts`, `json_value`, plus `instance_name` in multi-tenant mode) and every index entry in one `indexes` table (`index_id`, `key_prefix`, `key_sha256`, `document_id`) ([convex-backend sql.rs](https://raw.githubusercontent.com/get-convex/convex-backend/main/crates/postgres/src/sql.rs)). Inference: per-app indexes can be rows in a generic index table instead of DDL on a shared table.
- Size: `pg_column_size` "shows the number of bytes used to store any individual data value" ([Database Object Size Functions](https://www.postgresql.org/docs/current/functions-admin.html)). Inference: the server can count bytes per app exactly as it writes and refuse a write that would pass the cap, before it happens.
- Migrations. Inference: a schema change is a metadata change plus a transform of existing rows that the server runs; it rolls back with its transaction like any data change; there is no DDL.
- Deletion, backup, export. Inference: rows go by cascade or by `org_id` and app id; they are in every `pg_dump`; one app's export is a query the server serialises.
- Costs. Inference: the query API is the product's to design (filters, ordering, pagination, aggregates, relations between an app's tables, uniqueness), and whatever it lacks, apps cannot do; agents write against that API instead of SQL they already know.
- Vendor remarks on shared tables: "over time, as your app scales, meeting requirements within a shared schema setup becomes increasingly challenging" ([Neon multitenancy](https://neon.com/docs/guides/multitenancy)); row-based sharding "requires making sure that all tables in the schema have the distribution column and that all queries in the application filter by it" and "all tenants must share the same schema" ([sharding models](https://learn.microsoft.com/en-us/azure/cosmos-db/postgresql/concepts-sharding-models)).

## C. A SQLite database per app, as a file or as a blob in PostgreSQL

### The model being compared with

- Executor's docs: `.sql` files in `migrations/` provision a SQLite database for the app; pending migrations are applied "in numeric order inside one transaction" at deploy and "if a migration fails, nothing is applied and the previous version stays active"; applied migrations are recorded "by order, filename, and content hash"; queries get a read-only handle whose every call "runs in a transaction that always rolls back"; limits are 100 KB per statement, 2 MB per string, BLOB or row, 100 columns per table and 100 bound values; "callers of an app share its database" ([Executor storage doc](https://github.com/UsefulSoftwareCo/executor/blob/b2efc7678a076069feef9e947e25521207fe3749/apps/docs/content/authoring/storage.mdx)).
- Cloudflare's SQLite-backed Durable Objects: 10 GB per object on the paid plan, 100 KB per statement, 100 columns; `sql.exec()` "cannot execute transaction-related statements like `BEGIN TRANSACTION` or `SAVEPOINT`"; point-in-time recovery to "any point in time in the past 30 days" ([limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [SQLite storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)).

### Confining untrusted SQL in SQLite

- SQLite's own list for applications that take untrusted SQL: set `SQLITE_DBCONFIG_DEFENSIVE`; reduce limits with `sqlite3_limit()`; use `sqlite3_set_authorizer()` "to limit the scope of SQL that will be processed"; use `sqlite3_progress_handler()` or `sqlite3_interrupt()` to stop long statements; cap memory with `sqlite3_hard_heap_limit64()` ([Defense Against The Dark Arts](https://sqlite.org/security.html)).
- Bun's typed API for `bun:sqlite` declares none of these: no authorizer, progress handler, limit, interrupt or busy timeout. It declares `run`, `query`, `prepare`, `transaction`, `serialize`, `deserialize`, `loadExtension`, `fileControl` and user-defined functions ([bun-types sqlite.d.ts](https://raw.githubusercontent.com/oven-sh/bun/main/packages/bun-types/sqlite.d.ts), [Bun SQLite docs](https://bun.com/docs/runtime/sqlite)).
- `ATTACH DATABASE` takes a filename with "the same semantics as the filename argument to `sqlite3_open()`"; creating a file and opening one for writing through `ATTACH` are enabled by default and switched off only through `sqlite3_db_config` ([ATTACH](https://sqlite.org/lang_attach.html), [database configuration options](https://sqlite.org/c3ref/c_dbconfig_defensive.html)). Up to 10 databases can be attached by default ([Limits](https://sqlite.org/limits.html)).
- `db.run()` executes multi-statement strings; `db.transaction()` requires a synchronous function ([Bun SQLite docs](https://bun.com/docs/runtime/sqlite)).
- Inference: with `bun:sqlite` as shipped, untrusted SQLite SQL can attach or create other files the process can reach, and runs synchronously with no built-in time or memory limit. Closing that takes a SQLite-dialect statement check written for the purpose (libpg-query parses PostgreSQL, not SQLite), running each app's database in a worker that can be terminated, or a different SQLite binding.
- Inference: what this option does give is distance. An app's SQL has no connection to the main database, so roles, catalogs, advisory locks and `NOTIFY` are out of reach by construction.

### Where the database lives

- "All processes using a database must be on the same host computer; WAL does not work over a network filesystem" ([WAL](https://sqlite.org/wal.html)). On network filesystems, locking has "been known to operate incorrectly… This has led to database corruption", and SQLite's advice is "if your data is separated from the application by a network, you want to use a client/server database" ([SQLite Over a Network](https://sqlite.org/useovernet.html)).
- Inference: with several replicas and no shared disk, a file on one replica's disk is invisible to the others, so either one replica owns each app (routing, and a move when it goes away) or the database is loaded from shared storage on use. The repository already documents one "one replica, or sticky connections" constraint elsewhere (`SELF_HOSTING.md:287`).
- Bun's own notes: on Linux and Windows "Bun statically links its own SQLite build"; on macOS it uses the system's SQLite, whose build "doesn't support extensions"; in WAL mode with `synchronous = NORMAL`, "a power loss can lose the last commits, but it cannot corrupt the database" ([Bun SQLite docs](https://bun.com/docs/runtime/sqlite)).

### As a blob in PostgreSQL

- `sqlite3_serialize` returns "a copy of the disk file"; `bun:sqlite` exposes it as `db.serialize()` and loads one with `Database.deserialize()` ([sqlite3_serialize](https://sqlite.org/c3ref/serialize.html), [Bun SQLite docs](https://bun.com/docs/runtime/sqlite)).
- A PostgreSQL field holds at most 1 GB ([Limits](https://www.postgresql.org/docs/current/limits.html)); large objects hold up to 4 TB and allow "reading and updating portions… efficiently, while most operations on a TOASTed field will read or write the whole value as a unit" ([Large Objects](https://www.postgresql.org/docs/current/lo-intro.html)).
- Inference: as a `bytea` value, each save writes the whole database image again (and its WAL), each open reads it whole into the process's memory, and the app's size is capped at 1 GB or lower by choice. Large objects avoid the rewrite but live in `pg_largeobject`, outside `pg_dump -n` (above).
- Inference: durability is the last saved blob; writes since then exist only on the replica that holds the open database. Two replicas that load the same blob and save it back overwrite each other unless a lock or a version column decides.
- The repository's current Postgres blob table stores base64 text and is meant for small artifacts (`packages/db/src/schema/storage.ts:22-41`); its bucket and local-folder stores are the other homes for a file (`docs/adr/0019-file-storage-and-artifacts.md`).
- SQLite's own ceilings are far above these: 4,294,967,294 pages per database, 1,000,000,000 bytes per string or BLOB by default ([Limits](https://sqlite.org/limits.html)).

### The other criteria

- Size. Inference: the file's or the serialisation's length, exact, checked at save.
- Migrations: Executor's model above, in one SQLite transaction.
- Connections and catalogs. Inference: no PostgreSQL roles, schemas or relations per app; one row (or object key) per app.
- Deletion. Inference: the app's row cascades with the workspace; files leave with the existing file purge by key prefix (`docs/adr/0019-file-storage-and-artifacts.md`).
- Backup. Inference: a blob in PostgreSQL is inside every `pg_dump` and makes it larger by every app's full image; files on disk or in a bucket are outside it. One app's export is the SQLite file.
- Tests. Inference: `bun:sqlite` runs in memory with nothing to install and is independent of PGlite; the repository already imports it for a lock file (`packages/db/src/pglite.ts:1`, `100-119`).
- Dialect. Inference: apps would speak SQLite while the rest of the product, its database connector and its guard speak PostgreSQL; an app's data cannot be joined to workspace data in SQL.

## D. What other multi-tenant products do

- **A database or an instance per tenant.** Neon: "we recommend setting up one project per user", for isolation, independent scaling and per-customer point-in-time recovery, with "empty projects are virtually free thanks to Neon's scale-to-zero feature" ([Neon multitenancy](https://neon.com/docs/guides/multitenancy)). Supabase describes a project as services that "talk to a single Postgres instance" which the customer can "access… and use… with full privileges" ([Supabase architecture](https://supabase.com/docs/guides/getting-started/architecture)). The PostgreSQL manual itself recommends separate databases for "unrelated projects or users that should be, for the most part, unaware of each other", and schemas for interrelated ones ([Overview of databases](https://www.postgresql.org/docs/current/manage-ag-overview.html)).
- **The same idea on one cluster** costs: `CREATEDB`, a statement that "cannot be executed inside a transaction block", and "it is not possible to access more than one database per connection" ([CREATE DATABASE](https://www.postgresql.org/docs/current/sql-createdatabase.html), [Overview of databases](https://www.postgresql.org/docs/current/manage-ag-overview.html)). The manual adds that databases in one cluster share the WAL and "are closely bound from the database administrator's point-of-view". Size is native (`pg_database_size`). Inference: a pool per database, and on PGlite one instance per database.
- **Shared tables, tenant column, session context.** Nile: tenant-aware tables carry `tenant_id`, and `set nile.tenant_id = '…'` "is equivalent to pointing the connection to a specific tenant DB" ([Nile tenant isolation](https://www.thenile.dev/docs/tenant-virtualization/tenant-isolation)). Supabase's API roles (`anon`, `authenticated`, `service_role` "to bypass Row Level Security") are switched by PostgREST ([Supabase roles](https://supabase.com/docs/guides/database/postgres/roles)). In the pages read, tenants do not define tables of their own in this model.
- **Schema per tenant across nodes.** Citus 12: "tenants can have heterogeneous schemas", "fewer tenants per node compared to row-based sharding", 1 to 10k tenants ([sharding models](https://learn.microsoft.com/en-us/azure/cosmos-db/postgresql/concepts-sharding-models)).
- **Generic document tables under an own query engine.** Convex (option B's precedent, above).
- **SQLite per tenant.** Cloudflare D1 "is designed for horizontal scale out across multiple, smaller (10 GB) databases", such as one per user or tenant ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)); Durable Objects and Executor above.
- **A PGlite per app** (a PostgreSQL-dialect form of C). PGlite can save and load a whole data directory as a tarball (`dumpDataDir`, `loadDataDir`), which the tests already use (`packages/db/test/pglite.ts:28`, `49-63`). The repository measured that dumps "of 200 and 300 MB peaked at 2.8 and 4 GB" of memory (`docs/adr/0060-one-command-install.md:46`). Memory per idle instance was not established.

## What could not be established

1. **Row-level security on PGlite 0.5.8.** No upstream document or test was found that exercises policies under `SET ROLE`. Third-party reports exist but are not primary, and nothing was run here.
2. **Timeouts on PGlite.** No upstream statement says whether `statement_timeout`, `lock_timeout` or `idle_in_transaction_session_timeout` ever fire. The repository's own test says PGlite "runs no timers". No query-cancel API was found in the PGlite source read.
3. **Whether a PGlite session under `SET ROLE` can be kept from `RESET ROLE`.** Upstream's assertion for it is a commented-out TODO.
4. **`RESET ROLE` inside a function or `DO` block.** The manual forbids `SET ROLE` only in `SECURITY DEFINER` functions; behaviour in other function bodies was not read from a source.
5. **The context of the timeout settings.** That any user can change `statement_timeout` and its siblings is derived from the manual's wording pattern, not read from `pg_settings`.
6. **The privilege needed to create a large object.** The pages read do not say.
7. **Cost of thousands of schemas and roles.** The manual gives limits on relations and databases only. No source read gives memory per backend, autovacuum behaviour, or `pg_dump` and `DROP SCHEMA` times at that scale, nor whether any release since the 2019 thread bounds the catalog caches.
8. **PgBouncer and `SET LOCAL`.** Its feature table lists session-level `SET` as unsupported in transaction pooling and does not mention `SET LOCAL` inside a transaction.
9. **Hosted PostgreSQL.** Whether managed providers give the customer's user `CREATEROLE` and the right to revoke `PUBLIC` defaults was not checked; option A needs both.
10. **`bun:sqlite` internals.** Whether it sets `SQLITE_DBCONFIG_DEFENSIVE` or lowers any limit, and which SQLite version Bun 1.4.4 embeds, were not established; the binding's source was not found at the path tried.
11. **How Executor keeps app SQLite on a self-hosted install** (file, volume or otherwise): its storage doc says it works there and not how.
12. **Planner statistics for values inside `jsonb`**, and measured write and WAL cost of saving a SQLite image as `bytea`: not read from a source, not measured.
13. **PGlite `pg_dump -n`.** The docs say pg_dump arguments pass through; no example or test of a single-schema dump was read.
14. **Version drift.** The manual pages read were PostgreSQL 19; differences from 18 on the cited points were not checked page by page.
