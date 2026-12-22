// Throwaway measuring code: what the probes of this folder share. The design (an app's schema, role and functions, a
// call, the reset) is the first remedies', imported from there. Nothing here is product code.
import { createHmac, hkdfSync, pbkdf2Sync, createHash, timingSafeEqual } from "node:crypto";
import { bodyOf, type Kind, fn, handOver, id, inOne, roleOf, schemaOf, TEXT_PINS } from "../remedies/design";
import { appsUrl, type Db, errOf, host, KIND, median, ms, open, pct, PREFIX } from "../remedies/lib";

export * from "../remedies/design";
export * from "../remedies/lib";
export { raw } from "../remedies/call";

/** The two functions the chosen design needs: a write that answers a count, a read that answers JSON lists of strings. */
export const FNS: Kind[] = ["run", "jrows"];
/** An app (or a Test database of `ofApp`) made as decided, the statements of its App migration in the same transaction. */
export async function app(db: Db, name: string, migration: string[] = [], ofApp?: string): Promise<void> {
  const steps = [...handOver(name, { kinds: FNS, lock: true, morePins: TEXT_PINS, kindOf: ofApp ? "test" : "live", ofApp, org: `org_${ofApp ?? name}` })];
  if (migration.length) steps.push(`set local role ${id(roleOf(name))}`, `set local search_path = ${id(schemaOf(name))}`, ...migration, "reset role");
  await tx(db, steps);
}
/** Statements in one transaction and one message; rolled back when one fails. */
export async function tx(db: Db, steps: string[]): Promise<void> {
  try {
    await db.exec(inOne(steps));
  } catch (e) {
    await db.exec("rollback").catch(() => {});
    throw e;
  }
}
export const source = (name: string, kind: Kind) => bodyOf(name, kind);

/** Median, then the fastest and the slowest, then how many. */
export const stat = (xs: number[], unit = "ms") => (xs.length === 0 ? "none" : `${ms(median(xs))} ${unit} (${ms(Math.min(...xs))} to ${ms(Math.max(...xs))}, n=${xs.length})`);
export const dist = (xs: number[]) => (xs.length === 0 ? "none" : `median ${ms(median(xs))}, 99th ${ms(pct(xs, 99))}, 99.9th ${ms(pct(xs, 99.9))}, longest ${ms(Math.max(...xs))} ms, n=${xs.length}`);
export const timed = async (run: () => Promise<unknown>) => {
  const t = performance.now();
  await run();
  return performance.now() - t;
};

/** The server started again on the same data with another lock room. Every open connection is lost. */
export function restart(locks: number): number {
  const r = host(`cd ${new URL(".", import.meta.url).pathname} && ./up.sh again ${KIND} ${locks} 2>&1`);
  if (r.code !== 0) throw new Error(`restart with ${locks} failed: ${r.out}`);
  return r.ms;
}
export const pooler = (which: "bouncer" | "pgdog") => {
  const r = host(`cd ${new URL(".", import.meta.url).pathname} && ./up.sh pooler ${which} 2>&1`);
  if (r.code !== 0) throw new Error(`pooler ${which} failed: ${r.out}`);
  return r.out.trim().split("\n").at(-1) ?? "";
};
export const container = `${PREFIX}pg-${KIND}`;

/** A backend's memory in bytes: its own (RssAnon), and with the shared pages it touched (VmRSS). */
export function memory(pid: number): { own: number; all: number } {
  const s = host(`docker exec ${container} cat /proc/${pid}/status`).out;
  const kb = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(s)?.[1] ?? Number.NaN) * 1024;
  return { own: kb("RssAnon"), all: kb("VmRSS") };
}

/** One call as decided, without the list in front (it costs the server's process, not the connection). */
export async function appCall(c: Db, name: string, sql: string, kind: "run" | "jrows" = /^\s*(select|with)\b/i.test(sql) ? "jrows" : "run"): Promise<void> {
  await c.tx(async (t) => {
    await t.exec("set local statement_timeout = 5000; set local lock_timeout = 2000");
    await t.q(`select ${fn(name, kind)}($1)`, [sql]);
  });
}
export async function resetCall(c: Db): Promise<void> {
  await c.exec("rollback");
  await c.exec("discard all");
}

/** The apps' pool: `size` connections, each closed and opened again after `retire` calls (0: never). */
export class AppsPool {
  private free: { c: Db; calls: number }[] = [];
  private waiting: ((x: { c: Db; calls: number }) => void)[] = [];
  opened = 0;
  readonly connectMs: number[] = [];
  constructor(readonly size: number, readonly retire: number, readonly url = appsUrl()) {}
  private async make() {
    const t = performance.now();
    const c = await open(this.url);
    this.connectMs.push(performance.now() - t);
    this.opened++;
    return { c, calls: 0 };
  }
  async start(): Promise<this> {
    this.free = await Promise.all(Array.from({ length: this.size }, () => this.make()));
    return this;
  }
  async use<T>(work: (c: Db) => Promise<T>): Promise<T> {
    let slot = this.free.pop() ?? (await new Promise<{ c: Db; calls: number }>((r) => this.waiting.push(r)));
    try {
      return await work(slot.c);
    } finally {
      try {
        await resetCall(slot.c);
        slot.calls++;
        if (this.retire && slot.calls >= this.retire) {
          const old = slot.c;
          slot = await this.make(); // the pool holds a connection less meanwhile, and nobody waits but who needs that one
          void old.close();
        }
      } catch {
        void slot.c.close().catch(() => {});
        slot = await this.make();
      }
      const next = this.waiting.shift();
      if (next) next(slot);
      else this.free.push(slot);
    }
  }
  async pids(): Promise<number[]> {
    return Promise.all(this.free.map(async (s) => (await s.c.q("select pg_backend_pid() as p"))[0].p as number));
  }
  async close(): Promise<void> {
    await Promise.all(this.free.map((s) => s.c.close()));
  }
}

/** Other apps' calls, from `loops` callers at once, until stopped: every call's time, and every error by its words. */
export function traffic(pool: AppsPool, names: string[], loops = 4) {
  let stop = false;
  let times: number[] = [];
  let errors: Record<string, number> = {};
  const work = Promise.all(
    Array.from({ length: loops }, async (_, l) => {
      for (let i = l; !stop; i++) {
        const name = names[i % names.length]!;
        const t = performance.now();
        try {
          await pool.use((c) => appCall(c, name, i % 3 === 0 ? `insert into t (v) values ('call ${l}.${i}')` : "select v from t order by id desc limit 5"));
          times.push(performance.now() - t);
        } catch (e) {
          const m = errOf(e);
          errors[m] = (errors[m] ?? 0) + 1;
        }
      }
    }),
  );
  return {
    /** What there is since the last take. */
    take() {
      const r = { times, errors };
      times = [];
      errors = {};
      return r;
    },
    async end() {
      stop = true;
      await work;
      return this.take();
    },
  };
}
export const errorsText = (e: Record<string, number>) => (Object.keys(e).length ? Object.entries(e).map(([k, n]) => `${n}× ${k}`).join("; ") : "none failed");

/** What a session holds in the shared lock table now, by kind. */
export const heldLocks = async (db: Db, pid: number) =>
  (await db.q("select count(*)::int as n, count(*) filter (where locktype = 'relation')::int as relations, count(*) filter (where locktype = 'object')::int as objects, count(*) filter (where fastpath)::int as fast from pg_locks where pid = $1", [pid]))[0] as { n: number; relations: number; objects: number; fast: number };

/** A key for one purpose out of the server's own, as the product derives its keys (HKDF-SHA256). */
export const deriveKey = (secret: string, purpose: string) => Buffer.from(hkdfSync("sha256", secret, "agentes.chat", `agentes.chat/${purpose}/v1`, 32));
/** PostgreSQL's stored form of a password (SCRAM-SHA-256), made here so the password never travels in a statement. */
export function scramSecret(password: string, salt: Buffer, iterations = 4096): string {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const mac = (key: Buffer, text: string) => createHmac("sha256", key).update(text).digest();
  const stored = createHash("sha256").update(mac(salted, "Client Key")).digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${mac(salted, "Server Key").toString("base64")}`;
}
export const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** PART=2,3 runs only those parts of a probe, so parts that do not depend on each other can run on machines of their own. */
const PARTS = process.env.PART ? process.env.PART.split(",") : null;
export const part = (n: number) => !PARTS || PARTS.includes(String(n));
/** SMALL=1: a small run, to see that a probe works. Its numbers mean nothing. */
export const SMALL = process.env.SMALL === "1";

// The driver rejects twice when a sign-in is refused or a connection is ended, once with nobody left to hear it. Those a
// probe causes on purpose; anything else unheard ends the probe with an error.
process.on("unhandledRejection", (e: any) => {
  if (e?.code === "28P01" || e?.code === "57P01" || String(e?.code).startsWith("CONNECTION_")) return;
  console.log("an error nobody caught:", e);
  process.exit(1);
});

/** The last line of every probe; run.sh looks for it. */
export function done(): never {
  console.log("\ndone");
  process.exit(0);
}
