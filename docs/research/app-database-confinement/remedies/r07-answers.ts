// Throwaway probe: handing an answer over by position. Two ways are tried against the first design's JSON:
//   cursor  the function opens a cursor, the server's connection reads it (FETCH);
//   rows    the function turns every value to text and returns an array of text per row;
//   jrows   the same, each row a JSON array of strings and nulls (JSON carries positions, never a value's type);
//   json    the first design: each row as a JSON object.
// What each keeps, as whom a value computed late runs, and time and memory for 1,000 rows and for 16 MB.
// Usage: KIND=<super|managed> bun r07-answers.ts
import { raw, textArray, viaCursor, viaJrows, viaJson, viaRows } from "./call";
import { fn, makeApp, seed, setup, TEXT_PINS } from "./design";
import { APPS_ROLE, appsUrl, attempt, backendMemory, BOOT_ROLE, fresh, header, KIND, mb, median, ms, open, row, section, SERVER_ROLE, short, sleep, url } from "./lib";

await fresh();
const db = await open();
await header(db, "An answer handed over by position");
await setup(db);
for (const a of ["a1", "a2"]) await makeApp(db, a);
await seed(db, "a1", "t", "a1 row");
await seed(db, "a2", "secrets", "A2 SECRET");
const boot = await open(url(BOOT_ROLE));
const apps = await open(appsUrl());

type Shape = { names: string[] | null; types: (string | number)[] | null; cells: (string | null)[][]; objects?: any[] };
type Way = "cursor" | "rows" | "jrows" | "json";
const WAYS: Way[] = ["cursor", "rows", "jrows", "json"];
/** One statement through one way, inside a transaction, the answer in one shape for all four. */
async function ask(way: Way, text: string, on = apps, app = "a1"): Promise<Shape> {
  return on.tx(async (t) => {
    await t.exec("set local statement_timeout = 60000");
    if (app !== "a1") {
      const r = way === "rows" ? await viaRows(t, app, text) : await viaJrows(t, app, text);
      return { names: r.names, types: r.types, cells: r.rows };
    }
    if (way === "json") {
      const { rows } = await viaJson(t, "a1", text);
      return { names: null, types: null, cells: [], objects: rows };
    }
    if (way === "cursor") {
      const r = await viaCursor(t, "a1", text, { raw: true });
      return { names: r.names, types: r.types, cells: r.rows.map((row) => row.map((c) => (c === null ? null : (c as Buffer).toString()))) };
    }
    const r = way === "rows" ? await viaRows(t, "a1", text) : await viaJrows(t, "a1", text);
    return { names: r.names, types: r.types, cells: r.rows };
  });
}
const cell = (s: Shape, i: number, name: string) => (s.objects ? s.objects[0]?.[name] : s.cells[0]?.[i]);

section("1. What each way keeps");
row("what", "statement", ...WAYS);
const BIG = "9007199254740993";
const checks: [string, string, (s: Shape) => string][] = [
  ["the order of the columns", "select 3 as z, 1 as a, 2 as mm", (s) => { const n = s.names ?? Object.keys(s.objects?.[0] ?? {}); return n.join(",") === "z,a,mm" ? "kept" : `LOST: ${n.join(",")}`; }],
  ["two columns of one name", "select 1 as id, 2 as id", (s) => (s.names ? (s.names.length === 2 && s.cells[0]!.join(",") === "1,2" ? "kept: both, so it can be refused by name" : "LOST") : `LOST: one came back (${short(s.objects?.[0])})`)],
  ["a bigint's digits", `select ${BIG}::bigint as n`, (s) => { const v = cell(s, 0, "n"); return String(v) === BIG && typeof v === "string" ? "kept" : `LOST: ${v} (a ${typeof v})`; }],
  ["a numeric's digits", "select 12345678901234567890.123456789::numeric as n", (s) => { const v = cell(s, 0, "n"); return String(v) === "12345678901234567890.123456789" && typeof v === "string" ? "kept" : `LOST: ${v} (a ${typeof v})`; }],
  ["bytes told from text that looks like bytes", String.raw`select '\x00ff10'::bytea as b, '\x00ff10'::text as t`, (s) => (s.types ? (String(s.types[0]) !== String(s.types[1]) && s.cells[0]![0] === "\\x00ff10" ? `kept: the types say so (${s.types.join(", ")})` : "LOST") : `LOST: ${short(s.objects?.[0])}`)],
  ["a timestamp's microseconds, and how it is written", "select '2026-01-02 03:04:05.123456+00'::timestamptz as at", (s) => String(cell(s, 0, "at"))],
  ["a null, the text NULL and an empty text", "select null::text as a, 'NULL' as b, '' as c", (s) => { const v = s.objects ? [s.objects[0].a, s.objects[0].b, s.objects[0].c] : s.cells[0]!; return v[0] === null && v[1] === "NULL" && v[2] === "" ? "kept" : `LOST: ${short(v)}`; }],
  ["a float that is not a number", "select 'NaN'::float8 as f, 'Infinity'::float8 as g, 0.1::float8 + 0.2::float8 as h", (s) => short(s.objects ? s.objects[0] : s.cells[0])],
  ["a boolean, a date, an interval, a uuid", "select true as b, '2026-01-02'::date as d, '1 day 2 hours'::interval as i, '00000000-0000-4000-8000-000000000001'::uuid as u", (s) => short(s.objects ? s.objects[0] : s.cells[0], 140)],
  ["an array of text with a comma, a quote and a null in it", String.raw`select array['a,b', 'c"d', null, 'NULL'] as arr, array[1, 2] as ints`, (s) => short(s.objects ? s.objects[0] : s.cells[0], 140)],
  ["a JSON value and a nested row", `select '{"b": 1, "a": [1, 2]}'::jsonb as j, row(1, 'x') as r`, (s) => short(s.objects ? s.objects[0] : s.cells[0], 140)],
  ["text of several bytes a character, with a line break and a tab", "select 'çã€😀' || chr(10) || chr(9) || 'x' as s", (s) => (cell(s, 0, "s") === "çã€😀\n\tx" ? "kept" : `LOST: ${short(cell(s, 0, "s"))}`)],
  ["the names and types when no row comes back", "select id, v from t where false", (s) => `names: ${s.names?.length ? s.names.join(",") : "none"}; types: ${s.types?.length ? s.types.join(",") : "none"}`],
  ["a statement of no columns", "select from t", (s) => `rows: ${s.objects ? s.objects.length : s.cells.length}; ${short(s.objects ? s.objects[0] : s.cells[0])}`],
  ["rows returned by a write", "insert into t values (500, 'w'), (501, 'w') returning id, v, id", (s) => (s.names ? `${s.cells.length} rows, ${s.names.join(",")}` : `${s.objects!.length} rows, ${short(s.objects![0])}`)],
  ["a statement that begins WITH and writes", "with gone as (delete from t where id >= 500 returning id) select count(*) as n from gone", (s) => short(s.objects ? s.objects[0] : s.cells[0])],
];
for (const [what, sql, read] of checks) {
  const cells: string[] = [];
  for (const way of WAYS) {
    // Each way starts from the same rows.
    await boot.exec(`delete from app_a1.t where id >= 500${/^with gone/.test(sql) ? "; insert into app_a1.t values (500, 'w'), (501, 'w')" : ""}`);
    const r = await attempt(() => ask(way, sql));
    cells.push(r.ok ? read(r.value) : `refused: ${r.error.slice(0, 80)}`);
    await apps.exec("discard all");
  }
  row(what, sql.slice(0, 70), ...cells);
}

section("2. Does the answer change with the settings of the session it is read on?");
row("setting left on the session", ...WAYS);
{
  const Q = String.raw`select '\x00ff'::bytea as b, '2026-01-02 03:04:05.5+00'::timestamptz as at, '2026-01-02'::date as d, 0.1::float8 + 0.2::float8 as f, '1 day 02:00:00'::interval as i, 1234.5::numeric as n`;
  const flat = (s: Shape) => JSON.stringify(s.objects ? s.objects[0] : s.cells[0]);
  const base: Record<string, string> = {};
  for (const way of WAYS) base[way] = flat(await ask(way, Q));
  row("none (the answer as it should be)", ...WAYS.map((w) => base[w]!.slice(0, 120)));
  for (const set of ["bytea_output = 'escape'", "timezone = 'Pacific/Kiritimati'", "datestyle = 'German, DMY'", "extra_float_digits = -15", "intervalstyle = 'sql_standard'"]) {
    const cells: string[] = [];
    for (const way of WAYS) {
      await apps.exec(`set ${set}`);
      const got = flat(await ask(way, Q));
      await apps.exec("discard all");
      cells.push(got === base[way] ? "the same" : `CHANGED: ${got.slice(0, 110)}`);
    }
    row(set, ...cells);
  }
  // The same with the five settings pinned on the function: what is turned to text inside it no longer follows the session.
  await makeApp(db, "p1", { kinds: ["rows", "jrows"], morePins: TEXT_PINS });
  const pinned: Record<string, string> = {};
  for (const way of ["rows", "jrows"] as const) pinned[way] = flat(await ask(way, Q, apps, "p1"));
  for (const set of ["bytea_output = 'escape'", "timezone = 'Pacific/Kiritimati'", "datestyle = 'German, DMY'", "extra_float_digits = -15", "intervalstyle = 'sql_standard'"]) {
    const cells: string[] = ["(a cursor's values are written when it is read, outside the function: a pin cannot reach them)"];
    for (const way of ["rows", "jrows"] as const) {
      await apps.exec(`set ${set}`);
      const got = flat(await ask(way, Q, apps, "p1"));
      await apps.exec("discard all");
      cells.push(got === pinned[way] ? "the same" : `CHANGED: ${got.slice(0, 110)}`);
    }
    row(`${set}, with the five settings pinned on the function`, ...cells, "");
  }
}

section("3. As whom a value computed late runs (statements with no list in front)");
row("statement", ...WAYS.map((w) => (w === "cursor" ? "cursor, read by the apps' login role" : w)), KIND === "super" ? "cursor, read on a connection of the server's own user" : "");
{
  await boot.exec("set role app_a1; create function app_a1.whoami() returns text language sql as 'select current_user::text'; create view app_a1.vw as select v from app_a1.t; reset role");
  const late: [string, string][] = [
    ["who the statement runs as", "select current_user::text as ran_as from t"],
    ["the same inside an aggregate", "select string_agg(current_user::text, ',') as ran_as from t"],
    ["the same from a WITH that is materialized", "with x as materialized (select current_user::text as ran_as from t) select * from x"],
    ["a function of the app's own, in its schema", "select app_a1.whoami() as ran_as from t"],
    ["the search path a late value sees", "select current_setting('search_path') as path from t"],
    ["SQL run from text by a built-in", "select (xpath('//u/text()', query_to_xml('select current_user::text as u', true, false, '')))[1]::text as ran_as"],
    ["another app's rows, through that app's function, from text", `select query_to_xml('select ${fn("a2", "json")}(''select v from secrets'')', true, false, '')::text as got`],
    ["the server's row, from text", "select query_to_xml('select v from public.server_secret', true, false, '')::text as got"],
    ["the app's own table (checked when the cursor is opened)", "select v from t"],
    ["the app's own view", "select v from vw"],
  ];
  const serverConn = KIND === "super" ? await open() : null;
  for (const [what, sql] of late) {
    const cells: string[] = [];
    for (const way of WAYS) {
      const r = await attempt(() => ask(way, sql));
      cells.push(r.ok ? short(r.value.objects ? Object.values(r.value.objects[0] ?? {})[0] : r.value.cells[0]?.[0], 90) : `refused: ${r.error.slice(0, 70)}`);
      await apps.exec("discard all");
    }
    if (serverConn) {
      const r = await attempt(() => ask("cursor", sql, serverConn));
      cells.push(r.ok ? short(r.value.cells[0]?.[0], 90) : `refused: ${r.error.slice(0, 70)}`);
    }
    row(`${what}: ${sql.slice(0, 80)}`, ...cells);
  }
  await serverConn?.close();
}

section("4. Time and memory");
{
  await boot.exec(`set role app_a1;
    create table app_a1.k1 as select g as id, 'name ' || g as name, g * 1.5 as amount, now() - g * interval '1 minute' as at, (g % 2 = 0) as flag, md5(g::text) as note, g::bigint * 1000000007 as big, jsonb_build_object('k', g) as meta from generate_series(1, 1000) g;
    create table app_a1.m16 as select g as id, repeat(md5(g::text), 32) as body from generate_series(1, 16000) g;
    create table app_a1.one16 as select 1 as id, repeat('x', 16 * 1024 * 1024) as body;
    reset role`);
  const sets: [string, string, number][] = [
    ["1,000 rows of 8 columns", "select * from k1 order by id", 40],
    ["16,000 rows of 1 KB (16 MB)", "select * from m16 order by id", 7],
    ["one value of 16 MB", "select id, body from one16", 7],
  ];
  const tempBytes = async () => {
    await boot.exec("select pg_stat_force_next_flush()");
    await sleep(300);
    return Number((await boot.q("select temp_bytes from pg_stat_database where datname = current_database()"))[0].temp_bytes);
  };
  row("answer", "way", "runs", "median ms", "bytes that reached the server's process", "backend memory at its highest, above a new session", "temporary files written by one run", "the server's own process grew by (one run)");
  for (const [name, sql, runs] of sets) {
    for (const way of [...WAYS, "cursor, 1,000 rows at a time", "the same statement with no function, as a superuser"] as const) {
      const conn = await open(way.startsWith("the same") ? url(BOOT_ROLE) : appsUrl());
      const pid = (await conn.q("select pg_backend_pid() as pid"))[0].pid;
      const m0 = backendMemory(pid);
      const t0b = await tempBytes();
      await sleep(0);
      const rss0 = (Bun.gc(true), process.memoryUsage().rss);
      let bytes = 0;
      const once = async () => {
        if (way === "the same statement with no function, as a superuser") {
          const r = await conn.raw.unsafe(`set search_path = app_a1; ${sql}`).simple().raw();
          bytes = (r.at(-1) as Buffer[][]).reduce((n: number, x: Buffer[]) => n + x.reduce((m, c) => m + (c?.length ?? 0), 0), 0);
          return;
        }
        await conn.tx(async (t) => {
          await t.exec("set local statement_timeout = 60000");
          if (way === "cursor, 1,000 rows at a time") {
            await t.q(`select ${fn("a1", "open")}($1, 'c')`, [sql]);
            bytes = 0;
            for (;;) {
              const part = (await t.raw.unsafe("fetch 1000 from c").raw()) as Buffer[][];
              if (part.length === 0) break;
              bytes += part.reduce((n, x) => n + x.reduce((m, c) => m + (c?.length ?? 0), 0), 0);
            }
          } else if (way === "cursor") {
            const r = await viaCursor(t, "a1", sql, { raw: true });
            bytes = r.rows.reduce((n, x) => n + x.reduce((m: number, c) => m + ((c as Buffer)?.length ?? 0), 0), 0);
          } else if (way === "json") {
            const r = (await t.raw.unsafe(`select ${fn("a1", "json")}($1)`, [sql]).raw()) as Buffer[][];
            bytes = r.reduce((n, x) => n + x[0]!.length, 0);
            for (const x of r) JSON.parse(x[0]!.toString());
          } else {
            const r = (await t.raw.unsafe(`select ${fn("a1", way)}($1)`, [sql]).raw()) as Buffer[][];
            bytes = r.reduce((n, x) => n + x[0]!.length, 0);
            for (const x of r) way === "rows" ? textArray(x[0]!.toString()) : JSON.parse(x[0]!.toString());
          }
        });
      };
      await once();
      const rss1 = process.memoryUsage().rss;
      const m1 = backendMemory(pid);
      const ts: number[] = [];
      for (let i = 0; i < runs; i++) {
        const t0 = performance.now();
        await once();
        ts.push(performance.now() - t0);
      }
      // A backend reports what it wrote to temporary files when its session ends: read then, and shared out over the runs.
      await conn.close();
      await sleep(400);
      const t1b = await tempBytes();
      row(name, way, runs, ms(median(ts)), mb(bytes), mb(Math.max(0, m1.peak - m0.rss)), mb((t1b - t0b) / (runs + 1)), mb(Math.max(0, rss1 - rss0)));
    }
  }
  const [w] = await boot.q("select current_setting('work_mem') as work_mem");
  row("work_mem of the server", w.work_mem, "a function that returns a set keeps the whole set before it hands any of it over; past work_mem it goes to a temporary file");
}

section("5. The driver's own reading of what comes back by position");
{
  const r = await apps.tx(async (t) => viaCursor(t, "a1", `select ${BIG}::bigint as n, '2026-01-02 03:04:05.123456+00'::timestamptz as at, '\\x00ff'::bytea as b, 1.5::numeric as d, array[null, 'NULL']::text[] as arr, 1 as id, 2 as id`));
  row("a cursor read with the driver's own types (postgres.js 3.4.9)", short(r.rows[0], 300), `names ${r.names.join(",")}`, `types ${r.types.join(",")}`);
  const viaDriver = await apps.raw.unsafe("select array[null, 'NULL', 'a']::text[] as arr");
  row("an array of text with a null and the text NULL, read by the driver", short(viaDriver[0].arr), "read by this probe's own reader", short(textArray(`{NULL,"NULL",a}`)));
}
await Promise.all([db.close(), boot.close(), apps.close()]);
console.log(`\ndone (${SERVER_ROLE}, ${APPS_ROLE})`);
