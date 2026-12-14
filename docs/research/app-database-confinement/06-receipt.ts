// Throwaway probe: a Step's write commits together with a receipt naming the Step and the write's position.
// Retried after success, after a failure before the commit, by two callers at once: applied once.
// Usage: bun 06-receipt.ts <pg|pglite>
import { call, stepWrite } from "./call";
import { attempt, median, openPg, row, section, serverUrl, sleep } from "./lib";
import { open } from "./setup";

const engine = process.argv[2] ?? "pg";
const db = await open(engine, { apps: ["a1"], max: 1 });
console.log(`engine: ${engine}`);
await call(db, "a1", "create table ledger (id bigint generated always as identity primary key, account text not null, amount int not null, note text)", [], "migration");
await call(db, "a1", "create table balance (account text primary key, total int not null)", [], "migration");
await call(db, "a1", "insert into balance values ('acct', 0)");
const rowsIn = async () => Number(((await call(db, "a1", "select count(*) as n from ledger", [], "read")) as any).rows[0].n);
const total = async () => Number(((await call(db, "a1", "select total from balance where account = 'acct'", [], "read")) as any).rows[0].total);
const receipts = async () => (await db.q("select count(*)::int as n from public.app_step_writes"))[0].n;
const show = (a: unknown) => JSON.stringify(a).slice(0, 120);

section("1. The same write sent again after it succeeded");
const at = { execution: "exec-1", step: "charge", position: 1 };
const first = await stepWrite(db, "a1", at, "insert into ledger (account, amount, note) values ($1, $2, $3) returning id, amount", ["acct", 10, "first"]);
const again = await stepWrite(db, "a1", at, "insert into ledger (account, amount, note) values ($1, $2, $3) returning id, amount", ["acct", 10, "first"]);
const third = await stepWrite(db, "a1", at, "insert into ledger (account, amount, note) values ($1, $2, $3) returning id, amount", ["acct", 999, "a different text under the same receipt"]);
row("first", show(first));
row("retried", show(again));
row("retried with other text under the same Step and position", show(third));
row("rows in the app's table", await rowsIn(), "receipts", await receipts());

section("2. A write that changes a number, sent five times");
for (let i = 0; i < 5; i++) await stepWrite(db, "a1", { execution: "exec-1", step: "charge", position: 2 }, "update balance set total = total + 10 where account = $1", ["acct"]);
row("the total after five sends of +10", await total());

section("3. The server fails after the write and before the commit, then the Step is retried");
const failed = await stepWrite(db, "a1", { execution: "exec-2", step: "charge", position: 1 }, "update balance set total = total + 100 where account = $1", ["acct"], {
  beforeCommit: async () => {
    throw new Error("the server stopped here");
  },
});
row("the failed try", show(failed), "total", await total(), "its receipt kept", (await db.q("select count(*)::int as n from public.app_step_writes where execution_id = 'exec-2'"))[0].n);
const retried = await stepWrite(db, "a1", { execution: "exec-2", step: "charge", position: 1 }, "update balance set total = total + 100 where account = $1", ["acct"]);
row("the retry", show(retried), "total", await total());

section("4. A write the database refuses leaves no receipt, and the retry runs it");
await call(db, "a1", "create table uniq (k text primary key)", [], "migration");
await call(db, "a1", "insert into uniq values ('taken')");
const refused = await stepWrite(db, "a1", { execution: "exec-3", step: "s", position: 1 }, "insert into uniq values ($1)", ["taken"]);
row("refused", show(refused), "its receipt kept", (await db.q("select count(*)::int as n from public.app_step_writes where execution_id = 'exec-3'"))[0].n);
await call(db, "a1", "delete from uniq");
row("retried once the cause is gone", show(await stepWrite(db, "a1", { execution: "exec-3", step: "s", position: 1 }, "insert into uniq values ($1)", ["taken"])));

section("5. A Step of three writes that failed after the second, retried from the start");
const three = async (failAt: number | null) => {
  const out: string[] = [];
  for (let p = 1; p <= 3; p++) {
    if (failAt === p) return [...out, `the Step's code throws before write ${p}`];
    const a = await stepWrite(db, "a1", { execution: "exec-4", step: "three", position: p }, "insert into ledger (account, amount, note) values ('acct', $1, $2) returning id", [p, `write ${p}`]);
    out.push(a.ok ? `${a.replayed ? "skipped, same answer" : "applied"} ${show(a.rows)}` : a.reason);
  }
  return out;
};
const before = await rowsIn();
row("first run", (await three(3)).join(" / "));
row("retry", (await three(null)).join(" / "));
row("rows added by the Step", (await rowsIn()) - before);

if (engine === "pg") {
  section("6. Two callers send the same write at the same moment (two connections), 200 times");
  const a = await openPg(serverUrl());
  const b = await openPg(serverUrl());
  let applied = 0;
  let replayed = 0;
  let failedBoth = 0;
  const start = await total();
  for (let i = 0; i < 200; i++) {
    const key = { execution: "exec-5", step: "race", position: i };
    const [x, y] = await Promise.all([
      stepWrite(a, "a1", key, "update balance set total = total + 1 where account = $1", ["acct"]),
      stepWrite(b, "a1", key, "update balance set total = total + 1 where account = $1", ["acct"]),
    ]);
    for (const r of [x, y]) {
      if (!r.ok) failedBoth++;
      else if (r.replayed) replayed++;
      else applied++;
    }
  }
  row("applied", applied, "answered from the receipt", replayed, "failed", failedBoth, "the total rose by", (await total()) - start);

  section("7. The first caller holds its transaction open for 300 ms; the second arrives meanwhile");
  const key = { execution: "exec-6", step: "slow", position: 1 };
  const t0 = performance.now();
  const slow = stepWrite(a, "a1", key, "update balance set total = total + 1000 where account = $1", ["acct"], { beforeCommit: () => sleep(300) });
  await sleep(50);
  const second = await stepWrite(b, "a1", key, "update balance set total = total + 1000 where account = $1", ["acct"]);
  row("the second caller", show(second), `answered after ${Math.round(performance.now() - t0)} ms`, "the first", show(await slow));
  const key2 = { execution: "exec-6", step: "slow", position: 2 };
  const dying = stepWrite(a, "a1", key2, "update balance set total = total + 1000 where account = $1", ["acct"], {
    beforeCommit: async () => {
      await sleep(300);
      throw new Error("the first caller dies");
    },
  });
  await sleep(50);
  const heir = await stepWrite(b, "a1", key2, "update balance set total = total + 1000 where account = $1", ["acct"]);
  row("the first caller fails while the second waits", show(await dying), "the second then", show(heir));
  await a.close();
  await b.close();
}

section("8. What the receipt costs (ms a write, 1,000 writes)");
const time = async (name: string, fn: (i: number) => Promise<unknown>) => {
  const xs: number[] = [];
  for (let i = 0; i < 1000; i++) {
    const t0 = performance.now();
    await fn(i);
    xs.push(performance.now() - t0);
  }
  row(name, median(xs).toFixed(3));
};
await call(db, "a1", "create table kv (k text primary key, v bytea)", [], "migration");
const v = new Uint8Array(256).fill(1);
await time("a write with no receipt", (i) => call(db, "a1", "insert into kv values ($1, $2) on conflict (k) do update set v = excluded.v", [`plain-${i}`, v]));
await time("a write with its receipt", (i) => stepWrite(db, "a1", { execution: "exec-7", step: "cost", position: i }, "insert into kv values ($1, $2) on conflict (k) do update set v = excluded.v", [`step-${i}`, v]));
await time("a retry answered from the receipt", (i) => stepWrite(db, "a1", { execution: "exec-7", step: "cost", position: i }, "insert into kv values ($1, $2) on conflict (k) do update set v = excluded.v", [`step-${i}`, v]));
const [size] = await db.q("select pg_total_relation_size('public.app_step_writes') as bytes, count(*)::int as n from public.app_step_writes");
row("receipts kept", size.n, "bytes each, table and index", Math.round(Number(size.bytes) / size.n));
const forged = await attempt(() => call(db, "a1", "insert into public.app_step_writes(app_id, org_id, execution_id, step, position) values ('a1', 'o', 'exec-9', 's', 1)"));
row("the app's own SQL writing a receipt", show(forged.ok ? forged.value : forged.error));
await db.close();
console.log("\ndone");
