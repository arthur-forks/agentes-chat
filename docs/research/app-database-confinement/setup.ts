// Throwaway measuring code: the two throwaway databases, each with a server role that may create roles and is no superuser.
import { serverSetup, provision, runSteps } from "./design";
import { type Db, openPg, openPglite, SERVER_DB, SERVER_PASSWORD, SERVER_ROLE, serverUrl, SUPER_URL } from "./lib";

/** PostgreSQL: the superuser makes the server's role and its database, and is not used again. */
export async function freshPg(port?: number): Promise<void> {
  const su = await openPg(port ? SUPER_URL.replace(/:\d+\//, `:${port}/`) : SUPER_URL);
  await su.exec(`drop database if exists ${SERVER_DB} with (force)`);
  const roles = await su.q("select rolname from pg_roles where rolname like 'app\\_%' or rolname in ($1, 'agentes_apps')", [SERVER_ROLE]);
  for (const r of roles) await su.exec(`drop role if exists "${r.rolname}"`);
  await su.exec(`create role ${SERVER_ROLE} login createrole password '${SERVER_PASSWORD}'`);
  await su.exec(`create database ${SERVER_DB} owner ${SERVER_ROLE}`);
  await su.close();
}

/** PGlite has one session and its user is a superuser: the server's role is put on with SET SESSION AUTHORIZATION. */
export async function freshPglite(): Promise<Db> {
  const db = await openPglite();
  await db.exec(`create role ${SERVER_ROLE} login createrole; alter database postgres owner to ${SERVER_ROLE}; alter schema public owner to ${SERVER_ROLE}`);
  await db.exec(`set session authorization ${SERVER_ROLE}`);
  return db;
}

export async function open(engine: string, opts: { fresh?: boolean; apps?: string[]; max?: number } = {}): Promise<Db> {
  let db: Db;
  if (engine === "pg") {
    if (opts.fresh !== false) await freshPg();
    db = await openPg(serverUrl(), opts.max ?? 1);
  } else db = await freshPglite();
  if (opts.fresh !== false) {
    await runSteps(db, serverSetup(engine === "pg" ? SERVER_DB : "postgres"));
    await db.exec("create table if not exists public.server_secret(id int primary key, v text); insert into public.server_secret values (1, 'THE SERVER''S ROW') on conflict do nothing");
    for (const app of opts.apps ?? []) {
      const refused = await runSteps(db, provision(app));
      if (refused.length) throw new Error(`provisioning ${app}: ${refused.join("; ")}`);
    }
  }
  return db;
}
