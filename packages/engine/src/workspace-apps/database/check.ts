/**
 * The standing check (ADR 0404 §5): whether what keeps apps' statements apart still stands as the server made it. A few
 * reads of the catalog, over every app at once.
 */
import { type Executor, rowsOf, sql } from "@agenteschat/db";
import {
  FUNCTIONS,
  FUNCTIONS_SCHEMA,
  isStray,
  namesOf,
  OWN_FUNCTIONS,
  ownFunctionFault,
  pinsOf,
  SCHEMA_PATTERN,
  schemaNameOf,
} from "./shape";
import { LISTED_FUNCTIONS } from "./statement";

export interface Finding {
  /** The id of the database it was found in. Null: it is no one app's, and lets none run. */
  id: string | null;
  /** What is wrong, for the log and the operator: names of the server's own and of roles, nothing of an app's. */
  wrong: string;
  /** What is wrong is a right everyone has in this database, which its owner alone can take back. */
  open?: true;
}

/** In place of the id of a database that isn't made yet, or that is no one's. */
export const STAND_IN = "00000000-0000-0000-0000-000000000000";
const standIn = namesOf(STAND_IN);

/** Each function as the server would write it for `standIn`, whose schema's name the read puts the app's in place of. */
const kinds = JSON.stringify(
  FUNCTIONS.map(({ kind, args, source }) => ({
    kind,
    args,
    source: source(standIn.schema),
    // As the catalog keeps them: names without the quotes they don't need.
    pins: pinsOf(standIn).map(([setting, value]) => `${setting}=${value?.replaceAll('"', "")}`),
  })),
);

/** The first id PostgreSQL gives to what is made after its own: all of that is above. */
const FIRST_OWN_OID = 16_384;

/**
 * What an app's schema holds that no App migration makes, a query of `id` and `wrong` over `app`: a dump somebody wrote
 * to may bring any of it, and it would run, or change what is kept, as the app writes and reads. What a default, a check,
 * an index or a view calls is read from its stored form, as PostgreSQL records no use of its own functions.
 */
const PLANTED = sql`
    select distinct held.id, 'its schema holds ' || held.what || ', which no App migration makes' as wrong from (
      with space as (select a.id, a.name, n.oid as ns from app a join pg_namespace n on n.nspname = a.name),
        rel as (select s.id, s.ns, c.oid, c.relowner, c.relacl from space s join pg_class c on c.relnamespace = s.ns),
        piece as materialized (
          select id, ns, 'pg_class'::regclass as class, oid, null::text as tree from rel
          union all select r.id, r.ns, 'pg_attrdef'::regclass, d.oid, d.adbin::text from rel r join pg_attrdef d on d.adrelid = r.oid
          union all select r.id, r.ns, 'pg_rewrite'::regclass, w.oid, w.ev_action::text from rel r join pg_rewrite w on w.ev_class = r.oid
          union all select r.id, r.ns, 'pg_constraint'::regclass, k.oid, k.conbin::text from rel r join pg_constraint k on k.conrelid = r.oid
          union all select r.id, r.ns, null, null, concat(i.indexprs, i.indpred) from rel r join pg_index i on i.indexrelid = r.oid)
      select s.id, case d.classid when 'pg_proc'::regclass then 'a function' when 'pg_class'::regclass then 'a relation of another kind'
          when 'pg_type'::regclass then 'a type that is no enum' else 'something of ' || d.classid::regclass end as what
        from space s join pg_depend d on d.refclassid = 'pg_namespace'::regclass and d.refobjid = s.ns
        where not (d.classid = 'pg_class'::regclass and exists (select 1 from pg_class c where c.oid = d.objid and c.relkind in ('r', 'v', 'S')))
          and not (d.classid = 'pg_type'::regclass and exists (select 1 from pg_type t where t.oid = d.objid and t.typtype = 'e'))
      union all
      select r.id, 'a trigger' from rel r join pg_trigger t on t.tgrelid = r.oid where not t.tgisinternal
      union all
      select r.id, 'a rule' from rel r join pg_rewrite w on w.ev_class = r.oid where w.rulename <> '_RETURN'
      union all
      select r.id, 'a policy' from rel r join pg_policy p on p.polrelid = r.oid
      union all
      select r.id, 'a table that is a part of another' from rel r join pg_inherits i on r.oid in (i.inhrelid, i.inhparent)
      union all
      select r.id, 'a table that another schema''s refers to' from rel r
        join pg_constraint k on k.confrelid = r.oid and k.connamespace <> r.ns
      union all
      select r.id, 'a table open to others' from rel r where exists (
          select 1 from aclexplode(r.relacl) g where g.grantee <> r.relowner)
        or exists (select 1 from pg_attribute a, aclexplode(a.attacl) g where a.attrelid = r.oid and g.grantee <> r.relowner)
      union all
      select p.id, 'what uses something outside it' from piece p
        join pg_depend d on d.classid = p.class and d.objid = p.oid and d.refobjid >= ${FIRST_OWN_OID}
        where case d.refclassid
          when 'pg_namespace'::regclass then d.refobjid <> p.ns
          when 'pg_class'::regclass then not exists (select 1 from pg_class c where c.oid = d.refobjid and c.relnamespace = p.ns)
          when 'pg_type'::regclass then not exists (select 1 from pg_type t where t.oid = d.refobjid and t.typnamespace = p.ns)
          when 'pg_constraint'::regclass then not exists (select 1 from pg_constraint k where k.oid = d.refobjid and k.connamespace = p.ns)
          -- An update of the system's own languages brings new ones among PostgreSQL's.
          when 'pg_collation'::regclass then not exists (
            select 1 from pg_collation c where c.oid = d.refobjid and c.collnamespace = 'pg_catalog'::regnamespace)
          else true end
      union all
      select p.id, 'what calls a function off the server''s list' from piece p
        cross join lateral regexp_matches(p.tree, ':(?:funcid|aggfnoid|winfnoid) (\\d+)', 'g') called
        join pg_proc f on f.oid = called[1]::oid
        -- One that isn't volatile only computes, and a cast or an operator may be one of those.
        where f.provolatile = 'v' and f.proname <> all(${sql.param(`{${[...LISTED_FUNCTIONS].join(",")}}`)}::text[])
    ) held`;

/**
 * `login`: the apps' login role; null on PGlite, which has none and whose `public` stays open. `only`: what is wrong with
 * that database, and nothing of what concerns all.
 */
export async function findDrift(db: Executor, login: string | null, only?: string): Promise<Finding[]> {
  const mark = standIn.schema;
  const apps = sql`
    app as (select d.id, ${schemaNameOf(sql`d.id`)} as name from workspace_app_databases d
      ${only ? sql`where d.id = ${only}` : sql``}),
    kind as (select k.* from jsonb_to_recordset(${kinds}::jsonb) as k(kind text, args text, source text, pins text[])),
    fn as (
      select p.oid, p.proname, pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proconfig, p.prosrc,
        pg_get_function_identity_arguments(p.oid) as params, oidvectortypes(p.proargtypes) as args,
        array(select pg_get_userbyid(a.grantee) || ' ' || a.privilege_type || case when a.is_grantable then '*' else '' end collate "C"
          from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a order by 1) as grants
      from pg_proc p where p.pronamespace = to_regnamespace(${FUNCTIONS_SCHEMA})),
    want as (
      select a.id, a.name as role, k.kind, k.args, a.name || '_' || k.kind as proname,
        replace(k.source, ${mark}, a.name) as source,
        array(select replace(pin, ${mark}, a.name) from unnest(k.pins) pin) as pins,
        array(select g from unnest(array[a.name || ' EXECUTE', ${login}::text || ' EXECUTE']) g where g is not null order by g collate "C") as grants
      from app a cross join kind k)`;
  const rows = rowsOf<Finding>(
    await db.execute(sql`
    with ${apps}
    select w.id, 'its function ' || w.kind || ' ' || case
        when f.oid is null then 'is missing'
        when f.owner <> w.role then 'belongs to ' || f.owner
        when not f.prosecdef then 'runs as its caller'
        when f.proconfig is distinct from w.pins then 'has other settings'
        when f.grants is distinct from w.grants then 'is open to others, or closed to the apps'
        else 'is not as the server writes it' end as wrong
      from want w left join fn f on f.proname = w.proname and f.args = w.args
      where f.oid is null or f.owner <> w.role or not f.prosecdef or f.proconfig is distinct from w.pins
        or f.grants is distinct from w.grants or f.prosrc <> w.source
    union all
    select a.id, 'its role ' || case
        when r.rolname is null then 'is missing'
        when r.rolcanlogin then 'may log in'
        when r.rolinherit then 'inherits'
        when r.rolconfig is not null then 'has settings of its own'
        else 'may do more than own its tables' end
      from app a left join pg_roles r on r.rolname = a.name
      where r.rolname is null or r.rolcanlogin or r.rolinherit or r.rolconfig is not null or r.rolsuper
        or r.rolcreaterole or r.rolcreatedb or r.rolbypassrls or r.rolreplication
    union all
    select a.id, 'its schema ' || case
        when n.oid is null then 'is missing'
        when pg_get_userbyid(n.nspowner) <> a.name then 'belongs to ' || pg_get_userbyid(n.nspowner)
        else 'is open to others' end
      from app a left join pg_namespace n on n.nspname = a.name
      where n.oid is null or pg_get_userbyid(n.nspowner) <> a.name or exists (
        select 1 from aclexplode(n.nspacl) g where g.grantee <> n.nspowner)
    union all
    select a.id, 'its schema holds what belongs to ' || pg_get_userbyid(c.relowner)
      from app a join pg_namespace n on n.nspname = a.name join pg_class c on c.relnamespace = n.oid
      where pg_get_userbyid(c.relowner) <> a.name
    union all
    -- What a role owns, or was given, is recorded by role: anything but its schema, its functions and what is in its schema.
    select a.id, case s.deptype when 'o' then 'its role owns what no app may have' else 'its role was given a right' end
      from app a join pg_roles r on r.rolname = a.name
      join pg_shdepend s on s.refclassid = 'pg_authid'::regclass and s.refobjid = r.oid
      left join pg_namespace n on n.nspname = a.name
      where s.deptype in ('o', 'a') and (s.dbid = 0 or s.dbid = (select oid from pg_database where datname = current_database()))
        and not (s.deptype = 'o' and (
          (s.classid = 'pg_namespace'::regclass and s.objid = n.oid)
          or (s.classid = 'pg_proc'::regclass and exists (select 1 from fn f where f.oid = s.objid))
          or (s.classid = 'pg_class'::regclass and exists (select 1 from pg_class c where c.oid = s.objid and c.relnamespace = n.oid))
          or (s.classid = 'pg_type'::regclass and exists (select 1 from pg_type t where t.oid = s.objid and t.typnamespace = n.oid))))
    union all
    -- The server may become an app's role, and nobody may have what one has.
    select a.id, case when member.rolname = a.name then 'its role is a member of ' || held.rolname
        else member.rolname || ' has what its role has' end
      from pg_auth_members m join pg_roles held on held.oid = m.roleid join pg_roles member on member.oid = m.member
      join app a on a.name in (held.rolname, member.rolname)
      where member.rolname = a.name or member.rolname <> current_user or m.inherit_option
    union all
    ${PLANTED}`),
  );
  if (only) return rows;
  const ofAll = rowsOf<Finding>(
    await db.execute(sql`
    with ${apps}
    select null as id, 'a function of no app is among the apps'' functions: ' || f.proname as wrong from fn f
      where ${isStray(sql`f.proname`, sql`f.args`)}
    union all
    select null, r.wrong from (${sql.join(
      OWN_FUNCTIONS.map((own) => sql`(${ownFunctionFault(own, login)})`),
      sql` union all `,
    )}) r
    union all
    select null, 'the schema of the apps'' functions ' || case
        when n.oid is null then 'is missing'
        when pg_get_userbyid(n.nspowner) <> current_user then 'belongs to ' || pg_get_userbyid(n.nspowner)
        else 'is open to others, or closed to the apps' end
      from (select 1) one left join pg_namespace n on n.nspname = ${FUNCTIONS_SCHEMA}
      where n.oid is null or pg_get_userbyid(n.nspowner) <> current_user
        or exists (select 1 from aclexplode(n.nspacl) g where g.grantee <> n.nspowner
          and not (pg_get_userbyid(g.grantee) = ${login}::text and g.privilege_type = 'USAGE' and not g.is_grantable))
        or (${login}::text is not null and not exists (select 1 from aclexplode(n.nspacl) g
          where pg_get_userbyid(g.grantee) = ${login}::text and g.privilege_type = 'USAGE'))
    union all
    select null, 'a schema of an app has no app: ' || n.nspname from pg_namespace n
      where n.nspname ~ ${SCHEMA_PATTERN} and not exists (select 1 from app a where a.name = n.nspname)`),
  );
  return [...rows, ...ofAll, ...(login ? await findLoginDrift(db, login) : [])];
}

/** The apps' login role, and what everyone may do where the server's own tables are. */
async function findLoginDrift(db: Executor, login: string): Promise<Finding[]> {
  const rows = rowsOf<{ wrong: string; open: boolean }>(
    await db.execute(sql`
    select 'the apps'' login role ' || case
        when r.rolname is null then 'is missing'
        when r.rolconfig is not null then 'has settings of its own'
        when not r.rolcanlogin then 'may not log in'
        when r.rolinherit then 'inherits'
        else 'may do more than call the apps'' functions' end as wrong, false as open
      from (select 1) one left join pg_roles r on r.rolname = ${login}
      where r.rolname is null or r.rolconfig is not null or not r.rolcanlogin or r.rolinherit or r.rolsuper
        or r.rolcreaterole or r.rolcreatedb or r.rolbypassrls or r.rolreplication
    union all
    select 'the apps'' login role has settings of its own in a database', false
      from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = ${login} and s.setdatabase <> 0
    union all
    select case when member.rolname = ${login} then 'the apps'' login role is a member of ' || held.rolname
        else member.rolname || ' has what the apps'' login role has' end, false
      from pg_auth_members m join pg_roles held on held.oid = m.roleid join pg_roles member on member.oid = m.member
      where member.rolname = ${login} or (held.rolname = ${login} and (member.rolname <> current_user or m.inherit_option))
    union all
    select 'the apps'' login role ' || case s.deptype when 'o' then 'owns something' else 'was given a right' end, false
      from pg_roles r join pg_shdepend s on s.refclassid = 'pg_authid'::regclass and s.refobjid = r.oid
      where r.rolname = ${login} and s.deptype in ('o', 'a')
        and s.dbid = (select oid from pg_database where datname = current_database())
        and not (s.deptype = 'a' and (
          (s.classid = 'pg_namespace'::regclass and s.objid = to_regnamespace(${FUNCTIONS_SCHEMA}))
          or (s.classid = 'pg_proc'::regclass and exists (
            select 1 from pg_proc p where p.oid = s.objid and p.pronamespace = to_regnamespace(${FUNCTIONS_SCHEMA})))))
    union all
    select 'everyone may ' || case g.privilege_type when 'USAGE' then 'use' else 'write to' end || ' the schema public', true
      from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) g
      where n.nspname = 'public' and g.grantee = 0
    union all
    select 'everyone may make temporary tables', true
      from pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) g
      where d.datname = current_database() and g.grantee = 0 and g.privilege_type = 'TEMPORARY'`),
  );
  return rows.map(({ wrong, open }) => ({ id: null, wrong, ...(open && { open }) }));
}
