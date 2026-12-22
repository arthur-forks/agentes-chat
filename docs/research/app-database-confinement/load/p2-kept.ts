// Throwaway probe: calls to an App webhook kept for a Paused app, on the product's real server: what keeping them costs
// the database, how long the catch-up takes when the app is resumed, and what live calls and everyone else wait.
// Usage: PRODUCT_DIR=… ./run.sh p2-kept <group>
import { createHmac, randomBytes } from "node:crypto";
import { complete, done, errOf, GROUP, machineCpu, numbers, PG, pgCpu, pgMemory, proc, repeats, result, round, row, section, shuffled, sleep, SMALL } from "./lib";
import { header, lanes, neighbours, sizes, walOf, watch, type World, world } from "./world";
import { keptTables } from "./tables";

const SHAPES: Record<string, Record<string, string>> = {
  "every kept call a job at the resume": { SHAPE: "outbox" },
  "every kept call a job at the resume, at most 10 an app": { SHAPE: "outbox", APP_CAP: "10" },
  "a line of its own, 10 in the outbox": { SHAPE: "line", AT_ONCE: "10" },
};
type Group = { n: number; bytes: number; body: "text" | "random"; handlerMs: number; reps: number; watchS: number };
const MIB = 1024 * 1024;
const GROUPS: Record<string, Group> = {
  "10000x2KB-50ms": { n: 10_000, bytes: 2048, body: "text", handlerMs: 50, reps: 5, watchS: 3600 },
  "10000x2KB-1s": { n: 10_000, bytes: 2048, body: "text", handlerMs: 1000, reps: 3, watchS: 5400 },
  // Both limits at once: 10,000 calls that make 256 MiB.
  "10000x26KB-50ms": { n: 10_000, bytes: 26_800, body: "text", handlerMs: 50, reps: 5, watchS: 3600 },
  "85x3MB-text": { n: 85, bytes: 3_000_000, body: "text", handlerMs: 1000, reps: 5, watchS: 1800 },
  "85x3MB-random": { n: 85, bytes: 3_000_000, body: "random", handlerMs: 1000, reps: 5, watchS: 1800 },
  "32x8MiB-text": { n: 32, bytes: 8 * MIB, body: "text", handlerMs: 1000, reps: 5, watchS: 1800 },
  "32x8MiB-random": { n: 32, bytes: 8 * MIB, body: "random", handlerMs: 1000, reps: 5, watchS: 1800 },
};
const g = GROUPS[GROUP];
if (!g) throw new Error(`no group ${GROUP}`);
if (SMALL) Object.assign(g, { n: Math.min(g.n, 200), reps: 1 });
if (SMALL && g.bytes > MIB) g.n = 6;
const TABLES = ["app_webhook_calls", "outbox"];

const WORDS = "the a message status delivered read sent contact profile text image caption from to timestamp entry changes value metadata display wa".split(" ");
/** A body of so many bytes: JSON as a messaging service sends it, words and numbers, or what no compression makes smaller. */
function body(bytes: number, how: "text" | "random"): Uint8Array {
  if (how === "random") return randomBytes(bytes);
  const parts: string[] = ['{"object":"made_up_business_account","entry":['];
  for (let n = parts[0]!.length; n < bytes; ) {
    const s = `{"id":"wamid.${randomBytes(18).toString("base64")}","from":"5550${Math.floor(Math.random() * 1e6)}","timestamp":"${1766000000 + Math.floor(Math.random() * 1e6)}","text":{"body":"${Array.from({ length: 12 }, () => WORDS[Math.floor(Math.random() * WORDS.length)]).join(" ")}"}},`;
    parts.push(s);
    n += s.length;
  }
  return Buffer.from(parts.join("")).subarray(0, bytes);
}
const sign = (b: Uint8Array) => `sha256=${createHmac("sha256", "a-made-up-webhook-secret").update(b).digest("hex")}`;
const send = (w: World, app: string, org: string, b: Uint8Array, ms: number) => w.post(`/api/webhooks/research/${app}/${org}?ms=${ms}`, b, { "Content-Type": "application/json", "X-Hub-Signature-256": sign(b) });
/** Not waited for with the process standing still: everyone else's traffic goes on from this same process. */
const dump = async () => {
  const t = performance.now();
  const p = Bun.spawn(["sh", "-c", `docker exec -e PGPASSWORD=made-up-password ${PG} sh -c 'pg_dump -h 127.0.0.1 -U agentes -d agentes -Fc -f /tmp/d.dump && stat -c %s /tmp/d.dump && rm /tmp/d.dump'`], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(err || out);
  return { ms: Math.round(performance.now() - t), bytes: Number(out.trim()) };
};

async function one(shape: string, rep: number, first: boolean) {
  const w = await world(SHAPES[shape]!);
  if (first) await header(w.db, `Kept webhook calls: ${g!.n} of ${g!.bytes} bytes (${g!.body}), a handler of ${g!.handlerMs} ms`);
  await w.ready();
  const bodies = Array.from({ length: Math.min(g!.n, 16) }, () => body(g!.bytes, g!.body));
  // One call of the same size first, so the server's memory is not measured from cold.
  await send(w, "other", w.orgs.other, bodies[0]!, 1);
  const others = await neighbours(w);
  await sleep(3000);
  await others.look();
  let from = { t: performance.now(), pg: pgCpu(), server: proc(w.pid).cpu, wal: await walOf(w.db) };
  await sleep(SMALL ? 5000 : 30_000);
  const alone = await others.look();
  const s = (performance.now() - from.t) / 1000;
  const base = { pg: (pgCpu() - from.pg) / s, server: (proc(w.pid).cpu - from.server) / s, wal: ((await walOf(w.db)) - from.wal) / s, rss: proc(w.pid).rss, anon: pgMemory().anon };
  const before = await sizes(w.db, TABLES);
  const dumpBefore = await dump();
  await others.look();

  // Paused: calls come as fast as eight senders can.
  await w.post("/api/research/pause/burst");
  let seen = watch(w, TABLES);
  from = { t: performance.now(), pg: pgCpu(), server: proc(w.pid).cpu, wal: await walOf(w.db) };
  const accept: number[] = [];
  let sent = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (sent < g!.n) {
        const i = sent++;
        const t = performance.now();
        await send(w, "burst", w.orgs.burst, bodies[i % bodies.length]!, g!.handlerMs);
        accept.push(performance.now() - t);
      }
    }),
  );
  const keptS = (performance.now() - from.t) / 1000;
  const whileKeeping = await others.look();
  const keepPeak = await seen.end();
  const keeping = { s: round(keptS), pgCpuMs: round(((pgCpu() - from.pg - base.pg * keptS) * 1000) / g!.n), serverCpuMs: round(((proc(w.pid).cpu - from.server - base.server * keptS) * 1000) / g!.n), walMB: round(((await walOf(w.db)) - from.wal - base.wal * keptS) / MIB), serverRssMB: Math.round(keepPeak.rss / MIB), pgAnonMB: Math.round(keepPeak.pgAnon / MIB) };
  const [k] = await w.db.q("select count(*)::int as n, sum(bytes)::float8 as b from app_webhook_calls where app_id = 'burst' and state = 'kept'");
  // One more where the limit is reached.
  const oneMore = await send(w, "burst", w.orgs.burst, bodies[0]!, 1).then(() => "taken", (e) => errOf(e).slice(0, 40));
  const kept = await sizes(w.db, TABLES);
  await others.look();
  const dumpKept = await dump();
  const whileDumping = await others.look();

  // Resumed: the kept calls, and one live call a second to the same app, to one beside it and to one elsewhere.
  seen = watch(w, TABLES);
  const machine = machineCpu();
  from = { t: performance.now(), pg: pgCpu(), server: proc(w.pid).cpu, wal: await walOf(w.db) };
  const [{ at }] = await w.db.q("select now()::text as at");
  let live = true;
  const refused: Record<string, number> = {};
  const liveCalls = (["burst", "near", "other"] as const).map(async (a) => {
    const org = a === "other" ? w.orgs.other : w.orgs.burst;
    const b = a === "burst" ? bodies[0]! : body(2048, "text");
    while (live) {
      const t = performance.now();
      await send(w, a, org, b, 50).catch((e) => (refused[`${a} ${e.status}`] = (refused[`${a} ${e.status}`] ?? 0) + 1));
      await sleep(Math.max(0, 1000 - (performance.now() - t)));
    }
  });
  const resume = await w.post("/api/research/resume/burst");
  const left = async () => (await w.db.q("select count(*)::int as n from app_webhook_calls where app_id = 'burst' and state in ('kept', 'queued')"))[0].n as number;
  while ((await left()) > 0 && (performance.now() - from.t) / 1000 < g!.watchS) await sleep(200);
  const catchUpS = (performance.now() - from.t) / 1000;
  const undone = await left();
  const whileCatching = await others.look();
  const machineBusy = machine();
  live = false;
  await Promise.all(liveCalls);
  const catchPeak = await seen.end();
  const cpu = { pg: round(pgCpu() - from.pg - base.pg * catchUpS), server: round(proc(w.pid).cpu - from.server - base.server * catchUpS), walMB: round(((await walOf(w.db)) - from.wal - base.wal * catchUpS) / MIB), machine: machineBusy, serverRssMB: Math.round(catchPeak.rss / MIB), pgAnonMB: Math.round(catchPeak.pgAnon / MIB), dead: catchPeak.dead };
  await sleep(3000);
  // Live calls that came while the catch-up ran: from received to handled.
  const lived = async (a: string) => numbers((await w.db.q("select 1000 * extract(epoch from coalesce(handled_at, now()) - received_at)::float8 as ms from app_webhook_calls where app_id = $1 and received_at >= $2::timestamptz and received_at < $2::timestamptz + $3 * interval '1 second' and state in ('live', 'handled')", [a, at, catchUpS])).map((r) => Number(r.ms)));
  const liveSame = await lived("burst");
  const liveNear = await lived("near");
  const liveOther = await lived("other");
  await others.end();
  const after = await sizes(w.db, TABLES);
  const t = performance.now();
  await w.db.exec("vacuum app_webhook_calls");
  const vacuumMs = performance.now() - t;
  const vacuumed = await sizes(w.db, TABLES);
  const MB = (x: number) => round(x / MIB);
  const r = {
    group: GROUP, shape, rep, n: g!.n, kept: k.n, keptMB: MB(k.b), oneMore, accept: numbers(accept), keeping, tableMB: MB(kept.app_webhook_calls! - before.app_webhook_calls!),
    dumpBefore: { ms: dumpBefore.ms, MB: MB(dumpBefore.bytes) }, dumpKept: { ms: dumpKept.ms, MB: MB(dumpKept.bytes) }, baseRssMB: MB(base.rss), basePgAnonMB: MB(base.anon),
    resumeMs: round(resume.ms), catchUpS: round(catchUpS), undone, perS: round((g!.n - undone) / catchUpS), catching: cpu, liveSame, liveNear, liveOther, refused,
    afterMB: MB(after.app_webhook_calls!), vacuumedMB: MB(vacuumed.app_webhook_calls!), vacuumMs: round(vacuumMs), alone, whileKeeping, whileDumping, whileCatching, lanes: lanes(w),
  };
  result(r);
  section(`${shape}, run ${rep}`);
  for (const [key, v] of Object.entries(r)) if (!["group", "shape", "rep"].includes(key)) row(key, typeof v === "object" ? JSON.stringify(v) : v);
  const errors = w.log().filter((l) => /"level":"error"/.test(l));
  if (errors.length) row("errors in the server's log", errors.length, errors[0]!.slice(0, 300));
  await w.stop();
  if (k.n !== g!.n) throw new Error(`${k.n} calls kept of ${g!.n}`);
}

let first = true;
const reps = repeats(g.reps);
for (const rep of reps) for (const shape of shuffled(Object.keys(SHAPES))) await one(shape, rep, first), (first = false);
keptTables();
complete(reps.length * Object.keys(SHAPES).length);
done();
