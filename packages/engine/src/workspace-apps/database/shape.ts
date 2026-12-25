/**
 * How an app's database is made and dropped (ADR 0404 §1, §5): a schema that is one role's, and a few functions of that
 * role's in a schema no app's role may look into. The server's user needs to create roles and nothing more; it never
 * inherits an app's role, so it can name no table of an app's without becoming the app.
 *
 * Every name here is the server's own, made of an id, so it stands in a statement's text.
 */
import { createHash } from "node:crypto";
import { type Executor, rowsOf, type SQL, sql, type Transaction } from "@agenteschat/db";
import { BusyJobError } from "../../outbox";
import { openOrgText } from "../../standing-open";
import { holdsCopy, RETIRED_STATE } from "../listeners/holds";

/** The schema of every app's functions. The apps' login role may use it, and no app's role. */
export const FUNCTIONS_SCHEMA = "agentes_apps_run";

/**
 * Taken by everything that changes a shape: two that hand over at once would change the functions' schema's grants under
 * each other. After the workspace's row and the app's, where a transaction holds those too.
 */
const SHAPES_LOCK = 4_242_062;
export const lockShapes = (tx: Transaction) => tx.execute(sql`select pg_advisory_xact_lock(${SHAPES_LOCK}::bigint)`);

/**
 * The backup service's `pg_dump` holds it, shared, while it runs (`deploy/backup/backup.sh`): a dump that listed a table,
 * or a function, fails once that is gone.
 */
export const BACKUP_LOCK = 4_242_063;
const BACKUP_WAIT_MS = 60_000;
/** A job that meets it is due again without having lost a try. */
export class BackupRunning extends BusyJobError {
  constructor() {
    super("a backup of the database is running", BACKUP_WAIT_MS);
  }
}
/**
 * Before anything of an app's is taken away, until the transaction ends: no backup of the service's begins meanwhile.
 * Throws `BackupRunning` where one runs. After `lockShapes`, so that only a backup may be in the way.
 */
export async function takeBackupTurn(tx: Transaction) {
  const [row] = rowsOf<{ mine: boolean }>(
    await tx.execute(sql`select pg_try_advisory_xact_lock(${BACKUP_LOCK}::bigint) as mine`),
  );
  if (!row?.mine) throw new BackupRunning();
}

export const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

export interface AppDatabaseNames {
  /** Of the schema, and of the role it belongs to. */
  schema: string;
  /** `run(q)`: the rows a statement counted. */
  run: string;
  /** `rows(q, rows, bytes)`: the types of its columns, their names, then its rows, up to so many of each. */
  rows: string;
  /** `plan(q)`: the lines of how PostgreSQL would run a statement, which it doesn't. */
  plan: string;
}

/** The names of the database whose record has this id. */
export function namesOf(id: string): AppDatabaseNames {
  const hex = id.replaceAll("-", "");
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error("not the id of an app's database");
  const schema = `app_${hex}`;
  return { schema, run: `${schema}_run`, rows: `${schema}_rows`, plan: `${schema}_plan` };
}
/** Its schema's name, and its role's, in a statement of the server's: `id` is the record's. */
export const schemaNameOf = (id: SQL) => sql`'app_' || replace(${id}::text, '-', '')`;
/** What `namesOf` makes, for reading the catalog. */
export const SCHEMA_PATTERN = "^app_[0-9a-f]{32}$";

/** The login role of the apps' own connections. Roles are the whole cluster's, and another server may share it. */
export function loginRole(database: string): string {
  const name = `${database}_apps`;
  if (Buffer.byteLength(name) <= 63) return name;
  return `${createHash("sha256").update(database).digest("hex").slice(0, 32)}_apps`;
}

/** Raised by `rows` past what it was allowed, for the server to tell from an error of the statement's own. */
export const TOO_LARGE_STATE = "APBIG";

/** Pinned on both functions, so that neither what a name means nor how a value reads depends on the session. */
export const pinsOf = ({ schema }: AppDatabaseNames) => [
  ["search_path", `${quoted(schema)}, pg_temp`],
  ["standard_conforming_strings", "on"],
  ["bytea_output", "hex"],
  ["TimeZone", "UTC"],
  ["DateStyle", "ISO, MDY"],
  ["IntervalStyle", "postgres"],
  ["extra_float_digits", "1"],
];

/** Runs nothing unless it runs as its app's role. The operator is named in full: a cast let an app's own one in. */
const guard = (schema: string) =>
  `if current_user operator(pg_catalog.<>) '${schema}'::pg_catalog.name then raise exception 'this function runs only as its app''s role' using errcode = '42501'; end if;`;

const runSource = (schema: string) => `
declare n bigint;
begin
  ${guard(schema)}
  execute q;
  get diagnostics n = row_count;
  return n;
end
`;

/**
 * Every value leaves as text and by its place: as JSON objects two columns of one name would become one, and through a
 * cursor the statement would run as whoever reads it.
 */
const rowsSource = (schema: string) => `
declare
  r record;
  j json;
  line text;
  n bigint := 0;
  size bigint := 0;
begin
  ${guard(schema)}
  if exists (select 1 from pg_catalog.pg_prepared_statements where name = '~q') then execute 'deallocate "~q"'; end if;
  execute 'prepare "~q" as ' || q;
  return next (select to_json(result_types::text[])::text from pg_catalog.pg_prepared_statements where name = '~q');
  for r in execute 'execute "~q"' loop
    j := row_to_json(r);
    if n = 0 then
      return next to_json(array(select k from json_object_keys(j) with ordinality as t(k, i) order by i))::text;
    end if;
    line := to_json(array(select e.value from json_each_text(j) with ordinality as e(key, value, i) order by i))::text;
    n := n + 1;
    size := size + octet_length(line);
    if n > max_rows then raise exception 'rows' using errcode = '${TOO_LARGE_STATE}'; end if;
    if size > max_bytes then raise exception 'bytes' using errcode = '${TOO_LARGE_STATE}'; end if;
    return next line;
  end loop;
  execute 'deallocate "~q"';
end
`;

/**
 * What a statement would do, and never what it did: its options are written here, without `ANALYZE`, which would run it.
 * PostgreSQL prepares no `EXPLAIN`, so `rows` can't bring one back.
 */
const planSource = (schema: string) => `
begin
  ${guard(schema)}
  return query execute 'explain (analyze false, costs true, format text) ' || q;
end
`;

/** The functions of an app, as the server writes them: also what the standing check holds the stored ones to. */
export const FUNCTIONS = [
  { kind: "run", params: "q text", args: "text", returns: "bigint", source: runSource },
  {
    kind: "rows",
    params: "q text, max_rows bigint, max_bytes bigint",
    args: "text, bigint, bigint",
    returns: "setof text",
    source: rowsSource,
  },
  { kind: "plan", params: "q text", args: "text", returns: "setof text", source: planSource },
] as const;

/** Raised by `receipt` for a try that isn't the Step's any more. */
export const SUPERSEDED_STATE = "APOLD";

/**
 * The server's own function on the apps' connections, which alone may write a row of the server's there (ADR 0405 §2):
 * `receipt(step, claim, what, answer)`. With no answer it gives the one kept for `what`, if any; with one it keeps it, in
 * the transaction of the write it answers. The Step's row stays held as this try's until that ends, so a write of a try
 * that another took over is never kept. No app's role may call it, and none knows a claim.
 */
const RECEIPT = {
  name: "receipt",
  does: "for receipts",
  params: "a_step uuid, a_claim uuid, a_what uuid, a_answer text",
  args: "uuid, uuid, uuid, text",
  pins: [["search_path", "pg_catalog, pg_temp"]],
  source: `
begin
  perform 1 from public.workspace_app_execution_work w where w.id = a_step and w.claim = a_claim for share;
  if not found then raise exception 'superseded' using errcode = '${SUPERSEDED_STATE}'; end if;
  if a_answer is null then
    return (select r.answer from public.workspace_app_step_receipts r where r.step_id = a_step and r.what = a_what);
  end if;
  insert into public.workspace_app_step_receipts (step_id, what, org_id, answer)
    select s.id, a_what, s.org_id, a_answer from public.workspace_app_execution_steps s where s.id = a_step;
  return null;
end
`,
} as const;

/**
 * `still(app, over)`: `yes` where `over` is the app's live Version, or none is where it is null, and its workspace may work.
 * Asked by an app's migrations once they hold its lock: a Version goes live over the one its person looked at (ADR 0403
 * §6), and until they are kept no other goes live.
 */
const STILL = {
  name: "still",
  does: "for going live",
  params: "a_app uuid, a_over uuid",
  args: "uuid, uuid",
  pins: [["search_path", "pg_catalog, pg_temp"]],
  source: `
begin
  return (
    select 'yes' from public.workspace_apps a join public.organizations o on o.id = a.org_id
    where a.id = a_app and a.live_version_id is not distinct from a_over
      and ${openOrgText("o")});
end
`,
} as const;

/** `holds(copy, generation)`: raises for a copy of a Listener that isn't its key's any more (ADR 0407 §3). */
const HOLDS_COPY = {
  name: "holds",
  does: "for Listeners",
  params: "a_copy uuid, a_generation bigint",
  args: "uuid, bigint",
  pins: [["search_path", "pg_catalog, pg_temp"]],
  source: `
begin
  perform 1 from (${holdsCopy("a_copy", "a_generation")}) held;
  if not found then raise exception 'retired' using errcode = '${RETIRED_STATE}'; end if;
  return 'yes';
end
`,
} as const;

/** The server's own functions among the apps', beside the ones each app has. */
export const OWN_FUNCTIONS = [RECEIPT, STILL, HOLDS_COPY] as const;
type OwnFunction = (typeof OWN_FUNCTIONS)[number];

/** A call of one, on the apps' connection. */
const callOf = ({ name, args }: OwnFunction) =>
  `select ${FUNCTIONS_SCHEMA}.${name}(${args
    .split(", ")
    .map((type, i) => `$${i + 1}::${type}`)
    .join(", ")})`;
export const TAKE_RECEIPT = callOf(RECEIPT);
export const ASK_STILL = callOf(STILL);
export const ASK_HOLDS_COPY = callOf(HOLDS_COPY);

/** What is wrong with the stored one, as a query of one text (`wrong`) and no row where it is as the server writes it. */
export function ownFunctionFault(own: OwnFunction, login: string | null) {
  const pins = `{${own.pins.map(([setting, value]) => `"${setting}=${value}"`).join(",")}}`;
  return sql`
    select 'the server''s own function ' || ${own.does}::text || ' ' || case
        when f.oid is null then 'is missing'
        when f.owner <> current_user then 'belongs to ' || f.owner
        when f.grants is distinct from r.grants then 'is open to others, or closed to the apps'
        else 'is not as the server writes it' end as wrong
      from (select array(select g from unnest(array[current_user || ' EXECUTE', ${login}::text || ' EXECUTE']) g
          where g is not null order by g collate "C") as grants) r
      left join (
        select p.oid, pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.prosrc, p.proconfig, array(
            select pg_get_userbyid(a.grantee) || ' ' || a.privilege_type || case when a.is_grantable then '*' else '' end collate "C"
            from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a order by 1) as grants
          from pg_proc p where p.pronamespace = to_regnamespace(${FUNCTIONS_SCHEMA}) and p.proname = ${own.name}
            and oidvectortypes(p.proargtypes) = ${own.args}
      ) f on true
      where f.oid is null or f.owner <> current_user or not f.prosecdef or f.prosrc <> ${own.source}
        or f.proconfig is distinct from ${pins}::text[] or f.grants is distinct from r.grants`;
}

const run = (db: Executor, statement: string) => db.execute(sql.raw(statement));

/** Whether the server's user is a superuser, which needs no right to the functions' schema for a role it hands one to. */
async function isSuperuser(db: Executor): Promise<boolean> {
  const [row] = rowsOf<{ yes: boolean }>(
    await db.execute(sql`select rolsuper as yes from pg_roles where rolname = current_user`),
  );
  return row?.yes === true;
}

async function roleExists(db: Executor, name: string): Promise<boolean> {
  return rowsOf(await db.execute(sql`select 1 from pg_roles where rolname = ${name}`)).length > 0;
}

/** Takes from a role what neither an app's nor the apps' login role may do, whoever gave it that. */
async function takePowers(tx: Transaction, name: string) {
  const [has] = rowsOf<Record<string, boolean>>(
    await tx.execute(sql`
      select rolsuper as nosuperuser, rolcreaterole as nocreaterole, rolcreatedb as nocreatedb,
        rolbypassrls as nobypassrls, rolreplication as noreplication
      from pg_roles where rolname = ${name}`),
  );
  // Only the ones it has: to name some of them at all takes a superuser.
  const powers = Object.entries(has ?? {}).flatMap(([without, is]) => (is ? [without] : []));
  if (powers.length > 0) await run(tx, `alter role ${quoted(name)} ${powers.join(" ")}`);
}

/** Lets the server become a role it made, and never inherit what the role may do. */
export const mayBecome = (role: string) => `grant ${quoted(role)} to current_user with set true, inherit false`;

/**
 * Makes its functions and hands them to the app's role. The right this takes, to `create` in the functions' schema, is
 * given and taken back before the commit, so no other session ever sees the role with it.
 */
async function handOver(tx: Transaction, names: AppDatabaseNames, login: string | null) {
  const role = quoted(names.schema);
  const superuser = await isSuperuser(tx);
  if (!superuser) await run(tx, `grant create on schema ${FUNCTIONS_SCHEMA} to ${role}`);
  for (const { kind, params, args, returns, source } of FUNCTIONS) {
    const name = `${FUNCTIONS_SCHEMA}.${quoted(names[kind])}`;
    await run(tx, `drop function if exists ${name}(${args})`);
    const pins = pinsOf(names).map(([setting, value]) =>
      // A list of names is written as one, and anything else as a value.
      setting === "search_path" ? `set search_path = ${value}` : `set ${setting} = ${literal(value as string)}`,
    );
    await run(
      tx,
      `create function ${name}(${params}) returns ${returns} language plpgsql security definer ${pins.join(" ")} as ${literal(source(names.schema))}`,
    );
    await run(tx, `revoke all on function ${name}(${args}) from public`);
    if (login) await run(tx, `grant execute on function ${name}(${args}) to ${quoted(login)}`);
    await run(tx, `alter function ${name}(${args}) owner to ${role}`);
  }
  if (!superuser) await run(tx, `revoke create on schema ${FUNCTIONS_SCHEMA} from ${role}`);
}

/** Makes an app's role, schema and functions. `login`: null where no role logs in for the apps (PGlite). */
export async function createShape(tx: Transaction, names: AppDatabaseNames, login: string | null) {
  const role = quoted(names.schema);
  await run(tx, `create role ${role} nologin noinherit`);
  await run(tx, mayBecome(names.schema));
  await run(tx, `create schema ${role} authorization ${role}`);
  await handOver(tx, names, login);
}

/**
 * Makes an app's role, its ownership and its functions again, after a restore that brought none of them (roles don't
 * travel in a dump). What stands already stays as it is, the tables with their rows first of all.
 */
export async function rebuildShape(tx: Transaction, names: AppDatabaseNames, login: string | null) {
  const { schema } = names;
  const role = quoted(schema);
  if (!(await roleExists(tx, schema))) await run(tx, `create role ${role} nologin noinherit`);
  await takePowers(tx, schema);
  await run(tx, `alter role ${role} nologin noinherit`);
  await run(tx, `alter role ${role} reset all`);
  await run(tx, mayBecome(schema));
  await run(tx, `create schema if not exists ${role}`);
  const [owner] = rowsOf<{ mine: boolean }>(
    await tx.execute(
      sql`select pg_get_userbyid(nspowner) = current_user as mine from pg_namespace where nspname = ${schema}`,
    ),
  );
  if (owner?.mine) {
    // What is in the schema first: once that is the role's, the server can no longer name anything in it.
    await run(tx, `grant create, usage on schema ${role} to ${role}`);
    const relations = rowsOf<{ name: string; kind: string }>(
      await tx.execute(sql`
        select c.relname as name, case c.relkind when 'v' then 'view' when 'S' then 'sequence' else 'table' end as kind
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ${schema} and c.relkind in ('r', 'v', 'S') and pg_get_userbyid(c.relowner) = current_user
          -- A column's own sequence goes with its table.
          and not exists (
            select 1 from pg_depend d
            where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i')
              and d.refclassid = 'pg_class'::regclass)
        order by c.relkind = 'S', c.relname`),
    );
    for (const { name, kind } of relations) await run(tx, `alter ${kind} ${role}.${quoted(name)} owner to ${role}`);
    const enums = rowsOf<{ name: string }>(
      await tx.execute(sql`
        select t.typname as name from pg_type t join pg_namespace n on n.oid = t.typnamespace
        where n.nspname = ${schema} and t.typtype = 'e' and pg_get_userbyid(t.typowner) = current_user`),
    );
    for (const { name } of enums) await run(tx, `alter type ${role}.${quoted(name)} owner to ${role}`);
    await run(tx, `alter schema ${role} owner to ${role}`);
  }
  await handOver(tx, names, login);
}

/**
 * Drops an app's functions, schema and role, whatever else the role came to own or hold. As the app's role, which owns
 * them: the server's user can't as itself.
 */
export async function dropShape(tx: Transaction, names: AppDatabaseNames) {
  const role = quoted(names.schema);
  const exists = await roleExists(tx, names.schema);
  for (const { kind, args } of FUNCTIONS)
    await run(tx, `drop function if exists ${FUNCTIONS_SCHEMA}.${quoted(names[kind])}(${args})`);
  if (exists) {
    await run(tx, mayBecome(names.schema));
    await run(tx, `set local role ${role}`);
    await run(tx, `drop owned by ${role} cascade`);
    await run(tx, "reset role");
  }
  // One a restore left as the server's own.
  await run(tx, `drop schema if exists ${role} cascade`);
  if (!exists) return;
  // Roles are the whole cluster's: a copy of this database beside it has its app under the same one.
  const [elsewhere] = rowsOf(
    await tx.execute(sql`
      select 1 from pg_shdepend s where s.refclassid = 'pg_authid'::regclass and s.refobjid = to_regrole(${names.schema})
        and s.dbid not in (0, (select oid from pg_database where datname = current_database())) limit 1`),
  );
  if (!elsewhere) await run(tx, `drop role ${role}`);
}

/** Over a function among the apps': it is neither one of the server's own nor an app's. `args`: its `oidvectortypes`. */
export const isStray = (name: SQL, args: SQL) => sql`(
  (${name}, ${args}) not in (${sql.join(
    OWN_FUNCTIONS.map((own) => sql`(${own.name}, ${own.args})`),
    sql`, `,
  )})
  and (${name}, ${args}) not in (
    select ${schemaNameOf(sql`d.id`)} || '_' || f.kind, f.args from workspace_app_databases d
    cross join (values ${sql.join(
      FUNCTIONS.map((one) => sql`(${one.kind}, ${one.args})`),
      sql`, `,
    )}) f(kind, args)))`;

/**
 * Drops from among the apps' functions those the server never wrote, or wrote once and no longer does, as a dump may
 * bring them. One that isn't the server's user's, or that something needs, stays, and the standing check finds it.
 */
export async function dropStrayFunctions(tx: Transaction): Promise<string[]> {
  const strays = rowsOf<{ name: string; kind: string }>(
    await tx.execute(sql`
      select format('%I.%I(%s)', ${FUNCTIONS_SCHEMA}::text, p.proname, pg_get_function_identity_arguments(p.oid)) as name
      from pg_proc p where p.pronamespace = to_regnamespace(${FUNCTIONS_SCHEMA}) and p.proowner = to_regrole(current_user::text)
        and ${isStray(sql`p.proname`, sql`oidvectortypes(p.proargtypes)`)}
      order by 1`),
  );
  const dropped: string[] = [];
  if (strays.length > 0) await takeBackupTurn(tx);
  for (const { name } of strays)
    await tx
      .transaction((step) => run(step, `drop routine ${name}`))
      .then(
        () => dropped.push(name),
        () => {},
      );
  return dropped;
}

/** The functions' schema, closed to everyone but the server and the apps' login role. */
export async function createFunctionsSchema(tx: Transaction, login: string | null) {
  await run(tx, `create schema if not exists ${FUNCTIONS_SCHEMA}`);
  await run(tx, `revoke all on schema ${FUNCTIONS_SCHEMA} from public`);
  if (login) await run(tx, `grant usage on schema ${FUNCTIONS_SCHEMA} to ${quoted(login)}`);
  // Another server may be calling them now: one is made anew only where it isn't as it should be, and dropped first, so
  // that one somebody else came to own or opened to others is put right with it.
  for (const own of OWN_FUNCTIONS) {
    if (rowsOf(await tx.execute(ownFunctionFault(own, login))).length === 0) continue;
    const name = `${FUNCTIONS_SCHEMA}.${own.name}(${own.args})`;
    if (rowsOf(await tx.execute(sql`select 1 where to_regprocedure(${name}) is not null`)).length > 0)
      await takeBackupTurn(tx);
    await run(tx, `drop function if exists ${name}`);
    await run(
      tx,
      `create function ${FUNCTIONS_SCHEMA}.${own.name}(${own.params}) returns text language plpgsql security definer ${own.pins
        .map(([setting, value]) => `set ${setting} = ${value}`)
        .join(" ")} as ${literal(own.source)}`,
    );
    await run(tx, `revoke all on function ${name} from public`);
    if (login) await run(tx, `grant execute on function ${name} to ${quoted(login)}`);
  }
}

export interface AppsLogin {
  name: string;
  /** PostgreSQL's stored form of its password: as text it would stand in the log wherever statements are logged. */
  secret: string;
}

/**
 * What a server does once as it starts: the functions' schema, the apps' login role with its password and no setting of
 * its own (PostgreSQL lets any role change its own), and `public` with the right to temporary tables taken from everyone.
 */
export async function prepareServer(tx: Transaction, login: AppsLogin) {
  const role = quoted(login.name);
  if (!(await roleExists(tx, login.name))) await run(tx, `create role ${role} login noinherit`);
  await takePowers(tx, login.name);
  await run(tx, `alter role ${role} login noinherit password ${literal(login.secret)}`);
  await run(tx, `alter role ${role} reset all`);
  const databases = rowsOf<{ name: string }>(
    await tx.execute(sql`
      select d.datname as name from pg_db_role_setting s
      join pg_roles r on r.oid = s.setrole join pg_database d on d.oid = s.setdatabase
      where r.rolname = ${login.name}`),
  );
  for (const { name } of databases) await run(tx, `alter role ${role} in database ${quoted(name)} reset all`);
  await createFunctionsSchema(tx, login.name);
  const [here] = rowsOf<{ name: string }>(await tx.execute(sql`select current_database() as name`));
  await run(tx, `revoke temporary on database ${quoted(here?.name ?? "")} from public`);
  await run(tx, "revoke create, usage on schema public from public");
}
