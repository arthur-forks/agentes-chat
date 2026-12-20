// Throwaway measuring code: connections to the two throwaway servers and small helpers. Nothing here is product code.
import postgres from "postgres";

/** `super`: the server's user is a superuser (the Docker install). `managed`: it can only create roles. */
export const KIND = (process.env.KIND ?? "managed") as "super" | "managed";
export const PORT = Number(process.env.PG_PORT ?? (KIND === "super" ? 55462 : 55463));
/** Every container and network this harness makes is named with this in front. */
export const PREFIX = process.env.CONTAINER_PREFIX ?? "appdb-remedy-";
export const CONTAINER = process.env.PG_CONTAINER ?? `${PREFIX}pg-${KIND}`;
export const PASSWORD = "made-up-password";
export const DB_NAME = process.env.PG_DB ?? "agentes";
export const SERVER_ROLE = KIND === "super" ? "agentes" : "agentes_srv";
/** The image's own superuser: on `super` it is the server's user, on `managed` it is somebody else's. */
export const BOOT_ROLE = KIND === "super" ? "agentes" : "postgres";
/** The login role app calls connect as. */
export const APPS_ROLE = "agentes_apps";
export const APPS_PASSWORD = "made-up-apps-password";
export const url = (user = SERVER_ROLE, db = DB_NAME, password = PASSWORD) => `postgres://${user}:${password}@127.0.0.1:${PORT}/${db}`;
export const appsUrl = (db = DB_NAME) => url(APPS_ROLE, db, APPS_PASSWORD);

export type Db = {
  /** One statement, extended protocol, parameters as the driver sends them. */
  q: (text: string, params?: unknown[]) => Promise<any[]>;
  /** One or more statements, simple protocol, nothing returned. */
  exec: (text: string) => Promise<void>;
  /** A transaction on one connection. */
  tx: <T>(fn: (t: Db) => Promise<T>, mode?: string) => Promise<T>;
  close: () => Promise<void>;
  raw: any;
};

const wrap = (sql: any): Db => ({
  raw: sql,
  q: async (t, p) => [...(await sql.unsafe(t, (p ?? []) as any[]))],
  exec: async (t) => {
    await sql.unsafe(t).simple();
  },
  tx: (fn, mode) => (mode ? sql.begin(mode, (t: any) => fn(wrap(t))) : sql.begin((t: any) => fn(wrap(t)))),
  close: () => sql.end({ timeout: 2 }),
});

export async function open(u = url(), max = 1, connection: Record<string, unknown> = {}): Promise<Db> {
  const sql = postgres(u, { max, onnotice: () => {}, prepare: false, idle_timeout: 0, connect_timeout: 10, connection });
  await sql`select 1`;
  return wrap(sql);
}

/** The database dropped and made again with nothing in it, and every role of an earlier run gone. */
export async function fresh(db = DB_NAME): Promise<void> {
  const boot = await open(url(BOOT_ROLE, "postgres"));
  await boot.exec(`drop database if exists ${db} with (force)`);
  if (db === DB_NAME) {
    // Roles are dropped in batches: each DROP ROLE takes locks, and thousands in one statement run out of them.
    const roles = (await boot.q("select rolname from pg_roles where rolname like 'app\\_%' or rolname = $1", [APPS_ROLE])).map((r) => `"${r.rolname}"`);
    for (let i = 0; i < roles.length; i += 200) await boot.exec(`drop role if exists ${roles.slice(i, i + 200).join(", ")}`);
  }
  await boot.exec(`create database ${db} owner ${SERVER_ROLE}`);
  await boot.close();
}

export const errOf = (e: any) =>
  String(e?.message ?? e)
    .split("\n")[0]
    .slice(0, 170);
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
export const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))] ?? 0;
export const row = (...cells: unknown[]) => console.log(cells.map((c) => String(c)).join(" | "));
export const section = (t: string) => console.log(`\n## ${t}`);
export const mb = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
export const ms = (n: number) => (n < 10 ? n.toFixed(3) : n < 100 ? n.toFixed(1) : String(Math.round(n)));
export const sleep = (t: number) => new Promise((r) => setTimeout(r, t));
export const short = (v: unknown, n = 110) => JSON.stringify(v)?.slice(0, n);

export async function attempt<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: errOf(e) };
  }
}

/** A command on the host, its output and how long it took. */
export function host(cmd: string, input?: string): { code: number; out: string; err: string; ms: number } {
  const t0 = performance.now();
  const p = Bun.spawnSync(["sh", "-c", cmd], { stdin: input ? Buffer.from(input) : undefined, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString(), ms: Math.round(performance.now() - t0) };
}

/** Resident memory of one backend, by its pid inside the container: now and the highest it has been. */
export function backendMemory(pid: number): { rss: number; peak: number } {
  const s = host(`docker exec ${CONTAINER} cat /proc/${pid}/status`).out;
  const kb = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(s)?.[1] ?? 0) * 1024;
  return { rss: kb("VmRSS"), peak: kb("VmHWM") };
}

export const header = async (db: Db, what: string) => {
  const [v] = await db.q("select current_setting('server_version') as v, current_user::text as u, (select rolsuper from pg_roles where rolname = current_user) as su, (select rolcreaterole from pg_roles where rolname = current_user) as cr");
  console.log(`${what}\nserver PostgreSQL ${v.v}; the server's user ${v.u} (${v.su ? "a superuser" : v.cr ? "may create roles, no superuser" : "an ordinary user"}); kind ${KIND}`);
};
