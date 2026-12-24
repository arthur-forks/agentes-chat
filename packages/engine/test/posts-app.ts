/** A Workspace app that posts in a channel and hears the answers, for the tests of its posts (ADR 0409 §10). */
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { and, asc, eq, isNull, schema } from "@agenteschat/db";
import type { ReachApproval, ReachPieceView } from "../src/index";
import { executionsApp, type executionsSandbox } from "./executions-app";
import type { Fixture } from "./fixtures";
import { channel, file, message, placesSource } from "./places-app";

/** It posts in one channel and reads nothing else there, and reads and posts in another. */
export const POSTS = `
  results: need.channel({ label: "Results", post: true }),
  desk: need.channel({ label: "The desk", post: true, read: "history" }),`;
/** What came to its message handler, as it was given it. */
export const HEARS = `on: { message: async (ctx, message) => {
    const { fail } = JSON.parse((await ctx.sql.exec("select what from notes where what like '{\\"fail%' order by id desc limit 1")).rows[0]?.what ?? "{}");
    if (fail) throw new Error(fail);
    await ctx.sql.exec("insert into notes (what) values ($1)", JSON.stringify(message));
  } },`;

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
  // Told of as it posts, and on this test's clock.
  Object.assign(a.deps.places as object, { pubsub: f.pubsub, now: () => new Date(Date.now() + ahead) });
  const act = (code: string) => a.call("act", { code });
  const { results, desk } = made as { results: string; desk: string };
  return {
    ...{ a, f, act, results, desk },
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

const bindAs = ({ id }: ReachPieceView, made: Record<string, string>): ReachApproval => {
  const channel = made[id.replace(/^place:/, "")];
  return { id, ...(channel ? { place: { channel, ...(id === "place:desk" ? { history: true } : {}) } } : {}) };
};

export type { Fixture };
