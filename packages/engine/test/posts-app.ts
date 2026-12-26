/** A Workspace app that posts in a channel and hears the answers, for the tests of its posts (ADR 0409 §10). */
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { and, asc, eq, isNull, schema } from "@agenteschat/db";
import {
  APP_HALTED_JOB,
  type AppMessageDeps,
  appChanged,
  createAppMessages,
  drainOutbox,
  MESSAGE_JOB,
  type ReachApproval,
  type ReachPieceView,
  tellOfHaltedNow,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { executionsApp, type executionsSandbox } from "./executions-app";
import type { Fixture } from "./fixtures";
import { channel, file, message, placesSource } from "./places-app";

/** It posts in one channel and reads nothing else there, and reads and posts in another. */
export const POSTS = `
  results: need.channel({ label: "Results", post: true }),
  desk: need.channel({ label: "The desk", post: true, read: "history" }),`;
/** What came to its message handler, as it was given it. */
export const HEARS = `on: { message: async (ctx, message) => {
    const { rows } = await ctx.sql.exec<{ what: string }>("select what from notes where what like $1 order by id desc limit 1", '{"fail"%');
    const { fail } = JSON.parse(rows[0]?.what ?? "{}");
    if (fail) throw new Error(fail);
    const says = (what: string) => ctx.sql.exec("select 1 from notes where what = $1", what);
    if ((await says('{"waits":true}')).rows.length > 0) {
      await ctx.sql.exec("insert into notes (what) values ($1)", '{"waits":"begun"}');
      while ((await says('{"waits":false}')).rows.length === 0) await new Promise((done) => setTimeout(done, 20));
    }
    await ctx.sql.exec("insert into notes (what) values ($1)", JSON.stringify(message));
  }, takenBack: async (ctx, what) => {
    const { rows } = await ctx.sql.exec<{ what: string }>("select what from notes where what like $1 order by id desc limit 1", '{"clears"%');
    const { clears = true } = JSON.parse(rows[0]?.what ?? "{}");
    if (!clears) throw new Error("It has no such table");
    await ctx.sql.exec("insert into notes (what) values ($1)", "taken back: " + JSON.stringify(what));
  } },`;

/** It reads nothing, and hears what is answered to its posts alone. */
const ONLY_POSTS = `
  results: need.channel({ label: "Results", post: true }),`;
/** It reads one channel by two Needs, in one of which it posts too, and another with its history. */
export const READS = `
  results: need.channel({ label: "Results", post: true, read: "from_now" }),
  again: need.channel({ label: "The same channel", read: "from_now" }),
  desk: need.channel({ label: "The desk", read: "history" }),`;

export type PostsApp = Awaited<ReturnType<typeof postsApp>>;

export async function postsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  { needs = POSTS, more = "" }: { needs?: string; more?: string } = {},
) {
  const made: Record<string, string> = {};
  const files = placesSource(needs);
  files["index.ts"] = files["index.ts"].replace("needs: {", `${more} needs: {`);
  const a = await executionsApp(
    sandbox,
    files,
    undefined,
    (f) => f.artifactDeps.blobs,
    async (f, pieces) => {
      made.results = (await channel(f, { name: "results" })).id;
      made.desk = (await channel(f, { name: "desk" })).id;
      return pieces.map((piece) => bindAs(piece, made));
    },
  );
  const { f } = a;
  let ahead = 0;
  const now = () => new Date(Date.now() + ahead);
  // Told of as it posts, and on this test's clock.
  Object.assign(a.deps.places as object, { pubsub: f.pubsub, now });
  const act = (code: string) => a.call("act", { code });
  const { results, desk } = made as { results: string; desk: string };
  return {
    ...{ a, f, act, results, desk, now },
    look: (code: string) => a.call("look", { code }),
    /** What it posted this minute, and changed, counts no more. */
    freshMinute() {
      Object.assign(a.deps.places as object, { rateLimiter: createMemoryRateLimiter() });
      ahead += 61_000;
    },
    /** What the code was told: the error it could catch, or what it gave. */
    heard: (code: string) =>
      act(`try { return { gave: await (async () => { ${code} })() }; } catch (error) {
        return { name: error.name, code: error.code, what: error.what, reason: error.reason, message: error.message }; }`),
    said: (over: Partial<typeof schema.messages.$inferInsert> & { body: string }) =>
      message(f, { channelId: results, ...over }),
    file: (over: Parameters<typeof file>[1] = {}) => file(f, over),
    channel: (over: Partial<typeof schema.channels.$inferInsert>) => channel(f, over),
    /** The channel's messages as they are kept, those in threads among them, oldest first. */
    kept: (channelId = results) =>
      f.db
        .select()
        .from(schema.messages)
        .where(and(eq(schema.messages.channelId, channelId), isNull(schema.messages.deletedAt)))
        .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id)),
    /** The jobs that wait in the outbox, by kind. */
    jobs: async () =>
      (await f.db.select({ kind: schema.outbox.kind }).from(schema.outbox).where(eq(schema.outbox.status, "pending")))
        .map(({ kind }) => kind)
        .sort(),
  };
}

export type HearingApp = Awaited<ReturnType<typeof hearingApp>>;

/** The same, that posts in one channel and hears the answers, with its messages worked as the server would. */
export async function hearingApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  { needs = ONLY_POSTS, more = HEARS }: { needs?: string; more?: string } = {},
) {
  const p = await postsApp(sandbox, { needs, more });
  const { a, f } = p;
  const { messages, settle } = hearing(a);
  return {
    ...{ ...p, messages, settle },
    async later(ms: number) {
      a.later(ms);
      await settle();
    },
    /** What its handler was given, each time it took it. */
    told: async () =>
      (await a.notes())
        .filter((what) => !isTakenBack(what))
        .map((what) => JSON.parse(what))
        .filter((one) => !("fail" in one || "clears" in one || "waits" in one)) as Told[],
    /** The places it was told that it lost, as its handler was given each. */
    lost: async () =>
      (await a.notes()).filter(isTakenBack).map((what) => JSON.parse(what.slice(TAKEN_BACK.length))) as object[],
    /** From now on it throws as it is told that it lost one, or no more. */
    clears: (does: boolean) => a.call("note", { what: JSON.stringify({ clears: does }) }),
    /** From now on it throws on each, or no more. */
    fails: (message: string | null) => a.call("note", { what: JSON.stringify({ fail: message }) }),
    /** Its handler, once told of a message, writes nothing down until it is let go on. */
    waits: (does: boolean) => a.call("note", { what: JSON.stringify({ waits: does }) }),
    hasBegun: async () => (await a.notes()).includes(JSON.stringify({ waits: "begun" })),
    /** Whoever says it, under this post. */
    reply: async (
      threadId: string,
      body: string,
      more: Partial<typeof schema.messages.$inferInsert> = {},
    ): Promise<string> => (await p.said({ body, threadId, ...more })).id,
    waiting: () => f.db.select().from(schema.workspaceAppHeard).orderBy(asc(schema.workspaceAppHeard.at)),
  };
}

/** What is said under this app's posts, taken to its code as the server would. */
export function hearing(a: Awaited<ReturnType<typeof executionsApp>>) {
  const { f } = a;
  const messages = createAppMessages({ ...a.deps, db: f.db, appSandbox: a.appSandbox, now: a.now } as AppMessageDeps);
  const inbox = { db: f.db, pubsub: f.pubsub, now: a.now, appMessages: messages };
  type Job = { payload: Record<string, unknown>; orgId: string | null };
  const of = ({ payload, orgId }: Job) => ({ id: String(payload.appId), orgId: String(orgId) });
  const jobs = {
    [MESSAGE_JOB]: messages.run,
    [APP_HALTED_JOB]: (job: Job) => tellOfHaltedNow(inbox, of(job), job.payload),
    [APP_CHANGED_JOB]: (job: Job) => appChanged(inbox, of(job), { state: job.payload.state === true }),
  };
  /** What there is to do now, also of what the server's own clock left. */
  const settle = async () => {
    for (let i = 0; i < 60; i++) {
      await messages.tick();
      const now = new Date(Math.max(Date.now(), a.now().getTime()));
      if ((await drainOutbox(f.db, jobs, { now })) === 0) return;
    }
    throw new Error("it never came to rest");
  };
  return { messages, settle };
}
const TAKEN_BACK = "taken back: ";
const isTakenBack = (what: string) => what.startsWith(TAKEN_BACK);
export type Told = { id: string; text: string; change?: string; gap?: boolean } & Record<string, unknown>;

const bindAs = ({ id }: ReachPieceView, made: Record<string, string>): ReachApproval => {
  const channel = id === "place:again" ? made.results : made[id.replace(/^place:/, "")];
  return { id, ...(channel ? { place: { channel, ...(id === "place:desk" ? { history: true } : {}) } } : {}) };
};

export type { Fixture };
