// Throwaway probe: the apps' login role at every start. Its password derived from the server's key and set by two and
// eight servers starting together; its own settings cleared; its right to connect to the server's other databases taken
// away; a pooler in front that holds the stored form of the password; and what happens when the key changes.
// Usage: ./run.sh d7-login <super|managed>
import { app, appCall, APPS_ROLE, attempt, BOOT_ROLE, type Db, deriveKey, done, errorsText, FNS, fresh, handOver, header, host, container, id, open, part, row, scramSecret, section, SERVER_ROLE, setup, sleep, SMALL, stat, TEXT_PINS, tx, url } from "./lib";
import { WIDE } from "../remedies/check";
import { bodyOf } from "../remedies/design";
import { configure, startPoolers, through } from "./poolers";

const SECRET = "a-made-up-server-key-of-a-test";
const passwordOf = (secret: string) => deriveKey(secret, "apps-login-password").toString("base64url");
const saltOf = (secret: string) => deriveKey(secret, "apps-login-salt").subarray(0, 16);
const LOCK = 4242063;
const ROUNDS = SMALL ? 10 : 100;

/** What a start does for the role, three ways of setting the password. */
type Way = "text" | "random salt" | "derived salt";
const passwordSql = (way: Way, secret = SECRET) => {
  const p = passwordOf(secret);
  return `alter role ${APPS_ROLE} login password '${way === "text" ? p : scramSecret(p, way === "derived salt" ? saltOf(secret) : Buffer.from(crypto.getRandomValues(new Uint8Array(16))))}'`;
};
const startSteps = (way: Way, secret = SECRET) => [
  `do $$ begin if not exists (select 1 from pg_roles where rolname = '${APPS_ROLE}') then create role ${APPS_ROLE} login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; end if; end $$`,
  passwordSql(way, secret),
  `alter role ${APPS_ROLE} reset all`,
  "revoke usage on schema public from public",
  "revoke temporary on database agentes from public",
  `grant usage on schema apprt to ${APPS_ROLE}`,
];
await fresh();
const db = await open();
const boot = await open(url(BOOT_ROLE));
await header(db, "The apps' login role at every start");
await setup(db);
for (const a of ["a1", "a2"]) await app(db, a, ["create table t (id bigint generated always as identity primary key, v text)", "insert into t (v) values ('a row')"]);
const loginUrl = (secret = SECRET) => url(APPS_ROLE, "agentes", passwordOf(secret));
const canLogin = async (u: string) => {
  const r = await attempt(async () => {
    const c = await open(u);
    await appCall(c, "a1", "select v from t");
    await c.close();
  });
  return r.ok ? "signs in and calls" : `REFUSED: ${r.error}`;
};

if (part(1)) {
  section("1. Servers starting together: the role's password, settings and grants, each start's statements");
  row("servers at once", "each start", `starts that failed, of ${ROUNDS} rounds`, "a start took", "sign-ins tried meanwhile", "sign-ins refused");
  await tx(db, startSteps("text"));
  for (const n of [2, 8])
    for (const [how, locked, way] of [
      ["one statement after another, no lock", "none", "text"],
      ["in one transaction, no lock", "tx", "text"],
      ["in one transaction that takes one advisory lock first", "lock", "text"],
      ["the same, the stored form sent in place of the password", "lock", "derived salt"],
    ] as const) {
      const cs = await Promise.all(Array.from({ length: n }, () => open()));
      const errors: Record<string, number> = {};
      const took: number[] = [];
      let bad = 0, stop = false, tried = 0;
      const refused: Record<string, number> = {};
      // Somebody signs in all the while, as a pool that retires its connections does.
      const signing = Promise.all([0, 1].map(async () => {
        while (!stop) {
          tried++;
          const r = await attempt(async () => (await open(loginUrl())).close());
          if (!r.ok) refused[r.error] = (refused[r.error] ?? 0) + 1;
        }
      }));
      for (let i = 0; i < ROUNDS; i++) {
        const rs = await Promise.all(cs.map(async (c) => {
          const t = performance.now();
          const r = await attempt(async () => {
            const steps = startSteps(way);
            if (locked === "none") for (const s of steps) await c.exec(s);
            else await tx(c, locked === "lock" ? [`select pg_advisory_xact_lock(${LOCK})`, ...steps] : steps);
          });
          took.push(performance.now() - t);
          return r;
        }));
        for (const r of rs) if (!r.ok) {
          bad++;
          errors[r.error] = (errors[r.error] ?? 0) + 1;
        }
      }
      stop = true;
      await signing;
      row(n, how, `${bad} of ${ROUNDS * n} (${errorsText(errors)})`, stat(took), tried, errorsText(refused));
      for (const c of cs) await c.close();
    }
  row("after all of it", await canLogin(loginUrl()));

  section("2. The whole start by two servers at once: the role, the closed public, and every app's functions made again");
  const names = ["a1", "a2"];
  for (let i = 0; i < (SMALL ? 5 : 48); i++) (names.push(`b${i}`), await app(db, `b${i}`, ["create table t (id bigint generated always as identity primary key, v text)"]));
  for (const [how, lock] of [["each app's hand-over takes the lock, the role's part does not", false], ["both take it", true]] as const) {
    const cs = await Promise.all([0, 1].map(() => open()));
    const errors: Record<string, number> = {};
    const took: number[] = [];
    let bad = 0;
    for (let i = 0; i < (SMALL ? 3 : 20); i++)
      await Promise.all(cs.map(async (c) => {
        const t = performance.now();
        const steps = startSteps("derived salt");
        for (const work of [() => tx(c, lock ? ["select pg_advisory_xact_lock(4242062)", ...steps] : steps), ...names.map((a) => () => tx(c, handOver(a, { again: true, kinds: FNS, lock: true, morePins: TEXT_PINS })))]) {
          const r = await attempt(work);
          if (!r.ok) {
            bad++;
            errors[r.error] = (errors[r.error] ?? 0) + 1;
          }
        }
        took.push(performance.now() - t);
      }));
    row(how, `${names.length} apps`, `steps that failed: ${bad} (${errorsText(errors)})`, `a start took ${stat(took)}`, await canLogin(loginUrl()));
    for (const c of cs) await c.close();
  }
}

if (part(2)) {
  section("3. Does the password travel in clear");
  await boot.exec("alter system set log_statement = 'ddl'");
  await boot.exec("select pg_reload_conf()");
  await sleep(500);
  const lines = () => host(`docker logs ${container} 2>&1`).out.split("\n");
  for (const way of ["text", "random salt", "derived salt"] as Way[]) {
    const from = lines().length - 1; // the text ends with a line end, so its last piece is empty
    const c = await open();
    await c.exec(passwordSql(way));
    await c.close();
    await sleep(500);
    const log = lines().slice(from).join("\n");
    if (!log.includes(`alter role ${APPS_ROLE}`)) throw new Error("the statement itself is not in the log: this check sees nothing");
    const [stored] = await boot.q("select rolpassword as p from pg_authid where rolname = $1", [APPS_ROLE]);
    row(`set as: ${way === "text" ? "the password" : `its stored form, ${way}`}`, `the password itself in the server's log where statements are logged: ${log.includes(passwordOf(SECRET)) ? "YES" : "no"}`, await canLogin(loginUrl()), `the stored form after two starts: ${await (async () => {
      await db.exec(passwordSql(way));
      const [again] = await boot.q("select rolpassword as p from pg_authid where rolname = $1", [APPS_ROLE]);
      return again.p === stored.p ? "the same" : "another each time";
    })()}`);
  }
  await boot.exec("alter system reset log_statement");
  await boot.exec("select pg_reload_conf()");

  section("4. Settings the role put on itself, and what clears them");
  const c = await open(loginUrl(SECRET));
  const mess: [string, string][] = [
    ["for every database", `alter role ${APPS_ROLE} set statement_timeout = '1ms'`],
    ["for this database", `alter role ${APPS_ROLE} in database agentes set search_path = 'nowhere'`],
    ["for another database", `alter role ${APPS_ROLE} in database postgres set work_mem = '1GB'`],
    ["its password", `alter role ${APPS_ROLE} password 'its-own-choice'`],
  ];
  for (const [what, sql] of mess) {
    const r = await attempt(() => c.exec(sql));
    row("the role itself sets", what, r.ok ? "ran" : `refused: ${r.error}`);
  }
  await c.close();
  const settings = async () => JSON.stringify((await db.q("select coalesce(d.datname, 'every database') as where, s.setconfig as what from pg_db_role_setting s left join pg_database d on d.oid = s.setdatabase where s.setrole = $1::regrole order by 1", [APPS_ROLE])));
  const seen = async () => (await db.q(WIDE, [["run"], [bodyOf("\u0001", "run")]])).filter((r) => /login role/.test(r.what)).map((r) => r.wrong).join("; ") || "nothing";
  row("settings on the role", await settings(), `the standing check says of it: ${await seen()}`);
  const clear = async (name: string, sql: string) => {
    const r = await attempt(() => db.exec(sql));
    row(name, r.ok ? "ran" : `refused: ${r.error}`, `left: ${await settings()}`, `the standing check says of it: ${await seen()}`);
  };
  await clear("the server: alter role … reset all", `alter role ${APPS_ROLE} reset all`);
  await clear("the server: alter role … in database agentes reset all", `alter role ${APPS_ROLE} in database agentes reset all`);
  await clear("the server: alter role … in database postgres reset all", `alter role ${APPS_ROLE} in database postgres reset all`);
  await db.exec(passwordSql("derived salt"));
  row("after the password is set again", await canLogin(loginUrl()));

  section("5. A role the server's user did not make (made by hand before a restore, say)");
  await boot.exec("create role made_by_someone login noinherit");
  for (const [what, sql] of [["its password set", "alter role made_by_someone password 'x'"], ["its settings cleared", "alter role made_by_someone reset all"]] as const) {
    const r = await attempt(() => db.exec(sql));
    row(what, r.ok ? "ran" : `REFUSED: ${r.error}`);
  }
  const given = await attempt(() => boot.exec(`grant made_by_someone to ${SERVER_ROLE} with admin true, inherit false, set false`));
  row("its maker gives the server's user the right to administer it", given.ok ? "ran" : `refused: ${given.error}`);
  const then = await attempt(() => db.exec("alter role made_by_someone password 'x'; alter role made_by_someone reset all"));
  row("then", then.ok ? "both ran" : `REFUSED: ${then.error}`);
  await boot.exec(`drop role made_by_someone`);
}

if (part(3)) {
  section("6. The right to connect to the server's other databases");
  await tx(db, startSteps("derived salt"));
  await boot.exec("drop database if exists other_product with (force)");
  await boot.exec("create database other_product");
  await boot.exec("drop role if exists other_person");
  await boot.exec("create role other_person login password 'made-up-password'");
  const reach = async (who: string, password: string) => {
    const out: string[] = [];
    for (const d of ["agentes", "postgres", "template1", "other_product"]) {
      const r = await attempt(async () => (await open(url(who, d, password))).close());
      out.push(`${d}: ${r.ok ? "yes" : "no"}`);
    }
    return out.join(", ");
  };
  row("at first", `the login role may connect to ${await reach(APPS_ROLE, passwordOf(SECRET))}`, `another role: ${await reach("other_person", "made-up-password")}`);
  const say = async (name: string, sqls: (d: string) => string) => {
    const said: string[] = [];
    const notices: string[] = [];
    const { default: postgres } = await import("../remedies/node_modules/postgres");
    const s = postgres(url(), { max: 1, onnotice: (n: any) => notices.push(n.message) });
    for (const { datname } of await db.q("select datname from pg_database where datname <> current_database() and datallowconn order by 1")) {
      notices.length = 0;
      const r = await attempt(() => s.unsafe(sqls(datname)));
      said.push(`${datname}: ${r.ok ? (notices.length ? `nothing done (${notices[0]})` : "ran") : `refused (${r.error})`}`);
    }
    await s.end();
    row(name, said.join("; "), `the login role may now connect to ${await reach(APPS_ROLE, passwordOf(SECRET))}`, `another role: ${await reach("other_person", "made-up-password")}`);
  };
  await say("taken from the login role by name, as the server's user", (d) => `revoke connect on database ${id(d)} from ${APPS_ROLE}`);
  await say("taken from everyone, as the server's user", (d) => `revoke connect on database ${id(d)} from public`);
  const own = await attempt(() => db.exec(`revoke connect on database agentes from public; grant connect on database agentes to ${APPS_ROLE}`));
  row("the server's own database kept for the login role by name", own.ok ? "ran" : `refused: ${own.error}`, await canLogin(loginUrl()));
  await boot.exec("create database made_later");
  row("a database made afterwards", `the login role may connect: ${(await boot.q("select has_database_privilege($1, 'made_later', 'connect') as c", [APPS_ROLE]))[0].c}`);
  await boot.exec("drop database made_later");
  // What a statement that got out of the function could do with the right at all.
  const c = await open(loginUrl());
  for (const [what, sql] of [["another database's table named in a statement", "select * from other_product.public.t"], ["the dblink extension", "create extension dblink"], ["the postgres_fdw extension", "create extension postgres_fdw"]] as const) {
    const r = await attempt(() => c.q(sql));
    row("a statement on the login role's connection reaching another database", what, r.ok ? "RAN" : `refused: ${r.error}`);
  }
  await c.close();
  await boot.exec("grant connect on database postgres to public; grant connect on database template1 to public");
  await boot.exec("drop database other_product with (force)");
  await boot.exec("drop role other_person");
}

if (part(4)) {
  section("7. A pooler that holds the role's password, across starts");
  row("the poolers", JSON.stringify(startPoolers()));
  row("what the pooler was given", "how each start sets the password", "a new server connection right after the pooler was set up", "after another start of the server");
  for (const [given, way] of [["the password", "derived salt"], ["the password", "random salt"], ["the stored form", "random salt"], ["the stored form", "derived salt"]] as [string, Way][]) {
    await db.exec(passwordSql(way));
    const [stored] = await boot.q("select rolpassword as p from pg_authid where rolname = $1", [APPS_ROLE]);
    await configure("bouncer", { pool_mode: "session", server_login_retry: 1 }, { [APPS_ROLE]: given === "the password" ? passwordOf(SECRET) : stored.p });
    const u = through("bouncer", APPS_ROLE, passwordOf(SECRET));
    const quick = (work: Promise<string>) => Promise.race([work, sleep(6000).then(() => "REFUSED: no answer in 6 s")]);
    const first = await quick(canLogin(u));
    await db.exec(passwordSql(way));
    // The pooler's open server connections are ended, as an hour's age or a restart ends them.
    await boot.q("select pg_terminate_backend(pid) from pg_stat_activity where usename = $1", [APPS_ROLE]);
    await sleep(300);
    row(given, way, first, await quick(canLogin(u)));
  }

  section("8. The server's key changed: one server still on the old key, one starting with the new");
  await db.exec(passwordSql("derived salt"));
  const c = await open(loginUrl());
  await db.exec(passwordSql("derived salt", "another-made-up-key"));
  const still = await attempt(() => appCall(c, "a1", "select v from t"));
  row("the old server's open connections", still.ok ? "still serve" : `fail: ${still.error}`, "a new one, as when it retires one", await canLogin(loginUrl()), "the new server", await canLogin(loginUrl("another-made-up-key")));
  await c.close();
}
done();
