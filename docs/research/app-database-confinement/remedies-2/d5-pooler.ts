// Throwaway probe: a check at start that tells a direct connection and a pooler in session mode from one in transaction
// mode. Five ways to ask, each against a direct connection, PgBouncer and PgDog in their modes, quiet and with other
// clients at work on the same pool; what each says is held against what happens when two callers share the pooler.
// Usage: ./run.sh d5-pooler <super|managed>
import { app, appsUrl, attempt, BOOT_ROLE, type Db, done, errOf, fresh, header, median, ms, open, raw, row, section, setup, sleep, SMALL, url } from "./lib";
import { configure, logOf, startPoolers, through, type Which } from "./poolers";

const TIMES = SMALL ? 2 : 40;
await fresh();
const db = await open();
const boot = await open(url(BOOT_ROLE));
await header(db, "A pooler, found at start");
await setup(db);
await app(db, "a1", ["create table t (id int primary key, v text)"]);
const versions = startPoolers();
row("the poolers", versions.bouncer, versions.pgdog);

type Verdict = "session" | "not session" | "no answer";
const LIMIT = 5000;
/** A verdict within the limit, or "no answer"; the check's connections closed either way. */
async function ask(u: string, n: number, work: (cs: Db[]) => Promise<boolean>): Promise<{ v: Verdict; ms: number; why?: string }> {
  const t = performance.now();
  const cs: Db[] = [];
  const run = (async () => {
    for (let i = 0; i < n; i++) cs.push(await open(u));
    return (await work(cs)) ? "session" : "not session";
  })();
  run.catch(() => {});
  let why = "";
  const v = await Promise.race([run, sleep(LIMIT).then(() => "no answer" as const)]).catch((e) => ((why = errOf(e)), "no answer" as const));
  const took = performance.now() - t;
  for (const c of cs) void c.close().catch(() => {});
  return { v: v as Verdict, ms: took, why };
}
const pid = async (c: Db) => (await c.q("select pg_backend_pid() as p"))[0].p as number;
const CHECKS: [string, (u: string) => Promise<{ v: Verdict; ms: number; why?: string }>][] = [
  ["one client asks for its backend's number five times", (u) => ask(u, 1, async ([a]) => {
    const p = [];
    for (let i = 0; i < 5; i++) p.push(await pid(a!));
    return new Set(p).size === 1;
  })],
  ["one client leaves a setting on its session and looks for it five times", (u) => ask(u, 1, async ([a]) => {
    const mark = crypto.randomUUID();
    await a!.q("select set_config('agentes.probe', $1, false)", [mark]);
    for (let i = 0; i < 5; i++) if ((await a!.q("select current_setting('agentes.probe', true) as v"))[0].v !== mark) return false;
    return true;
  })],
  ["one client listens, a second notifies, the first has to hear it", (u) => ask(u, 2, async ([a, b]) => {
    const channel = `probe_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
    let heard = false;
    const l = attempt(() => a!.raw.listen(channel, () => (heard = true))); // the driver listens on a connection of its own, through the same address
    await Promise.race([l, sleep(1500)]);
    for (let i = 0; i < 3 && !heard; i++) {
      await b!.q("select pg_notify($1, 'x')", [channel]);
      await sleep(150);
    }
    return heard;
  })],
  ["three clients in turn ask for their backend's number, three rounds: each keeps its own, no two the same", (u) => ask(u, 3, async (cs) => {
    const seen: number[][] = cs.map(() => []);
    for (let r = 0; r < 3; r++) for (let i = 0; i < cs.length; i++) seen[i]!.push(await pid(cs[i]!));
    return seen.every((s) => new Set(s).size === 1) && new Set(seen.map((s) => s[0])).size === cs.length;
  })],
];

/** What matters: a caller leaves something, and another begins before the first one's reset. Does it meet it? */
async function truth(u: string): Promise<string> {
  let met = 0, n = 0;
  for (let i = 0; i < 10; i++) {
    const cs: Db[] = [];
    const r = await Promise.race([
      attempt(async () => {
        const a = await open(u);
        cs.push(a);
        const b = await open(u);
        cs.push(b);
        await raw(a, "a1", "select set_config('work_mem', '123MB', false) as x", { how: "jrows" });
        const seen = (await b.tx((t) => t.q("select current_setting('work_mem') as w")))[0].w as string;
        await a.exec("rollback").catch(() => {});
        await a.exec("discard all").catch(() => {});
        return seen;
      }),
      sleep(4000).then(() => ({ ok: false as const, error: "no answer" })),
    ]);
    for (const c of cs) void c.close().catch(() => {});
    if (!r.ok) return `could not be tried: ${r.error.slice(0, 80)}`;
    n++;
    if (r.value === "123MB") met++;
  }
  return met ? `the next caller met it, ${met} of ${n} times` : `no caller met it (0 of ${n})`;
}

const ONLY = process.env.ONLY; // a part of a configuration's name, for a short run
const CONFIGS: [string, Which | null, Record<string, string | number>, Verdict][] = [
  ["no pooler", null, {}, "session"],
  ["PgBouncer, session mode", "bouncer", { pool_mode: "session" }, "session"],
  ["PgBouncer, session mode, a pool of 2 (smaller than the check needs)", "bouncer", { pool_mode: "session", default_pool_size: 2 }, "no answer"],
  ["PgBouncer, transaction mode", "bouncer", { pool_mode: "transaction" }, "not session"],
  ["PgBouncer, transaction mode, server_round_robin = 1, 5 connections kept", "bouncer", { pool_mode: "transaction", server_round_robin: 1, min_pool_size: 5 }, "not session"],
  ["PgBouncer, transaction mode, server_reset_query_always = 1", "bouncer", { pool_mode: "transaction", server_reset_query_always: 1 }, "not session"],
  ["PgBouncer, statement mode", "bouncer", { pool_mode: "statement" }, "not session"],
  ["PgDog, session mode", "pgdog", { pooler_mode: "session", default_pool_size: 20 }, "session"],
  ["PgDog, transaction mode", "pgdog", { pooler_mode: "transaction", default_pool_size: 20 }, "not session"],
  ["PgDog, transaction mode, 5 connections kept", "pgdog", { pooler_mode: "transaction", default_pool_size: 20, min_pool_size: 5 }, "not session"],
  ["PgDog, transaction mode, its own relay of notifications on (pub_sub_channel_size)", "pgdog", { pooler_mode: "transaction", default_pool_size: 20, pub_sub_channel_size: 4096 }, "not session"],
];

section(`Each check ${TIMES} times quiet and ${TIMES} times with 8 other clients at work on the same pool as the same role`);
row("in front of the server", "what a call would meet there", ...CHECKS.map(([n]) => n), "the pooler names its mode at sign-in (pgbouncer.pool_mode)");
for (const [name, which, settings, want] of CONFIGS) {
  if (ONLY && !name.includes(ONLY)) continue;
  if (which) await configure(which, settings);
  const u = which ? through(which) : appsUrl();
  const probe = await attempt(async () => {
    const c = await open(u);
    const said = c.raw.parameters?.["pgbouncer.pool_mode"] ?? "not said";
    await c.close();
    return said as string;
  });
  if (!probe.ok) {
    row(name, `CANNOT CONNECT: ${probe.error}`, which ? logOf(which).slice(-400) : "");
    throw new Error("a configuration did not come up");
  }
  if (which === "bouncer" && probe.value !== settings.pool_mode) throw new Error(`PgBouncer runs in ${probe.value} mode, not in ${settings.pool_mode}`);
  const small = want === "no answer";
  const t = small ? "not tried: the pool is too small" : await truth(u);
  const cells: string[] = [];
  for (const [, check] of CHECKS) {
    const bits: string[] = [];
    for (const busy of [false, true]) {
      // The busy half needs a pool wide enough to hold the neighbours and the check at once.
      if (busy && small) continue;
      let stop = false;
      const others = busy ? await Promise.all(Array.from({ length: 8 }, () => open(u))) : [];
      const noise = Promise.all(others.map(async (c) => { while (!stop) await attempt(() => c.q("select pg_sleep(0.002)")); }));
      const said: Record<string, number> = {};
      const took: number[] = [];
      for (let i = 0; i < (small ? 2 : TIMES); i++) {
        const r = await check(u);
        said[r.v] = (said[r.v] ?? 0) + 1;
        took.push(r.ms);
      }
      stop = true;
      await noise;
      for (const c of others) await c.close();
      const right = said[want] ?? 0;
      const all = took.length;
      bits.push(`${busy ? "busy" : "quiet"}: ${right === all ? `right ${all} of ${all}` : `WRONG ${all - right} of ${all} (${Object.entries(said).map(([k, n]) => `${k} ${n}`).join(", ")})`}, ${ms(median(took))} ms`);
    }
    cells.push(bits.join("; "));
  }
  row(name, t, ...cells, probe.value);
}
done();
