// Throwaway: template1 given the product's migrations, as its own server applies them, then its schema public closed or
// left open. Every test's database is a copy of it. Usage: from suite.sh.
import { open, row, url } from "./lib";

const { createDatabase } = await import(`${process.env.PRODUCT_DIR}/packages/db/src/client.ts`);
const how = process.argv[2];
const handle = createDatabase({ url: url(undefined, "template1"), poolMax: 1 });
await handle.migrate();
await handle.close();
const c = await open(url(undefined, "template1"));
if (how === "closed") await c.exec("revoke usage on schema public from public");
const [n] = await c.q("select count(*)::int as n from drizzle.__drizzle_migrations");
await c.close();
const p = await open(url(undefined, "postgres"));
await p.exec("create database probe_copy");
const copy = await open(url(undefined, "probe_copy"));
const [r] = await copy.q("select has_schema_privilege('public', 'public', 'usage') as everyone, has_schema_privilege(current_user, 'public', 'usage') as mine, pg_size_pretty(pg_database_size(current_database())) as size, current_user::text as who, (select rolsuper from pg_roles where rolname = current_user) as su");
await copy.close();
await p.exec("drop database probe_copy");
await p.close();
if (r.everyone !== (how !== "closed")) throw new Error("the copy is not as asked");
row("a test's database", `${n.n} migrations`, r.size, `everyone holds USAGE on public: ${r.everyone}`, `the tests' user ${r.who} (superuser: ${r.su}) holds it: ${r.mine}`);
process.exit(0);
