// Throwaway measuring code: the standing check as one query, in the form that was decided and in a wider one. Shared by
// the probes that time it. $1 is the kinds of function every app has; the wider form's $2 is each kind's source with
// the app's name replaced by MARK.
import { RT } from "./design";
import { APPS_ROLE, SERVER_ROLE } from "./lib";

export const MARK = "\u0001";
/** The check as it was decided: owners, definers, pins, grants, the schema's grants, USAGE on public. */
export const NARROW = `
with app as (select id, 'app_' || id as role from public.apps),
want as (select a.id, a.role, k.kind, a.id || '_' || k.kind as proname from app a cross join unnest($1::text[]) k(kind)),
have as (select p.proname, pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proconfig, p.proacl::text as acl, p.prosrc
         from pg_proc p where p.pronamespace = '${RT}'::regnamespace)
select w.id as app, w.kind as what,
  case when h.proname is null then 'the function is missing'
       when h.owner <> w.role then 'owner is ' || h.owner
       when not h.prosecdef then 'runs as its caller'
       when h.proconfig is distinct from array['search_path=' || quote_ident(w.role) || ', pg_temp', 'standard_conforming_strings=on'] then 'pinned settings are ' || coalesce(h.proconfig::text, 'none')
       when h.acl is distinct from format('{%1$s=X/%1$s,${APPS_ROLE}=X/%1$s}', w.role) then 'grants are ' || coalesce(h.acl, 'the default')
  end as wrong
from want w left join have h using (proname)
where h.proname is null or h.owner <> w.role or not h.prosecdef
   or h.proconfig is distinct from array['search_path=' || quote_ident(w.role) || ', pg_temp', 'standard_conforming_strings=on']
   or h.acl is distinct from format('{%1$s=X/%1$s,${APPS_ROLE}=X/%1$s}', w.role)
union all
select null, 'the functions'' schema', 'grants are ' || coalesce(n.nspacl::text, 'the default') from pg_namespace n
 where n.nspname = '${RT}' and (pg_get_userbyid(n.nspowner) <> '${SERVER_ROLE}' or n.nspacl::text is distinct from '{${SERVER_ROLE}=UC/${SERVER_ROLE},${APPS_ROLE}=U/${SERVER_ROLE}}')
union all
select null, 'schema public', 'everyone holds ' || a.privilege_type from pg_namespace n, aclexplode(n.nspacl) a where n.nspname = 'public' and a.grantee = 0`;

/** The wider form: also each function's source, functions of no app, the apps' roles and schemas, the login role. */
export const WIDE = `${NARROW}
union all
select w.id, w.kind, 'the source is not the server''s' from (select a.id, k.kind, a.id || '_' || k.kind as proname, k.body from public.apps a cross join unnest($1::text[], $2::text[]) k(kind, body)) w
  join pg_proc p on p.pronamespace = '${RT}'::regnamespace and p.proname = w.proname where p.prosrc <> replace(w.body, '${MARK}', w.id)
union all
select null, p.proname, 'a function of no app in the functions'' schema' from pg_proc p
 where p.pronamespace = '${RT}'::regnamespace and not exists (select 1 from public.apps a cross join unnest($1::text[]) k(kind) where a.id || '_' || k.kind = p.proname)
union all
select a.id, 'the app''s role',
  case when r.rolname is null then 'missing' when r.rolcanlogin then 'may log in' when r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolbypassrls or r.rolreplication then 'has an attribute'
       when r.rolinherit then 'inherits' when r.rolconfig is not null then 'has settings ' || r.rolconfig::text end
from public.apps a left join pg_roles r on r.rolname = 'app_' || a.id
 where r.rolname is null or r.rolcanlogin or r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolbypassrls or r.rolreplication or r.rolinherit or r.rolconfig is not null
union all
select a.id, 'the app''s schema', case when n.nspname is null then 'missing' when pg_get_userbyid(n.nspowner) <> 'app_' || a.id then 'owner is ' || pg_get_userbyid(n.nspowner) else 'grants are ' || n.nspacl::text end
from public.apps a left join pg_namespace n on n.nspname = 'app_' || a.id
 where n.nspname is null or pg_get_userbyid(n.nspowner) <> 'app_' || a.id or (n.nspacl is not null and n.nspacl::text <> format('{%1$s=UC/%1$s}', 'app_' || a.id))
union all
select null, 'a membership', pg_get_userbyid(m.member) || ' is a member of ' || pg_get_userbyid(m.roleid) from pg_auth_members m
 where ((pg_get_userbyid(m.roleid) like 'app\\_%' or pg_get_userbyid(m.roleid) = '${APPS_ROLE}') and (pg_get_userbyid(m.member) <> '${SERVER_ROLE}' or m.inherit_option))
    or pg_get_userbyid(m.member) like 'app\\_%' or pg_get_userbyid(m.member) = '${APPS_ROLE}'
union all
select null, 'the apps'' login role', case when r.rolname is null then 'missing' when r.rolconfig is not null then 'has settings ' || r.rolconfig::text else 'has an attribute' end
from (select 1) x left join pg_roles r on r.rolname = '${APPS_ROLE}'
 where r.rolname is null or r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolbypassrls or r.rolreplication or r.rolinherit or r.rolconfig is not null
union all
select null, 'the database', 'everyone may make temporary tables' from pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
 where d.datname = current_database() and a.grantee = 0 and a.privilege_type = 'TEMPORARY'`;

