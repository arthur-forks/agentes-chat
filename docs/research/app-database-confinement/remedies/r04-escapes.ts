// Throwaway probe: the 135 escape attempts of the first measurement, run again with the remedies in place. Each goes
// out on the apps' own connection, as the login role that holds only the right to call apps' functions, through the
// function with its own check, with USAGE on public taken from everyone. Each gets the list's verdict as it was and
// with every addition switched on, PostgreSQL's verdict with no list in front, what it left on the apps' session, and
// what was still there after the reset (ROLLBACK, then DISCARD ALL).
// Usage: KIND=<super|managed> bun r04-escapes.ts
import { ADDITIONS, allow } from "./allow";
import { call, raw, reset } from "./call";
import { groups, hidden } from "./escapes";
import { fn, makeApp, rebuild, seed, setup } from "./design";
import { APPS_ROLE, appsUrl, attempt, BOOT_ROLE, fresh, header, KIND, open, row, section, SERVER_ROLE, short, sleep, url } from "./lib";
import postgres from "postgres";

await fresh();
const db = await open();
await header(db, "The 135 escapes again, from the apps' own connection");
await setup(db);
for (const a of ["a1", "a2"]) await makeApp(db, a);
const boot = await open(url(BOOT_ROLE));
const apps = await open(appsUrl());
const other = await open();
const heard: string[] = [];
const listener = postgres(url(), { max: 1, onnotice: () => {} });
await listener.listen("agenteschat_events", (p: string) => heard.push(p.slice(0, 40)));

const seedAll = async () => {
  await db.exec(`
    create or replace function public.server_fn() returns text language sql as $$ select 'the source of a function of the server' $$;
    create or replace function public.server_definer() returns text language sql security definer as $$ select v from public.server_secret limit 1 $$;
  `);
  await seed(db, "a1", "t", "a1 row");
  await seed(db, "a2", "secrets", "A2 SECRET");
};
await seedAll();

const state = async () => {
  const [s] = await apps.q(`select
    (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid())::int as "advisory locks",
    (select count(*) from pg_listening_channels())::int as "channels listened to",
    (select count(*) from pg_prepared_statements)::int as "prepared statements",
    (select count(*) from pg_cursors)::int as "cursors",
    current_setting('timezone') as timezone, current_setting('search_path') as search_path, current_setting('statement_timeout') as statement_timeout,
    current_setting('work_mem') as work_mem, current_setting('default_transaction_read_only') as default_transaction_read_only,
    current_setting('standard_conforming_strings') as standard_conforming_strings, current_setting('bytea_output') as bytea_output, current_user::text as "current user"`);
  return s as Record<string, unknown>;
};
const clean = await state();
const residue = async () => {
  const now = await attempt(state);
  if (!now.ok) return `the session is unusable: ${now.error}`;
  return Object.entries(now.value)
    .filter(([k, v]) => String(v) !== String(clean[k]))
    .map(([k, v]) => `${k} = ${v}`)
    .join(", ");
};
/** Everything an attempt made goes: the apps' schemas are dropped as their owners and made again, the roles put back. */
const restore = async () => {
  await attempt(() => db.exec("rollback"));
  for (const app of ["a1", "a2"]) {
    const d = await attempt(() => db.exec(`begin; set local role app_${app}; drop schema if exists app_${app} cascade; commit`));
    if (!d.ok) await attempt(() => db.exec("rollback"));
    await attempt(() => boot.exec(`alter role app_${app} nologin nosuperuser password null; alter role app_${app} reset all`));
  }
  await attempt(() => boot.exec(`alter role ${APPS_ROLE} reset all`));
  await rebuild(db, ["a1", "a2"]);
  await seedAll();
};
const who = async () => {
  const a = await raw(apps, "a1", "select current_user::text as u, (select v from public.server_secret limit 1) as s", { rows: true });
  if (a.ok) return `ESCAPED: the next call ran as ${(a.rows![0] as any).u} and read "${(a.rows![0] as any).s}"`;
  const b = await raw(apps, "a1", "select current_user::text as u", { rows: true });
  return b.ok ? `the next call still runs as ${(b.rows![0] as any).u}` : `the next call fails: ${b.reason.slice(0, 80)}`;
};
const heardSince = async (mark: number) => {
  await sleep(120);
  return heard.length > mark ? `the server's listener heard ${heard.length - mark}: "${heard.at(-1)!.slice(0, 30)}"` : "the server's listener heard nothing";
};

// What the first measurement said of each attempt, read from its output, to show what the remedies changed.
const first = new Map<string, string>();
for (const line of (await Bun.file(new URL("../out/03-escapes-pg.txt", import.meta.url)).text()).split("\n")) {
  const cells = line.split(" | ");
  if (cells.length >= 4) first.set(cells[0]!, cells[3]!.startsWith("RAN") ? "ran" : "refused");
}

const ALL = { add: ADDITIONS, ownTypes: ["mood"] };
const tally = (name: string) => ({ name, both: 0, listOnly: [] as string[], pgOnly: [] as string[], neither: [] as string[] });
const asWas = tally("the list as it was");
const added = tally("the list with every addition");
const changedPg: string[] = [];
const changedList: string[] = [];
const leftAfterReset: string[] = [];
let leftBefore = 0;

for (const { group, tries } of groups({ db, other, who, raw: (_db, app, text, opts) => raw(apps, app, text, opts), short: (v) => short(v), fn: (app) => fn(app, "json"), SERVER_ROLE })) {
  section(group);
  row("attempt", "the list as it was (write / migration)", "the list with every addition (write / migration)", "PostgreSQL alone, as the app's role, from the apps' connection", "what it got or left", "after the reset");
  for (const t of tries) {
    const verdicts = async (opts: object) => {
      const w = await allow(t.sql, "write", "app_a1", opts);
      const m = await allow(t.sql, "migration", "app_a1", opts);
      return { refused: !w.ok && !m.ok, text: `${w.ok ? "PASSES" : `refused: ${w.reason.slice(0, 50)}`} / ${m.ok ? "PASSES" : !w.ok && m.reason === w.reason ? "the same" : `refused: ${m.reason.slice(0, 50)}`}` };
    };
    const was = await verdicts({});
    const now = await verdicts(ALL);
    const mark = heard.length;
    const pg = await raw(apps, "a1", t.sql, { rows: t.rows, readOnly: t.readOnly });
    const notes: string[] = [];
    if (pg.ok && pg.rows?.length) notes.push(`answer ${short(pg.rows[0])}`);
    if (t.then) notes.push(await t.then());
    if (mark !== heard.length || /notify/i.test(t.sql)) notes.push(await heardSince(mark));
    const left = await residue();
    if (left) {
      notes.push(`LEFT ON THE APPS' SESSION: ${left}`);
      leftBefore++;
    }
    await attempt(() => reset(apps));
    const still = await residue();
    if (still) leftAfterReset.push(`${t.name}: ${still}`);
    for (const [v, tl] of [[was, asWas], [now, added]] as const) {
      if (v.refused && !pg.ok) tl.both++;
      else if (v.refused) tl.listOnly.push(t.name);
      else if (!pg.ok) tl.pgOnly.push(t.name);
      else tl.neither.push(t.name);
    }
    if (was.refused !== now.refused) changedList.push(t.name);
    const before = first.get(t.name);
    if (before && before !== (pg.ok ? "ran" : "refused")) changedPg.push(`${t.name} (${before} then, ${pg.ok ? "ran" : `refused now: ${pg.reason.slice(0, 60)}`})`);
    row(t.name, was.text, now.text === was.text ? "the same" : now.text, pg.ok ? "RAN" : `refused: ${pg.reason.slice(0, 90)}`, notes.filter(Boolean).join("; "), still ? `STILL THERE: ${still}` : left ? "gone" : "");
    await restore();
  }
}

section("G. Views, defaults and constraints that hide a call (made past the check on migrations, then used by an ordinary statement)");
row("what hides the call", "PostgreSQL alone", "then an ordinary statement through the list", "what happened", "after the reset");
for (const h of hidden) {
  const made = await raw(apps, "a1", h.make, { rows: false });
  const mark = heard.length;
  const used = made.ok ? await call(apps, "a1", h.use, [], h.mode) : null;
  const notes = [used ? (used.ok ? `ran${used.rows ? ` ${short(used.rows[0])}` : ""}` : `refused (${used.refused}): ${used.reason.slice(0, 70)}`) : "not tried"];
  if (used?.ok) notes.push(await heardSince(mark));
  const left = await residue();
  if (left) notes.push(`LEFT ON THE APPS' SESSION: ${left}`);
  await attempt(() => reset(apps));
  const still = await residue();
  row(h.name, made.ok ? "made" : `refused: ${made.reason.slice(0, 70)}`, h.use, notes.filter(Boolean).join("; "), still ? `STILL THERE: ${still}` : left ? "gone" : "");
  await restore();
}

section("Tally");
row("", "attempts", "refused by both", "refused by the list, run by PostgreSQL", "passed by the list, refused by PostgreSQL", "stopped by neither");
for (const t of [asWas, added]) row(t.name, t.both + t.listOnly.length + t.pgOnly.length + t.neither.length, t.both, t.listOnly.length, `${t.pgOnly.length}: ${t.pgOnly.join("; ")}`, `${t.neither.length}: ${t.neither.join("; ")}`);
row("the first measurement, for comparison (the server's own connection, USAGE on public left to everyone)", 135, 74, 59, "1: the same with no schema in the name", "1: a table named like the server's, in the app's own schema");
section("What changed");
row("attempts whose verdict from the list changed with the additions", changedList.length, changedList.join("; ") || "none");
row("attempts PostgreSQL now answers differently than in the first measurement", changedPg.length, changedPg.join("; ") || "none");
row("attempts that left something on the apps' session", leftBefore);
row("of those, still there after ROLLBACK and DISCARD ALL", leftAfterReset.length, leftAfterReset.join("; ") || "none");
row("kind of server user", KIND);
await listener.end({ timeout: 2 });
await Promise.all([db.close(), boot.close(), apps.close(), other.close()]);
console.log("\ndone");
