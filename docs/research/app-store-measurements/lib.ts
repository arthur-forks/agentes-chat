import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";

export type Db = {
  name: string;
  q: (text: string, params?: unknown[]) => Promise<any[]>;
  exec: (text: string) => Promise<void>;
  close: () => Promise<void>;
  raw: any;
};

export const PG_URL = process.env.PG_URL ?? "postgres://postgres:probe@127.0.0.1:55439/probe";

export async function openPglite(opts: Record<string, unknown> = {}, dataDir?: string): Promise<Db> {
  const pg = dataDir ? await PGlite.create(dataDir, opts as any) : await PGlite.create(opts as any);
  return {
    name: "pglite",
    raw: pg,
    q: async (t, p) => (await pg.query(t, p as any[])).rows as any[],
    exec: async (t) => {
      await pg.exec(t);
    },
    close: () => pg.close(),
  };
}

export async function openPg(url = PG_URL): Promise<Db> {
  const sql = postgres(url, { max: 1, onnotice: () => {}, prepare: false, idle_timeout: 0 });
  await sql`select 1`;
  return {
    name: "pg18",
    raw: sql,
    q: async (t, p) => [...(await sql.unsafe(t, (p ?? []) as any[]))],
    exec: async (t) => {
      await sql.unsafe(t).simple();
    },
    close: () => sql.end({ timeout: 2 }),
  };
}

export const open = (engine: string) => (engine === "pg" ? openPg() : openPglite());

export async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value?: T; error?: string }> {
  const t0 = performance.now();
  try {
    const value = await fn();
    return { ms: Math.round(performance.now() - t0), value };
  } catch (e: any) {
    return { ms: Math.round(performance.now() - t0), error: String(e?.message ?? e).split("\n")[0].slice(0, 160) };
  }
}

export const errOf = (e: any) => String(e?.message ?? e).split("\n")[0].slice(0, 160);
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
export const row = (...cells: unknown[]) => console.log(cells.map((c) => String(c)).join(" | "));
