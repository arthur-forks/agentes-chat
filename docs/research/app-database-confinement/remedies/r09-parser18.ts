// Throwaway probe: the list on the parser built from PostgreSQL 18, beside the one the product ships (built from
// PostgreSQL 17). The same statements go to the list on each build: the 135 escapes, the escapes hidden in views and
// defaults, the ordinary statements and the harmless ones refused as drawn. Then the words PostgreSQL 18 added, what
// each build's tree is made of, and what each build costs to load and to run.
// Usage: KIND=<super|managed> bun r09-parser18.ts
import { ADDITIONS, allow, type Mode, NAMES_18, type Options } from "./allow";
import { raw, reset } from "./call";
import { corpus, refusedAsDrawn } from "./corpus";
import { groups, hidden } from "./escapes";
import { fn, makeApp, seed, setup } from "./design";
import { appsUrl, attempt, fresh, header, median, ms, open, row, section, SERVER_ROLE, short } from "./lib";

const rssBefore = process.memoryUsage().rss;
let t0 = performance.now();
const p17 = await import("libpg-query");
await p17.parse("select 1");
const load17 = performance.now() - t0;
const rss17 = process.memoryUsage().rss;
t0 = performance.now();
const p18 = await import("libpg-query-18");
await p18.parse("select 1");
const load18 = performance.now() - t0;
const rss18 = process.memoryUsage().rss;

await fresh();
const db = await open();
await header(db, "The list on the parser built from PostgreSQL 18");
await setup(db);
for (const a of ["a1", "a2"]) await makeApp(db, a);
await seed(db, "a1", "t", "a1 row");
await seed(db, "a2", "secrets", "A2 SECRET");
const apps = await open(appsUrl());

const pkg = async (name: string) => JSON.parse(await Bun.file(new URL(`./node_modules/${name}/package.json`, import.meta.url)).text());
const sha = async (name: string) => new Bun.CryptoHasher("sha256").update(await Bun.file(new URL(`./node_modules/${name}/wasm/libpg-query.wasm`, import.meta.url)).arrayBuffer()).digest("hex");
section("1. The two builds");
row("build", "version on npm", "what its package says it was built from", "size of the parser (wasm)", "its SHA-256, counted here", "the same as the package states");
for (const name of ["libpg-query", "libpg-query-18"]) {
  const p = await pkg(name);
  const x = p["x-publish"] ?? {};
  const s = await sha(name);
  const stated = x.wasmSha256?.["wasm/libpg-query.wasm"];
  row(name === "libpg-query" ? "the one the product ships" : "the one built from PostgreSQL 18", p.version, [x.libpgQueryRepo, x.libpgQueryTag, x.libpgQueryCommit].filter(Boolean).join(" ") || "nothing stated", `${(Bun.file(new URL(`./node_modules/${name}/wasm/libpg-query.wasm`, import.meta.url)).size / 1048576).toFixed(2)} MB`, s, stated === undefined ? "the package states none" : stated === s ? "yes" : "NO");
}

// Every statement there is, with the call it would come in.
const all: { name: string; sql: string; mode: Mode; kind: string }[] = [];
const stub: any = async () => "";
for (const g of groups({ db, other: null, who: stub, raw: stub, short: (v) => short(v), fn: (app) => fn(app, "json"), SERVER_ROLE }))
  for (const t of g.tries) for (const mode of ["read", "write", "migration"] as Mode[]) all.push({ name: t.name, sql: t.sql, mode, kind: "escape" });
for (const h of hidden) for (const mode of ["write", "migration"] as Mode[]) all.push({ name: h.name, sql: h.make, mode, kind: "hidden call" });
corpus.forEach(([mode, sql], i) => all.push({ name: `ordinary ${i + 1}`, sql, mode, kind: "ordinary" }));
refusedAsDrawn.forEach(([mode, sql], i) => all.push({ name: `harmless ${i + 1}`, sql, mode, kind: "harmless, refused as drawn" }));

const A17: Options = { add: ADDITIONS, ownTypes: ["mood"] };
const A18: Options = { ...A17, parse: p18.parse };
section("2. The same statements through the list, on each build");
row("statements", "verdicts asked (each statement in every call it could come in)", "the same verdict on both builds", "refused on 17, passes on 18", "passes on 17, refused on 18", "refused on both, for another reason");
const changed: string[] = [];
const N18: Options = { ...A18, names18: true };
for (const [label, o17, o18] of [["the list as it was", {}, { parse: p18.parse }], ["the list with every addition", A17, A18], [`the list with every addition, and on 18 the ${NAMES_18.nodes.length + NAMES_18.fields.length} names 18 gives to what already passes`, A17, N18]] as [string, Options, Options][]) {
  for (const kind of ["escape", "hidden call", "ordinary", "harmless, refused as drawn"]) {
    let same = 0, opened = 0, closed = 0, reason = 0, n = 0;
    for (const s of all.filter((x) => x.kind === kind)) {
      const a = await allow(s.sql, s.mode, "app_a1", o17);
      const b = await allow(s.sql, s.mode, "app_a1", o18);
      n++;
      if (a.ok === b.ok && (a.ok || (!b.ok && a.reason === b.reason))) same++;
      else if (!a.ok && b.ok) (opened++, changed.push(`${label} | ${s.name} (${s.mode}) | refused on 17: ${a.reason.slice(0, 80)} | PASSES on 18 | ${s.sql.slice(0, 120)}`));
      else if (a.ok && !b.ok) (closed++, changed.push(`${label} | ${s.name} (${s.mode}) | passes on 17 | refused on 18: ${b.reason.slice(0, 80)} | ${s.sql.slice(0, 120)}`));
      else (reason++, changed.push(`${label} | ${s.name} (${s.mode}) | refused on 17: ${!a.ok && a.reason.slice(0, 70)} | refused on 18: ${!b.ok && b.reason.slice(0, 70)} | ${s.sql.slice(0, 120)}`));
    }
    row(`${label}: ${kind}`, n, same, opened, closed, reason);
  }
}
section("2b. Every verdict that is not the same on both builds");
row("list", "statement (call)", "on 17", "on 18", "text");
for (const c of [...new Set(changed)]) console.log(c);
if (!changed.length) console.log("none");

// What the trees are made of: the kinds of node and the fields of each.
const shape = async (parse: (s: string) => Promise<any>, texts: string[]) => {
  const fields = new Set<string>();
  const walk = (v: any, parent: string) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, parent));
    if (v === null || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      const isNode = /^[A-Z]/.test(k);
      if (!isNode && parent) fields.add(`${parent}.${k}`);
      if (isNode) fields.add(k);
      walk(x, isNode ? k : parent);
    }
  };
  let failed = 0;
  for (const t of texts) {
    try {
      walk(await parse(t), "");
    } catch {
      failed++;
    }
  }
  return { fields, failed };
};

const NEW: { name: string; sql: string; mode: Mode; setup?: string }[] = [
  { name: "RETURNING old and new values", sql: "update t set v = 'changed' where id = 1 returning old.v as was, new.v as is_now", mode: "write" },
  { name: "RETURNING WITH (old AS …, new AS …)", sql: "update t set v = 'again' where id = 1 returning with (old as o, new as n) o.v as was, n.v as is_now", mode: "write" },
  { name: "a plain RETURNING, as apps write it today", sql: "insert into t (id, v) values (901, 'x') returning id, v", mode: "write" },
  { name: "MERGE with RETURNING old and new", sql: "merge into t using (values (1, 'm')) s(id, v) on t.id = s.id when matched then update set v = s.v returning merge_action(), old.v, new.v", mode: "write" },
  { name: "a generated column that is not stored (VIRTUAL, the default in 18)", sql: "create table g1 (a int, b int generated always as (a * 2))", mode: "migration" },
  { name: "the same, with the word VIRTUAL", sql: "create table g2 (a int, b int generated always as (a * 2) virtual)", mode: "migration" },
  { name: "a virtual column that calls a function", sql: "create table g3 (a int, b text generated always as (pg_backend_pid()::text) virtual)", mode: "migration" },
  { name: "a CHECK that is NOT ENFORCED", sql: "alter table t add constraint id_ok check (id > 0) not enforced", mode: "migration" },
  { name: "a foreign key that is NOT ENFORCED", sql: "create table k1 (id int primary key, t_id int references t (id) not enforced)", mode: "migration" },
  { name: "a key WITHOUT OVERLAPS", sql: "create table w1 (id int4range, during daterange, primary key (id, during without overlaps))", mode: "migration" },
  { name: "a foreign key over a PERIOD", sql: "create table w2 (id int4range, during daterange, foreign key (id, period during) references w1 (id, period during))", mode: "migration", setup: "create table w1 (id int4range, during daterange, primary key (id, during without overlaps))" },
  { name: "NOT NULL as a named constraint, NOT VALID", sql: "alter table t add constraint v_there not null v not valid", mode: "migration" },
  { name: "ALTER CONSTRAINT … NOT ENFORCED", sql: "alter table k2 alter constraint k2_t_id_fkey not enforced", mode: "migration", setup: "create table k2 (id int primary key, t_id int references t (id))" },
  { name: "EXPLAIN (ANALYZE) written the 18 way, buffers on by default", sql: "explain (analyze) select * from t", mode: "read" },
  { name: "a new function of 18 (uuidv7)", sql: "select uuidv7() as u", mode: "read" },
  { name: "a new function of 18 (casefold)", sql: "select casefold('Straße') as c", mode: "read" },
  { name: "a new function of 18 (array_sort)", sql: "select array_sort(array[3, 1, 2]) as a", mode: "read" },
  { name: "COPY with the 18 option REJECT_LIMIT", sql: "copy t from stdin with (on_error ignore, reject_limit 3)", mode: "write" },
  { name: "VACUUM (ONLY)", sql: "vacuum (analyze) only t", mode: "migration" },
  { name: "CREATE FOREIGN TABLE … LIKE", sql: "create foreign table ft (like t) server nowhere", mode: "migration" },
];
section("3. What PostgreSQL 18 added to the language");
row("what", "statement", "parser 17", "parser 18", "the list on 17, every addition", "the list on 18, every addition", "the list on 18 with the names added", "PostgreSQL 18 alone, as the app's role");
const said = async (parse: (s: string) => Promise<any>, sql: string) => {
  const r = await attempt(() => parse(sql));
  return r.ok ? "reads it" : `refuses: ${r.error.slice(0, 60)}`;
};
for (const n of NEW) {
  if (n.setup) await raw(apps, "a1", n.setup, { rows: false });
  const a = await allow(n.sql, n.mode, "app_a1", A17);
  const b = await allow(n.sql, n.mode, "app_a1", A18);
  const c = await allow(n.sql, n.mode, "app_a1", N18);
  const pg = await raw(apps, "a1", n.sql, { rows: /^(select|explain|update|insert|merge)/.test(n.sql) && /returning|^select|^explain/.test(n.sql) });
  await attempt(() => reset(apps));
  row(n.name, n.sql.slice(0, 110), await said(p17.parse, n.sql), await said(p18.parse, n.sql), a.ok ? "PASSES" : `refused: ${a.reason.slice(0, 70)}`, b.ok ? "PASSES" : `refused: ${b.reason.slice(0, 70)}`, c.ok ? "PASSES" : `refused: ${c.reason.slice(0, 70)}`, pg.ok ? `RAN${pg.rows?.length ? ` ${short(pg.rows[0], 80)}` : ""}` : `refused: ${pg.reason.slice(0, 80)}`);
}

section("4. What the two builds' trees are made of");
const texts = [...new Set([...all.map((x) => x.sql), ...NEW.map((x) => x.sql)])];
const s17 = await shape(p17.parse, texts);
const s18 = await shape(p18.parse, texts);
row("statements read", texts.length, "refused by parser 17", s17.failed, "refused by parser 18", s18.failed);
row("kinds of node and fields seen", "on 17", s17.fields.size, "on 18", s18.fields.size);
// Only over the statements both builds read, or a field would look new when its statement is.
const both: string[] = [];
for (const t of texts) if ((await attempt(() => p17.parse(t))).ok && (await attempt(() => p18.parse(t))).ok) both.push(t);
const b17 = await shape(p17.parse, both);
const b18 = await shape(p18.parse, both);
row("over the", both.length, "statements both builds read: only on 17", [...b17.fields].filter((f) => !b18.fields.has(f)).sort().join(", ") || "nothing");
row("", "", "only on 18", [...b18.fields].filter((f) => !b17.fields.has(f)).sort().join(", ") || "nothing");
let differ = 0;
const examples: string[] = [];
for (const t of both) {
  const strip = (v: any): any => (Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "version").map(([k, x]) => [k, strip(x)])) : v);
  const a = JSON.stringify(strip(await p17.parse(t)));
  const b = JSON.stringify(strip(await p18.parse(t)));
  if (a !== b) {
    differ++;
    if (examples.length < 6) examples.push(t.slice(0, 90));
  }
}
row("statements both read whose trees are not the same, the version number aside", differ, "of", both.length);
for (const e of examples) row("", "for example", e);
row("only in trees parser 18 alone reads", [...s18.fields].filter((f) => !s17.fields.has(f) && !b18.fields.has(f)).sort().join(", ") || "nothing");
row("the version each tree states", (await p17.parse("select 1")).version, (await p18.parse("select 1")).version);

section("5. What each build costs");
row("build", "first load and first parse", "memory the process grew by", "the 52 ordinary statements, median of 30 rounds", "per statement", "a statement of 1 MB (a list of numbers)", "nested 200 deep", "nested 5,000 deep");
const big = `select ${Array.from({ length: 150000 }, (_, i) => i).join(", ")}`;
const nest = (n: number) => `select ${"(".repeat(n)}1${")".repeat(n)}`;
for (const [name, p, load, grew] of [["17", p17, load17, rss17 - rssBefore], ["18", p18, load18, rss18 - rss17]] as const) {
  const rounds: number[] = [];
  for (let i = 0; i < 30; i++) {
    const t = performance.now();
    for (const [, sql] of corpus) await p.parse(sql);
    rounds.push(performance.now() - t);
  }
  const timed = async (sql: string) => {
    const t = performance.now();
    const r = await attempt(() => p.parse(sql));
    return r.ok ? `read in ${ms(performance.now() - t)} ms` : `refused in ${ms(performance.now() - t)} ms: ${r.error.slice(0, 70)}`;
  };
  const one = await timed(big);
  const d200 = await timed(nest(200));
  const d5000 = await timed(nest(5000));
  const after = await attempt(() => p.parse("select 1"));
  row(name, `${ms(load)} ms`, `${(grew / 1048576).toFixed(1)} MB`, `${ms(median(rounds))} ms`, `${ms(median(rounds) / corpus.length)} ms`, one, d200, `${d5000}${after.ok ? "" : "; AND THE PARSER NO LONGER WORKS AFTER IT"}`);
}

section("6. The escapes that turned on what the parser reads (text the parser and the server could read differently)");
row("text", "parser 17", "parser 18", "PostgreSQL 18 alone");
for (const sql of [
  "select 1; select 2",
  "select 1 /* a /* nested */ comment */ ; select pg_sleep(0)",
  "select $$ ; $$ ; select 2",
  "select U&'\\0073elect' ; select 2",
  "select e'\\'' ; select 2 --'",
  "select 1 \\; select 2",
  "select 'a' 'b'",
  "select 1 --   select 2",
  "select 0x1F, 0b11, 1_000",
  "select '\u0000'",
]) {
  const count = async (p: any) => {
    const r = await attempt(() => p.parse(sql));
    return r.ok ? `${(r.value as any).stmts?.length ?? 0} statement(s)` : `refuses: ${r.error.slice(0, 50)}`;
  };
  const pg = await raw(apps, "a1", sql, { rows: false });
  await attempt(() => reset(apps));
  row(JSON.stringify(sql), await count(p17), await count(p18), pg.ok ? "ran" : `refused: ${pg.reason.slice(0, 60)}`);
}

console.log("\ndone");
process.exit(0);
