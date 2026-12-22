// Throwaway probe: what one claim of the product's outbox costs while an app's burst waits in it, lane by lane. No server
// runs: the claims are the engine's own `claimJobs`, on PostgreSQL, with the slots a server has when ten of the app's
// Steps run. Usage: PRODUCT_DIR=… ./run.sh p1-claim claim
import { complete, done, median, numbers, pgCpu, result, round, row, section, shuffled, SMALL, table, url } from "./lib";
import { header, world } from "./world";

const PRODUCT = process.env.PRODUCT_DIR!;
const w = await world({ SHAPE: "outbox" });
await w.kill();
await header(w.db, "One claim of the outbox with an app's burst waiting in it");
const { createDatabase } = await import(`${PRODUCT}/packages/db/src/index.ts`);
const { claimJobs, completeJob } = await import(`${PRODUCT}/packages/engine/src/outbox.ts`);
const { db, close } = createDatabase({ url: url(), poolMax: 1 });
const BACKLOG = SMALL ? [10, 2000] : [10, 1000, 5000, 10_000, 20_000];
const REPS = SMALL ? 1 : 5;
const lanes = {
  quick: { maxQuick: 38, maxLong: 0, maxBackground: 0 },
  long: { maxQuick: 0, maxLong: 26, maxBackground: 0 },
  "all three, as a slot frees": { maxQuick: 38, maxLong: 26, maxBackground: 8 },
};
const kinds = ["app.execution", "app.webhook", "routine.run", "message.posted", "search.index", "agent_run.execute", "email.send"];

async function one(waiting: number, cap: number, rep: number) {
  (globalThis as any).researchAppCap = cap || undefined;
  await w.db.exec("truncate outbox");
  await w.db.q("insert into outbox (id, org_id, kind, payload, dedupe_key, next_attempt_at) select gen_random_uuid(), $1, 'app.execution', jsonb_build_object('appId', 'burst', 'executionId', gen_random_uuid()), 'app.execution:' || gen_random_uuid() || ':0', now() - interval '1 minute' + g * interval '1 ms' from generate_series(1, $2::int) g", [w.orgs.burst, waiting]);
  // Nine of the app's ten run; the tenth has just ended.
  await w.db.q("insert into outbox (id, org_id, kind, payload, status, locked_until, locked_by, attempts) select gen_random_uuid(), $1, 'app.execution', '{\"appId\": \"burst\"}', 'processing', now() + interval '1 hour', 'another', 1 from generate_series(1, 9)", [w.orgs.burst]);
  await w.db.exec("vacuum analyze outbox");
  for (const [lane, room] of Object.entries(lanes)) {
    const times: number[] = [];
    let got = 0;
    const cpu = pgCpu();
    for (let i = 0; i < 25; i++) {
      const t = performance.now();
      const jobs = await claimJobs(db, { workerId: "probe", batchSize: 38, ...room, workspaceCaps: { quick: 20, long: 9, background: 5 + 5 }, kinds });
      times.push(performance.now() - t);
      got += jobs.length;
      for (const j of jobs) await completeJob(db, j);
    }
    const r = { group: "claim", waiting, how: cap ? "at most 10 an app, its apps in turn" : "the claim as it is today", lane, rep, ms: numbers(times), claimed: got, cpuMs: round(((pgCpu() - cpu) * 1000) / 25) };
    result(r);
    row(`${waiting} waiting`, r.how, lane, `run ${rep}`, JSON.stringify(r.ms), `database CPU ${r.cpuMs} ms a claim`, `${got} jobs claimed`);
  }
}
section("Every run");
const cases = BACKLOG.flatMap((n) => [0, 10].map((c) => [n, c] as const));
for (let rep = 1; rep <= REPS; rep++) for (const [n, c] of shuffled(cases)) await one(n, c, rep);
const by = (r: any) => `${String(r.waiting).padStart(5)} waiting | ${r.how} | ${r.lane}`;
table("One claim, ms: median of the runs (lowest to highest)", by, { median: (r) => r.ms.median, longest: (r) => r.ms.max, "database CPU": (r) => r.cpuMs });

section("The count of an app's executions in flight, which each start reads");
for (const n of BACKLOG) {
  await w.db.exec("truncate app_executions cascade");
  await w.db.q("insert into app_executions (id, org_id, app_id, function, start_key, input, state, steps, step_ms) select gen_random_uuid(), $1, 'burst', 'keep', g::text, jsonb_build_object('body', repeat('x', 300)), 'queued', 1, 1 from generate_series(1, $2::int) g", [w.orgs.burst, n]);
  await w.db.exec("vacuum analyze app_executions");
  const xs: number[] = [];
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    await w.db.q("select count(*)::int as n from app_executions where app_id = 'burst' and ended_at is null");
    xs.push(performance.now() - t);
  }
  row(`${n} in flight`, `${round(median(xs))} ms`);
}
complete(cases.length * REPS * Object.keys(lanes).length);
await close();
await w.stop();
done();
