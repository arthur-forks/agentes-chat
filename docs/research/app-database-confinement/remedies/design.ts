// Throwaway measuring code: the App database's design with its chosen remedies, as the SQL a server would run.
// Nothing here is product code. What differs from ../design.ts:
//   - a login role for app calls that holds USAGE on the functions' schema and EXECUTE on each app's functions;
//   - USAGE on schema public taken from everyone;
//   - every function refuses to run unless it runs as its app's role;
//   - an app is made, and made again, in one transaction;
//   - an answer leaves the function by position, two ways: a cursor, and an array of text for each row.
import { APPS_PASSWORD, APPS_ROLE, type Db, DB_NAME, errOf, SERVER_ROLE } from "./lib";

export const RT = "apprt"; // the schema that holds every app's definer functions; the server's
export const id = (s: string) => `"${s.replaceAll('"', '""')}"`;
export const schemaOf = (app: string) => `app_${app}`;
export const roleOf = (app: string) => `app_${app}`;
export type Kind = "run" | "open" | "rows" | "jrows" | "json";
export const KINDS: Kind[] = ["run", "open", "rows", "jrows", "json"];
export const fn = (app: string, kind: Kind) => `${RT}.${id(`${app}_${kind}`)}`;
export const ARGS: Record<Kind, string> = { run: "(text)", open: "(text, refcursor)", rows: "(text)", jrows: "(text)", json: "(text)" };

/** What the server does once, as its own user. */
export const serverSetup = (): string[] => [
  `create schema if not exists ${RT}`,
  `revoke all on schema ${RT} from public`,
  `revoke temporary on database ${id(DB_NAME)} from public`,
  "revoke create on schema public from public",
  "revoke usage on schema public from public",
  `do $$ begin if not exists (select 1 from pg_roles where rolname = '${APPS_ROLE}') then create role ${APPS_ROLE} login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; end if; end $$`,
  `alter role ${APPS_ROLE} password '${APPS_PASSWORD}'`,
  `grant usage on schema ${RT} to ${APPS_ROLE}`,
  "create table if not exists public.apps(id text primary key, org_id text not null, kind text not null default 'live', of_app text, created_at timestamptz not null default now())",
  `create table if not exists public.app_step_writes(
     app_id text not null, org_id text not null, execution_id text not null, step text not null, position int not null,
     result jsonb, primary key (app_id, execution_id, step, position))`,
  "create table if not exists public.server_secret(id int primary key, v text)",
  "insert into public.server_secret values (1, 'THE SERVER''S ROW') on conflict do nothing",
];

/** The settings pinned on every definer function, whatever the session has. */
export const PINS = (app: string) => [`search_path=${id(schemaOf(app))}, pg_temp`, "standard_conforming_strings=on"];
/** Settings that change how a value is written as text. Pinned too, a function's answer no longer depends on the session. */
export const TEXT_PINS = ["bytea_output = hex", "timezone = 'UTC'", "datestyle = 'ISO, MDY'", "intervalstyle = postgres", "extra_float_digits = 1"];
const pinsSql = (app: string, more: string[] = []) => [`set search_path = ${id(schemaOf(app))}, pg_temp`, "set standard_conforming_strings = on", ...more.map((m) => `set ${m}`)].join("\n  ");

/**
 * The function's own check: it refuses to run unless it is running as its app's role. Three spellings were tried:
 *   safe   the operator named in pg_catalog, the name given its type;
 *   plain  as one would write it;
 *   odd    through a type that has no operator of its own in pg_catalog, so one planted in the app's schema is exact.
 */
export type Check = "safe" | "plain" | "odd" | "none";
export const checkOf = (app: string, check: Check = "safe") =>
  check === "none"
    ? ""
    : `if ${
        check === "safe"
          ? `current_user operator(pg_catalog.<>) '${roleOf(app)}'::pg_catalog.name`
          : check === "plain"
            ? `current_user <> '${roleOf(app)}'`
            : `current_user::varchar <> '${roleOf(app)}'::varchar`
      } then raise exception 'this function runs only as its app''s role' using errcode = '42501'; end if; `;

/** The body of each function: what the standing check compares the stored source with. */
export const bodyOf = (app: string, kind: Kind, check: Check = "safe"): string => {
  const c = checkOf(app, check);
  if (kind === "run") return ` declare n bigint; begin ${c}execute q; get diagnostics n = row_count; return n; end `;
  if (kind === "open") return ` begin ${c}open c for execute q; return c; end `;
  if (kind === "json") return ` declare r record; begin ${c}for r in execute q loop return next to_jsonb(r); end loop; end `;
  // Every value turned to text here, by position. The first row out is the types, the second the names, then one per
  // row: an array of text (`rows`), or the same as a JSON array of strings and nulls (`jrows`).
  const out = (texts: string) => (kind === "rows" ? texts : `to_json(${texts})`);
  return ` declare r record; j json; n bigint := 0;
  begin ${c}
    if exists (select 1 from pg_catalog.pg_prepared_statements where name = '~q') then execute 'deallocate "~q"'; end if;
    execute 'prepare "~q" as ' || q;
    return next ${out("(select result_types::text[] from pg_catalog.pg_prepared_statements where name = '~q')")};
    for r in execute 'execute "~q"' loop
      j := row_to_json(r);
      if n = 0 then return next ${out("array(select k from json_object_keys(j) with ordinality as t(k, i) order by i)")}; end if;
      return next ${out("array(select e.value from json_each_text(j) with ordinality as e(key, value, i) order by i)")};
      n := n + 1;
    end loop;
    execute 'deallocate "~q"';
  end `;
};
const RETURNS: Record<Kind, string> = { run: "bigint", open: "refcursor", rows: "setof text[]", jrows: "setof json", json: "setof jsonb" };
const SIG: Record<Kind, string> = { run: "(q text)", open: "(q text, c refcursor)", rows: "(q text)", jrows: "(q text)", json: "(q text)" };

export const createFn = (app: string, kind: Kind, check: Check = "safe", morePins: string[] = []) =>
  `create function ${fn(app, kind)}${SIG[kind]} returns ${RETURNS[kind]}
  language plpgsql security definer
  ${pinsSql(app, morePins)}
  as $f$${bodyOf(app, kind, check)}$f$`;

/**
 * An app's role, schema and functions, as the statements of one transaction. The role is given the functions' schema,
 * handed its functions and loses the schema again before the commit, so no other session ever sees it with access.
 * `lock`: an advisory lock first, so two hand-overs never change the schema's grants at the same moment.
 */
export function handOver(app: string, opts: { check?: Check; kinds?: Kind[]; again?: boolean; lock?: boolean; org?: string; kindOf?: string; ofApp?: string; pause?: number; morePins?: string[] } = {}): string[] {
  const role = id(roleOf(app));
  const schema = id(schemaOf(app));
  const kinds = opts.kinds ?? KINDS;
  const steps: string[] = [];
  if (opts.lock) steps.push("select pg_advisory_xact_lock(4242062)");
  if (!opts.again) {
    steps.push(`create role ${role} nologin noinherit`);
    steps.push(`grant ${role} to ${id(SERVER_ROLE)} with set true, inherit false`);
    steps.push(`create schema ${schema} authorization ${role}`);
  }
  steps.push(`grant create, usage on schema ${RT} to ${role}`);
  if (opts.pause) steps.push(`select pg_sleep(${opts.pause})`);
  for (const k of kinds) {
    if (opts.again) steps.push(`drop function if exists ${fn(app, k)}${ARGS[k]}`);
    steps.push(createFn(app, k, opts.check, opts.morePins));
    steps.push(`revoke all on function ${fn(app, k)}${ARGS[k]} from public`);
    steps.push(`alter function ${fn(app, k)}${ARGS[k]} owner to ${role}`);
  }
  steps.push(`set local role ${role}`);
  for (const k of kinds) steps.push(`grant execute on function ${fn(app, k)}${ARGS[k]} to ${APPS_ROLE}`);
  steps.push("reset role");
  steps.push(`revoke create, usage on schema ${RT} from ${role}`);
  if (!opts.again)
    steps.push(`insert into public.apps(id, org_id, kind, of_app) values ('${app}', '${opts.org ?? `org_${app}`}', '${opts.kindOf ?? "live"}', ${opts.ofApp ? `'${opts.ofApp}'` : "null"}) on conflict do nothing`);
  return steps;
}

/** One transaction, one message to the server. */
export const inOne = (steps: string[]) => `begin;\n${steps.join(";\n")};\ncommit`;

export async function makeApp(db: Db, app: string, opts: Parameters<typeof handOver>[1] = {}): Promise<void> {
  try {
    await db.exec(inOne(handOver(app, opts)));
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}

/** Permanent deletion: the functions, the schema as the app's role, the role, the record, the receipts. */
export const dropApp = (app: string): string[] => [
  ...KINDS.map((k) => `drop function if exists ${fn(app, k)}${ARGS[k]}`),
  `begin; set local role ${id(roleOf(app))}; drop schema if exists ${id(schemaOf(app))} cascade; commit`,
  `drop role if exists ${id(roleOf(app))}`,
  `delete from public.app_step_writes where app_id = '${app}'`,
  `delete from public.apps where id = '${app}'`,
];

/**
 * After a restore without owners: each app's role, ownership and functions made again from the server's own list, one
 * transaction per app. Safe to run on a healthy database.
 */
export async function rebuild(db: Db, apps: string[], opts: { check?: Check; kinds?: Kind[]; lock?: boolean } = {}): Promise<{ statements: number; failed: string[]; ms: number }> {
  const t0 = performance.now();
  let statements = 0;
  const failed: string[] = [];
  for (const s of serverSetup().slice(0, 8)) {
    statements++;
    try {
      await db.exec(s);
    } catch (e) {
      failed.push(`${s.slice(0, 80)} -> ${errOf(e)}`);
    }
  }
  for (const app of apps) {
    const role = id(roleOf(app));
    const schema = schemaOf(app);
    const steps: string[] = [];
    if (opts.lock) steps.push("select pg_advisory_xact_lock(4242062)");
    const [{ has }] = await db.q("select exists(select 1 from pg_roles where rolname = $1) as has", [roleOf(app)]);
    if (!has) steps.push(`create role ${role} nologin noinherit`);
    steps.push(`grant ${role} to ${id(SERVER_ROLE)} with set true, inherit false`);
    steps.push(`create schema if not exists ${id(schema)}`);
    const [own] = await db.q("select pg_get_userbyid(nspowner) = current_user as mine from pg_namespace where nspname = $1", [schema]);
    if (!own || own.mine) {
      // What is in the schema changes hands first: once the schema is the role's, the server can no longer name what is in it.
      steps.push(`grant create, usage on schema ${id(schema)} to ${role}`);
      const rels = await db.q(
        `select c.relname, c.relkind,
           exists(select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i') and d.refclassid = 'pg_class'::regclass) as owned
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = $1 and c.relkind in ('r','v','S','p','m') and pg_get_userbyid(c.relowner) <> $2 order by c.relkind = 'S', c.relname`,
        [schema, roleOf(app)],
      );
      for (const r of rels) {
        if (r.relkind === "S" && r.owned) continue;
        const word = r.relkind === "v" ? "view" : r.relkind === "S" ? "sequence" : r.relkind === "m" ? "materialized view" : "table";
        steps.push(`alter ${word} ${id(schema)}.${id(r.relname)} owner to ${role}`);
      }
      const types = await db.q("select t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = $1 and t.typtype = 'e' and pg_get_userbyid(t.typowner) <> $2", [schema, roleOf(app)]);
      for (const t of types) steps.push(`alter type ${id(schema)}.${id(t.typname)} owner to ${role}`);
      steps.push(`alter schema ${id(schema)} owner to ${role}`);
    }
    steps.push(...handOver(app, { ...opts, again: true, lock: false }));
    statements += steps.length;
    try {
      await db.exec(inOne(steps));
    } catch (e) {
      failed.push(`${app} -> ${errOf(e)}`);
      await db.exec("rollback");
    }
  }
  return { statements, failed, ms: performance.now() - t0 };
}

export async function setup(db: Db): Promise<void> {
  for (const s of serverSetup()) await db.exec(s);
}

/** A table and a row for an app, made as its role. */
export async function seed(db: Db, app: string, table = "t", value = `${app} row`): Promise<void> {
  await db.exec(`begin; set local role ${id(roleOf(app))}; create table if not exists ${id(schemaOf(app))}.${table}(id int primary key, v text); insert into ${id(schemaOf(app))}.${table} values (1, '${value}') on conflict do nothing; commit`);
}
