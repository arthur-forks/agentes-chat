// Throwaway measuring code: how the server would run one statement of an app. Nothing here is product code.
import { type Mode, prepare } from "./allow";
import { fn, schemaOf } from "./design";
import type { Db } from "./lib";

export type Answer = { ok: true; rows?: unknown[]; count?: number; replayed?: boolean } | { ok: false; refused: "allow-list" | "postgres"; reason: string };
export const LIMITS = { read: 2000, write: 2000, migration: 30000, lock: 1000 };

/** The statement through the definer function, on a connection that is already inside a transaction. */
export async function runChecked(t: Db, app: string, text: string, rows: boolean): Promise<{ rows?: unknown[]; count?: number }> {
  if (rows) return { rows: (await t.q(`select ${fn(app, "rows")}($1) as r`, [text])).map((x) => x.r) };
  const [r] = await t.q(`select ${fn(app, "run")}($1) as n`, [text]);
  return { count: Number(r.n) };
}

/** One call of app code: checked, then run as the app's role with a time limit, in a transaction of its own. */
export async function call(db: Db, app: string, text: string, values: unknown[] = [], mode: Mode = "write", ms?: number): Promise<Answer> {
  const v = await prepare(text, values, mode, schemaOf(app));
  if (!v.ok) return { ok: false, refused: "allow-list", reason: v.reason };
  try {
    return {
      ok: true,
      ...(await db.tx(async (t) => {
        await t.exec(`set local statement_timeout = ${ms ?? LIMITS[mode]}; set local lock_timeout = ${LIMITS.lock}`);
        return runChecked(t, app, v.text!, v.rows);
      }, mode === "read" ? "read only" : undefined)),
    };
  } catch (e: any) {
    return { ok: false, refused: "postgres", reason: String(e?.message ?? e).split("\n")[0].slice(0, 170) };
  }
}

/** The same with no allow-list in front: what PostgreSQL alone does with a statement, as the app's role. */
export async function raw(db: Db, app: string, text: string, opts: { rows?: boolean; readOnly?: boolean; ms?: number } = {}): Promise<Answer> {
  try {
    return {
      ok: true,
      ...(await db.tx(async (t) => {
        await t.exec(`set local statement_timeout = ${opts.ms ?? 5000}; set local lock_timeout = ${LIMITS.lock}`);
        return runChecked(t, app, text, opts.rows ?? /^\s*(select|with|table|values)\b/i.test(text));
      }, opts.readOnly ? "read only" : undefined)),
    };
  } catch (e: any) {
    return { ok: false, refused: "postgres", reason: String(e?.message ?? e).split("\n")[0].slice(0, 170) };
  }
}

/**
 * A write made inside a Step: it commits together with a receipt naming the Step and the write's position.
 * A retry finds the receipt, runs nothing and gets the first answer back.
 */
export async function stepWrite(
  db: Db,
  app: string,
  at: { execution: string; step: string; position: number },
  text: string,
  values: unknown[] = [],
  hooks: { beforeCommit?: () => Promise<void> } = {},
): Promise<Answer> {
  const v = await prepare(text, values, "write", schemaOf(app));
  if (!v.ok) return { ok: false, refused: "allow-list", reason: v.reason };
  try {
    return await db.tx(async (t) => {
      await t.exec(`set local statement_timeout = ${LIMITS.write}; set local lock_timeout = 5000`);
      const key = [app, at.execution, at.step, at.position];
      const made = await t.q(
        "insert into public.app_step_writes(app_id, org_id, execution_id, step, position) values ($1, 'org_' || $1, $2, $3, $4) on conflict do nothing returning 1",
        key,
      );
      if (made.length === 0) {
        const [kept] = await t.q("select result from public.app_step_writes where app_id = $1 and execution_id = $2 and step = $3 and position = $4", key);
        return { ok: true as const, replayed: true, ...(kept.result as object) };
      }
      const out = await runChecked(t, app, v.text!, v.rows);
      await t.q("update public.app_step_writes set result = $5::text::jsonb where app_id = $1 and execution_id = $2 and step = $3 and position = $4", [
        ...key,
        JSON.stringify(out),
      ]);
      await hooks.beforeCommit?.();
      return { ok: true as const, ...out };
    });
  } catch (e: any) {
    return { ok: false, refused: "postgres", reason: String(e?.message ?? e).split("\n")[0].slice(0, 170) };
  }
}
