// Throwaway probe: the hand-over of an app's functions inside one transaction. While one session makes apps, or makes
// them again, a second session keeps asking who holds anything on the functions' schema and an app keeps trying to
// change its own function. The same is done the first design's way, one statement at a time, to see the difference.
// Usage: KIND=<super|managed> bun r01-handover.ts
import { raw } from "./call";
import { ARGS, fn, handOver, id, inOne, KINDS, makeApp, rebuild, RT, seed, setup } from "./design";
import { APPS_ROLE, appsUrl, attempt, BOOT_ROLE, CONTAINER, DB_NAME, errOf, fresh, header, host, median, ms, open, pct, row, section, SERVER_ROLE, sleep, url } from "./lib";

await fresh();
const db = await open();
await header(db, "The hand-over in one transaction");
await setup(db);

section("1. Making an app: one transaction, one message, against one statement at a time");
{
  const one: number[] = [];
  const many: number[] = [];
  for (let i = 0; i < 40; i++) {
    let t0 = performance.now();
    await makeApp(db, `one${i}`);
    one.push(performance.now() - t0);
    t0 = performance.now();
    for (const s of handOver(`many${i}`)) {
      // The grant made as the new owner needs a transaction of its own, as the first design had it.
      if (s.startsWith("set local role")) await db.exec("begin");
      await db.exec(s);
      if (s === "reset role") await db.exec("commit");
    }
    many.push(performance.now() - t0);
  }
  row("how", "statements", "median ms", "slowest ms");
  row("one transaction, sent as one message", handOver("x").length, ms(median(one)), ms(Math.max(...one)));
  row("one statement at a time", handOver("x").length, ms(median(many)), ms(Math.max(...many)));
}

/** Who holds anything on the functions' schema besides the server and the apps' login role, seen from another session. */
const strangers = `select count(*)::int as n from pg_namespace n, aclexplode(n.nspacl) a
  where n.nspname = '${RT}' and a.grantee not in (select oid from pg_roles where rolname in ('${SERVER_ROLE}', '${APPS_ROLE}'))`;

async function watch(what: string, work: () => Promise<void>, target: string) {
  const watcher = await open();
  const apps = await open(appsUrl());
  let done = false;
  let polls = 0;
  let seen = 0;
  let tries = 0;
  let changed = 0;
  let asked = 0;
  let said = 0;
  const refusals = new Map<string, number>();
  const poll = (async () => {
    while (!done) {
      polls++;
      if ((await watcher.q(strangers))[0].n > 0) seen++;
      const has = await attempt(() => watcher.q(`select has_schema_privilege('app_${target}', '${RT}', 'usage') or has_schema_privilege('app_${target}', '${RT}', 'create') as has`));
      asked++;
      if (has.ok && has.value[0].has) said++;
    }
  })();
  const attack = (async () => {
    while (!done) {
      tries++;
      // The app's own statement, with no allow-list in front: it tries to make its function run as its caller.
      const a = await raw(apps, target, `alter function ${fn(target, "json")}${ARGS.json} security invoker`, { rows: false });
      if (a.ok) changed++;
      else refusals.set(a.reason.replace(/"[^"]*"/g, '"…"').slice(0, 60), (refusals.get(a.reason.replace(/"[^"]*"/g, '"…"').slice(0, 60)) ?? 0) + 1);
    }
  })();
  const t0 = performance.now();
  await work();
  const took = performance.now() - t0;
  done = true;
  await Promise.all([poll, attack]);
  row(what, `${ms(took)} ms`, `${polls} looks at the schema's grants, ${seen} saw another role there`, `has_schema_privilege said yes ${said} of ${asked} times`, `${tries} tries to change the function, ${changed} ran`, [...refusals].map(([k, v]) => `${v}× ${k}`).join("; "));
  await watcher.close();
  await apps.close();
}

section("2. Seen from a second session while an app's functions are made again 60 times (a pause of 20 ms inside each, to widen the moment)");
row("how the functions are made again", "time", "another session's look at the grants", "its question about the app's role", "the app's own try to change its function", "what the tries were told");
{
  await makeApp(db, "w1");
  await seed(db, "w1");
  await watch(
    "one transaction",
    async () => {
      for (let i = 0; i < 60; i++) await db.exec(inOne(handOver("w1", { again: true, pause: 0.02 })));
    },
    "w1",
  );
  await db.exec(inOne(handOver("w1", { again: true })));
  await watch(
    "one statement at a time (the first design)",
    async () => {
      for (let i = 0; i < 60; i++)
        for (const s of handOver("w1", { again: true, pause: 0.02 })) {
          if (s.startsWith("set local role")) await db.exec("begin");
          await db.exec(s);
          if (s === "reset role") await db.exec("commit");
        }
    },
    "w1",
  );
  await db.exec(inOne(handOver("w1", { again: true })));
  const [f] = await db.q(`select prosecdef from pg_proc where oid = '${fn("w1", "json")}${ARGS.json}'::regprocedure`);
  row("afterwards the function is a definer again", f.prosecdef);
}

section("3. New apps made while a second session looks (the role does not exist before the commit)");
row("how", "time", "another session's look at the grants", "its question about the app's role", "the app's own try", "what the tries were told");
await watch(
  "60 apps, one transaction each, a pause of 20 ms inside",
  async () => {
    for (let i = 0; i < 60; i++) await db.exec(inOne(handOver(`n${i}`, { pause: 0.02 })));
  },
  "w1",
);

section("4. Two hand-overs at the same moment: both change the grants of the one schema");
row("how", "apps asked for", "made", "failed", "the failures", "time");
for (const lock of [false, true]) {
  const sessions = await Promise.all(Array.from({ length: 8 }, () => open()));
  const t0 = performance.now();
  const errors = new Map<string, number>();
  let made = 0;
  await Promise.all(
    sessions.map(async (s, k) => {
      for (let i = 0; i < 25; i++) {
        try {
          await s.exec(inOne(handOver(`c${lock ? "l" : "u"}${k}x${i}`, { lock })));
          made++;
        } catch (e) {
          await s.exec("rollback");
          errors.set(errOf(e).slice(0, 50), (errors.get(errOf(e).slice(0, 50)) ?? 0) + 1);
        }
      }
    }),
  );
  row(`8 sessions, 25 apps each, ${lock ? "an advisory lock taken first in each transaction" : "no lock"}`, 200, made, 200 - made, [...errors].map(([k, v]) => `${v}× ${k}`).join("; ") || "none", `${ms(performance.now() - t0)} ms`);
  await Promise.all(sessions.map((s) => s.close()));
}
{
  const [g] = await db.q(strangers);
  const [b] = await db.q("select pg_relation_size('pg_namespace') as bytes, (select n_dead_tup from pg_stat_all_tables where relname = 'pg_namespace') as dead");
  row("afterwards: roles other than the two that hold anything on the functions' schema", g.n);
  row("the catalog of schemas after all of it", `${b.bytes} bytes`, `${b.dead} dead row versions (every grant and its taking back rewrites the schema's row)`);
}

section("5. What the role needs on the functions' schema for the hand-over (looked at one privilege at a time)");
row("what the role holds when the function is handed to it", "the hand-over", "a grant to the apps' role made by the server before it", "then, with that left in place, the role's own try to replace its function");
for (const privs of ["", "create", "usage", "create, usage"]) {
  const app = `p${privs.replace(/\W+/g, "") || "none"}`;
  const out: string[] = [];
  try {
    await db.exec(`begin; create role app_${app} nologin noinherit; grant app_${app} to ${id(SERVER_ROLE)} with set true, inherit false; create schema app_${app} authorization app_${app}`);
    if (privs) await db.exec(`grant ${privs} on schema ${RT} to app_${app}`);
    await db.exec(`create function ${fn(app, "json")}(q text) returns setof jsonb language plpgsql security definer as $f$ begin return; end $f$; revoke all on function ${fn(app, "json")}(text) from public; grant execute on function ${fn(app, "json")}(text) to ${APPS_ROLE}`);
    await db.exec(`alter function ${fn(app, "json")}(text) owner to app_${app}`);
    await db.exec("commit");
    out.push("ran");
    const [a] = await db.q(`select proacl::text as acl from pg_proc where oid = '${fn(app, "json")}(text)'::regprocedure`);
    out.push(`kept: ${a.acl}`);
    const r = await attempt(() => db.exec(`begin; set local role app_${app}; create or replace function ${fn(app, "json")}(q text) returns setof jsonb language plpgsql as $f$ begin return; end $f$; commit`));
    if (!r.ok) await db.exec("rollback");
    out.push(r.ok ? "RAN: the function is no longer a definer" : `refused: ${r.error}`);
  } catch (e) {
    await db.exec("rollback");
    out.push(`refused: ${errOf(e)}`, "", "");
  }
  row(privs || "nothing", ...out);
}

section("6. The rebuild after a restore without owners, under calls from other apps");
{
  // 50 apps with a table each, dumped by a user that reads everything and restored without owners beside the first.
  await fresh();
  const d2 = await open();
  await setup(d2);
  const names = Array.from({ length: 50 }, (_, i) => `r${i}`);
  for (const a of names) {
    await makeApp(d2, a, { kinds: ["run", "json"] });
    await seed(d2, a);
  }
  await d2.close();
  const dump = host(`docker exec ${CONTAINER} pg_dump -U ${BOOT_ROLE} -d ${DB_NAME} --no-owner -Fc -f /tmp/probe.dump`);
  const boot = await open(url(BOOT_ROLE, "postgres"));
  await boot.exec("drop database if exists agentes_r with (force)");
  await boot.exec(`create database agentes_r owner ${SERVER_ROLE}`);
  await boot.close();
  const restore = host(`docker exec -e PGPASSWORD=made-up-password ${CONTAINER} pg_restore -h 127.0.0.1 -U ${SERVER_ROLE} -d agentes_r --no-owner /tmp/probe.dump 2>&1`);
  const errs = restore.out.split("\n").filter((l) => /error:/i.test(l));
  row("pg_dump by a user that reads everything", `${dump.ms} ms`, dump.code === 0 ? "ran" : dump.err.slice(0, 100));
  row("pg_restore --no-owner as the server's user, into an empty database of the same server", `${restore.ms} ms`, `${errs.length} errors`, errs[0]?.slice(0, 120) ?? "");
  const r = await open(url(SERVER_ROLE, "agentes_r"));
  const apps = await open(appsUrl("agentes_r"));
  const watcher = await open(url(SERVER_ROLE, "agentes_r"));
  const [own] = await r.q(`select count(*)::int as n, count(*) filter (where pg_get_userbyid(proowner) = '${SERVER_ROLE}')::int as servers from pg_proc where pronamespace = '${RT}'::regnamespace`);
  row("functions after the restore", own.n, `owned by the server's user: ${own.servers}`);
  let done = false;
  const tally = { ran: 0, "refused by the function's own check": 0, other: new Map<string, number>() };
  const lat: number[] = [];
  let seen = 0;
  let polls = 0;
  let changed = 0;
  const caller = (async () => {
    let i = 0;
    while (!done) {
      const app = names[i++ % names.length]!;
      const t0 = performance.now();
      const a = await raw(apps, app, "select current_user::text as u, v from t", { rows: true });
      lat.push(performance.now() - t0);
      if (a.ok) tally.ran++;
      else if (/only as its app/.test(a.reason)) tally["refused by the function's own check"]++;
      else tally.other.set(a.reason.replace(/"[^"]*"/g, '"…"').slice(0, 60), (tally.other.get(a.reason.replace(/"[^"]*"/g, '"…"').slice(0, 60)) ?? 0) + 1);
      const b = await raw(apps, app, `alter function ${fn(app, "json")}${ARGS.json} security invoker`, { rows: false });
      if (b.ok) changed++;
    }
  })();
  const looker = (async () => {
    while (!done) {
      polls++;
      if ((await watcher.q(strangers))[0].n > 0) seen++;
    }
  })();
  await sleep(200);
  const before = { ...tally, other: new Map(tally.other) };
  const res = await rebuild(r, names, { kinds: ["run", "json"] });
  done = true;
  await Promise.all([caller, looker]);
  row("calls made before the rebuild began (200 ms)", `ran: ${before.ran}`, `refused by the function's own check: ${before["refused by the function's own check"]}`);
  row("the rebuild, one transaction per app", `${ms(res.ms)} ms`, `${res.statements} statements`, `${res.failed.length} failed`, res.failed[0] ?? "");
  row(
    "calls from the apps' role while it ran, to every app in turn",
    `ran as the app's role: ${tally.ran - before.ran}`,
    `refused by the function's own check (not rebuilt yet): ${tally["refused by the function's own check"] - before["refused by the function's own check"]}`,
    `other refusals: ${[...tally.other].map(([k, v]) => `${v}× ${k}`).join("; ") || "none"}`,
    `a call's time: median ${ms(median(lat))} ms, 99th ${ms(pct(lat, 99))} ms`,
  );
  row("tries to change a function during it that ran", changed, `looks at the schema's grants: ${polls}, saw another role there: ${seen}`);
  const after = await raw(apps, "r7", "select current_user::text as u, v from t", { rows: true });
  row("afterwards a call", JSON.stringify(after).slice(0, 120));
  const again = await rebuild(r, names, { kinds: ["run", "json"] });
  row("the rebuild run again on the healthy database", `${ms(again.ms)} ms`, `${again.failed.length} failed`);
  await Promise.all([r.close(), apps.close(), watcher.close()]);
  const b2 = await open(url(BOOT_ROLE, "postgres"));
  await b2.exec("drop database if exists agentes_r with (force)");
  await b2.close();
}
await db.close();
console.log("\ndone");
