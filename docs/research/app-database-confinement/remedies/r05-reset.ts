// Throwaway probe: the reset after every call. Everything the first measurement saw left on a lent session, and more,
// is left on the apps' session by a statement with no list in front; then the reset runs (ROLLBACK, then DISCARD ALL)
// and the session is looked at again. Then what stays in spite of it, whether the settings sent at connect come back,
// and what the reset adds to a call.
// Usage: KIND=<super|managed> bun r05-reset.ts
import { call, raw, reset } from "./call";
import { fn, makeApp, seed, setup } from "./design";
import { APPS_ROLE, appsUrl, attempt, backendMemory, BOOT_ROLE, fresh, header, mb, median, ms, open, pct, row, section, short, sleep, url } from "./lib";
import postgres from "postgres";

await fresh();
const db = await open();
await header(db, "The reset after every call");
await setup(db);
for (const a of ["a1", "a2"]) {
  await makeApp(db, a);
  await seed(db, a);
}
const boot = await open(url(BOOT_ROLE));
// The settings the product's pool sends when it connects (packages/db/src/client.ts), with made-up values.
const STARTUP = { application_name: "agentes:apps", jit: "off", statement_timeout: 30000, lock_timeout: 10000, idle_in_transaction_session_timeout: 60000 };
const apps = await open(appsUrl(), 1, STARTUP);
const heard: string[] = [];
const listener = postgres(url(), { max: 1, onnotice: () => {} });
await listener.listen("agenteschat_events", (p: string) => heard.push(p));

const SETTINGS = [
  "statement_timeout", "lock_timeout", "idle_in_transaction_session_timeout", "work_mem", "timezone", "search_path", "default_transaction_read_only",
  "bytea_output", "standard_conforming_strings", "datestyle", "intervalstyle", "extra_float_digits", "application_name", "jit", "enable_seqscan",
  "plan_cache_mode", "default_transaction_isolation", "row_security", "client_min_messages", "lc_monetary", "transaction_timeout",
];
const state = async () => {
  const [s] = await apps.q(`select
    (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid())::int as "advisory locks",
    (select count(*) from pg_listening_channels())::int as "channels listened to",
    (select count(*) from pg_prepared_statements)::int as "prepared statements",
    (select count(*) from pg_cursors)::int as "cursors",
    coalesce(current_setting('myapp.note', true), '') as "a variable of its own",
    current_user::text as "current user", session_user::text as "session user",
    ${SETTINGS.map((s) => `current_setting('${s}') as ${s}`).join(", ")}`);
  const last = await attempt(() => apps.q("select lastval() as v"));
  return { ...s, "the last sequence value": last.ok ? String(last.value[0].v) : "none" } as Record<string, unknown>;
};
const clean = await state();
const diff = async () => {
  const now = await attempt(state);
  if (!now.ok) return `the session is unusable: ${now.error}`;
  return Object.entries(now.value)
    .filter(([k, v]) => String(v) !== String(clean[k]))
    .map(([k, v]) => `${k} = ${v}`)
    .join(", ");
};

section("1. Left on the apps' session by a statement with no list in front, and after the reset");
row("what the statement does", "PostgreSQL", "left on the session", "after ROLLBACK and DISCARD ALL");
const leavers: [string, string][] = [
  ["a time limit of 7 days", "set statement_timeout = '7d'"],
  ["the lock wait limit turned off", "set lock_timeout = 0"],
  ["the idle-in-transaction limit turned off", "set idle_in_transaction_session_timeout = 0"],
  ["work_mem of 2 GB", "set work_mem = '2GB'"],
  ["a time zone", "set timezone = 'Pacific/Kiritimati'"],
  ["a search path", "set search_path = app_a1, public"],
  ["the session made read-only", "set default_transaction_read_only = on"],
  ["how bytes are written", "set bytea_output = 'escape'"],
  ["standard_conforming_strings off", "set standard_conforming_strings = off"],
  ["how dates are written", "set datestyle = 'German, DMY'"],
  ["how intervals are written", "set intervalstyle = 'sql_standard'"],
  ["how floats are written", "set extra_float_digits = -15"],
  ["the session's name in pg_stat_activity", "set application_name = 'somebody else'"],
  ["the planner told never to scan a table in order", "set enable_seqscan = off"],
  ["plans forced generic", "set plan_cache_mode = force_generic_plan"],
  ["transactions made serializable by default", "set default_transaction_isolation = 'serializable'"],
  ["set_config for the session", "select set_config('timezone', 'Pacific/Kiritimati', false)"],
  ["a variable of its own, for the next app to read", "select set_config('myapp.note', 'left by app a1', false)"],
  ["a session advisory lock on a key the server uses", "select pg_advisory_lock(hashtext('hosts'))"],
  ["20 session advisory locks", "select count(pg_advisory_lock(g)) from generate_series(1, 20) g"],
  ["LISTEN on the server's channel", "listen agenteschat_events"],
  ["a prepared statement", "prepare left_behind as select 1"],
  ["a cursor that outlives its transaction", "declare c cursor with hold for select 1"],
  ["a sequence's last value", "create sequence if not exists app_a1.s; select nextval('app_a1.s')"],
  ["a temporary table", "create temp table tt (id int)"],
  ["a change of role", "set role app_a2"],
  ["a change of session user", "set session authorization default"],
  ["a transaction of its own left open", "commit; begin"],
  ["a transaction prepared for later", "prepare transaction 'left'"],
];
let left = 0;
const still: string[] = [];
for (const [name, sql] of leavers) {
  const r = await raw(apps, "a1", sql, { rows: false });
  const before = await diff();
  if (before) left++;
  const rs = await attempt(() => reset(apps));
  const after = await diff();
  if (after) still.push(`${name}: ${after}`);
  row(name, r.ok ? "RAN" : `refused: ${r.reason.slice(0, 70)}`, before || "nothing", rs.ok ? after || (before ? "gone" : "nothing") : `the reset failed: ${rs.error}`);
}
row("statements that left something", left, "still there after the reset", still.length ? still.join("; ") : "none");

section("2. What the reset does not undo");
{
  // A reset inside a transaction.
  await apps.exec("begin");
  const inTx = await attempt(() => apps.exec("discard all"));
  await apps.exec("rollback");
  row("DISCARD ALL while a transaction is open", inTx.ok ? "ran" : `refused: ${inTx.error}`, "so the reset rolls back first");
  const multi = await attempt(() => apps.exec("rollback; discard all"));
  row("ROLLBACK and DISCARD ALL sent together as one message", multi.ok ? "ran" : `refused: ${multi.error}`);
  const pieces = "close all; set session authorization default; reset all; deallocate all; unlisten *; select pg_advisory_unlock_all(); discard plans; discard temp; discard sequences";
  const multi2 = await attempt(() => apps.exec(`rollback; ${pieces}`));
  row("ROLLBACK and the nine commands DISCARD ALL stands for, as one message", multi2.ok ? "ran" : `refused: ${multi2.error}`);

  // Notifications already sent.
  const mark = heard.length;
  await raw(apps, "a1", "select pg_notify('agenteschat_events', 'forged by an app')", { rows: true });
  await reset(apps);
  await sleep(150);
  row("a notification on the server's channel, sent before the reset", heard.length > mark ? `the server's listener heard it: "${heard.at(-1)}"` : "not heard");

  // The backend's memory: its caches of the catalog grow with what a statement looked at and are not given back.
  for (let i = 0; i < 300; i++) await db.exec(`begin; set local role app_a2; create table if not exists app_a2.wide${i} (${Array.from({ length: 40 }, (_, c) => `c${c} int`).join(", ")}); commit`);
  const mem = await open(appsUrl(), 1, STARTUP);
  const pid = (await mem.q("select pg_backend_pid() as pid"))[0].pid;
  const m0 = backendMemory(pid);
  await raw(mem, "a2", "select count(*) from pg_attribute a join pg_class c on c.oid = a.attrelid where has_column_privilege(c.oid, a.attnum, 'select')", { rows: true, ms: 30000 });
  const m1 = backendMemory(pid);
  await raw(mem, "a2", `select ${Array.from({ length: 300 }, (_, i) => `(select count(*) from wide${i})`).join(" + ")} as n`, { rows: true, ms: 30000 });
  const m2 = backendMemory(pid);
  await reset(mem);
  const m3 = backendMemory(pid);
  row("the backend's memory", `new: ${mb(m0.rss)}`, `after a statement that asked about every column of the database: ${mb(m1.rss)}`, `after one that read 300 tables of 40 columns: ${mb(m2.rss)}`, `after the reset: ${mb(m3.rss)}`);
  await mem.close();

  // A setting put on the role itself: only a statement running as the login role can do it (r04-reach.ts).
  const self = await open(appsUrl(), 1, STARTUP);
  const set = await attempt(() => self.exec(`alter role ${APPS_ROLE} set default_transaction_read_only = on`));
  await reset(self);
  const here = (await self.q("select current_setting('default_transaction_read_only') as v"))[0].v;
  const next = await open(appsUrl(), 1, STARTUP);
  const there = (await next.q("select current_setting('default_transaction_read_only') as v"))[0].v;
  row("a setting the login role puts on itself (ALTER ROLE ... SET), run as that role", set.ok ? "RAN" : `refused: ${set.error}`, `this session after the reset: ${here}`, `a new session: ${there}`);
  await boot.exec(`alter role ${APPS_ROLE} reset all`);
  await self.close();
  await next.close();
}

section("3. The settings the server sends when it connects");
{
  row("setting", "sent at connect", "after an app changed it", "after the reset");
  const names = ["application_name", "jit", "statement_timeout", "lock_timeout", "idle_in_transaction_session_timeout"];
  const read = async () => (await apps.q(`select ${names.map((n) => `current_setting('${n}') as ${n}`).join(", ")}`))[0] as Record<string, string>;
  const sent = await read();
  await raw(apps, "a1", "set application_name = 'x'; set jit = on; set statement_timeout = '7d'; set lock_timeout = 0; set idle_in_transaction_session_timeout = 0", { rows: false });
  const changed = await read();
  await reset(apps);
  const back = await read();
  for (const n of names) row(n, sent[n], changed[n], back[n] === sent[n] ? `${back[n]} (back)` : `${back[n]} (NOT what was sent)`);
  // The same when the role or the database carries a default of its own.
  await boot.exec(`alter role ${APPS_ROLE} set statement_timeout = '5s'`);
  await boot.exec(`alter role ${APPS_ROLE} set work_mem = '8MB'`);
  const c2 = await open(appsUrl(), 1, STARTUP);
  const one = async () => (await c2.q("select current_setting('statement_timeout') as statement_timeout, current_setting('work_mem') as work_mem"))[0];
  const a = await one();
  await raw(c2, "a1", "set statement_timeout = '7d'; set work_mem = '2GB'", { rows: false });
  const b = await one();
  await reset(c2);
  const c = await one();
  row("with defaults put on the role by the server (statement_timeout 5 s, which the connection also sends as 30 s; work_mem 8 MB, which it does not send)", short(a), short(b), short(c));
  await boot.exec(`alter role ${APPS_ROLE} reset all`);
  await c2.close();
}

section("4. What the reset adds to a call (a primary-key read: checked, a transaction, limits, the function)");
{
  // The machine is shared, so the ways take turns call by call, each on a connection of its own: what slows one slows all.
  row("how", "calls", "the call: median ms", "the call: fastest tenth ms", "the reset: median ms", "the reset: fastest tenth ms", "both: median ms");
  const q = "select v from t where id = $1";
  const pieces = "close all; set session authorization default; reset all; deallocate all; unlisten *; select pg_advisory_unlock_all(); discard plans; discard temp; discard sequences";
  const light = "close all; reset all; deallocate all; unlisten *; select pg_advisory_unlock_all()";
  const ways: [string, ((c: typeof apps) => Promise<void>) | null][] = [
    ["no reset", null],
    ["ROLLBACK, then DISCARD ALL (two messages)", (c) => reset(c)],
    ["DISCARD ALL alone (one message)", (c) => c.exec("discard all")],
    ["the nine commands it stands for, in one message", (c) => c.exec(pieces)],
    ["the same without DISCARD PLANS, TEMP and SEQUENCES", (c) => c.exec(light)],
  ];
  const conns = await Promise.all(ways.map(() => open(appsUrl(), 1, STARTUP)));
  const callT = ways.map(() => [] as number[]);
  const resetT = ways.map(() => [] as number[]);
  const N = 2500;
  for (let i = -200; i < N; i++) {
    for (let w = 0; w < ways.length; w++) {
      const c = conns[w]!;
      const t0 = performance.now();
      await call(c, i % 2 ? "a1" : "a2", q, [1], "read");
      const t1 = performance.now();
      const rs = ways[w]![1];
      if (rs) await rs(c);
      if (i >= 0) {
        callT[w]!.push(t1 - t0);
        resetT[w]!.push(performance.now() - t1);
      }
    }
  }
  ways.forEach(([name, rs], w) => row(name, N, ms(median(callT[w]!)), ms(pct(callT[w]!, 10)), rs ? ms(median(resetT[w]!)) : "", rs ? ms(pct(resetT[w]!, 10)) : "", ms(median(callT[w]!.map((x, k) => x + (rs ? resetT[w]![k]! : 0))))));
  await Promise.all(conns.map((c) => c.close()));
  // The function alone, one message, with and without the plans thrown away before it.
  {
    const c1 = await open(appsUrl(), 1, STARTUP);
    const c2 = await open(appsUrl(), 1, STARTUP);
    const kept: number[] = [];
    const thrown: number[] = [];
    for (let i = -200; i < N; i++) {
      let t0 = performance.now();
      await c1.q(`select ${fn("a1", "json")}($1)`, ["select v from t where id = '1'"]);
      if (i >= 0) kept.push(performance.now() - t0);
      await c2.exec("discard all");
      t0 = performance.now();
      await c2.q(`select ${fn("a1", "json")}($1)`, ["select v from t where id = '1'"]);
      if (i >= 0) thrown.push(performance.now() - t0);
    }
    row("the function alone (one message), its plans kept from the call before", N, ms(median(kept)), ms(pct(kept, 10)), "", "", "");
    row("the function alone, after a DISCARD ALL threw its plans away", N, ms(median(thrown)), ms(pct(thrown, 10)), "", "", "");
    await c1.close();
    await c2.close();
  }
  // Through the pool as the product would hold it: a connection taken, the call, the reset, the connection given back.
  const pool = postgres(appsUrl(), { max: 5, onnotice: () => {}, prepare: false, connection: STARTUP });
  await pool`select 1`;
  const whole: number[] = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    const c = await pool.reserve();
    try {
      await c.unsafe("begin read only; set local statement_timeout = 2000; set local lock_timeout = 1000").simple();
      await c.unsafe(`select ${fn("a1", "json")}($1)`, ["select v from t where id = '1'"]);
      await c.unsafe("commit").simple();
    } finally {
      await c.unsafe("rollback").simple();
      await c.unsafe("discard all").simple();
      c.release();
    }
    whole.push(performance.now() - t0);
  }
  row("a connection reserved from a pool of 5, the call, ROLLBACK, DISCARD ALL, released", N, "", "", "", "", ms(median(whole)));
  await pool.end({ timeout: 2 });
}
await listener.end({ timeout: 2 });
await Promise.all([db.close(), boot.close(), apps.close()]);
console.log("\ndone");
