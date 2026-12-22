// Throwaway probe: a keyed check on the server's notifications. The product's own pub/sub (packages/adapters/src/
// pubsub.ts, unchanged) runs over a notifier that signs each payload it sends and drops each one it hears without a
// right signature. What that adds to one notification, whether one sent by the apps' login role is dropped, and what
// becomes of the outbox's wake, which a trigger sends with no key.
// Usage: PRODUCT_DIR=<a checkout of the product> ./run.sh d4-notify <super|managed>
import { createHmac } from "node:crypto";
import postgres from "../remedies/node_modules/postgres";
import { app, appsUrl, attempt, BOOT_ROLE, type Db, deriveKey, dist, done, fresh, header, open, part, raw, resetCall, row, sameBytes, section, setup, sleep, SMALL, stat, timed, url } from "./lib";

const PRODUCT = process.env.PRODUCT_DIR;
if (!PRODUCT) throw new Error("PRODUCT_DIR is not set");
type Notifier = {
  listen(channel: string, on: (payload: string) => void, onListen?: () => void): Promise<() => Promise<void>>;
  notify(channel: string, payload: string): Promise<void>;
  notifyMany?(channel: string, payloads: string[]): Promise<void>;
  restart?(): Promise<void>;
  close?(): Promise<void>;
};
const { createPostgresPubSub, postgresJsNotifier } = await import(`${PRODUCT}/packages/adapters/src/pubsub.ts`);
const CHANNEL = "agenteschat_events";
const WAKE = '{"t":"system:outbox-wake","e":{"type":"wake"}}'; // word for word what the trigger of migration outbox_wake sends
const REPS = SMALL ? 3 : 7;

// The signature is the payload's last field, so a server without the check still reads the message, and the topic is
// still its first bytes: {"t":"…","e":{…},"k":"<22 characters>"}. 128 bits of an HMAC-SHA256.
const TAIL = 30; // ,"k":" + 22 + "}
const macOf = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest().subarray(0, 16);
export const sign = (key: Buffer, body: string) => `${body.slice(0, -1)},"k":"${macOf(key, body).toString("base64url")}"}`;
/** The payload without its signature, or null when that is missing or wrong. */
export function check(key: Buffer, payload: string): string | null {
  const cut = payload.length - TAIL;
  if (cut < 1 || payload.slice(cut, cut + 6) !== ',"k":"') return null;
  const body = `${payload.slice(0, cut)}}`;
  return sameBytes(Buffer.from(payload.slice(cut + 6, -2), "base64url"), macOf(key, body)) ? body : null;
}
const keyed = (inner: Notifier, key: Buffer, opts: { wake?: boolean; onDrop?: (p: string) => void } = {}): Notifier => ({
  ...inner,
  listen: (channel, on, onListen) =>
    inner.listen(channel, (payload) => {
      if (opts.wake && payload === WAKE) return on(payload);
      const body = check(key, payload);
      if (body === null) opts.onDrop?.(payload);
      else on(body);
    }, onListen),
  notify: (channel, payload) => inner.notify(channel, sign(key, payload)),
  notifyMany: (channel, payloads) => inner.notifyMany!(channel, payloads.map((p) => sign(key, p))),
});

const KEY = deriveKey("a-made-up-server-key-of-a-test", "notify-check");
await fresh();
const db = await open();
const boot = await open(url(BOOT_ROLE));
await header(db, "The keyed check on the server's notifications");
await setup(db);
await app(db, "a1", ["create table t (id int primary key, v text)"]);
const client = () => postgres(url(), { max: 5, onnotice: () => {} });
const replica = async (key: Buffer | null, opts: Parameters<typeof keyed>[2] = {}) => {
  const c = client();
  const inner = postgresJsNotifier(c, () => postgres(url(), { max: 1, onnotice: () => {} })) as Notifier;
  const pubsub = await createPostgresPubSub(key ? keyed(inner, key, opts) : inner);
  return { pubsub, close: async () => { await pubsub.close(); await c.end({ timeout: 2 }); } };
};
const event = (bytes: number) => ({ type: "message.created", channelId: "c".repeat(26), text: "x".repeat(Math.max(1, bytes - 90)) });

if (part(1)) {
  section("1. The signature alone, in the server's process");
  row("payload", "signing", "checking a right one", "refusing one with no signature", "refusing one with a wrong signature", "the JSON read and written, which the product does anyway", "bytes added");
  for (const size of [150, 1000, 7800]) {
    const body = JSON.stringify({ t: `channel:${"c".repeat(26)}`, e: event(size) });
    const good = sign(KEY, body);
    const wrong = `${good.slice(0, -8)}AAAAAA"}`;
    if (check(KEY, good) !== body || check(KEY, body) !== null || check(KEY, wrong) !== null) throw new Error("the check itself is wrong");
    const n = SMALL ? 2000 : 50000;
    const each = (work: () => unknown) => {
      for (let i = 0; i < n / 5; i++) work();
      const xs: number[] = [];
      for (let r = 0; r < REPS; r++) {
        const t = performance.now();
        for (let i = 0; i < n; i++) work();
        xs.push(((performance.now() - t) * 1000) / n);
      }
      return stat(xs, "µs");
    };
    row(`${Buffer.byteLength(body)} bytes`, each(() => sign(KEY, body)), each(() => check(KEY, good)), each(() => check(KEY, body)), each(() => check(KEY, wrong)), each(() => JSON.stringify(JSON.parse(body))), good.length - body.length);
  }

  section("2. One notification through PostgreSQL, sent by one server and heard by another");
  row("payload", "check", "sent to heard", "10,000 at once, all heard after");
  // PostgreSQL wakes the listeners of a channel one after another, so where a connection stands among them counts. So
  // each turn opens the two servers it needs and no others, in another order each time, and one arm is there twice.
  for (const size of [150, 1000]) {
    const one: Record<string, number[]> = { without: [], with: [], "without, once more": [] };
    const many: Record<string, number[]> = { without: [], with: [], "without, once more": [] };
    const N = SMALL ? 500 : 9000; // the pub/sub queues at most 10,000
    for (let rep = 0; rep < REPS; rep++)
      for (let turn = 0; turn < 3; turn++) {
        const name = ["without", "with", "without, once more"][(turn + rep) % 3]!;
        const topic = "one:topic";
        const a = await replica(name === "with" ? KEY : null), b = await replica(name === "with" ? KEY : null);
        await sleep(100);
        for (let i = 0; i < (SMALL ? 20 : 300); i++) {
          const t = performance.now();
          await new Promise<void>((r) => {
            const off = b!.pubsub.subscribe(topic, () => (off(), r()));
            void a!.pubsub.publish(topic, event(size));
          });
          one[name]!.push(performance.now() - t);
        }
        let heard = 0;
        const t = performance.now();
        await new Promise<void>((r) => {
          const off = b!.pubsub.subscribe(topic, () => { if (++heard === N) (off(), r()); });
          for (let i = 0; i < N; i++) void a!.pubsub.publish(topic, { ...event(size), n: i });
        });
        many[name]!.push(((performance.now() - t) / N) * 10000);
        await a.close();
        await b.close();
      }
    for (const name of ["without", "with", "without, once more"]) row(`${size} bytes`, name, dist(one[name]!), stat(many[name]!));
  }
}

if (part(2)) {
  section("3. What a listener takes");
  const dropped: string[] = [];
  const server = await replica(KEY, { onDrop: (p) => dropped.push(p) });
  const plain = await replica(null);
  const heard: string[] = [], heardPlain: string[] = [];
  const TOPIC = "org:o1";
  server.pubsub.subscribe(TOPIC, (e: any) => heard.push(e.who));
  plain.pubsub.subscribe(TOPIC, (e: any) => heardPlain.push(e.who));
  const login = postgres(appsUrl(), { max: 1, onnotice: () => {} });
  const apps = await open(appsUrl());
  const payload = (who: string) => JSON.stringify({ t: TOPIC, e: { type: "member.removed", who } });
  // What a right one looks like on the wire, to replay it.
  let caught = "";
  const ear = await login.listen(CHANNEL, (p: string) => { if (p.includes('"the server"')) caught = p; });
  await sleep(200);
  const other = await replica(KEY);
  await other.pubsub.publish(TOPIC, { type: "member.removed", who: "the server" });
  await sleep(400);
  const tries: [string, () => Promise<unknown>][] = [
    ["the apps' login role, a payload shaped as the server's", () => login.notify(CHANNEL, payload("login, no signature"))],
    ["the same with a made-up signature", () => login.notify(CHANNEL, `${payload("login, made-up signature").slice(0, -1)},"k":"${"A".repeat(22)}"}`)],
    ["the same with the signature of another payload", () => login.notify(CHANNEL, `${payload("login, signature of another").slice(0, -1)},"k":"${caught.slice(-24, -2)}"}`)],
    ["the same signed with another key", () => login.notify(CHANNEL, sign(deriveKey("another key", "notify-check"), payload("login, another key")))],
    ["a statement of an app that got past the list, inside the function", () => raw(apps, "a1", `select pg_notify('${CHANNEL}', '${payload("a statement")}')`, { how: "jrows" }).then((r) => { if (!r.ok) throw new Error(r.reason); })],
    ["a right one heard on the channel by the login role's own connection and sent again as it was", () => (caught ? login.notify(CHANNEL, caught) : Promise.reject(new Error("nothing was heard")))],
  ];
  row("sent by", "what", "sending it", "a server without the check", "a server with it");
  row("the server", "a signed one", "ran", heardPlain.length ? "DELIVERED" : "not delivered", heard.length ? "delivered" : "NOT DELIVERED");
  for (const [what, send] of tries) {
    heard.length = heardPlain.length = 0;
    const r = await attempt(send);
    await sleep(300);
    row("not the server", what, r.ok ? "ran" : `refused: ${r.error}`, heardPlain.length ? "DELIVERED" : "not delivered", heard.length ? "DELIVERED" : "dropped");
  }
  // Can a statement, with no connection of its own to read, learn a right one?
  for (const [what, sql] of [["LISTEN inside the function", `listen ${CHANNEL}`], ["the texts of the server's own statements, from pg_stat_activity", "select count(*) as n from pg_stat_activity where query like '%pg_notify%' or query like '%NOTIFY%'"]] as const) {
    const c = await open(url());
    await c.q(`select pg_notify('${CHANNEL}', $1)`, [sign(KEY, payload("a last statement"))]);
    const r = await raw(apps, "a1", sql, { how: "jrows", rows: sql.startsWith("select") });
    row("an app's statement tries to read one", what, r.ok ? `ran ${JSON.stringify(r.rows ?? "")}` : `refused: ${r.reason}`);
    await c.close();
    await resetCall(apps);
  }
  await ear.unlisten();

  section("4. The outbox's wake, which a trigger sends without a key");
  const wakes = { without: 0, with: 0, let: 0 };
  const lets = await replica(KEY, { wake: true });
  plain.pubsub.subscribe("system:outbox-wake", () => wakes.without++);
  server.pubsub.subscribe("system:outbox-wake", () => wakes.with++);
  lets.pubsub.subscribe("system:outbox-wake", () => wakes.let++);
  await db.exec("create table public.outbox_like (id int generated always as identity primary key, v int); create function public.outbox_like_wake() returns trigger language plpgsql as $$ begin perform pg_notify('agenteschat_events', '{\"t\":\"system:outbox-wake\",\"e\":{\"type\":\"wake\"}}'); return null; end $$; create trigger w after insert on public.outbox_like for each row execute function public.outbox_like_wake()");
  for (let i = 0; i < 10; i++) await db.q("insert into public.outbox_like (v) select g from generate_series(1, 100) g");
  await sleep(500);
  row("10 transactions of 100 jobs each: wakes heard", `a server without the check ${wakes.without}`, `with it ${wakes.with}`, `with it, that one fixed payload let through unsigned ${wakes.let}`);
  wakes.without = wakes.with = wakes.let = 0;
  const flood = await raw(apps, "a1", `select count(pg_notify('${CHANNEL}', '${WAKE}')) as n from generate_series(1, 100000)`, { how: "jrows" });
  await sleep(500);
  row("an app's statement sends that payload 100,000 times", flood.ok ? "ran" : `refused: ${flood.reason}`, `heard by a server that lets it through: ${wakes.let}`);
  await resetCall(apps);

  section("5. A flood of forged ones, all different");
  const N = SMALL ? 2000 : 50000;
  for (const [name, r] of [["without the check", plain], ["with it", server]] as const) {
    const took: number[] = [];
    const lag: number[] = [];
    for (let rep = 0; rep < (SMALL ? 2 : 5); rep++) {
      // The other server is closed to each run's cost only by its own connection: both hear every notification.
      const mark = new Promise<void>((done) => { const off = r.pubsub.subscribe("mark", () => (off(), done())); });
      took.push(await timed(() => apps.q("select count(*) from (select pg_notify($1, $2 || g || '\"}}') from generate_series(1, $3::int) g) x", [CHANNEL, `{"t":"${TOPIC}","e":{"type":"x","who":"`, N])));
      const t = performance.now();
      await (name === "with it" ? other : plain).pubsub.publish("mark", { type: "mark" });
      await mark;
      lag.push(performance.now() - t);
      heard.length = heardPlain.length = dropped.length = 0;
    }
    row(`${N} forged, ${name}`, `sent in ${stat(took)}`, `the server's own next one heard after ${stat(lag)}`);
  }
  for (const r of [plain, server, other, lets]) await r.close();
  await login.end({ timeout: 1 });

  section("6. Two versions of the server side by side");
  const old = await replica(null), now = await replica(KEY);
  let a = 0, b = 0;
  old.pubsub.subscribe("v", () => a++);
  now.pubsub.subscribe("v", () => b++);
  await now.pubsub.publish("v", { type: "from the new" });
  await sleep(300);
  row("sent by the new one, with a signature", `heard by the old one: ${a}`, `by the new one: ${b}`);
  a = b = 0;
  await old.pubsub.publish("v", { type: "from the old" });
  await sleep(300);
  row("sent by the old one, without", `heard by the old one: ${a}`, `by the new one: ${b}`);
  await old.close();
  await now.close();
}
done();
