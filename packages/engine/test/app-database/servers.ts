/**
 * PostgreSQL servers of their own, inside the container `scripts/app-database-test.sh` starts, and the commands of the
 * self-hosting guide run in it: a restore on a new server finds none of the old one's roles.
 */
import { createDatabase, type Database, type DatabaseHandle, eq, schema } from "@agenteschat/db";
import { type AppDatabases, openAppDatabases } from "../../src/index";

export const SERVER = process.env.APP_DATABASE_TEST_URL;
const CONTAINER = process.env.APP_DATABASE_TEST_CONTAINER as string;
export const SECRET = "stand-in-master-secret-of-the-tests-0123456789";
const PASSWORD = SERVER ? new URL(SERVER).password : "";

/** Runs a command in the container, as `docker compose exec` does. Throws what it said where it failed, unless `fails`. */
export async function run(
  command: string[],
  more: { env?: Record<string, string>; stdin?: string; fails?: true } = {},
) {
  const env = Object.entries({ PGPASSWORD: PASSWORD, ...more.env }).flatMap(([key, value]) => [
    "-e",
    `${key}=${value}`,
  ]);
  const proc = Bun.spawn(["docker", "exec", "-i", "-u", "postgres", ...env, CONTAINER, ...command], {
    stdin: more.stdin === undefined ? "ignore" : new Blob([more.stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0 && !more.fails)
    throw new Error(`${command.slice(0, 3).join(" ")} ended with ${code}: ${err.slice(0, 400)}`);
  return { out, err, code };
}

let made = 0;
const running = new Set<Cluster>();
let address: Promise<string> | undefined;
const addressOf = () =>
  (address ??= new Response(
    Bun.spawn(["docker", "inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", CONTAINER])
      .stdout,
  )
    .text()
    .then((text) => text.trim()));

export interface Cluster {
  /** Its superuser, as whoever installed it named it. */
  user: string;
  /** What finds it from inside the container, for PostgreSQL's own commands. */
  at: string[];
  url(database: string, user?: string): string;
  inside(database: string, user?: string): string;
  stop(): Promise<void>;
}

/** A PostgreSQL with nothing in it, with docker-compose.yml's room for locks. */
export async function cluster(user = "agentes"): Promise<Cluster> {
  const port = 5500 + ++made;
  const data = `/var/lib/postgresql/server-${made}`;
  await run(["sh", "-c", `cat > ${data}.password`], { stdin: PASSWORD });
  await run([
    "sh",
    "-ec",
    `initdb --no-sync -D ${data} -U ${user} --pwfile=${data}.password --auth-local=trust --auth-host=scram-sha-256 \
      -E UTF8 --locale=en_US.utf8 > ${data}.log
    echo 'host all all all scram-sha-256' >> ${data}/pg_hba.conf
    pg_ctl -D ${data} -l ${data}.log -w start -o "-p ${port} -c listen_addresses='*' -c unix_socket_directories=/tmp \
      -c fsync=off -c shared_buffers=32MB -c max_wal_size=128MB -c max_locks_per_transaction=256" > /dev/null`,
  ]);
  const host = await addressOf();
  const at =
    (where: string) =>
    (database: string, as = user) =>
      `postgres://${as}:${PASSWORD}@${where}:${port}/${database}`;
  const own: Cluster = {
    user,
    at: ["-h", "/tmp", "-p", String(port)],
    url: at(host),
    inside: at("127.0.0.1"),
    async stop() {
      running.delete(own);
      await run(["sh", "-c", `pg_ctl -D ${data} -m immediate stop > /dev/null; rm -rf ${data} ${data}.*`]);
    },
  };
  running.add(own);
  return own;
}
/** Ends them, and lets go of their data, which is in memory. */
export const stopClusters = (but?: Cluster) =>
  Promise.all([...running].map((one) => (one === but ? undefined : one.stop())));

export type Client = NonNullable<DatabaseHandle["client"]>;
export const connect = (url: string) => createDatabase({ url, poolMax: 2 }).client as Client;

/** A server's process on a database: what it logs, and how it ends. */
export async function serve(url: string, more: { secret?: string } = {}) {
  const handle = createDatabase({ url, poolMax: 4 });
  const log: { level: string; message: string; fields?: Record<string, unknown> }[] = [];
  const at = (level: string) => (message: string, fields?: Record<string, unknown>) =>
    void log.push({ level, message, fields });
  const databases = await openAppDatabases({
    db: handle.db,
    masterSecret: more.secret ?? SECRET,
    url,
    size: 4,
    log: { info: at("info"), warn: at("warn"), error: at("error") },
  });
  const close = async () => {
    await databases.close();
    await handle.close();
  };
  return { db: handle.db, databases, log, close };
}

export type App = { id: string; orgId: string };
let handles = 0;
export async function appOf(db: Database, orgId: string): Promise<App> {
  const handle = `app-${++handles}`;
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle, name: handle })
    .returning({ id: schema.workspaceApps.id, orgId: schema.workspaceApps.orgId });
  return app as App;
}
/** The name of an app's schema and role. */
export async function nameOf(db: Database, app: App) {
  const [row] = await db
    .select({ id: schema.workspaceAppDatabases.id })
    .from(schema.workspaceAppDatabases)
    .where(eq(schema.workspaceAppDatabases.appId, app.id));
  return `app_${row?.id.replaceAll("-", "")}`;
}

export const ask = async (databases: AppDatabases, app: App, text: string) =>
  JSON.parse(await databases.run(app, [{ text, values: [] }], { readOnly: false }))[0];
