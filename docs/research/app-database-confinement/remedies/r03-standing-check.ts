// Throwaway probe: the standing check as one query. It reads, for every app on the server's list, its functions'
// owner, whether they are definers, their pinned settings and grants, then the grants of the functions' schema and of
// public. A wider form also reads each function's source, the roles and the apps' own schemas. Drifts are planted to see
// which form finds which, and both are timed for 50, 500 and 5,000 apps.
// Usage: KIND=<super|managed> bun r03-standing-check.ts
import { MARK, NARROW, WIDE } from "./check";
import { bodyOf, dropApp, fn, handOver, inOne, type Kind, makeApp, RT, setup } from "./design";
import { APPS_ROLE, appsUrl, attempt, BOOT_ROLE, fresh, header, median, ms, open, row, section, SERVER_ROLE, url } from "./lib";

const KINDS_HERE: Kind[] = ["run", "rows"];
const BODIES = KINDS_HERE.map((k) => bodyOf(MARK, k));
const narrow = (db: Awaited<ReturnType<typeof open>>) => db.q(NARROW, [KINDS_HERE]);
const wide = (db: Awaited<ReturnType<typeof open>>) => db.q(WIDE, [KINDS_HERE, BODIES]);

await fresh();
const db = await open();
await header(db, "The standing check");
await setup(db);
const boot = await open(url(BOOT_ROLE));
const appsConn = await open(appsUrl());

section("1. A healthy database of 20 apps");
for (let i = 0; i < 20; i++) await makeApp(db, `s${i}`, { kinds: KINDS_HERE });
row("the check as decided", `${(await narrow(db)).length} findings`);
row("the wider form", `${(await wide(db)).length} findings`);

section("2. Drifts, each planted by the database's superuser on one app, then both forms asked");
row("drift", "the check as decided", "the wider form");
const f = (a: string, k: Kind = "run") => `${fn(a, k)}(text)`;
const again = (a: string) => `drop function if exists ${f(a)}; drop function if exists ${f(a, "rows")}`;
const drifts: [string, string, string][] = [
  ["a function owned by the server's user", `alter function ${f("s1")} owner to ${SERVER_ROLE}`, ""],
  ["a function owned by another app's role", `alter function ${f("s1")} owner to app_s2`, ""],
  ["a function made to run as its caller", `alter function ${f("s1")} security invoker`, ""],
  ["a pinned setting removed", `alter function ${f("s1")} reset standard_conforming_strings`, ""],
  ["a pinned search path changed", `alter function ${f("s1")} set search_path = app_s1, public`, ""],
  ["a setting added to a function", `alter function ${f("s1")} set work_mem = '1GB'`, ""],
  ["a function opened to everyone", `grant execute on function ${f("s1")} to public`, ""],
  ["a function dropped", `drop function ${f("s1")}`, ""],
  ["the functions' schema opened to an app's role", `grant usage on schema ${RT} to app_s1`, `revoke usage on schema ${RT} from app_s1`],
  ["the functions' schema opened to everyone", `grant usage on schema ${RT} to public`, `revoke usage on schema ${RT} from public`],
  ["USAGE on public given back to everyone", "grant usage on schema public to public", "revoke usage on schema public from public"],
  ["a function's source replaced, the check taken out", `create or replace function ${f("s1").replace("(text)", "(q text)")} returns bigint language plpgsql security definer set search_path = app_s1, pg_temp set standard_conforming_strings = on as $f$ declare n bigint; begin execute q; get diagnostics n = row_count; return n; end $f$`, ""],
  ["a function of no app in the functions' schema", `create function ${RT}.extra() returns int language sql as 'select 1'`, `drop function ${RT}.extra()`],
  ["an app's role given a login", "alter role app_s1 login", "alter role app_s1 nologin"],
  ["an app's role made to inherit, and a member of another's", "alter role app_s1 inherit; grant app_s2 to app_s1", "revoke app_s2 from app_s1; alter role app_s1 noinherit"],
  ["an app's schema opened to everyone", "grant usage on schema app_s1 to public", "revoke usage on schema app_s1 from public"],
  ["an app's schema owned by the server's user", `alter schema app_s1 owner to ${SERVER_ROLE}`, "alter schema app_s1 owner to app_s1"],
  ["a setting on the apps' login role", `alter role ${APPS_ROLE} set search_path = app_s1`, `alter role ${APPS_ROLE} reset all`],
  ["the apps' login role a member of an app's role", `grant app_s1 to ${APPS_ROLE}`, `revoke app_s1 from ${APPS_ROLE}`],
  ["temporary tables given back to everyone", "grant temporary on database agentes to public", "revoke temporary on database agentes from public"],
];
for (const [name, plant, undo] of drifts) {
  const p = await attempt(() => boot.exec(plant));
  if (!p.ok) {
    row(name, `could not be planted: ${p.error.slice(0, 70)}`, "");
    continue;
  }
  const say = (r: any[]) => (r.length ? `FOUND: ${r.map((x) => `${x.app ?? ""} ${x.what}: ${x.wrong}`).join("; ").slice(0, 110)}` : "not found");
  row(name, say(await narrow(db)), say(await wide(db)));
  if (undo) await boot.exec(undo);
  else {
    await boot.exec(again("s1"));
    await db.exec(inOne(handOver("s1", { again: true, kinds: KINDS_HERE })));
  }
  const left = await wide(db);
  if (left.length) row("  (not undone cleanly)", JSON.stringify(left).slice(0, 200), "");
}

section("3. Its time, by the number of apps (two functions each; median of 9 runs)");
row("apps", "the check as decided", "the wider form", "the check as decided with one drift to find", "making one more app at that size", "the server becoming an app's role (SET LOCAL ROLE)", "one call of an app", "rows the catalogs hold: functions, schemas, roles");
let have = 20;
for (const n of [50, 500, 5000]) {
  for (; have < n; have++) await makeApp(db, `s${have}`, { kinds: KINDS_HERE });
  await boot.exec("analyze pg_proc; analyze pg_namespace; analyze pg_authid; analyze public.apps");
  const time = async (run: () => Promise<any[]>) => {
    const ts: number[] = [];
    let found = 0;
    for (let i = 0; i < 9; i++) {
      const t = performance.now();
      found = (await run()).length;
      ts.push(performance.now() - t);
    }
    return `${ms(median(ts))} ms (${found} found)`;
  };
  const a = await time(() => narrow(db));
  const b = await time(() => wide(db));
  await boot.exec(`alter function ${f(`s${n - 1}`)} security invoker`);
  const c = await time(() => narrow(db));
  await boot.exec(`alter function ${f(`s${n - 1}`)} security definer`);
  const [cat] = await db.q("select (select count(*) from pg_proc)::int as procs, (select count(*) from pg_namespace)::int as schemas, (select count(*) from pg_roles)::int as roles");
  // What the size does to the rest: one more app, the server putting on an app's role, an app's call.
  const more: number[] = [];
  for (let i = 0; i < 15; i++) {
    const t = performance.now();
    await makeApp(db, `x${n}x${i}`, { kinds: KINDS_HERE });
    more.push(performance.now() - t);
  }
  const become: number[] = [];
  for (let i = 0; i < 15; i++) {
    const t = performance.now();
    await db.exec(`begin; set local role app_s${n - 1 - i}; commit`);
    become.push(performance.now() - t);
  }
  const calls: number[] = [];
  for (let i = 0; i < 200; i++) {
    const t = performance.now();
    await appsConn.q(`select ${fn(`s${n - 1 - (i % 20)}`, "run")}($1)`, ["select 1"]);
    calls.push(performance.now() - t);
  }
  for (let i = 0; i < 15; i++) for (const st of dropApp(`x${n}x${i}`)) await db.exec(st);
  row(n, a, b, c, `${ms(median(more))} ms`, `${ms(median(become))} ms`, `${ms(median(calls))} ms`, `${cat.procs}, ${cat.schemas}, ${cat.roles}`);
}
{
  const plan = await db.q(`explain (analyze, costs off, timing off, summary on) ${NARROW}`, [KINDS_HERE]);
  row("the plan's own time for the check as decided at 5,000 apps", plan.map((p) => p["QUERY PLAN"]).filter((l: string) => /Planning Time|Execution Time/.test(l)).join("; "));
}
await db.close();
await boot.close();
await appsConn.close();
console.log("\ndone");
