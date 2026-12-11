// Throwaway probe: 100,000 records as JSON in one shared table against the same records in a table of their own.
// Usage: bun probe-json.ts <pglite|pg>
import { median, open, row, timed } from "./lib";

const engine = process.argv[2] ?? "pglite";
const db = await open(engine);
console.log(`engine: ${db.name}`);
const APP = "00000000-0000-4000-8000-000000000001";

await db.exec(`
  drop table if exists public.app_docs; drop schema if exists app_t cascade;
  create table public.app_docs(org_id uuid not null, app_id uuid not null, coll text not null, id uuid not null, doc jsonb not null,
    primary key (app_id, coll, id));
  create schema app_t;
  create table app_t.tickets(id uuid primary key, status text not null, priority int not null, created_at timestamptz not null,
    title text not null, customer jsonb not null);
`);

const doc = `jsonb_build_object(
  'status', (array['open','open','pending','closed','closed','closed','spam'])[1 + g % 7],
  'priority', g % 5,
  'createdAt', to_char(timestamptz '2026-01-01' + (g * interval '37 seconds'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'title', 'Ticket number ' || g || ' about an order',
  'customer', jsonb_build_object('name', 'Customer ' || (g % 9000), 'phone', '+5511' || lpad((g % 100000)::text, 8, '0')))`;

const fill = await timed(() =>
  db.exec(`
  insert into public.app_docs select '00000000-0000-4000-8000-0000000000aa', '${APP}', 'tickets', gen_random_uuid(), ${doc} from generate_series(1, 100000) g;
  insert into public.app_docs select '00000000-0000-4000-8000-0000000000aa',
    ('00000000-0000-4000-8000-' || lpad((100 + g % 20)::text, 12, '0'))::uuid, 'things', gen_random_uuid(), ${doc} from generate_series(1, 200000) g;
  insert into app_t.tickets select gen_random_uuid(), d->>'status', (d->>'priority')::int, (d->>'createdAt')::timestamptz, d->>'title', d->'customer'
    from (select ${doc} as d from generate_series(1, 100000) g) s;
  analyze public.app_docs; analyze app_t.tickets;
`),
);
row("loading 300,000 JSON rows (100,000 of one app) and 100,000 typed rows", `${fill.ms} ms${fill.error ? ` FAILED ${fill.error}` : ""}`);

const size = async (label: string) => {
  const [r] = await db.q(`select pg_table_size('public.app_docs')::bigint as jt, pg_indexes_size('public.app_docs')::bigint as ji,
    pg_table_size('app_t.tickets')::bigint as tt, pg_indexes_size('app_t.tickets')::bigint as ti`);
  const mb = (x: unknown) => `${(Number(x) / 1048576).toFixed(1)} MB`;
  row(label, `JSON table ${mb(r.jt)} + indexes ${mb(r.ji)} (three times the rows)`, `typed table ${mb(r.tt)} + indexes ${mb(r.ti)}`);
};

async function bench(label: string, text: string, params: unknown[] = []) {
  const plan = await db.q(`explain ${text}`, params);
  const lines = plan.map((p) => String(Object.values(p)[0]));
  const how = (lines.find((l) => /Scan/.test(l)) ?? lines[0]).trim().replace(/\s+\(cost.*$/, "");
  const sorted = lines.some((l) => /Sort/.test(l)) ? " + sort" : "";
  for (let i = 0; i < 3; i++) await db.q(text, params);
  const xs: number[] = [];
  let rows = 0;
  for (let i = 0; i < 15; i++) {
    const t = performance.now();
    rows = (await db.q(text, params)).length;
    xs.push(performance.now() - t);
  }
  row(label, `${median(xs).toFixed(2)} ms`, `${rows} rows`, `${how}${sorted}`);
}

const PAGE = `select id, doc from public.app_docs where app_id = $1 and coll = 'tickets' and doc->>'status' = 'open' order by doc->>'createdAt' desc limit 50`;
const DEEP = `select id, doc from public.app_docs where app_id = $1 and coll = 'tickets' and doc->>'status' = 'open' order by doc->>'createdAt' desc limit 50 offset 5000`;
const COUNT = `select count(*) from public.app_docs where app_id = $1 and coll = 'tickets' and doc->>'status' = 'open'`;
const CONTAINS = `select id, doc from public.app_docs where app_id = $1 and coll = 'tickets' and doc @> '{"status":"open"}' order by doc->>'createdAt' desc limit 50`;
const ONE = `select doc from public.app_docs where app_id = $1 and coll = 'tickets' and id = (select id from public.app_docs where app_id = $1 and coll = 'tickets' limit 1)`;

console.log("\n## JSON in the shared table, primary key only");
await size("sizes");
await bench("a filtered, sorted page of 50", PAGE, [APP]);
await bench("the same page 5,000 rows in", DEEP, [APP]);
await bench("count of the filtered rows", COUNT, [APP]);
await bench("one record by id", ONE, [APP]);

console.log("\n## With an expression index over the whole table");
{
  const r = await timed(() => db.exec(`create index app_docs_expr on public.app_docs (app_id, coll, (doc->>'status'), (doc->>'createdAt') desc)`));
  row("building it over 300,000 rows", `${r.ms} ms`);
}
await size("sizes");
await bench("a filtered, sorted page of 50", PAGE, [APP]);
await bench("the same page 5,000 rows in", DEEP, [APP]);
await bench("count of the filtered rows", COUNT, [APP]);

console.log("\n## With a partial index for this app's collection only");
await db.exec("drop index public.app_docs_expr");
{
  const r = await timed(() =>
    db.exec(`create index app_docs_part on public.app_docs ((doc->>'status'), (doc->>'createdAt') desc) where app_id = '${APP}' and coll = 'tickets'`),
  );
  row("building it (it reads the whole table, keeps 100,000 rows)", `${r.ms} ms`);
}
await size("sizes");
// The planner uses a partial index only when it can prove the predicate, so the app's id is written into the text.
await bench("a filtered, sorted page of 50, id as a parameter", PAGE, [APP]);
await bench("a filtered, sorted page of 50, id written in the text", PAGE.replace("$1", `'${APP}'`));
await bench("the same page 5,000 rows in, id written in the text", DEEP.replace("$1", `'${APP}'`));

console.log("\n## With a GIN index on the document");
await db.exec("drop index public.app_docs_part");
{
  const r = await timed(() => db.exec("create index app_docs_gin on public.app_docs using gin (doc jsonb_path_ops)"));
  row("building it over 300,000 rows", `${r.ms} ms`);
}
await size("sizes");
await bench("a containment filter, sorted page of 50", CONTAINS, [APP]);

console.log("\n## The same records in a table of their own");
await bench("a filtered, sorted page of 50, no index", "select * from app_t.tickets where status = 'open' order by created_at desc limit 50");
{
  const r = await timed(() => db.exec("create index on app_t.tickets (status, created_at desc)"));
  row("building an index on (status, created_at)", `${r.ms} ms`);
}
await size("sizes");
await bench("a filtered, sorted page of 50", "select * from app_t.tickets where status = 'open' order by created_at desc limit 50");
await bench("the same page 5,000 rows in", "select * from app_t.tickets where status = 'open' order by created_at desc limit 50 offset 5000");
await bench("count of the filtered rows", "select count(*) from app_t.tickets where status = 'open'");

console.log("\n## Writing");
{
  const N = 2000;
  let t = performance.now();
  for (let i = 0; i < N; i++)
    await db.q("insert into public.app_docs values ('00000000-0000-4000-8000-0000000000aa', $1, 'tickets', gen_random_uuid(), $2::text::jsonb)", [
      APP,
      JSON.stringify({ status: "open", priority: 1, createdAt: "2026-12-11T10:00:00Z", title: `New ${i}`, customer: { name: "A", phone: "+5511000" } }),
    ]);
  row("insert one JSON record (with the GIN index in place)", `${((performance.now() - t) / N).toFixed(3)} ms`);
  t = performance.now();
  for (let i = 0; i < N; i++)
    await db.q("insert into app_t.tickets values (gen_random_uuid(), 'open', 1, now(), $1, $2::text::jsonb)", [`New ${i}`, JSON.stringify({ name: "A", phone: "+5511000" })]);
  row("insert one typed record", `${((performance.now() - t) / N).toFixed(3)} ms`);
}
await db.exec("drop table public.app_docs; drop schema app_t cascade");
await db.close();
console.log("done");
