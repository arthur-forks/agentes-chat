/**
 * What an app writes in a channel (ADR 0409 §10): a post, an answer under one of its own, an edit and a deletion. Each is
 * whole or not at all, with its files, and wakes nobody: it is written here and not by `insertMessageWithRuns`, so no
 * mention in it is read, no agent is routed to it, and nobody is notified beyond the channel's own unread mark.
 */
import { APP_POSTS_A_DAY, APP_POSTS_A_MINUTE, retryInSeconds } from "@agenteschat/adapters";
import { and, eq, isNull, rowsOf, schema, sql, type Transaction } from "@agenteschat/db";
import { type ArtifactView, insertAppFile, publishAppFiles, trashAppFiles } from "../../artifacts";
import { recordAudit } from "../../audit";
import { publishChannelEvent, publishMessageCreated } from "../../events";
import { isThreadArchived, type Message, withMessageDetails } from "../../messages";
import { enqueueIndex } from "../../search";
import { NotTaken } from "../app-files/path";
import { filesAt, type StoredFile } from "../app-files/records";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { holdActing, keepReceipt, receiptOf } from "../executions/state";
import { dropUnheard } from "../messages/state";
import type { PlaceNeed } from "../places/approved";
import type { AppPlacesDeps } from "../places/ask";
import { type BoundPlace, placeFor } from "../places/readable";
import { type Copy, keepCopies, withCopies } from "./copies";

const {
  confidentialThreads,
  messages,
  workspaceAppBoundPlaces: places,
  workspaceAppHandOffs: handOffs,
  workspaceAppPostedFiles: postedFiles,
  workspaceAppPosts: posts,
} = schema;

/** What a post says, checked and cleaned. */
export interface PostGiven {
  text: string;
  /** A path inside the app. */
  link?: string;
  /** Paths of the app's own files. */
  files: string[];
}

export interface PostWriting {
  place: PlaceNeed;
  once?: StepWrite;
  over?: AbortSignal;
  /** The person behind the call that writes it, where there is one. */
  by?: string;
}

/** The post an app names isn't there, or no more. */
export class NoSuchPost extends Error {
  override name = "NoSuchPost";
  constructor(readonly id: string) {
    super(`the app has no post ${JSON.stringify(id)} in that channel`);
  }
}

const DAY_MS = 86_400_000;
const lockPosts = (tx: Transaction, appId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace_app.posts:${appId}`}, 0))`);

/** Refuses one more than an app posts in a minute or a day (UTC). One it took back since was posted all the same. */
async function assertRate(tx: Transaction, app: AppRef, now: Date): Promise<void> {
  const [day, minute] = [new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS), new Date(now.getTime() - 60_000)];
  const [count] = rowsOf<{ today: number; lately: number; first: string | null }>(
    await tx.execute(sql`select count(*) filter (where p.created_at >= ${day.toISOString()}::timestamptz)::int as today,
        count(*) filter (where p.created_at > ${minute.toISOString()}::timestamptz)::int as lately,
        min(p.created_at) filter (where p.created_at > ${minute.toISOString()}::timestamptz) as first
      from ${posts} p where p.app_id = ${app.id}::uuid
        and p.created_at >= least(${day.toISOString()}::timestamptz, ${minute.toISOString()}::timestamptz)`),
  );
  const { today = 0, lately = 0, first = null } = count ?? {};
  if (today >= APP_POSTS_A_DAY) {
    const seconds = Math.ceil((day.getTime() + DAY_MS - now.getTime()) / 1000);
    throw refusal("rate_limited", { retryable: true, seconds, what: "posts_a_day" });
  }
  if (lately >= APP_POSTS_A_MINUTE && first)
    throw refusal("rate_limited", {
      retryable: true,
      seconds: Math.max(1, Math.ceil((new Date(first).getTime() + 60_000 - now.getTime()) / 1000)),
    });
}

/**
 * The channel, held as what the app may post in until the transaction ends: whoever takes it back, archives it or turns it
 * private waits for that, or was first.
 */
export async function placeToPost(
  tx: Transaction,
  app: AppRef,
  declared: PlaceNeed,
): Promise<BoundPlace & { channelId: string }> {
  await tx
    .select({ id: places.id })
    .from(places)
    .where(and(eq(places.appId, app.id), eq(places.need, declared.need)))
    .for("share");
  const place = await placeFor(tx, app, declared);
  if (!place.posts || !place.channelId) throw refusal("not_bound", { what: declared.need });
  return { ...place, channelId: place.channelId };
}

type OwnPost = typeof posts.$inferSelect & {
  /** The thread it is in now: a person may have moved it. Null: it stands in the channel by itself. */
  threadId: string | null;
};
/** A post of this very app in the channel, held. Somebody else's message is none, whoever's. */
async function ownPost(tx: Transaction, app: AppRef, channelId: string, id: string): Promise<OwnPost> {
  const [post] = await tx
    .select()
    .from(posts)
    .where(and(eq(posts.messageId, id), eq(posts.appId, app.id), eq(posts.channelId, channelId)))
    .for("update");
  const [message] = post
    ? await tx
        .select({ threadId: messages.threadId })
        .from(messages)
        .where(and(eq(messages.id, id), eq(messages.orgId, app.orgId)))
    : [];
  // Nor is the card of a page that waits for a person: the platform wrote that, and says how it ends (ADR 0411 §10).
  const isCard = (await tx.$count(handOffs, eq(handOffs.messageId, id))) > 0;
  if (!post || !message || isCard) throw new NoSuchPost(id);
  const { threadId } = message;
  // Its words are kept apart from then on, and an app hears nothing of them (ADR 0190).
  const [sealed] = await tx
    .select({ id: confidentialThreads.rootMessageId })
    .from(confidentialThreads)
    .where(and(eq(confidentialThreads.orgId, app.orgId), eq(confidentialThreads.rootMessageId, threadId ?? id)));
  if (sealed) throw new NotTaken("that post's thread is closed to the app");
  return { ...post, threadId };
}
/** One that is still there. */
async function livePost(tx: Transaction, app: AppRef, channelId: string, id: string): Promise<OwnPost> {
  const post = await ownPost(tx, app, channelId, id);
  if (post.deletedAt) throw new NoSuchPost(id);
  return post;
}

/** The thread that an answer to this post goes to. */
async function threadOf(tx: Transaction, app: AppRef, channelId: string, to: string): Promise<string> {
  const { messageId, threadId } = await livePost(tx, app, channelId, to);
  if (threadId)
    await livePost(tx, app, channelId, threadId).catch((error) => {
      throw error instanceof NoSuchPost ? new NotTaken("a person moved that post to a thread of theirs") : error;
    });
  const root = threadId ?? messageId;
  if (await isThreadArchived(tx, app.orgId, root)) throw new NotTaken("a person archived that thread");
  return root;
}

const auditPost = (
  tx: Transaction,
  app: AppRef & { name: string; handle: string },
  action: "posted" | "post_edited" | "post_deleted",
  { id, channelId, by, ...details }: { id: string; channelId: string; by?: string; files?: number; reply?: true },
) =>
  recordAudit(tx, {
    orgId: app.orgId,
    actor: { type: "app", id: app.id },
    onBehalfOfUserId: by,
    channelId,
    action: `workspace_app.${action}`,
    target: { type: "message", id },
    details: { app: app.name, handle: app.handle, ...details },
  });

/** What an app's message carries. Whoever of the agents reads it reads outside text (ADR 0250). */
const metaOf = (app: { id: string; name: string }, link: string | undefined, artifacts: readonly object[]) => ({
  app: { id: app.id, name: app.name, workspace: true, ...(link ? { link } : {}) },
  readOutside: true,
  ...(artifacts.length > 0 ? { artifacts } : {}),
});

/** Puts the files a post was copied in place, within its transaction. In the order they were named. */
async function putFiles(
  tx: Transaction,
  app: AppRef & { name: string },
  copies: readonly Copy[],
  { messageId, channelId, threadId }: { messageId: string; channelId: string; threadId: string | null },
) {
  const made: { path: string; view: ArtifactView; ref: { id: string } }[] = [];
  for (const { id, path, name, blob } of copies) {
    const { orgId } = app;
    const author = { type: "app" as const, id: app.id, name: app.name };
    made.push({
      path,
      ...(await insertAppFile(tx, { ...{ id, orgId, name, channelId, threadId }, app: author }, blob)),
    });
    await tx.insert(postedFiles).values({ artifactId: id, orgId, messageId, path, sha256: blob.sha });
  }
  await keepCopies(tx, copies);
  return made;
}

/** Posts in the channel, or under a post of the app's own. The answer as JSON. */
export async function makePost(
  deps: AppPlacesDeps,
  app: AppRef,
  given: PostGiven,
  { place: declared, once, over, by }: PostWriting,
  to?: string,
): Promise<string> {
  const now = () => deps.now?.() ?? new Date();
  // Before any byte is copied: what would be refused anyway, and which files they are.
  const asked = await deps.db.transaction(async (tx) => {
    const before = once ? await receiptOf(tx, once) : null;
    if (before !== null) return { before };
    const { channelId } = await placeToPost(tx, app, declared);
    if (to) await threadOf(tx, app, channelId, to);
    await assertRate(tx, app, now());
    return { channelId, files: await filesAt(tx, app, given.files) };
  });
  if (asked.before !== undefined) return asked.before;
  const written = await withCopies(deps, app, asked.files, { channelId: asked.channelId, over }, (copies) =>
    deps.db.transaction(async (tx) => {
      const its = await holdActing(tx, app);
      const before = once ? await receiptOf(tx, once) : null;
      if (before !== null) return { before };
      over?.throwIfAborted();
      const { channelId } = await placeToPost(tx, app, declared);
      const threadId = to ? await threadOf(tx, app, channelId, to) : null;
      await lockPosts(tx, app.id);
      const createdAt = now();
      await assertRate(tx, app, createdAt);
      const id = Bun.randomUUIDv7("hex", createdAt);
      const { orgId } = app;
      await tx.insert(posts).values({ messageId: id, orgId, appId: app.id, appName: its.name, channelId, createdAt });
      const files = await putFiles(tx, its, copies, { messageId: id, channelId, threadId });
      const refs = files.map(({ ref }) => ref);
      const [message] = await tx
        .insert(messages)
        .values({
          ...{ id, createdAt, orgId, channelId, threadId, authorType: "app", body: given.text },
          ...{ meta: metaOf(its, given.link, refs), origin: "workspace_app" },
        })
        .returning();
      await enqueueIndex(tx, { orgId, kind: "message", sourceId: id });
      const more = {
        ...(files.length > 0 ? { files: files.length } : {}),
        ...(threadId ? { reply: true as const } : {}),
      };
      await auditPost(tx, its, "posted", { id, channelId, by, ...more });
      const answer = JSON.stringify({ id });
      if (once) await keepReceipt(tx, orgId, once, answer);
      return { answer, message: message as Message, made: files.map(({ view }) => view) };
    }),
  );
  if (written.before !== undefined) return written.before;
  await tell(deps, app, written.message, { made: written.made, dropped: [] }, { isNew: true });
  return written.answer;
}

/** Changes a post of the app's own to what is given: a file or a link that is left out goes, one that is the same stays. */
export async function editPost(
  deps: AppPlacesDeps,
  app: AppRef,
  id: string,
  given: PostGiven,
  { place: declared, once, over, by }: PostWriting,
): Promise<void> {
  const asked = await deps.db.transaction(async (tx) => {
    if (once && (await receiptOf(tx, once)) !== null) return null;
    const { channelId } = await placeToPost(tx, app, declared);
    await livePost(tx, app, channelId, id);
    const [files, has] = [await filesAt(tx, app, given.files), await filesOn(tx, id)];
    return { channelId, files: files.filter((file) => !has.some((one) => isSame(one, file))) };
  });
  if (!asked) return;
  await assertChangeRate(deps, app);
  const written = await withCopies(deps, app, asked.files, { channelId: asked.channelId, over }, (copies) =>
    deps.db.transaction(async (tx) => {
      const its = await holdActing(tx, app);
      if (once && (await receiptOf(tx, once)) !== null) return { before: "null" };
      over?.throwIfAborted();
      const { channelId } = await placeToPost(tx, app, declared);
      const { threadId } = await livePost(tx, app, channelId, id);
      const has = await filesOn(tx, id);
      const files = await putFiles(tx, its, copies, { messageId: id, channelId, threadId });
      const [message] = await tx.select().from(messages).where(eq(messages.id, id));
      if (!message) throw new NoSuchPost(id);
      const was = Array.isArray(message.meta.artifacts) ? (message.meta.artifacts as { id: string }[]) : [];
      const refs = given.files.flatMap((path) => {
        const own = files.find((one) => one.path === path)?.ref;
        const kept = has.find((one) => one.path === path)?.artifactId;
        return own ?? was.find((one) => one.id === kept) ?? [];
      });
      // Taken back, or changed under its path, between the look and now.
      if (refs.length !== given.files.length) throw refusal("unreachable", { reason: "server", retryable: true });
      const left = has.flatMap(({ artifactId }) => (refs.some((one) => one.id === artifactId) ? [] : artifactId));
      const dropped = await trashAppFiles(tx, { orgId: app.orgId, appId: app.id, ids: left });
      const [changed] = await tx
        .update(messages)
        .set({ body: given.text, meta: metaOf(its, given.link, refs), editedAt: deps.now?.() ?? new Date() })
        .where(and(eq(messages.id, id), eq(messages.createdAt, message.createdAt)))
        .returning();
      await enqueueIndex(tx, { orgId: app.orgId, kind: "message", sourceId: id });
      const more = refs.length > 0 ? { files: refs.length } : {};
      await auditPost(tx, its, "post_edited", { id, channelId, by, ...more });
      if (once) await keepReceipt(tx, app.orgId, once, "null");
      return { message: changed as Message, made: files.map(({ view }) => view), dropped };
    }),
  );
  if (written.before === undefined) await tell(deps, app, written.message, written, { isNew: false });
}

/**
 * Takes a post of the app's own back. One that people or agents answered leaves its place in the channel, empty, so that
 * what they wrote under it stays where it is.
 */
export async function deletePost(
  deps: AppPlacesDeps,
  app: AppRef,
  id: string,
  { place: declared, once, by }: PostWriting,
): Promise<void> {
  if (once && (await deps.db.transaction((tx) => receiptOf(tx, once))) !== null) return;
  await assertChangeRate(deps, app);
  const written = await deps.db.transaction(async (tx) => {
    const its = await holdActing(tx, app);
    if (once && (await receiptOf(tx, once)) !== null) return null;
    const { channelId } = await placeToPost(tx, app, declared);
    const { threadId, deletedAt: before } = await ownPost(tx, app, channelId, id);
    // A handler that runs again takes nothing back twice.
    if (before) return null;
    const deletedAt = deps.now?.() ?? new Date();
    const [answered] = threadId
      ? []
      : await tx
          .select({ id: messages.id })
          .from(messages)
          .where(and(eq(messages.orgId, app.orgId), eq(messages.threadId, id), isNull(messages.deletedAt)))
          .limit(1);
    const ids = (await filesOn(tx, id)).map(({ artifactId }) => artifactId);
    const dropped = await trashAppFiles(tx, { orgId: app.orgId, appId: app.id, ids });
    // The words of a server of old and of whoever reads it as text: the apps say it in the reader's language.
    const empty = {
      body: "This message was deleted.",
      meta: { ...metaOf(its, undefined, []), bodyCode: "post_deleted" },
    };
    const [message] = await tx
      .update(messages)
      .set(answered ? { ...empty, editedAt: deletedAt } : { deletedAt })
      .where(and(eq(messages.id, id), eq(messages.orgId, app.orgId)))
      .returning();
    await tx.update(posts).set({ deletedAt }).where(eq(posts.messageId, id));
    // What was answered there comes no more as an answer to it.
    await dropUnheard(tx, app, id);
    await enqueueIndex(tx, { orgId: app.orgId, kind: "message", sourceId: id });
    await auditPost(tx, its, "post_deleted", { id, channelId, by });
    if (once) await keepReceipt(tx, app.orgId, once, "null");
    return { message: message as Message, dropped };
  });
  if (!written) return;
  const { message, dropped } = written;
  if (!message.deletedAt) return tell(deps, app, message, { made: [], dropped }, { isNew: false });
  const { channelId, threadId } = message;
  await publishAppFiles(deps.pubsub, app.orgId, channelId, { made: [], dropped });
  await publishChannelEvent(deps.pubsub, { type: "message.deleted", channelId, messageId: id, threadId });
}

/** Every reader's screen is told of a change, so changes are held to a rate as posts are. */
async function assertChangeRate({ rateLimiter }: AppPlacesDeps, app: AppRef): Promise<void> {
  const rule = { limit: APP_POSTS_A_MINUTE, windowMs: 60_000 };
  const { allowed, resetAt } = await rateLimiter.consume(`workspace-app-post-changes:${app.id}`, rule);
  if (!allowed) throw refusal("rate_limited", { retryable: true, seconds: retryInSeconds(resetAt) });
}

type PostedFile = typeof postedFiles.$inferSelect;
/** The files on a post that are still there. */
const filesOn = (tx: Transaction, messageId: string): Promise<PostedFile[]> =>
  tx
    .select({
      artifactId: postedFiles.artifactId,
      orgId: postedFiles.orgId,
      messageId: postedFiles.messageId,
      path: postedFiles.path,
      sha256: postedFiles.sha256,
    })
    .from(postedFiles)
    .innerJoin(schema.artifacts, eq(schema.artifacts.id, postedFiles.artifactId))
    .where(and(eq(postedFiles.messageId, messageId), isNull(schema.artifacts.deletedAt)));
const isSame = (one: PostedFile, { path, sha256 }: StoredFile) => one.path === path && one.sha256 === sha256;

/**
 * Posts a card of the platform's own as the app, within a transaction that holds the app and the channel. It counts among
 * the app's posts, and no code of the app's changes it. `card`: what of its `meta` the apps draw it from.
 */
export async function postCard(
  tx: Transaction,
  app: AppRef & { name: string; handle: string },
  { text, channelId, by, card, now }: { text: string; channelId: string; by?: string; card: object; now: Date },
): Promise<Message> {
  await lockPosts(tx, app.id);
  await assertRate(tx, app, now);
  const { orgId } = app;
  const id = Bun.randomUUIDv7("hex", now);
  await tx.insert(posts).values({ messageId: id, orgId, appId: app.id, appName: app.name, channelId, createdAt: now });
  const [message] = await tx
    .insert(messages)
    .values({
      ...{ id, createdAt: now, orgId, channelId, authorType: "app", body: text },
      ...{ meta: { ...metaOf(app, undefined, []), ...card }, origin: "workspace_app" },
    })
    .returning();
  await enqueueIndex(tx, { orgId, kind: "message", sourceId: id });
  await auditPost(tx, app, "posted", { id, channelId, by });
  return message as Message;
}

export async function tell(
  { db, pubsub }: Pick<AppPlacesDeps, "db" | "pubsub">,
  app: AppRef,
  message: Message,
  files: { made: readonly ArtifactView[]; dropped: readonly string[] },
  { isNew }: { isNew: boolean },
): Promise<void> {
  await publishAppFiles(pubsub, app.orgId, message.channelId, files);
  if (!pubsub) return;
  const [view] = await withMessageDetails(db, app.orgId, [message]);
  // One changed in place is no news to the lists of conversations.
  if (view) await publishMessageCreated(pubsub, view, { activity: isNew, changed: !isNew, byWriter: !isNew });
}
