// Throwaway measuring code: the App database's design as the SQL a server would run. Nothing here is product code.
// Each step is one statement with the reason it is there, so a run can print every grant the design takes.
import { type Db, errOf, SERVER_DB, SERVER_ROLE } from "./lib";

export type Step = { why: string; sql: string };
export const RT = "apprt"; // the schema that holds every app's definer functions; the server's
const id = (s: string) => `"${s.replaceAll('"', '""')}"`;
export const schemaOf = (app: string) => `app_${app}`;
export const roleOf = (app: string) => `app_${app}`;
export const fn = (app: string, kind: "rows" | "run" | "read") => `${RT}.${id(`${app}_${kind}`)}`;

/** What the server does once, as its own role. */
export const serverSetup = (db = SERVER_DB): Step[] => [
  { why: "a schema of the server's for the functions", sql: `create schema if not exists ${RT}` },
  { why: "nobody else looks into it", sql: `revoke all on schema ${RT} from public` },
  { why: "no role makes temp tables", sql: `revoke temporary on database ${id(db)} from public` },
  { why: "nobody makes things in public (the default since 15)", sql: "revoke create on schema public from public" },
  {
    why: "the server's own record of apps",
    sql: "create table if not exists public.apps(id text primary key, org_id text not null, created_at timestamptz not null default now())",
  },
  {
    why: "a receipt per write of a Step",
    sql: `create table if not exists public.app_step_writes(
      app_id text not null, org_id text not null, execution_id text not null, step text not null, position int not null,
      result jsonb, primary key (app_id, execution_id, step, position))`,
  },
];

/** The settings pinned on every definer function, whatever the session has. */
export const PINS = (app: string, extra: string[] = []) =>
  [`set search_path = ${id(schemaOf(app))}, pg_temp`, "set standard_conforming_strings = on", ...extra].join("\n  ");

export const functionsOf = (app: string, pins = PINS(app)): { name: string; args: string; create: string }[] => [
  {
    name: fn(app, "rows"),
    args: "(text)",
    create: `create or replace function ${fn(app, "rows")}(q text) returns setof jsonb
  language plpgsql security definer
  ${pins}
  as $f$ declare r record; begin for r in execute q loop return next to_jsonb(r); end loop; end $f$`,
  },
  {
    name: fn(app, "run"),
    args: "(text)",
    create: `create or replace function ${fn(app, "run")}(q text) returns bigint
  language plpgsql security definer
  ${pins}
  as $f$ declare n bigint; begin execute q; get diagnostics n = row_count; return n; end $f$`,
  },
];

/** An app's role, schema and functions, made by a role that may create roles and is not a superuser. */
export function provision(app: string, server = SERVER_ROLE): Step[] {
  const role = id(roleOf(app));
  const schema = id(schemaOf(app));
  const steps: Step[] = [
    { why: "the app's role: no login, inherits nothing", sql: `create role ${role} nologin noinherit` },
    { why: "the server may become it (needed to hand anything over)", sql: `grant ${role} to ${id(server)} with set true, inherit false` },
    { why: "the app's schema, owned by its role", sql: `create schema ${schema} authorization ${role}` },
    { why: "the role may own a function in the server's schema, and name it to grant on it", sql: `grant create, usage on schema ${RT} to ${role}` },
  ];
  for (const f of functionsOf(app)) {
    steps.push({ why: "the definer function, made by the server", sql: f.create });
    steps.push({ why: "only the server calls it", sql: `revoke all on function ${f.name}${f.args} from public` });
    steps.push({ why: "handed to the app's role, so it runs as that role", sql: `alter function ${f.name}${f.args} owner to ${role}` });
    steps.push({
      why: "the server may call it: granted as the new owner, since a grant made before the hand-over goes with it",
      sql: `begin; set local role ${role}; grant execute on function ${f.name}${f.args} to ${id(server)}; commit`,
    });
  }
  steps.push({ why: "the role makes and sees nothing more in the server's schema", sql: `revoke create, usage on schema ${RT} from ${role}` });
  steps.push({ why: "the server's record", sql: `insert into public.apps(id, org_id) values ('${app}', 'org_${app}') on conflict do nothing` });
  return steps;
}

/** Permanent deletion: the schema, the functions and the role. */
export const dropApp = (app: string): Step[] => [
  ...functionsOf(app).map((f) => ({ why: "the function goes", sql: `drop function if exists ${f.name}${f.args}` })),
  {
    why: "the schema and everything in it, as its owner: the server does not own it and inherits nothing",
    sql: `begin; set local role ${id(roleOf(app))}; drop schema if exists ${id(schemaOf(app))} cascade; commit`,
  },
  { why: "the role", sql: `drop role if exists ${id(roleOf(app))}` },
  { why: "the server's record", sql: `delete from public.apps where id = '${app}'` },
];

/**
 * After a restore without owners (or any drift): each app's role, ownership and functions made again from the server's
 * own list of apps. Safe to run on a healthy database.
 */
export async function rebuild(db: Db, apps: string[], server = SERVER_ROLE): Promise<{ statements: number; failed: string[] }> {
  let statements = 0;
  const failed: string[] = [];
  const run = async (sql: string) => {
    statements++;
    try {
      await db.exec(sql);
    } catch (e) {
      failed.push(`${sql.slice(0, 80)} -> ${errOf(e)}`);
      if (sql.startsWith("begin")) await db.exec("rollback");
    }
  };
  for (const s of serverSetup(db.engine === "pglite" ? "postgres" : SERVER_DB).slice(0, 4)) await run(s.sql);
  for (const app of apps) {
    const role = id(roleOf(app));
    const schema = schemaOf(app);
    const [{ has }] = await db.q("select exists(select 1 from pg_roles where rolname = $1) as has", [roleOf(app)]);
    if (!has) await run(`create role ${role} nologin noinherit`);
    await run(`grant ${role} to ${id(server)} with set true, inherit false`);
    await run(`create schema if not exists ${id(schema)}`);
    // What is in the schema changes hands first: once the schema is the role's, the server can no longer name what is in it.
    const [{ mine }] = await db.q("select pg_get_userbyid(nspowner) = current_user as mine from pg_namespace where nspname = $1", [schema]);
    if (mine) {
      // The new owner of a table must be able to create in its schema, so the role gets that before the schema is its own.
      await run(`grant create, usage on schema ${id(schema)} to ${role}`);
      const rels = await db.q(
        `select c.relname, c.relkind,
           exists(select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i') and d.refclassid = 'pg_class'::regclass) as owned
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = $1 and c.relkind in ('r','v','S','p','m') and pg_get_userbyid(c.relowner) <> $2 order by c.relkind = 'S', c.relname`,
        [schema, roleOf(app)],
      );
      for (const r of rels) {
        // A sequence owned by a column follows its table and refuses a change of its own.
        if (r.relkind === "S" && r.owned) continue;
        const word = r.relkind === "v" ? "view" : r.relkind === "S" ? "sequence" : r.relkind === "m" ? "materialized view" : "table";
        await run(`alter ${word} ${id(schema)}.${id(r.relname)} owner to ${role}`);
      }
      await run(`alter schema ${id(schema)} owner to ${role}`);
    }
    await run(`grant create, usage on schema ${RT} to ${role}`);
    for (const f of functionsOf(app)) {
      // Dropped first: a function the role already owns cannot be replaced by the server.
      await run(`drop function if exists ${f.name}${f.args}`);
      await run(f.create);
      await run(`revoke all on function ${f.name}${f.args} from public`);
      await run(`alter function ${f.name}${f.args} owner to ${role}`);
      await run(`begin; set local role ${role}; grant execute on function ${f.name}${f.args} to ${id(server)}; commit`);
    }
    await run(`revoke create, usage on schema ${RT} from ${role}`);
  }
  return { statements, failed };
}

/** Runs steps one by one and says what each did. */
export async function runSteps(db: Db, steps: Step[], print = false): Promise<string[]> {
  const refused: string[] = [];
  for (const s of steps) {
    try {
      await db.exec(s.sql);
      if (print) console.log(`ran     | ${s.why} | ${s.sql.replace(/\s+/g, " ").slice(0, 110)}`);
    } catch (e) {
      refused.push(`${s.sql.replace(/\s+/g, " ").slice(0, 90)} -> ${errOf(e)}`);
      if (s.sql.startsWith("begin")) await db.exec("rollback");
      if (print) console.log(`REFUSED | ${s.why} | ${s.sql.replace(/\s+/g, " ").slice(0, 110)} | ${errOf(e)}`);
    }
  }
  return refused;
}
