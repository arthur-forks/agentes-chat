/**
 * What the code of a test would have posted, told people or made (ADR 0412 §6): checked as the real thing is, answered as it
 * is, and written down here in its place. No channel, inbox, Drive, wiki or board hears of it, so it wakes nobody.
 */
import {
  APP_MADE_A_DAY,
  APP_MADE_A_MINUTE,
  APP_POSTS_A_DAY,
  APP_POSTS_A_MINUTE,
  APP_TEST_RECORD_CHARS,
  type AppFailure,
} from "@agenteschat/adapters";
import {
  and,
  asc,
  desc,
  type Executor,
  eq,
  inArray,
  like,
  rowsOf,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { cutMarked } from "../../format";
import { checkDate, cleanLabels } from "../../issues";
import { cleanBody, cleanFolder, cleanTags, cleanTitle, keepSlashes } from "../../wiki";
import { wikiSlug } from "../../wiki-links";
import { NotTaken } from "../app-files/path";
import { filesAt } from "../app-files/records";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { appItself } from "../database/records";
import { holdActing, keepReceipt, receiptOf } from "../executions/state";
import { type Makes, requireMakes } from "../made/approved";
import { audienceNow, chosenPeople } from "../made/audience";
import type { deleteFile, makeFile, updateFile } from "../made/files";
import type { deletePage, makePage, updatePage } from "../made/pages";
import { type Making, NoSuchMade } from "../made/state";
import { type deleteTask, type makeTask, requirePerson, type updateTask } from "../made/tasks";
import type { AppPlacesDeps } from "../places/ask";
import type { NamedKind } from "../places/named";
import {
  type deletePost,
  type editPost,
  type makePost,
  NoSuchPost,
  type PostWriting,
  placeToPost,
} from "../posts/post";

const { workspaceAppTestRecords: records } = schema;

/** What is written down in the place of something people would have got, beside a `run` itself. */
export const RECORDED = [
  "post",
  "post_edit",
  "post_delete",
  "notice",
  "notice_resolve",
  "hand_off",
  "make",
  "make_change",
  "make_delete",
] as const;
export type Recorded = (typeof RECORDED)[number];
/** What each of those holds, where it has one: what a Test run's page draws it from (`ran.ts`). */
export type RecordedSaid = {
  /** Of something it would have made or changed. */
  kind?: Makes;
  /** The Need of the place it was for. */
  in?: string;
  /** A notice's: for whom. A page's that waits for a person: which one. A post's: the id of the one it answers. */
  to?: string | { person: string } | { level: "use" | "edit" } | null;
  /** Who has the task, and whom a thing is shared with. */
  for?: string | null;
  sharedWith?: string[];
  title?: string;
  name?: string;
  text?: string;
  line?: string;
  description?: string;
  link?: string;
  waits?: boolean;
  files?: { path: string; size: number }[];
  folder?: string;
  tags?: string[];
  labels?: string[];
  /** Null: a change that took it away. */
  due?: string | null;
  priority?: string | null;
  status?: string;
  number?: number;
};

/** What was tried: a page, or a piece of the code by hand (`runs.ts`). */
export const TEST_RUN_DOES = ["page", "tool", "schedule", "webhook", "message", "listener", "execution"] as const;
export type TestRunDoes = (typeof TEST_RUN_DOES)[number];
/** What a `run` itself holds. */
export type RunSaid = {
  does: TestRunDoes;
  name?: string | null;
  /** What it was given, as JSON. */
  did?: string;
  by: { userId: string; agentId: string | null };
  /** What the platform did or answered, for the agent alone. */
  note?: string;
  ms?: number;
  /** What came of it, as JSON, or why nothing did. */
  value?: string;
  error?: AppFailure;
  logs?: string;
};

type Deps = Pick<AppPlacesDeps, "db" | "now">;
type How = Pick<Making, "once" | "over">;
interface Said {
  /** What it was done to, by the id its code was given. Left out: something new, whose id is the record's. */
  thing?: string;
  said: RecordedSaid;
}
/** Of these words, no more than this many in a minute, and in a day (UTC), as the real thing is held to. */
interface Rate {
  of: readonly Recorded[];
  aMinute: number;
  aDay?: { most: number; what: string; of: Recorded };
}
const POSTS: Rate = {
  of: ["post"],
  aMinute: APP_POSTS_A_MINUTE,
  aDay: { most: APP_POSTS_A_DAY, what: "posts_a_day", of: "post" },
};
const POST_CHANGES: Rate = { of: ["post_edit", "post_delete"], aMinute: APP_POSTS_A_MINUTE };
const MAKES: Rate = {
  of: ["make", "make_change", "make_delete"],
  aMinute: APP_MADE_A_MINUTE,
  aDay: { most: APP_MADE_A_DAY, what: "makes_a_day", of: "make" },
};

/** One writer of a test at a time, so that no two are both the last a limit takes. */
const lockRecords = (tx: Transaction, appId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`workspace_app.test_records:${appId}`}, 0))`);

async function assertRate(tx: Transaction, app: AppRef, rate: Rate, now: Date): Promise<void> {
  const minute = sql`${new Date(now.getTime() - 60_000).toISOString()}::timestamptz`;
  const day = sql`date_trunc('day', ${now.toISOString()}::timestamptz, 'UTC')`;
  const [count] = rowsOf<{ today: number; lately: number }>(
    await tx.execute(sql`select
        count(*) filter (where ${records.what} = ${rate.aDay?.of ?? ""} and ${records.createdAt} >= ${day})::int as today,
        count(*) filter (where ${records.createdAt} > ${minute})::int as lately
      from ${records} where ${eq(records.appId, app.id)} and ${inArray(records.what, [...rate.of])}
        and ${records.createdAt} >= least(${day}, ${minute})`),
  );
  if (rate.aDay && (count?.today ?? 0) >= rate.aDay.most) {
    const seconds = Math.ceil((86_400_000 - (now.getTime() % 86_400_000)) / 1000);
    throw refusal("rate_limited", { retryable: true, seconds, what: rate.aDay.what });
  }
  if ((count?.lately ?? 0) >= rate.aMinute) throw refusal("rate_limited", { retryable: true, seconds: 60 });
}

export const recordRow = (
  tx: Transaction,
  app: AppRef,
  {
    id,
    what,
    thing,
    said,
    at,
  }: { id?: string; at: Date } & ((Said & { what: Recorded }) | { what: "run"; thing?: undefined; said: RunSaid }),
) =>
  tx.insert(records).values({
    ...{ id: id ?? Bun.randomUUIDv7("hex", at), orgId: app.orgId, appId: app.id, runId: app.test?.run },
    ...{ what, thing, said, createdAt: at },
  });

/**
 * Writes one down, once for a Step whichever of its tries gets there. `weigh` refuses what the real thing would, and says
 * what to keep of it and what the code hears, which is given the id. Null: there is nothing to do, and nothing to write.
 */
async function recorded(
  { db, now = () => new Date() }: Deps,
  app: AppRef,
  what: Recorded,
  { once, over }: How,
  rate: Rate | null,
  weigh: (tx: Transaction, itself: AppRef) => Promise<(Said & { answer?: (id: string) => object }) | null>,
): Promise<string> {
  return db.transaction(async (tx) => {
    await holdActing(tx, app);
    const before = once ? await receiptOf(tx, once) : null;
    if (before !== null) return before;
    over?.throwIfAborted();
    const weighed = await weigh(tx, appItself(app));
    let heard = "null";
    if (weighed) {
      const { thing, said, answer } = weighed;
      await lockRecords(tx, app.id);
      const at = now();
      if (rate) await assertRate(tx, app, rate, at);
      const id = Bun.randomUUIDv7("hex", at);
      await recordRow(tx, app, { id, what, thing: thing ?? id, said, at });
      if (answer) heard = JSON.stringify(answer(id));
    }
    if (once) await keepReceipt(tx, app.orgId, once, heard);
    return heard;
  });
}

const kept = (text: string) => cutMarked(text, APP_TEST_RECORD_CHARS);
/** A thing as the test made it, and whether it took it back since. Null: it made no such thing. */
async function madeInTest(tx: Transaction, app: AppRef, thing: string) {
  const its = await tx
    .select({ what: records.what, said: records.said })
    .from(records)
    .where(and(eq(records.appId, app.id), eq(records.thing, thing)))
    .orderBy(desc(records.id));
  const isGone = its.some(({ what }) => what === "post_delete" || what === "make_delete");
  const said = its.find(({ what }) => what === "post" || what === "make")?.said;
  return said ? { said, isGone } : null;
}

const NAMED = { files: "file", pages: "wiki", tasks: "task" } as const satisfies Record<Makes, NamedKind>;
/** What the things a test made are called, for its own page: as `made/named.ts` has the app's. */
export async function namedInTest(
  db: Executor,
  app: AppRef,
  ids: readonly string[],
): Promise<{ kind: NamedKind; id: string; name: string }[]> {
  const its = await db
    .select({ what: records.what, thing: records.thing, said: records.said })
    .from(records)
    .where(and(eq(records.appId, app.id), inArray(records.thing, [...ids]), like(records.what, "make%")))
    .orderBy(asc(records.id));
  const named = new Map<string, { kind: NamedKind; id: string; name: string }>();
  for (const { what, thing, said } of its) {
    if (!thing) continue;
    const { kind, name = said.title } = said as { kind: Makes; name?: unknown };
    if (what === "make_delete") named.delete(thing);
    else if (typeof name === "string") named.set(thing, { kind: NAMED[kind], id: thing, name });
  }
  return [...named.values()];
}

// --- Posts, by the signatures of `posts/post.ts` ---

const filesOf = async (tx: Transaction, app: AppRef, paths: string[]) => {
  const files = await filesAt(tx, app, paths);
  return files.length > 0 ? { files: files.map(({ path, size }) => ({ path, size })) } : {};
};
async function ownPost(tx: Transaction, app: AppRef, place: PostWriting["place"], id: string) {
  const post = await madeInTest(tx, app, id);
  if (post?.said.in !== place.need) throw new NoSuchPost(id);
  return post;
}
async function standingPost(tx: Transaction, app: AppRef, place: PostWriting["place"], id: string) {
  if ((await ownPost(tx, app, place, id)).isGone) throw new NoSuchPost(id);
}

const recordPost: typeof makePost = (deps, app, { text, link, files }, how, to) =>
  recorded(deps, app, "post", how, POSTS, async (tx, itself) => {
    await placeToPost(tx, itself, how.place);
    if (to) await standingPost(tx, app, how.place, to);
    return {
      said: { in: how.place.need, text: kept(text), link, to, ...(await filesOf(tx, app, files)) },
      answer: (id) => ({ id }),
    };
  });
const recordPostEdit: typeof editPost = async (deps, app, id, { text, link, files }, how) => {
  await recorded(deps, app, "post_edit", how, POST_CHANGES, async (tx, itself) => {
    await placeToPost(tx, itself, how.place);
    await standingPost(tx, app, how.place, id);
    return { thing: id, said: { in: how.place.need, text: kept(text), link, ...(await filesOf(tx, app, files)) } };
  });
};
const recordPostDelete: typeof deletePost = async (deps, app, id, how) => {
  await recorded(deps, app, "post_delete", how, POST_CHANGES, async (tx, itself) => {
    await placeToPost(tx, itself, how.place);
    const { isGone } = await ownPost(tx, app, how.place, id);
    return isGone ? null : { thing: id, said: { in: how.place.need } };
  });
};
/** In the place of what `posts/post.ts` does. */
export const recordedPosts = { makePost: recordPost, editPost: recordPostEdit, deletePost: recordPostDelete };

// --- What it makes, by the signatures of `made/{files,pages,tasks}.ts` ---

const recordMake = (
  deps: Deps,
  app: AppRef,
  kind: Makes,
  how: Making,
  weigh: (tx: Transaction, itself: AppRef) => Promise<{ said: RecordedSaid; answer?: (id: string) => object }>,
) =>
  recorded(deps, app, "make", how, MAKES, async (tx, itself) => {
    await requireMakes(tx, itself.id, kind);
    const { said, answer = (id) => ({ id }) } = await weigh(tx, itself);
    return { said: { kind, ...said }, answer };
  });
const recordChange = async (
  deps: Deps,
  app: AppRef,
  { kind, id, what }: { kind: Makes; id: string; what: "make_change" | "make_delete" },
  how: Making,
  weigh: (tx: Transaction, itself: AppRef) => Promise<RecordedSaid> = async () => ({}),
): Promise<void> => {
  await recorded(deps, app, what, how, MAKES, async (tx, itself) => {
    await requireMakes(tx, itself.id, kind);
    const its = await madeInTest(tx, app, id);
    if (its?.said.kind !== kind) throw new NoSuchMade(kind, id);
    if (its.isGone && what === "make_delete") return null;
    if (its.isGone) throw new NoSuchMade(kind, id);
    return { thing: id, said: { kind, ...(await weigh(tx, itself)) } };
  });
};
const recordDelete = (kind: Makes) => (deps: Deps, app: AppRef, id: string, how: Making) =>
  recordChange(deps, app, { kind, id, what: "make_delete" }, how);

/** What a page says as the wiki would have kept it. */
function pageOf({ title, text, folder, tags }: Partial<Parameters<typeof makePage>[2]>) {
  const name = title === undefined ? undefined : cleanTitle(keepSlashes(title));
  if (name !== undefined && !wikiSlug(name)) throw new NotTaken("a page's title needs letters or numbers");
  return {
    title: name,
    text: text === undefined ? undefined : kept(cleanBody(text)),
    folder: folder === undefined ? undefined : cleanFolder(folder),
    tags: cleanTags(tags),
  };
}
const taskOf = <T extends Partial<Parameters<typeof makeTask>[2]>>({ description, due, labels, ...task }: T) => ({
  ...{ title: task.title, for: task.for, priority: task.priority },
  description: description === undefined ? undefined : kept(description),
  due: checkDate(due),
  labels: cleanLabels(labels),
});

const recordFile: typeof makeFile = (deps, app, { file, name, sharedWith }, how) =>
  recordMake(deps, app, "files", how, async (tx, itself) => {
    const people = chosenPeople(await audienceNow(tx, itself), sharedWith);
    return { said: { name, ...(await filesOf(tx, app, [file])), ...(people && { sharedWith: people }) } };
  });
const recordFileChange: typeof updateFile = (deps, app, id, { file, name }, how) =>
  recordChange(deps, app, { kind: "files", id, what: "make_change" }, how, async (tx) => ({
    name,
    ...(await filesOf(tx, app, [file])),
  }));
const recordPage: typeof makePage = (deps, app, { sharedWith, ...given }, how) =>
  recordMake(deps, app, "pages", how, async (tx, itself) => {
    const people = chosenPeople(await audienceNow(tx, itself), sharedWith);
    return { said: { ...pageOf(given), ...(people && { sharedWith: people }) } };
  });
const recordPageChange: typeof updatePage = (deps, app, id, given, how) =>
  recordChange(deps, app, { kind: "pages", id, what: "make_change" }, how, async () => pageOf(given));
const recordTask: typeof makeTask = (deps, app, { place, sharedWith, ...given }, how) =>
  recordMake(deps, app, "tasks", how, async (tx, itself) => {
    const channelId = place ? (await placeToPost(tx, itself, place)).channelId : null;
    if (given.for) await requirePerson(tx, itself, given.for, channelId);
    const people = chosenPeople(await audienceNow(tx, itself), sharedWith);
    // A number of the test's own: the board's next one isn't spent on a task nobody has.
    const its = and(eq(records.appId, app.id), eq(records.what, "make"), sql`${records.said}->>'kind' = 'tasks'`);
    const number = (await tx.$count(records, its)) + 1;
    return {
      said: { ...taskOf(given), in: place?.need, number, ...(people && { sharedWith: people }) },
      answer: (id) => ({ id, number }),
    };
  });
const recordTaskChange: typeof updateTask = (deps, app, id, { status, ...given }, how) =>
  recordChange(deps, app, { kind: "tasks", id, what: "make_change" }, how, async (tx, itself) => {
    if (given.for) await requirePerson(tx, itself, given.for, null);
    return { ...taskOf(given), status };
  });

/** In the place of what `made/{files,pages,tasks}.ts` do. */
export const recordedMakes = {
  ...{ makeFile: recordFile, updateFile: recordFileChange, deleteFile: recordDelete("files") as typeof deleteFile },
  ...{ makePage: recordPage, updatePage: recordPageChange, deletePage: recordDelete("pages") as typeof deletePage },
  ...{ makeTask: recordTask, updateTask: recordTaskChange, deleteTask: recordDelete("tasks") as typeof deleteTask },
};

/**
 * In the place of what `hand-offs/give.ts` does with a page that waits for a person: nobody is asked to come, so its time is
 * over as it begins. Answers as that does, with the hand-off's row, by which the execution that waits hears it.
 */
export const recordHandOff = (
  deps: Deps,
  app: AppRef,
  { doing, visit, once }: { doing: string; visit: string; once: StepWrite },
  hand: (tx: Transaction, itself: AppRef) => Promise<{ handOff: string; said: Pick<RecordedSaid, "in" | "to"> }>,
): Promise<string> =>
  recorded(deps, app, "hand_off", { once }, null, async (tx, itself) => {
    const { handOff, said } = await hand(tx, itself);
    return { thing: handOff, said: { ...said, text: doing }, answer: () => ({ handOff, visit }) };
  });

/**
 * Writes down what an app would have told people, within the transaction that weighed it (`notices/ask.ts`). Of one key the
 * last raise and the last resolve are kept, as an inbox shows the last alone.
 */
export async function recordNotice(
  tx: Transaction,
  app: AppRef,
  { key, notice, at }: { key: string; notice: RecordedSaid | null; at: Date },
): Promise<void> {
  const what = notice ? "notice" : "notice_resolve";
  await lockRecords(tx, app.id);
  await tx.delete(records).where(and(eq(records.appId, app.id), eq(records.thing, key), eq(records.what, what)));
  await recordRow(tx, app, { what, thing: key, said: { ...notice }, at });
}
