// Throwaway measuring code: connections and small helpers. Nothing here is product code.
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";

export type Db = {
  engine: "pg" | "pglite";
  /** One statement, extended protocol, parameters as the driver sends them. */
  q: (text: string, params?: unknown[]) => Promise<any[]>;
  /** One or more statements, simple protocol, nothing returned. */
  exec: (text: string) => Promise<void>;
  /** A transaction on one connection. */
  tx: <T>(fn: (t: Db) => Promise<T>, mode?: string) => Promise<T>;
  close: () => Promise<void>;
  raw: any;
};

export const PG_PORT = Number(process.env.PG_PORT ?? 55440);
export const SUPER_URL = `postgres://postgres:probe@127.0.0.1:${PG_PORT}/postgres`;
export const SERVER_ROLE = "agentes_srv";
export const SERVER_DB = "agentes_probe";
export const SERVER_PASSWORD = "made-up-password";
export const serverUrl = (port = PG_PORT, user = SERVER_ROLE) =>
  `postgres://${user}:${SERVER_PASSWORD}@127.0.0.1:${port}/${SERVER_DB}`;

const wrapPg = (sql: any): Db => ({
  engine: "pg",
  raw: sql,
  q: async (t, p) => [...(await sql.unsafe(t, (p ?? []) as any[]))],
  exec: async (t) => {
    await sql.unsafe(t).simple();
  },
  tx: (fn, mode) => (mode ? sql.begin(mode, (t: any) => fn(wrapPg(t))) : sql.begin((t: any) => fn(wrapPg(t)))),
  close: () => sql.end({ timeout: 2 }),
});

export async function openPg(url: string, max = 1): Promise<Db> {
  const sql = postgres(url, { max, onnotice: () => {}, prepare: false, idle_timeout: 0, connect_timeout: 10 });
  await sql`select 1`;
  return wrapPg(sql);
}

const wrapLite = (pg: any): Db => ({
  engine: "pglite",
  raw: pg,
  q: async (t, p) => (await pg.query(t, p as any[])).rows as any[],
  exec: async (t) => {
    await pg.exec(t);
  },
  tx: async (fn, mode) => {
    await pg.exec(`begin${mode ? ` ${mode}` : ""}`);
    try {
      const v = await fn(wrapLite(pg));
      await pg.exec("commit");
      return v;
    } catch (e) {
      await pg.exec("rollback");
      throw e;
    }
  },
  close: () => pg.close(),
});

export async function openPglite(dataDir?: string): Promise<Db> {
  return wrapLite(dataDir ? await PGlite.create(dataDir) : await PGlite.create());
}

export const errOf = (e: any) =>
  String(e?.message ?? e)
    .split("\n")[0]
    .slice(0, 170);
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
export const row = (...cells: unknown[]) => console.log(cells.map((c) => String(c)).join(" | "));
export const section = (t: string) => console.log(`\n## ${t}`);
export const mb = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function attempt<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: errOf(e) };
  }
}
