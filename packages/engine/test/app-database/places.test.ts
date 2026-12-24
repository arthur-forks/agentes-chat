/**
 * What an app is told changed in its places (ADR 0409 §6), on a real PostgreSQL: many writers at once, and transactions that
 * end in another order than they began. Run by `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createDatabase, type Database, type DatabaseHandle, eq, schema, sql } from "@agenteschat/db";
import { type Changed, changesOf, sinceNow } from "../../src/workspace-apps/places/changes";
import { AS_ITSELF, type BoundPlace, placeFor } from "../../src/workspace-apps/places/readable";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "apps_places";
const { messages, workspaceAppBoundPlaces: places } = schema;
let admin: DatabaseHandle;
let handle: DatabaseHandle;
let app: { id: string; orgId: string };
let channelId: string;
let place: BoundPlace;
const db = () => handle.db;

beforeAll(async () => {
  if (!SERVER) return;
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handle = createDatabase({ url: at.href, poolMax: 24 });
  await handle.migrate();
  const [org] = await db().insert(schema.organizations).values({ name: "Acme" }).returning();
  const orgId = org?.id as string;
  const [channel] = await db().insert(schema.channels).values({ orgId, name: "requests" }).returning();
  channelId = channel?.id as string;
  const [made] = await db().insert(schema.workspaceApps).values({ orgId, handle: "reads", name: "Reads" }).returning();
  app = { id: made?.id as string, orgId };
  await bind();
}, 120_000);
afterAll(async () => {
  await handle?.close();
  await admin?.close();
});

async function bind() {
  await db().insert(places).values({ orgId: app.orgId, appId: app.id, need: "room", kind: "channel", channelId });
  place = await placeFor(db(), app, AS_ITSELF, { need: "room", is: "channel", label: "" });
}
const said = (on: Pick<Database, "insert">, body: string) =>
  on.insert(messages).values({ orgId: app.orgId, channelId, authorType: "app", body }).returning();
const since = () => sinceNow(db(), place, "message");
type Told = Extract<Changed<"message">, { startOver: false }>;
const changes = async (from: string): Promise<Told> => {
  const heard = await changesOf(db(), app, place, "message", from);
  if (heard.startOver) throw new Error("it starts over");
  return heard;
};
/** Runs `inside` in a transaction that stays open until `end` is called. */
function held(inside: (tx: Pick<Database, "insert" | "update" | "delete">) => Promise<unknown>) {
  const { promise: ending, resolve: end } = Promise.withResolvers<void>();
  const { promise: begun, resolve: began } = Promise.withResolvers<void>();
  const over = db().transaction(async (tx) => {
    await inside(tx);
    began();
    await ending;
  });
  return {
    begun,
    end: () => {
      end();
      return over;
    },
  };
}

describe.skipIf(!SERVER)("what changed, on a real PostgreSQL", () => {
  test("one that is committed after a later one was told of is told of too", async () => {
    let from = await since();
    const slow = held((tx) => said(tx, "slow"));
    await slow.begun;
    await said(db(), "quick");
    const before = await changes(from);
    from = before.since;
    await slow.end();
    const after = await changes(from);
    expect([...before.changed, ...after.changed].map(({ text }) => text).sort()).toEqual(["quick", "slow"]);
  });

  test("one that was being written as the place was given makes the app read the list again", async () => {
    await db().delete(places).where(eq(places.appId, app.id));
    const early = held((tx) => said(tx, "early"));
    await early.begun;
    await bind();
    const from = await since();
    await early.end();
    expect(await changesOf(db(), app, place, "message", from)).toEqual({ startOver: true });
    // Read again, and from there on nothing is passed over.
    const again = await since();
    await said(db(), "next");
    expect((await changes(again)).changed.map(({ text }) => text)).toEqual(["next"]);
  });

  test("with many writers at once none is missed, and none is told twice but for having changed again", async () => {
    let from = await since();
    let isWriting = true;
    const wrote = new Set<string>();
    const writers = Array.from({ length: 16 }, async (_, w) => {
      for (let i = 0; i < 40; i++)
        await db().transaction(async (tx) => {
          const [one] = await said(tx, `${w}.${i}`);
          wrote.add(one?.id as string);
          // Each ends when it will, as real ones do.
          await tx.execute(sql`select pg_sleep(${Math.random() * 0.01})`);
        });
    });
    const told: string[] = [];
    const read = async () => {
      for (;;) {
        const heard = await changes(from);
        told.push(...heard.changed.map(({ id }) => id));
        from = heard.since;
        if (!isWriting && !heard.more) return;
      }
    };
    const reading = read();
    await Promise.all(writers);
    isWriting = false;
    await reading;
    await read();
    expect(new Set(told)).toEqual(wrote);
    expect(told.length).toBe(wrote.size);
  }, 60_000);

  test("of a database that was restored since, whose transactions count from less, it starts over", async () => {
    const parts = JSON.parse(Buffer.from(await since(), "base64url").toString());
    parts[2] = String(BigInt(parts[2]) + 1_000_000n);
    const from = Buffer.from(JSON.stringify(parts)).toString("base64url");
    expect(await changesOf(db(), app, place, "message", from)).toEqual({ startOver: true });
  });
});
