// Throwaway measuring code: the product's real server started on a fresh database, four workspaces with an app each, and
// everyone else's traffic beside the load: a person writing and reading over HTTP, the outbox jobs their messages make,
// another app's Durable executions in the same workspace and in another one, routines' jobs, and plain queries.
import { app, type Db, fresh, header, numbers, open, pgMemory, proc, setup, sleep, url } from "./lib";

const PRODUCT = process.env.PRODUCT_DIR;
const PORT = Number(process.env.SERVER_PORT ?? 3927);
const ORIGIN = `http://127.0.0.1:${PORT}`;
/** After its start a server takes long jobs at a tenth of its slots a second for a minute (ADR 0163): waited out. */
const RAMP_MS = process.env.SMALL === "1" ? 15_000 : 62_000;

export type World = {
  db: Db;
  pid: number;
  orgs: Record<"burst" | "person" | "other" | "routines", string>;
  post: (path: string, body?: unknown, headers?: Record<string, string>) => Promise<any>;
  start: (app: string, org: string, n: number, steps: number, stepMs: number) => Promise<any>;
  log: () => string[];
  ready: () => Promise<void>;
  /** The server alone ends; its database stays. */
  kill: () => Promise<void>;
  stop: () => Promise<void>;
};

/** The database made anew, the apps, and the server on it. */
export async function world(env: Record<string, string>): Promise<World> {
  if (!PRODUCT) throw new Error("PRODUCT_DIR is not set");
  await fresh();
  const db = await open(url());
  const lines: string[] = [];
  const files = `${process.env.TMPDIR ?? "/tmp"}/appload-files-${process.pid}`;
  const p = Bun.spawn(["bun", `${import.meta.dir}/server.ts`], {
    cwd: `${PRODUCT}/apps/server`,
    // Nothing leaves this machine: the reports are off, and a proxy that is not there stands in front of the rest.
    env: { PATH: process.env.PATH!, HOME: files, TMPDIR: files, KIND: "super", PG_PORT: process.env.PG_PORT!, PRODUCT_DIR: PRODUCT, DATABASE_URL: url(), AGENTES_SECRET: "a-made-up-server-key-of-a-test-that-is-long-enough", PUBLIC_URL: ORIGIN, PORT: String(PORT), FILES_DIR: `${files}/files`, TELEMETRY: "off", PROBLEM_REPORT_URL: "off", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  process.on("exit", () => p.kill()); // also when the probe breaks
  const started = performance.now();
  const read = async (s: ReadableStream<Uint8Array>) => {
    let rest = "";
    const d = new TextDecoder();
    for await (const chunk of s) {
      const parts = (rest + d.decode(chunk, { stream: true })).split("\n");
      rest = parts.pop()!;
      lines.push(...parts);
    }
  };
  void read(p.stdout), void read(p.stderr);
  for (;;) {
    if (await fetch(`${ORIGIN}/api/health`).then((r) => r.ok, () => false)) break;
    if (p.exitCode !== null || performance.now() - started > 180_000) throw new Error(`the server did not start (${p.exitCode}):\n${lines.slice(-25).join("\n")}`);
    await sleep(200);
  }
  await setup(db);
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const raw = body instanceof Uint8Array;
    const r = await fetch(`${ORIGIN}${path}`, { method, headers: { Origin: ORIGIN, Cookie: cookie, ...(body === undefined || raw ? {} : { "Content-Type": "application/json" }), ...headers }, body: body === undefined ? undefined : raw ? (body as any) : JSON.stringify(body) });
    const set = r.headers.getSetCookie().map((c) => c.split(";")[0]!);
    if (set.length) cookie = set.join("; ");
    const text = await r.text();
    if (!r.ok) throw Object.assign(new Error(`${r.status} ${text.slice(0, 200)}`), { status: r.status });
    return text ? JSON.parse(text) : null;
  };
  await call("POST", "/api/auth/sign-up/email", { name: "Ana Example", email: "ana@example.com", password: "made-up-password-1" });
  const orgs = {} as World["orgs"];
  let channel = "";
  for (const name of ["burst", "person", "other", "routines"] as const) {
    const r = await call("POST", "/api/app/organizations", { name: `Example ${name}` });
    orgs[name] = r.organization?.id ?? r.id ?? r.organizationId;
    if (name === "person") channel = r.generalChannelId;
    if (!orgs[name]) throw new Error(`no workspace: ${JSON.stringify(r).slice(0, 200)}`);
    // Its first screens done: until then the server gives the same person this workspace again instead of a new one.
    await db.q("update organizations set onboarded_at = now() where id = $1", [orgs[name]]);
  }
  if (new Set(Object.values(orgs)).size !== 4) throw new Error(`not four workspaces: ${JSON.stringify(orgs)}`);
  await call("POST", "/api/research/setup");
  for (const a of ["burst", "near", "other"]) await app(db, a, ["create table msgs (id text primary key, chat text not null, body text not null, at timestamptz not null default now())", "create index on msgs (chat, at)"]);
  const w: World = {
    db,
    pid: p.pid,
    orgs,
    post: (path, body, headers) => call("POST", path, body, headers),
    start: (name, org, n, steps, stepMs) => call("POST", "/api/research/start", { app: name, org, steps, stepMs, list: Array.from({ length: n }, () => ({ key: crypto.randomUUID(), input: { from: "5550100", chat: "chat-17", kind: "text", at: Date.now(), body: "a made-up message of a history, about as long as people write them. ".repeat(4) } })) }),
    log: () => lines,
    ready: async () => void (await sleep(Math.max(0, RAMP_MS - (performance.now() - started)))),
    kill: async () => {
      p.kill();
      await p.exited;
    },
    stop: async () => {
      p.kill();
      await p.exited;
      await db.close();
      Bun.spawnSync(["rm", "-rf", files]);
    },
  };
  Object.assign(w, { channel, get: (path: string) => call("GET", path) });
  return w;
}

/** Everyone else, once a phase begins until it ends: what each of them waited. */
export async function neighbours(w: World) {
  const x = w as World & { channel: string; get: (p: string) => Promise<any> };
  const o = `/api/app/organizations/${w.orgs.person}/channels/${x.channel}/messages`;
  const own = await open(url());
  let stop = false;
  let since = new Date();
  let t: Record<string, number[]> = {};
  let busy: Record<string, number> = {};
  const every = async (name: string, ms: number, work: () => Promise<unknown>) => {
    await sleep(Math.random() * ms);
    while (!stop) {
      const from = performance.now();
      try {
        await work();
        (t[name] ??= []).push(performance.now() - from);
      } catch (e: any) {
        const key = `${name}: ${e.status ?? String(e.message).slice(0, 60)}`;
        busy[key] = (busy[key] ?? 0) + 1;
      }
      await sleep(Math.max(0, ms - (performance.now() - from)));
    }
  };
  let i = 0;
  const loops = [
    every("post", 500, () => w.post(o, { body: `a made-up line ${++i} to the channel` })),
    every("read", 500, () => x.get(o)),
    every("query", 100, () => own.q("select id, body from messages where channel_id = $1 order by created_at desc limit 50", [x.channel])),
    every("startNear", 1000, () => w.start("near", w.orgs.burst, 1, 1, 50)),
    every("startOther", 1000, () => w.start("other", w.orgs.other, 1, 1, 50)),
    every("routine", 1000, () => own.q("insert into outbox (id, org_id, kind, payload) values (gen_random_uuid(), $1, 'routine.run', jsonb_build_object('routineRunId', gen_random_uuid()))", [w.orgs.routines])),
  ];
  /** Read from the tables: how long each thing took from when it was due to when it had ended; what has not ended counts as waiting until now. */
  const ended = async (sql: string, params: unknown[]) => (await own.q(sql, params)).map((r) => Number(r.ms));
  return {
    /** What everyone saw since the last look, and begins a new look. */
    async look() {
      const at = since;
      const until = new Date();
      since = until;
      const times = t;
      const errors = busy;
      t = {};
      busy = {};
      const jobs = await ended(
        `select 1000 * extract(epoch from coalesce(completed_at, now()) - next_attempt_at)::float8 as ms from outbox
         where org_id = $1 and created_at >= $2 and created_at < $3 and kind not in ('routine.run', 'app.execution', 'app.webhook') and attempts <= 1 and next_attempt_at <= created_at + interval '20 ms' and next_attempt_at <= now()`,
        [w.orgs.person, at, until],
      );
      const routines = await ended("select 1000 * extract(epoch from coalesce(completed_at, now()) - next_attempt_at)::float8 as ms from outbox where kind = 'routine.run' and created_at >= $1 and created_at < $2", [at, until]);
      const execs = (name: string) => ended("select 1000 * extract(epoch from coalesce(ended_at, now()) - created_at)::float8 as ms from app_executions where app_id = $1 and created_at >= $2 and created_at < $3", [name, at, until]);
      const n = (k: string) => numbers(times[k] ?? []);
      return { post: n("post"), read: n("read"), query: n("query"), jobs: numbers(jobs), routines: numbers(routines), nearApp: numbers(await execs("near")), otherApp: numbers(await execs("other")), errors };
    },
    async end() {
      stop = true;
      await Promise.all(loops);
      await own.close();
    },
  };
}
export type Look = Awaited<ReturnType<Awaited<ReturnType<typeof neighbours>>["look"]>>;

/** What the database and the server hold and have used, read every second: the most of each. */
export function watch(w: World, tables: string[]) {
  let stop = false;
  const seen = { rss: 0, pgAnon: 0, connections: 0, dead: 0, byName: {} as Record<string, number> };
  const loop = (async () => {
    while (!stop) {
      seen.rss = Math.max(seen.rss, proc(w.pid).rss);
      seen.pgAnon = Math.max(seen.pgAnon, pgMemory().anon);
      const c = await w.db.q("select case when usename = 'agentes_apps' then 'the apps'' pool' when application_name like 'agentes%' then 'the server''s' else 'this probe''s' end as who, count(*)::int as n, count(*) filter (where state <> 'idle')::int as active from pg_stat_activity where backend_type = 'client backend' group by 1");
      seen.connections = Math.max(seen.connections, c.reduce((a, r) => a + r.n, 0));
      for (const r of c) seen.byName[r.who] = Math.max(seen.byName[r.who] ?? 0, r.active);
      const [d] = await w.db.q("select coalesce(sum(n_dead_tup), 0)::float8 as n from pg_stat_user_tables where relname = any($1::text[])", [`{${tables.join(",")}}`]);
      seen.dead = Math.max(seen.dead, d.n);
      await sleep(1000);
    }
  })();
  return { seen, end: async () => ((stop = true), await loop, seen) };
}
export const walOf = async (db: Db) => Number((await db.q("select pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')::float8 as b"))[0].b);
export const sizes = async (db: Db, tables: string[]) => Object.fromEntries((await db.q("select relname, pg_total_relation_size(oid)::float8 as b from pg_class where relname = any($1::text[]) and relkind = 'r'", [`{${tables.join(",")}}`])).map((r) => [r.relname, r.b])) as Record<string, number>;
/** The lines in which the server said it grew its job slots, or that a lane kept waiting. */
export const lanes = (w: World) => w.log().filter((l) => /job slots resized|for a slot for|braked/.test(l)).map((l) => l.replace(/^.*?"(?:msg|message)":/, "").slice(0, 260));
export { header };
