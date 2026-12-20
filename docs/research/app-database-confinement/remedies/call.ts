// Throwaway measuring code: how the server would run one statement of an app with the remedies in place. The call goes
// out on the apps' own connection, as the login role that holds nothing but the right to call apps' functions, and the
// connection is reset before it serves anyone else. Nothing here is product code.
import { type Mode, type Options, prepare } from "./allow";
import { fn } from "./design";
import { type Db, errOf } from "./lib";

export type How = "json" | "rows" | "jrows" | "open";
export type Answer =
  | { ok: true; rows?: unknown[]; count?: number; names?: string[]; types?: (string | number)[] }
  | { ok: false; refused: "sql_refused" | "sql_error" | "ambiguous_columns"; reason: string };
export const LIMITS = { read: 2000, write: 2000, migration: 30000, lock: 1000 };

/** The answer through the function that turns each row to JSON: the first design's way, kept to compare. */
export async function viaJson(t: Db, app: string, text: string): Promise<{ rows: unknown[] }> {
  return { rows: (await t.q(`select ${fn(app, "json")}($1) as r`, [text])).map((x) => x.r) };
}

/**
 * PostgreSQL's text for an array of text, read into strings and nulls. The driver's own reader gives the word NULL for
 * a null, so a null and the text 'NULL' cannot be told apart through it; here a null is the bare word, a text is quoted.
 */
export function textArray(s: string): (string | null)[] {
  const out: (string | null)[] = [];
  let i = 1;
  if (s === "{}") return out;
  while (i < s.length) {
    if (s[i] === '"') {
      let v = "";
      for (i++; s[i] !== '"'; i++) v += s[i] === "\\" ? s[++i] : s[i];
      out.push(v);
      i++;
    } else {
      const end = s.indexOf(",", i) === -1 ? s.length - 1 : Math.min(s.indexOf(",", i), s.length - 1);
      const v = s.slice(i, end);
      out.push(v === "NULL" ? null : v);
      i = end;
    }
    i++; // the comma or the closing brace
  }
  return out;
}

/** By position, every value turned to text inside the function: the types, the names, then a row of texts per row. */
export async function viaRows(t: Db, app: string, text: string): Promise<{ rows: (string | null)[][]; names: string[]; types: string[] }> {
  const out = ((await t.raw.unsafe(`select ${fn(app, "rows")}($1)`, [text]).raw()) as Buffer[][]).map((r) => textArray(r[0]!.toString()));
  const [types, names, ...rows] = out;
  return { types: (types ?? []) as string[], names: (names ?? []) as string[], rows: names ? rows : [] };
}

/** The same, each row a JSON array of strings and nulls: JSON carries the positions, never a value's type. */
export async function viaJrows(t: Db, app: string, text: string): Promise<{ rows: (string | null)[][]; names: string[]; types: string[] }> {
  const out = ((await t.raw.unsafe(`select ${fn(app, "jrows")}($1)`, [text]).raw()) as Buffer[][]).map((r) => JSON.parse(r[0]!.toString()) as (string | null)[]);
  const [types, names, ...rows] = out;
  return { types: (types ?? []) as string[], names: (names ?? []) as string[], rows: names ? rows : [] };
}

/** By position, through a cursor the function opens and this connection reads. Values arrive as the server sends them. */
export async function viaCursor(t: Db, app: string, text: string, opts: { raw?: boolean } = {}): Promise<{ rows: unknown[][]; names: string[]; types: number[] }> {
  await t.q(`select ${fn(app, "open")}($1, 'c')`, [text]);
  const q = t.raw.unsafe("fetch all from c");
  const res = await (opts.raw ? q.raw() : q.values());
  return { rows: [...res] as unknown[][], names: res.columns.map((c: any) => c.name), types: res.columns.map((c: any) => c.type) };
}

export async function viaRun(t: Db, app: string, text: string): Promise<{ count: number }> {
  const [r] = await t.q(`select ${fn(app, "run")}($1) as n`, [text]);
  return { count: Number(r.n) };
}

const send = (t: Db, app: string, text: string, rows: boolean, how: How) =>
  !rows ? viaRun(t, app, text) : how === "json" ? viaJson(t, app, text) : how === "rows" ? viaRows(t, app, text) : how === "jrows" ? viaJrows(t, app, text) : viaCursor(t, app, text);

/** One call of app code: checked, then run as the app's role with a time limit, in a transaction of its own. */
export async function call(apps: Db, app: string, text: string, values: unknown[] = [], mode: Mode = "write", opts: { ms?: number; how?: How; list?: Options } = {}): Promise<Answer> {
  const v = await prepare(text, values, mode, `app_${app}`, opts.list);
  if (!v.ok) return { ok: false, refused: "sql_refused", reason: v.reason };
  try {
    return {
      ok: true,
      ...(await apps.tx(async (t) => {
        await t.exec(`set local statement_timeout = ${opts.ms ?? LIMITS[mode]}; set local lock_timeout = ${LIMITS.lock}`);
        return send(t, app, v.text!, v.rows, opts.how ?? "json");
      }, mode === "read" ? "read only" : undefined)),
    };
  } catch (e: any) {
    return { ok: false, refused: "sql_error", reason: errOf(e) };
  }
}

/** The same with no allow-list in front: what PostgreSQL alone does with a statement, as the app's role. */
export async function raw(apps: Db, app: string, text: string, opts: { rows?: boolean; readOnly?: boolean; ms?: number; how?: How } = {}): Promise<Answer> {
  try {
    return {
      ok: true,
      ...(await apps.tx(async (t) => {
        await t.exec(`set local statement_timeout = ${opts.ms ?? 5000}; set local lock_timeout = ${LIMITS.lock}`);
        return send(t, app, text, opts.rows ?? /^\s*(select|with|table|values|explain)\b/i.test(text), opts.how ?? "json");
      }, opts.readOnly ? "read only" : undefined)),
    };
  } catch (e: any) {
    return { ok: false, refused: "sql_error", reason: errOf(e) };
  }
}

/** The reset between two calls on one connection: whatever is open is rolled back, then everything of the session goes. */
export async function reset(apps: Db): Promise<void> {
  await apps.exec("rollback");
  await apps.exec("discard all");
}
