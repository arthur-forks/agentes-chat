// Throwaway probe: the product's own server on a database whose schema `public` is closed to everyone. Its real
// migrations run on it from nothing; a server that ran open and is then closed; and a restore without owners or grants
// followed by a start. Each time the server is used through its own API: sign-up, a workspace, messages, the search with
// its folded accents and typos, a wiki page, an agent, the live socket, a file.
// Usage: PRODUCT_DIR=<a checkout of the product, installed> ./run.sh d6-product <super|managed>
import { app, appCall, appsUrl, attempt, BOOT_ROLE, container, type Db, done, errorsText, FNS, fresh, header, host, KIND, open, part, PASSWORD, rebuild, row, section, SERVER_ROLE, setup, sleep, stat, TEXT_PINS, timed, url } from "./lib";

const PRODUCT = process.env.PRODUCT_DIR;
if (!PRODUCT) throw new Error("PRODUCT_DIR is not set");
const PORT = 3917;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const files = `${process.env.TMPDIR ?? "/tmp"}/appdb2-files-${process.pid}`;
await fresh();
let db = await open();
await header(db, "The product's server on the closed public");
row("the product's commit", host(`git -C ${PRODUCT} rev-parse HEAD`).out.trim());

const publicOpen = async (d: Db) => (await d.q("select has_schema_privilege('public', 'public', 'usage') as u"))[0].u as boolean;
/** On a managed database pgvector is made by whoever runs it: it is not an extension an ordinary user may make. */
const extension = async (name = "agentes") => {
  if (KIND !== "managed") return;
  const b = await open(url(BOOT_ROLE, name));
  await b.exec("create extension if not exists vector");
  await b.close();
};
type Server = { log: () => string[]; stop: () => Promise<void>; upMs: number };
async function start(database = "agentes"): Promise<Server> {
  const lines: string[] = [];
  const p = Bun.spawn(["bun", `${PRODUCT}/apps/server/src/main.ts`], {
    cwd: `${PRODUCT}/apps/server`,
    // Nothing leaves this machine: the reports are off, and a proxy that is not there stands in front of the rest.
    env: { PATH: process.env.PATH!, HOME: files, TMPDIR: files, DATABASE_URL: url(SERVER_ROLE, database), AGENTES_SECRET: "a-made-up-server-key-of-a-test-that-is-long-enough", PUBLIC_URL: ORIGIN, PORT: String(PORT), FILES_DIR: `${files}/files`, TELEMETRY: "off", PROBLEM_REPORT_URL: "off", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" },
    stdout: "pipe",
    stderr: "pipe",
  });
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
  const t = performance.now();
  for (;;) {
    const ok = await fetch(`${ORIGIN}/api/health`).then((r) => r.ok, () => false);
    if (ok) break;
    if (p.exitCode !== null || performance.now() - t > 180_000) throw new Error(`the server did not start (${p.exitCode}):\n${lines.slice(-25).join("\n")}`);
    await sleep(200);
  }
  return { log: () => lines, upMs: performance.now() - t, stop: async () => { p.kill(); await p.exited; } };
}
/** Log lines that name a trouble with rights or a failed statement. */
const troubles = (s: Server) => {
  const said: Record<string, number> = {};
  for (const l of s.log()) if (/permission denied|"level":"error"|\bERROR\b|does not exist|no schema has been selected/.test(l)) {
    const m = l.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\d{4}-\d\d-\d\dT[\d:.]+Z|\d+/g, "N").slice(0, 160);
    said[m] = (said[m] ?? 0) + 1;
  }
  return errorsText(said);
};

const jar: { cookie: string; org: string; channel: string } = { cookie: "", org: "", channel: "" };
async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(`${ORIGIN}${path}`, { method, headers: { Origin: ORIGIN, Cookie: jar.cookie, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 140)}`);
  const set = r.headers.getSetCookie().map((c) => c.split(";")[0]!);
  if (set.length) jar.cookie = set.join("; ");
  return text ? JSON.parse(text) : null;
}
/** The server used; `first`: nobody has an account yet. Each step's outcome. */
async function use(first: boolean): Promise<string> {
  const said: string[] = [];
  const step = async (name: string, work: () => Promise<unknown>) => {
    const r = await attempt(work);
    said.push(`${name}: ${r.ok ? "ran" : `FAILED ${r.error}`}`);
  };
  const o = () => `/api/app/organizations/${jar.org}`;
  if (first) {
    await step("sign-up", () => api("POST", "/api/auth/sign-up/email", { name: "Ana Example", email: "ana@example.com", password: "made-up-password-1" }));
    await step("a workspace", async () => {
      const r = await api("POST", "/api/app/organizations", { name: "Example" });
      jar.org = r.organization?.id ?? r.id ?? r.organizationId;
      jar.channel = r.generalChannelId;
      if (!jar.org || !jar.channel) throw new Error(`answered ${JSON.stringify(r).slice(0, 120)}`);
    });
  } else {
    await step("the same person signs in", () => api("POST", "/api/auth/sign-in/email", { email: "ana@example.com", password: "made-up-password-1" }));
    await step("the workspace is there", async () => {
      const me = await api("GET", "/api/app/me");
      if (!JSON.stringify(me).includes(jar.org)) throw new Error("it is not");
    });
  }
  const word = `anúncio${Date.now()}`;
  let heard = false;
  await step("the live socket hears a message", async () => {
    const ws = new WebSocket(`${ORIGIN.replace("http", "ws")}/api/ws?orgId=${jar.org}`, { headers: { Cookie: jar.cookie, Origin: ORIGIN } } as any);
    ws.onmessage = (m) => { if (String(m.data).includes("message.")) heard = true; };
    await new Promise<void>((r, j) => { ws.onopen = () => r(); ws.onerror = () => j(new Error("refused")); });
    ws.send(JSON.stringify({ type: "subscribe", channelId: jar.channel }));
    await sleep(500);
    await api("POST", `${o()}/channels/${jar.channel}/messages`, { body: `O ${word} do produto está pronto` });
    for (let i = 0; i < 30 && !heard; i++) await sleep(100);
    ws.close();
    if (!heard) throw new Error("nothing heard in 3 s");
  });
  await step("messages read", async () => {
    const r = await api("GET", `${o()}/channels/${jar.channel}/messages`);
    if (!JSON.stringify(r).includes(word)) throw new Error("the message is not there");
  });
  await step("search without the accent", async () => {
    for (let i = 0; i < 40; i++) {
      if (JSON.stringify(await api("GET", `${o()}/search?q=${encodeURIComponent(word.replace("ú", "u"))}`)).includes(word)) return;
      await sleep(250);
    }
    throw new Error("found nothing in 10 s");
  });
  await step("a wiki page", () => api("POST", `${o()}/wiki/pages`, { title: `Page ${word}`, body: "# A page\n\nWith words." }));
  await step("wiki search", () => api("GET", `${o()}/wiki/search?q=words`));
  await step("agents, people, notifications", async () => {
    for (const p of ["agents", "people", "notifications"]) await api("GET", `${o()}/${p}`);
  });
  return said.join("; ");
}
/** Statements a server's database runs by itself or an operator runs, on the product's tables. */
async function upkeep(database = "agentes"): Promise<string> {
  const c = await open(url(SERVER_ROLE, database));
  const out: string[] = [];
  for (const sql of ["analyze search_documents", "vacuum search_documents", "reindex table search_documents", "select word_similarity('anuncio', 'anúncio')", "select search_fold('anúncio')", "select count(*) from messages"]) {
    const r = await attempt(() => c.exec(sql));
    out.push(`${sql.slice(0, 40)}: ${r.ok ? "ran" : `REFUSED ${r.error}`}`);
  }
  await c.close();
  return out.join("; ");
}
const report = async (name: string, s: Server, said: string, d: Db, database = "agentes") => {
  await sleep(1500);
  row(name, `up in ${stat([s.upMs])}`, `everyone holds USAGE on public: ${await publicOpen(d)}`, said);
  row("", "upkeep", await upkeep(database));
  row("", "troubles in the server's log", troubles(s));
};

if (part(1)) {
  section("1. The first start of all, on a database closed before any migration");
  await extension();
  await db.exec("revoke usage on schema public from public");
  const s = await start();
  await report("closed, then migrated and used", s, await use(true), db);
  row("migrations applied", (await db.q("select count(*)::int as n from drizzle.__drizzle_migrations"))[0].n, "extensions", (await db.q("select string_agg(extname || ' in ' || n.nspname || ' of ' || pg_get_userbyid(extowner), ', ' order by extname) as e from pg_extension e join pg_namespace n on n.oid = e.extnamespace"))[0].e);
  await s.stop();
}
if (part(2)) {
  section("2. A server that ran open, closed, and started again with apps beside it");
  await db.close();
  await fresh();
  await extension();
  db = await open();
  let s = await start();
  await report("open, as today", s, await use(true), db);
  // Closed while it runs, as the first start of a version with apps closes it under the version before.
  await setup(db);
  row("closed while that server runs", `everyone holds USAGE on public: ${await publicOpen(db)}`, await use(false), "troubles in its log", troubles(s));
  await s.stop();
  for (const a of ["a1", "a2", "a3"]) await app(db, a, ["create table t (id int primary key, v text)", `insert into t values (1, '${a} row')`]);
  s = await start();
  await report("closed, started again", s, await use(false), db);
  const again = async (u: string) => {
    const c = await open(u);
    const r = await attempt(() => appCall(c, "a1", "select v from t"));
    await c.close();
    return r.ok ? "ran" : `REFUSED: ${r.error}`;
  };
  row("an app's call beside it", await again(appsUrl()));
  await s.stop();

  section("3. A restore without owners or grants, then a start");
  const dump = host(`docker exec -e PGPASSWORD=${PASSWORD} ${container} sh -c 'pg_dump -h 127.0.0.1 -U ${BOOT_ROLE} -d agentes -Fc -f /tmp/product.dump' 2>&1`);
  if (dump.code !== 0) throw new Error(dump.out);
  const b = await open(url(BOOT_ROLE, "postgres"));
  await b.exec(`create database restored owner ${SERVER_ROLE}`);
  await extension("restored");
  const back = host(`docker exec -e PGPASSWORD=${PASSWORD} ${container} sh -c 'pg_restore -h 127.0.0.1 -U ${SERVER_ROLE} -d restored --no-owner --no-acl /tmp/product.dump' 2>&1`);
  const errors = back.out.split("\n").filter((l) => /ERROR:/.test(l));
  row("the restore, as the server's user", `${errors.length} errors`, ...errors.slice(0, 4).map((e) => e.slice(0, 160)));
  const d = await open(url(SERVER_ROLE, "restored"));
  row("after it", `everyone holds USAGE on public: ${await publicOpen(d)}`, `functions of apps owned by the server's user: ${(await d.q("select count(*)::int as n from pg_proc where pronamespace = 'apprt'::regnamespace and pg_get_userbyid(proowner) = current_user"))[0].n}`, `the login role may call them: ${(await d.q("select bool_and(has_function_privilege('agentes_apps', oid, 'execute') and has_schema_privilege('agentes_apps', 'apprt', 'usage')) as c from pg_proc where pronamespace = 'apprt'::regnamespace"))[0].c}`);
  row("an app's call before the start's work", await again(appsUrl("restored")));
  const names = (await d.q("select id from public.apps order by id")).map((r) => r.id as string);
  let r: any;
  const took = await timed(async () => (r = await rebuild(d, names, { kinds: FNS, lock: true, morePins: TEXT_PINS } as any)));
  row("the start's work: public closed, the role, every app made again", stat([took]), r.failed.length ? r.failed.join("; ") : "none failed", `everyone holds USAGE on public: ${await publicOpen(d)}`);
  s = await start("restored");
  await report("the server started on it", s, await use(false), d, "restored");
  row("an app's call beside it", await again(appsUrl("restored")));
  await s.stop();
  await d.close();
  await b.close();
}
host(`rm -rf ${files}`);
done();
