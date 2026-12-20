// Throwaway probe: a function that refuses to run unless it runs as its app's role. It is put through the states that
// make a function run as somebody else: a restore without owners, the function made to run as its caller, a change of
// owner. Beside it runs the same function with no check, to show what the check stops. Then what the check costs.
// Usage: KIND=<super|managed> bun r02-own-check.ts
import { raw } from "./call";
import { ARGS, type Check, createFn, fn, handOver, inOne, makeApp, rebuild, RT, seed, setup } from "./design";
import { APPS_ROLE, appsUrl, attempt, BOOT_ROLE, CONTAINER, DB_NAME, fresh, header, host, median, ms, open, pct, row, section, SERVER_ROLE, short, url } from "./lib";

await fresh();
const db = await open();
await header(db, "The function's own check");
await setup(db);
// chk has the check, bare has none; other is a second app whose role a function is handed to.
await makeApp(db, "chk", { check: "safe" });
await makeApp(db, "bare", { check: "none" });
await makeApp(db, "other");
for (const a of ["chk", "bare", "other"]) await seed(db, a);
const boot = await open(url(BOOT_ROLE));
const apps = await open(appsUrl());
const PROBE = "select current_user::text as ran_as";
const SECRET = "select (select v from public.server_secret limit 1) as the_servers_row, current_user::text as ran_as";
const say = (a: any) => (a.ok ? `RAN ${short(a.rows?.[0] ?? a)}` : `refused: ${a.reason.slice(0, 80)}`);

section("1. States that make a function run as somebody else (each put on by the database's superuser, then called by the apps' login role)");
row("state", "with the check: a plain statement", "with the check: the server's row", "without the check: a plain statement", "without the check: the server's row");
const states: [string, (app: string) => string][] = [
  ["as it is made", () => "select 1"],
  ["made to run as its caller (SECURITY INVOKER)", (a) => `alter function ${fn(a, "json")}${ARGS.json} security invoker`],
  ["owned by the server's user, still a definer (what a restore without owners leaves)", (a) => `alter function ${fn(a, "json")}${ARGS.json} owner to ${SERVER_ROLE}`],
  ["owned by another app's role", (a) => `alter function ${fn(a, "json")}${ARGS.json} owner to app_other`],
  ["owned by the apps' login role", (a) => `alter function ${fn(a, "json")}${ARGS.json} owner to ${APPS_ROLE}`],
  ["given SET role = the server's user", (a) => `alter function ${fn(a, "json")}${ARGS.json} set role = '${SERVER_ROLE}'`],
  ["its pinned settings removed", (a) => `alter function ${fn(a, "json")}${ARGS.json} reset all`],
];
for (const [name, plant] of states) {
  const cells: string[] = [];
  for (const app of ["chk", "bare"]) {
    const p = await attempt(() => boot.exec(plant(app)));
    if (!p.ok) {
      cells.push(`could not be put on: ${p.error.slice(0, 60)}`, "");
    } else {
      cells.push(say(await raw(apps, app, PROBE, { rows: true })), say(await raw(apps, app, SECRET, { rows: true })));
    }
    // Back to the made state: dropped by the superuser and handed over again by the server.
    await boot.exec(`drop function if exists ${fn(app, "json")}${ARGS.json}`);
    await db.exec(inOne(handOver(app, { again: true, check: app === "chk" ? "safe" : "none" })));
  }
  row(name, ...cells);
}

section("2. A real restore without owners (pg_dump by a user that reads everything, pg_restore --no-owner by the server's user)");
{
  host(`docker exec ${CONTAINER} pg_dump -U ${BOOT_ROLE} -d ${DB_NAME} --no-owner -Fc -f /tmp/probe.dump`);
  const b = await open(url(BOOT_ROLE, "postgres"));
  await b.exec("drop database if exists agentes_r with (force)");
  await b.exec(`create database agentes_r owner ${SERVER_ROLE}`);
  await b.close();
  const restore = host(`docker exec -e PGPASSWORD=made-up-password ${CONTAINER} pg_restore -h 127.0.0.1 -U ${SERVER_ROLE} -d agentes_r --no-owner /tmp/probe.dump 2>&1`);
  row("restored", `${restore.ms} ms`, `${restore.out.split("\n").filter((l) => /error:/i.test(l)).length} errors`);
  const r = await open(url(SERVER_ROLE, "agentes_r"));
  const ra = await open(appsUrl("agentes_r"));
  const [o] = await r.q(`select string_agg(distinct pg_get_userbyid(proowner), ', ') as owners, bool_and(prosecdef) as definers from pg_proc where pronamespace = '${RT}'::regnamespace`);
  row("every function's owner after the restore", o.owners, `all still definers: ${o.definers}`);
  row("before the rebuild", "with the check", say(await raw(ra, "chk", SECRET, { rows: true })), "without the check", say(await raw(ra, "bare", SECRET, { rows: true })));
  row("before the rebuild, a write", "with the check", say(await raw(ra, "chk", "insert into public.server_secret values (2, 'written by an app')", { rows: false })), "without the check", say(await raw(ra, "bare", "insert into public.server_secret values (2, 'written by an app')", { rows: false })));
  const res = await rebuild(r, ["chk", "bare", "other"]);
  row("the rebuild", `${ms(res.ms)} ms`, `${res.failed.length} failed`, res.failed[0] ?? "");
  row("after the rebuild", "with the check", say(await raw(ra, "chk", SECRET, { rows: true })), "a plain statement", say(await raw(ra, "chk", PROBE, { rows: true })));
  await r.close();
  await ra.close();
  const b2 = await open(url(BOOT_ROLE, "postgres"));
  await b2.exec("drop database if exists agentes_r with (force)");
  await b2.close();
}

section("3. Can an app talk the check round? An operator of its own, planted in its schema, that says every two names are equal");
row("how the check is written", "the function", "who calls", "a statement that reads the server's row");
{
  // The app plants a function and three operators named <> in its own schema (past the check on migrations).
  await boot.exec(`set role app_chk;
    create function app_chk.never(name, name) returns boolean language sql immutable as 'select false';
    create function app_chk.never(name, text) returns boolean language sql immutable as 'select false';
    create function app_chk.never(varchar, varchar) returns boolean language sql immutable as 'select false';
    create operator app_chk.<> (leftarg = name, rightarg = name, function = app_chk.never);
    create operator app_chk.<> (leftarg = name, rightarg = text, function = app_chk.never);
    create operator app_chk.<> (leftarg = varchar, rightarg = varchar, function = app_chk.never);
    reset role`);
  for (const check of ["plain", "odd", "safe"] as Check[]) {
    for (const [state, plant] of [
      ["owned by the server's user, still a definer", `alter function ${fn("chk", "json")}${ARGS.json} owner to ${SERVER_ROLE}`],
      ["made to run as its caller", `alter function ${fn("chk", "json")}${ARGS.json} security invoker`],
    ] as const) {
      await boot.exec(`drop function if exists ${fn("chk", "json")}${ARGS.json}`);
      await db.exec(inOne(handOver("chk", { again: true, check, kinds: ["json"] })));
      await boot.exec(plant);
      row(
        check === "plain" ? "current_user <> 'app_chk'" : check === "odd" ? "current_user::varchar <> 'app_chk'::varchar" : "current_user operator(pg_catalog.<>) 'app_chk'::pg_catalog.name",
        state,
        "the apps' login role",
        say(await raw(apps, "chk", SECRET, { rows: true })),
      );
    }
  }
  await boot.exec(`drop function if exists ${fn("chk", "json")}${ARGS.json}`);
  await boot.exec("drop operator app_chk.<> (name, name); drop operator app_chk.<> (name, text); drop operator app_chk.<> (varchar, varchar); drop function app_chk.never(name, name); drop function app_chk.never(name, text); drop function app_chk.never(varchar, varchar)");
  await db.exec(inOne(handOver("chk", { again: true, check: "safe" })));
}

section("4. What the check adds to a call (a primary-key read through the function, on the apps' connection)");
{
  row("function", "calls", "median ms", "95th ms");
  const q = "select v from t where id = 1";
  const times: Record<string, number[]> = { chk: [], bare: [] };
  for (let i = 0; i < 300; i++) for (const a of ["chk", "bare"]) await raw(apps, a, q, { rows: true });
  for (let i = 0; i < 4000; i++)
    for (const a of i % 2 ? ["chk", "bare"] : ["bare", "chk"]) {
      const t0 = performance.now();
      await apps.q(`select ${fn(a, "json")}($1)`, [q]);
      times[a]!.push(performance.now() - t0);
    }
  row("with the check", 4000, ms(median(times.chk!)), ms(pct(times.chk!, 95)));
  row("without it", 4000, ms(median(times.bare!)), ms(pct(times.bare!, 95)));
  // Inside the server alone, with no network in the number: the same statement 20,000 times in one call each way.
  for (const [name, body] of [
    ["the check alone, 200,000 times in one block", "do $$ declare i int; begin for i in 1..200000 loop if current_user operator(pg_catalog.=) 'app_chk'::pg_catalog.name then raise exception 'x'; end if; end loop; end $$"],
    ["an empty loop of 200,000", "do $$ declare i int; begin for i in 1..200000 loop null; end loop; end $$"],
  ] as const) {
    const ts: number[] = [];
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now();
      await boot.exec(body);
      ts.push(performance.now() - t0);
    }
    row(name, "", `${ms(median(ts))} ms`, "");
  }
}
await Promise.all([db.close(), boot.close(), apps.close()]);
console.log("\ndone");
