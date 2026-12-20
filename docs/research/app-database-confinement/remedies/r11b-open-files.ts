// Throwaway probe, beside r11-delete.ts: a table of more than one file is dropped while another connection, idle, still
// holds its files open. When does the disk come back: at the commit, at that connection's next statement, when it
// closes, or at the next checkpoint?
// Usage: KIND=<super|managed> bun r11b-open-files.ts
import { makeApp, setup } from "./design";
import { BOOT_ROLE, CONTAINER, fresh, header, host, mb, open, row, section, sleep, url } from "./lib";

await fresh();
const db = await open();
await header(db, "A dropped table whose files an idle connection holds open");
await setup(db);
const boot = await open(url(BOOT_ROLE));
const [{ oid }] = await boot.q("select oid::int from pg_database where datname = current_database()");
const [{ d }] = await boot.q("select current_setting('data_directory') as d");
const du = () => Number(host(`docker exec ${CONTAINER} du -sb ${d}/base/${oid}`).out.split(/\s/)[0] ?? 0);
await makeApp(db, "wide");
await db.exec("begin; set local role app_wide; create table app_wide.big (id bigint, body text); commit");
for (let i = 0; i < 9; i++) await db.exec(`begin; set local role app_wide; insert into app_wide.big select g, repeat(md5(g::text), 3) from generate_series(1, 1000000) g; commit`);
await boot.exec("checkpoint");
const [{ node, size }] = await boot.q("select relfilenode::int as node, pg_relation_size('app_wide.big') as size from pg_class where oid = 'app_wide.big'::regclass");
const idle = await open(url(BOOT_ROLE));
await idle.exec("set max_parallel_workers_per_gather = 0");
await idle.q("select count(*) from app_wide.big where body like '%zz%'");
const [{ pid }] = await idle.q("select pg_backend_pid() as pid");
const fds = () => {
  const out = host(`docker exec -u postgres ${CONTAINER} sh -c 'ls -l /proc/${pid}/fd 2>/dev/null'`).out.split("\n").filter((l) => l.includes(`/${node}`));
  return `${out.length} of the table's files open, ${out.filter((l) => l.includes("(deleted)")).length} of them deleted`;
};
section("1. What happened");
row("moment", "the database's folder", "the idle connection");
const before = du();
row("before: one table", `${mb(before)} (the table ${mb(Number(size))}, in ${Math.ceil(Number(size) / 1073741824)} files)`, fds());
await db.exec("begin; set local role app_wide; drop schema app_wide cascade; commit");
row("at the commit of the drop", mb(du()), fds());
await sleep(1500);
row("1.5 s later, the connection still idle", mb(du()), fds());
await idle.q("select 1");
row("after the idle connection's next statement", mb(du()), fds());
await boot.exec("checkpoint");
row("after a checkpoint", mb(du()), fds());
await idle.close();
await sleep(300);
row("after the connection closed", mb(du()), "closed");
console.log("\ndone");
process.exit(0);
