// Throwaway probe: a pooler (PgBouncer) in front of the apps' own login role. What it needs to let the apps' pool in,
// what becomes of the settings the server sends when it connects, whether the reset after a call still reaches the
// connection the call ran on, what a change of the role's password takes, and what the pooler adds to a call.
// The pooler runs in its own throwaway container (./up.sh bouncer), PgBouncer from PostgreSQL's package source.
// Usage: KIND=<super|managed> bun r04-pooler.ts
import { raw } from "./call";
import { fn, makeApp, seed, setup } from "./design";
import { APPS_PASSWORD, APPS_ROLE, appsUrl, attempt, BOOT_ROLE, CONTAINER, fresh, header, host, median, ms, open, PASSWORD, pct, PREFIX, row, section, SERVER_ROLE, sleep, url } from "./lib";

const POOLER_PORT = 55464;
const BOUNCER = `${PREFIX}bouncer`;
const through = (user = APPS_ROLE, password = APPS_PASSWORD) => `postgres://${user}:${password}@127.0.0.1:${POOLER_PORT}/agentes`;
const bounce = (settings: Record<string, string | number>, users: Record<string, string>) => {
  const ini = `[databases]\nagentes = host=${CONTAINER} port=5432 dbname=agentes\n[pgbouncer]\nlisten_addr = 0.0.0.0\nlisten_port = 6432\nauth_type = scram-sha-256\nauth_file = /tmp/userlist.txt\nlogfile = /tmp/pgbouncer.log\npidfile = /tmp/pgbouncer.pid\nmax_client_conn = 100\n${Object.entries({ default_pool_size: 2, ...settings }).map(([k, v]) => `${k} = ${v}`).join("\n")}\n`;
  const list = `${Object.entries(users).map(([u, p]) => `"${u}" "${p}"`).join("\n")}\n`;
  host("docker exec -i -u postgres " + BOUNCER + " sh -c 'cat > /tmp/pgbouncer.ini'", ini);
  host("docker exec -i -u postgres " + BOUNCER + " sh -c 'cat > /tmp/userlist.txt'", list);
  host("docker exec -u postgres " + BOUNCER + " sh -c 'if [ -f /tmp/pgbouncer.pid ]; then p=$(cat /tmp/pgbouncer.pid); kill -QUIT $p 2>/dev/null; n=0; while [ -f /tmp/pgbouncer.pid ] && [ $n -lt 30 ]; do sleep 0.1; n=$((n+1)); done; sleep 0.3; fi; rm -f /tmp/pgbouncer.pid; pgbouncer -d /tmp/pgbouncer.ini; sleep 0.5'");
};
const version = host("docker exec " + BOUNCER + " pgbouncer --version").out.split("\n")[0];
if (!version) throw new Error("the pooler's container is not up: ./up.sh bouncer");

await fresh();
const db = await open();
await header(db, `A pooler in front of the apps' login role (${version})`);
await setup(db);
for (const a of ["a1", "a2"]) {
  await makeApp(db, a);
  await seed(db, a, "t", `${a} row`);
}
const boot = await open(url(BOOT_ROLE));
const PLAIN = { [APPS_ROLE]: APPS_PASSWORD, [SERVER_ROLE]: PASSWORD };
const STARTUP = { application_name: "agentes:apps", jit: "off", statement_timeout: 30000, lock_timeout: 5000, idle_in_transaction_session_timeout: 60000 };
const settingsOf = async (c: Awaited<ReturnType<typeof open>>) => (await c.q("select current_setting('application_name') as application_name, current_setting('jit') as jit, current_setting('statement_timeout') as statement_timeout, current_setting('lock_timeout') as lock_timeout, current_setting('idle_in_transaction_session_timeout') as idle_in_transaction_session_timeout"))[0];
const say = (s: Record<string, unknown>) => Object.entries(s).map(([k, v]) => `${k}=${v}`).join(", ");

section("1. The settings the server sends when it connects");
row("the pooler's configuration", "the apps' pool connecting with the product's settings", "what a call then runs under");
{
  const direct = await open(appsUrl(), 1, STARTUP);
  row("no pooler", "connects", say(await settingsOf(direct)));
  await direct.close();
  for (const [name, more] of [
    ["as installed", {}],
    ["told to let them pass (ignore_startup_parameters)", { ignore_startup_parameters: "jit,statement_timeout,lock_timeout,idle_in_transaction_session_timeout" }],
    ["told to keep them (track_extra_parameters)", { track_extra_parameters: "jit,statement_timeout,lock_timeout,idle_in_transaction_session_timeout" }],
  ] as [string, Record<string, string>][]) {
    bounce({ pool_mode: "transaction", ...more }, PLAIN);
    const c = await attempt(() => open(through(), 1, STARTUP));
    if (!c.ok) row(name, `REFUSED: ${c.error.slice(0, 110)}`, "");
    else {
      const first = say(await settingsOf(c.value));
      // A second client with no settings of its own, on the same server connection: does it inherit the first one's?
      const other = await open(through(), 1, {});
      const second = say(await settingsOf(other));
      row(name, "connects", first, `a client that sent none, afterwards: ${second}`);
      await other.close();
      await c.value.close();
    }
  }
}

section("2. The reset after a call, through a pooler that hands a connection over after every transaction");
row("the pooler's configuration", "the caller that left something, then its own next look after the reset it sent", "another caller that started before that reset arrived", "a caller after everything");
const LEAVE = "select set_config('work_mem', '123MB', false) as left_behind";
for (const [name, conf] of [
  ["transaction pooling, as installed", { pool_mode: "transaction" }],
  ["transaction pooling with server_reset_query_always = 1", { pool_mode: "transaction", server_reset_query_always: 1 }],
  ["session pooling (a server connection per client for as long as it is connected)", { pool_mode: "session", default_pool_size: 5 }],
] as [string, Record<string, string | number>][]) {
  bounce(conf, PLAIN);
  const c1 = await open(through());
  const c2 = await open(through());
  const c3 = await open(through());
  const look = async (c: typeof c1) => {
    const r = await attempt(() => c.q("select current_setting('work_mem') as work_mem, pg_backend_pid() as pid"));
    return r.ok ? `work_mem ${r.value[0].work_mem} on server connection ${r.value[0].pid}` : `failed: ${r.error.slice(0, 60)}`;
  };
  const left = await raw(c1, "a1", LEAVE);
  const [{ pid: where }] = await c1.q("select pg_backend_pid() as pid");
  // Another caller starts its transaction before the first one's reset arrives, and holds it.
  let between = "";
  let release: () => void = () => {};
  const held = c2.tx(async (t) => {
    between = await look(t);
    await new Promise<void>((r) => (release = r));
  });
  await sleep(150);
  await attempt(() => c1.exec("rollback"));
  await attempt(() => c1.exec("discard all"));
  const mine = await look(c1);
  release();
  await held;
  const after = [await look(c3), await look(c2)].join("; ");
  row(name, `${left.ok ? "left work_mem 123MB" : `could not: ${left.reason.slice(0, 50)}`} (its call ran on ${where}); after its reset: ${mine}`, between, after);
  for (const c of [c1, c2, c3]) await c.close();
}

section("3. The role's password and the pooler");
{
  const secret = (await boot.q("select rolpassword from pg_authid where rolname = $1", [APPS_ROLE]))[0].rolpassword as string;
  const own = await attempt(() => db.q("select rolpassword from pg_authid where rolname = $1", [APPS_ROLE]));
  row("the stored form of the role's password, read by the server's user", own.ok ? `read (${String(own.value[0].rolpassword).slice(0, 14)}…)` : `refused: ${own.error}`);
  bounce({ pool_mode: "transaction" }, { [APPS_ROLE]: secret });
  const viaSecret = await attempt(async () => {
    const c = await open(through());
    const r = await c.q("select current_user::text as u");
    await c.close();
    return r[0].u;
  });
  row("the pooler given the stored form instead of the password", viaSecret.ok ? `the apps' pool gets in as ${viaSecret.value}` : `REFUSED: ${viaSecret.error.slice(0, 100)}`);
  // The password changes on the server; the pooler still has the old one.
  bounce({ pool_mode: "transaction" }, PLAIN);
  const kept = await open(through());
  await kept.q("select 1");
  await db.exec(`alter role ${APPS_ROLE} password 'a-new-made-up-password'`);
  const failures = () => Number(host("docker exec -u postgres " + BOUNCER + " sh -c 'grep -c \"server login failed\\|password authentication failed\" /tmp/pgbouncer.log || true'").out.trim() || 0);
  const failedBefore = failures();
  const keptStill = await attempt(() => kept.q("select 1 as still"));
  const oldNew = await attempt(async () => {
    const cs = await Promise.all([1, 2, 3].map(() => open(through())));
    await Promise.all(cs.map((c) => c.tx(async (t) => t.q("select pg_sleep(0.2)"))));
    for (const c of cs) await c.close();
  });
  const withNew = await attempt(() => open(through(APPS_ROLE, "a-new-made-up-password")));
  row("after the server changed the role's password and the pooler was not told", `a client already connected: ${keptStill.ok ? "still served (the pooler's server connection was open)" : `fails: ${keptStill.error.slice(0, 60)}`}`, `three clients at once with the old password, when the pooler had one server connection open and may hold two: ${oldNew.ok ? "served, one after the other on the open one" : `FAIL: ${oldNew.error.slice(0, 80)}`}; the pooler's own logins to the server that failed meanwhile: ${failures() - failedBefore}`, `a client with the new password: ${withNew.ok ? "let in" : `refused: ${withNew.error.slice(0, 60)}`}`);
  if (withNew.ok) await withNew.value.close();
  await kept.close();
  await db.exec(`alter role ${APPS_ROLE} password '${APPS_PASSWORD}'`);
}

section("4. The two pools behind one pooler, and what it adds to a call");
{
  bounce({ pool_mode: "transaction", server_reset_query_always: 1 }, PLAIN);
  const a = await open(through());
  const s = await open(through(SERVER_ROLE, PASSWORD));
  await Promise.all([a.q("select 1"), s.q("select 1")]);
  const who = await boot.q("select usename, count(*)::int as n from pg_stat_activity where client_addr is not null and backend_type = 'client backend' and usename in ($1, $2) and pid <> pg_backend_pid() and application_name <> 'psql' group by 1 order by 1", [APPS_ROLE, SERVER_ROLE]);
  row("server connections the pooler holds, by role", JSON.stringify(who));
  await s.close();
  const direct = await open(appsUrl());
  const time = async (c: typeof a, n = 1500) => {
    const ts: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = performance.now();
      await c.tx(async (tx) => {
        await tx.exec("set local statement_timeout = 2000; set local lock_timeout = 1000");
        await tx.q(`select ${fn("a1", "json")}($1)`, ["select v from t where id = 1"]);
      });
      ts.push(performance.now() - t);
    }
    return `${ms(median(ts))} ms (99th ${ms(pct(ts, 99))})`;
  };
  await time(direct, 200);
  await time(a, 200);
  const d1 = await time(direct);
  const p1 = await time(a);
  await a.close();
  bounce({ pool_mode: "transaction" }, PLAIN);
  const b = await open(through());
  await time(b, 200);
  const p0 = await time(b);
  row("one call (BEGIN, its limits, the function, COMMIT), median of 1,500", `no pooler ${d1}`, `through the pooler ${p0}`, `through the pooler with its own reset after every transaction ${p1}`);
  await b.close();
  await direct.close();
}
host("docker exec -u postgres " + BOUNCER + " sh -c 'kill $(cat /tmp/pgbouncer.pid) 2>/dev/null'");
console.log("\ndone");
process.exit(0);
