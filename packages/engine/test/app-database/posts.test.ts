/**
 * An app's posts and the answers under them on a real PostgreSQL (ADR 0409 §10, ADR 0406 §6), where only a lock decides: a
 * minute's posts asked for at once, answers written, changed and told of on two servers, one written as its post is deleted,
 * and a channel that several apps read, one of which loses it meanwhile. Run by `scripts/app-database-test.sh`; skipped
 * without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  APP_MESSAGES_A_MINUTE,
  APP_POSTS_A_MINUTE,
  type AppRefusal,
  createMemoryRateLimiter,
} from "@agenteschat/adapters";
import { and, createDatabase, type DatabaseHandle, eq, inArray, isNull, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import {
  type AppMessageDeps,
  appAccess,
  changeAppAccess,
  createAppAccounts,
  createAppMessages,
  createLocalKeyWrapper,
  decideReachRequest,
  MESSAGE_JOB,
  processOutbox,
  setAppsOn,
  submitAppVersion,
} from "../../src/index";
import { deletePost, makePost } from "../../src/workspace-apps/posts/post";
import { carry } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "apps_posts";
const { channels, messages, workspaceAppHeard: heard, workspaceAppPosts: posts, workspaceApps } = schema;

const POSTS = {
  "migrations/0001_told.sql":
    "create table told (id bigint generated always as identity primary key, message uuid not null, what text not null);",
  "index.ts": `import { defineApp, need } from "@agenteschat/app";
export default defineApp({ name: "Posts", description: "Posts", language: "en", tools: {},
  needs: { results: need.channel({ label: "Results", post: true }) },
  on: { message: async (ctx, message) => {
    await ctx.sql.exec("insert into told (message, what) values ($1, $2)", message.id, message.change ?? message.text);
  } } });
`,
};
/** It hears all that is said in a channel, by two Needs. */
const READS = {
  ...POSTS,
  "index.ts": `import { defineApp, need } from "@agenteschat/app";
const room = (label: string) => need.channel({ label, read: "from_now" });
export default defineApp({ name: "Reads", description: "Reads", language: "en", tools: {},
  needs: { room: room("Room"), same: room("The same room") },
  on: { message: async (ctx, message) => {
    await ctx.sql.exec("insert into told (message, what) values ($1, $2)", message.id, message.change ?? message.text);
  }, takenBack: async (ctx, what) => {
    await ctx.sql.exec("insert into told (message, what) values ($1, $2)", crypto.randomUUID(), "lost " + ("need" in what && what.need));
  } } });
`,
};
/** The same, that writes down that it began, and by which Needs each came only some time after. */
const SLOWLY = {
  ...READS,
  "index.ts": READS["index.ts"].replace(
    `await ctx.sql.exec("insert into told (message, what) values ($1, $2)", message.id, message.change ?? message.text)`,
    `const down = (what: string) => ctx.sql.exec("insert into told (message, what) values ($1, $2)", message.id, what);
    await down("began");
    await new Promise((done) => setTimeout(done, 400));
    await down(message.ways.map(({ need }) => need).join())`,
  ),
};
const PLACE = { need: "results", is: "channel", label: "Results", posts: true, reads: false } as const;

let admin: DatabaseHandle;
let handles: DatabaseHandle[] = [];
const servers: (Awaited<ReturnType<typeof carry>> & {
  deps: AppMessageDeps;
  hears: ReturnType<typeof createAppMessages>;
})[] = [];
let orgId: string;
let userId: string;
const first = () => servers[0] as (typeof servers)[number];
const db = () => (handles[0] as DatabaseHandle).db;

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handles = [1, 2].map(() => createDatabase({ url: at.href, poolMax: 12 }));
  await handles[0]?.migrate();
  const [org] = await db().insert(schema.organizations).values({ name: "Acme" }).returning();
  orgId = org?.id as string;
  userId = crypto.randomUUID();
  await db().insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await db().insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  const keyWrappers = [createLocalKeyWrapper("the secret of a test's server, thirty-two or more")];
  for (const handle of handles) {
    const carried = await carry(handle, at.href);
    const { blobs, sandbox, databases, executions } = carried;
    const deps = {
      ...{ db: handle.db, blobs, appSandbox: sandbox, appDatabases: databases, keyWrappers },
      ...{ accounts: createAppAccounts({ db: handle.db, keyWrappers }), executions: executions.deps },
      rateLimiter: createMemoryRateLimiter(),
    } as AppMessageDeps;
    servers.push({ ...carried, deps, hears: createAppMessages(deps) });
  }
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  for (const server of servers) await server.close();
  for (const handle of handles) await handle.close();
  await admin?.close();
});

let made = 0;
/** An app that may post in a channel of its own, or one of this source, in this channel. */
async function appOf(files: Record<string, string> = POSTS, room?: string) {
  const handle = `posts-${++made}`;
  const [channel] = room
    ? [{ id: room }]
    : await db().insert(channels).values({ orgId, name: handle }).returning({ id: channels.id });
  const [app] = await db()
    .insert(workspaceApps)
    .values({ orgId, handle, name: handle, ownerUserId: userId })
    .returning({ id: workspaceApps.id, orgId: workspaceApps.orgId });
  if (!app || !channel) throw new Error("no app");
  const its = { ...first().deps, rateLimiter: createMemoryRateLimiter() } as unknown as Parameters<
    typeof decideReachRequest
  >[0] &
    Parameters<typeof submitAppVersion>[0];
  const kept = await submitAppVersion(its, {
    ...{ orgId, appId: app.id, base: null, files: source(files), message: "First", by: { userId } },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  const asking = { orgId, userId, app: app.id };
  const { request } = await appAccess(db(), asking);
  if (!request) throw new Error("nothing is asked");
  await decideReachRequest(
    its,
    { ...asking, request: request.id },
    request.pieces.map(({ id }) => ({ id, place: { channel: channel.id } })),
  );
  const on = (n: number) =>
    ({
      ...(servers[n % servers.length] as (typeof servers)[number]).deps,
      rateLimiter: createMemoryRateLimiter(),
    }) as unknown as Parameters<typeof makePost>[0];
  const post = async (n: number): Promise<string> =>
    JSON.parse(await makePost(on(n), app, { text: `Result ${n}`, files: [] }, { place: PLACE })).id;
  const takeBack = (n: number, id: string) => deletePost(on(n), app, id, { place: PLACE });
  /** Its code was told of these, in the order it kept them. */
  const told = async (): Promise<[string, string][]> => {
    const query = { text: "select message::text, what from told order by id", values: [] };
    return JSON.parse(await first().databases.run(app, [query], { readOnly: true }))[0].rows;
  };
  const lose = (...placesOut: string[]) => changeAppAccess(on(0) as never, asking, { changes: [], placesOut });
  return { app, channelId: channel.id, post, takeBack, told, lose };
}
const many = <T>(n: number, each: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: n }, (_, i) => each(i)));
/** Both servers' workers, until `isDone`. */
const work = (isDone: () => Promise<boolean>) =>
  Promise.all(
    servers.map(async ({ hears }, i) => {
      while (!(await isDone())) {
        await hears.tick();
        const jobs = { [MESSAGE_JOB]: hears.run };
        if ((await processOutbox(db(), jobs, { workerId: `server-${i}`, batchSize: 5 })) === 0) await Bun.sleep(5);
      }
    }),
  );

describe.if(SERVER !== undefined)("an app's posts on two servers", () => {
  test("sixty asked for at once: a minute's are posted, and each of the rest is told to wait", async () => {
    const { app, channelId, post } = await appOf();
    const asked = await many(60, (n) => post(n).catch((error: AppRefusal) => error.failure.code));
    expect(asked.filter((one) => one === "rate_limited")).toHaveLength(60 - APP_POSTS_A_MINUTE);
    expect(await db().$count(posts, eq(posts.appId, app.id))).toBe(APP_POSTS_A_MINUTE);
    expect(await db().$count(messages, eq(messages.channelId, channelId))).toBe(APP_POSTS_A_MINUTE);
  }, 60_000);

  test("an answer written as its post is deleted stands under the post's place, whichever came first", async () => {
    const { app, channelId, post, takeBack } = await appOf();
    const ids = await many(APP_POSTS_A_MINUTE, post);
    const values = { orgId, channelId, authorType: "person" as const, authorUserId: userId, body: "Thanks" };
    await many(ids.length, async (n) => {
      const threadId = ids[n] as string;
      await Promise.all([
        takeBack(n, threadId),
        Bun.sleep(n % 6).then(() =>
          db()
            .insert(messages)
            .values({ ...values, threadId }),
        ),
      ]);
    });
    const left = await db()
      .select({ id: messages.id, body: messages.body, meta: messages.meta })
      .from(messages)
      .where(and(eq(messages.channelId, channelId), isNull(messages.threadId), isNull(messages.deletedAt)));
    expect(left.map(({ id }) => id).sort()).toEqual([...ids].sort());
    for (const one of left)
      expect(one).toMatchObject({
        body: "This message was deleted.",
        meta: { bodyCode: "post_deleted", app: { id: app.id, workspace: true }, readOutside: true },
      });
    expect(await db().$count(heard, eq(heard.appId, app.id))).toBe(0);
  }, 60_000);

  test("each answer is told once, and once more if it changed after, while both servers tell them as they are written", async () => {
    const { app, channelId, post, told: toldOf } = await appOf();
    const threadId = await post(0);
    const answers: string[] = [];
    let isOver = false;
    const write = async () => {
      for (let i = 0; i < 20; i++) {
        const said = await many(6, async (n) => {
          const values = { orgId, channelId, threadId, authorType: "person" as const, authorUserId: userId };
          const [one] = await db()
            .insert(messages)
            .values({ ...values, body: `answer ${i}.${n}` })
            .returning({ id: messages.id });
          return one?.id as string;
        });
        answers.push(...said);
        // Some change at once, told of already or not.
        await db()
          .update(messages)
          .set({ body: "changed" })
          .where(inArray(messages.id, said.slice(0, 2)));
      }
      isOver = true;
    };
    await Promise.all([write(), work(async () => isOver && (await db().$count(heard, eq(heard.appId, app.id))) === 0)]);
    const rows = await toldOf();
    for (const [i, id] of answers.entries()) {
      const told = rows.filter(([message]) => message === id).map(([, what]) => what);
      const text = `answer ${Math.floor(i / 6)}.${i % 6}`;
      // One that changed is told as it is by then, or as it was and then that it changed.
      if (i % 6 < 2) expect([["changed"], [text, "edited"], ["changed", "edited"]]).toContainEqual(told);
      else expect(told).toEqual([text]);
    }
  }, 120_000);

  /** Said in the channel by a person, one after the other. */
  const say = async (channelId: string, n: number) =>
    (
      await db()
        .insert(messages)
        .values(
          Array.from({ length: n }, (_, i) => ({
            ...{ orgId, channelId, authorType: "person" as const, authorUserId: userId, body: `said ${i}` },
          })),
        )
        .returning({ id: messages.id })
    ).map(({ id }) => id);
  const waits = async (...apps: { app: { id: string } }[]) =>
    (await db().$count(
      heard,
      inArray(
        heard.appId,
        apps.map(({ app }) => app.id),
      ),
    )) > 0;

  test("three apps that read one channel are each told of each message once, and one that loses it is told that, once", async () => {
    const one = await appOf(READS);
    const apps = [one, await appOf(READS, one.channelId), await appOf(READS, one.channelId)];
    const loser = apps[2] as typeof one;
    const all: string[] = [];
    let isOver = false;
    const write = async () => {
      for (let i = 0; i < 15; i++) {
        const said = (await many(4, () => say(one.channelId, 1))).flat();
        all.push(...said);
        const gone = db()
          .update(messages)
          .set({ deletedAt: new Date() })
          .where(eq(messages.id, said[0] as string));
        await Promise.all([gone, i === 7 ? loser.lose("room", "same") : null]);
      }
      isOver = true;
    };
    const { workspaceAppTakenBack: lost } = schema;
    const isDone = async () => isOver && !(await waits(...apps)) && (await db().$count(lost)) === 0;
    await Promise.all([write(), work(isDone)]);
    for (const { told } of apps.slice(0, 2)) {
      const rows = await told();
      for (const [i, id] of all.entries()) {
        const its = rows.filter(([message]) => message === id).map(([, what]) => what);
        if (i % 4 === 0) expect([["deleted"], ["said 0", "deleted"]]).toContainEqual(its);
        else expect(its).toEqual(["said 0"]);
      }
    }
    const rows = await loser.told();
    const at = rows.findIndex(([, what]) => what.startsWith("lost"));
    // Nothing of the channel comes once it was told that it lost it.
    expect(
      rows
        .slice(at)
        .map(([, what]) => what)
        .sort(),
    ).toEqual(["lost room", "lost same"]);
    expect(at).toBeLessThanOrEqual(33);
  }, 120_000);

  test("an app is told that it lost a Need once the other server is through with what came by it, and hears nothing meanwhile", async () => {
    const app = await appOf(SLOWLY);
    let isOver = false;
    const write = async () => {
      await say(app.channelId, 1);
      while ((await app.told()).length === 0) await Bun.sleep(5);
      await app.lose("same");
      await say(app.channelId, 3);
      isOver = true;
    };
    await Promise.all([write(), work(async () => isOver && !(await waits(app)))]);
    const rows = (await app.told()).map(([, what]) => what).filter((what) => what !== "began");
    expect(rows).toEqual(["room,same", "lost same", "room", "room", "room"]);
  }, 60_000);

  test("a channel with more than a minute's messages takes no other app's turn, and what is over waits for the next", async () => {
    const [busy, quiet] = [await appOf(READS), await appOf(READS)];
    const rateLimiter = createMemoryRateLimiter();
    for (const { deps } of servers) Object.assign(deps, { rateLimiter });
    await say(busy.channelId, APP_MESSAGES_A_MINUTE + 50);
    const [asked] = await say(quiet.channelId, 1);
    let before = -1;
    await work(async () => {
      if (before < 0 && !(await waits(quiet))) before = (await busy.told()).length;
      return (await db().$count(heard, eq(heard.appId, busy.app.id))) <= 50;
    });
    expect(await quiet.told()).toEqual([[asked as string, "said 0"]]);
    expect(before).toBeLessThan(60);
    await Promise.all(servers.map(({ hears }) => hears.tick()));
    expect(await db().$count(heard, and(eq(heard.appId, busy.app.id), isNull(heard.queuedAt)))).toBe(50);
    expect(new Set((await busy.told()).map(([id]) => id)).size).toBe(APP_MESSAGES_A_MINUTE);
  }, 120_000);
});
