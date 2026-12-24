/** A Workspace app that was given places of the workspace, for the tests of what it reads there (ADR 0409 §6). */
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { type Executor, schema } from "@agenteschat/db";
import { indexSource, type ReachApproval, type ReachPieceView } from "../src/index";
import { executionsApp, type executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { addMember, type Fixture } from "./fixtures";

/** Its tools run the code they are sent, so that each test reads as an app's code does. */
export const placesSource = (needs: string) => ({
  "index.ts": `${PRELUDE.replace("durable, mutation", "durable, mutation, need").replace(
    'language: "en",',
    `language: "en", needs: { ${needs} },`,
  )}
const act = (code: string) => new (Object.getPrototypeOf(async () => {}).constructor)("ctx", code);
Object.assign(tools, {
  act: mutation({ description: "Runs code", input: z.object({ code: z.string() }) }, (ctx, { code }) => act(code)(ctx)),
  look: query({ description: "Runs code that reads", input: z.object({ code: z.string() }) }, (ctx, { code }) => act(code)(ctx)),
});
export default app({
  steps: durable({ input: any }, async (step, code: Any) =>
    step.do("one", { retries: { limit: 1, delay: 1 } }, (ctx) => act(code)(ctx))),
});
`,
  ...TABLES,
});

/** Every kind of place: a channel from now on, one with its history, a folder, all of the Drive that is open, the wiki. */
export const EVERY_NEED = `
  room: need.channel({ label: "Requests", read: "from_now" }),
  archive: need.channel({ label: "What was decided", read: "history" }),
  papers: need.folder({ label: "Invoices" }),
  drive: need.folder({ label: "What everyone shares" }),
  handbook: need.wiki({ label: "How we work" }),`;

export type PlacesApp = Awaited<ReturnType<typeof placesApp>>;

export async function placesApp(sandbox: ReturnType<typeof executionsSandbox>, needs = EVERY_NEED) {
  const made: { room?: string; papers?: string } = {};
  const a = await executionsApp(
    sandbox,
    placesSource(needs),
    undefined,
    (f) => f.artifactDeps.blobs,
    async (f, pieces) => {
      made.room = (await channel(f, { name: "requests" })).id;
      made.papers = (await folder(f, "Invoices")).id;
      return pieces.map((piece) => bindAs(f, piece, made));
    },
  );
  const { f } = a;
  const { room, papers } = made as { room: string; papers: string };
  const said = (over: Partial<typeof schema.messages.$inferInsert> & { body: string }) => message(f, over);
  const look = (code: string) => a.call("look", { code });
  const act = (code: string) => a.call("act", { code });
  return {
    ...{ a, f, room, papers, archive: f.general.id, look, act, said },
    /** What it read this minute counts no more. */
    freshMinute: () => void Object.assign(a.deps.places as object, { rateLimiter: createMemoryRateLimiter() }),
    channel: (over: Partial<typeof schema.channels.$inferInsert>) => channel(f, over),
    folder: (name: string, parentId?: string) => folder(f, name, parentId),
    file: (over: FileOver = {}) => file(f, over),
    page: (over: Partial<typeof schema.wikiPages.$inferInsert> = {}) => page(f, over),
    task: (over: Partial<typeof schema.issues.$inferInsert> = {}) => task(f, over),
    person: () => addMember(f.db, f.org.id, "member"),
    index: (kind: Parameters<typeof indexSource>[1]["kind"], sourceId: string) =>
      indexSource({ db: f.db, search: f.search, gateway: f.gateway }, { orgId: f.org.id, kind, sourceId }),
    /** What the code was told: the error it could catch, or what it gave. */
    heard: (code: string, how = act) =>
      how(`try { return { gave: await (async () => { ${code} })() }; }
        catch (error) { return { name: error.name, code: error.code, what: error.what, reason: error.reason, message: error.message }; }`),
  };
}

const bindAs = (f: Fixture, { id }: ReachPieceView, made: { room?: string; papers?: string }): ReachApproval => {
  const place = {
    "place:room": { channel: made.room },
    "place:archive": { channel: f.general.id, history: true },
    "place:papers": { folder: made.papers },
    "place:drive": { folder: "everyone" as const },
  }[id];
  return { id, ...(place ? { place } : {}) };
};

let nth = 0;
const one = async <T>(rows: Promise<T[]>): Promise<T> => (await rows)[0] as T;

export const channel = (f: Fixture, over: Partial<typeof schema.channels.$inferInsert>) =>
  one(
    f.db
      .insert(schema.channels)
      .values({ orgId: f.org.id, name: `room-${++nth}`, ...over })
      .returning(),
  );
export const join = (db: Executor, f: Fixture, channelId: string, userId: string) =>
  db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId, userId });
export const message = (f: Fixture, over: Partial<typeof schema.messages.$inferInsert> & { body: string }) =>
  one(
    f.db
      .insert(schema.messages)
      .values({ orgId: f.org.id, channelId: f.general.id, authorType: "person", authorUserId: f.owner.id, ...over })
      .returning(),
  );
export const folder = (f: Fixture, name: string, parentId: string | null = null) =>
  one(
    f.db
      .insert(schema.driveFolders)
      .values({ orgId: f.org.id, name, parentId, createdByType: "person", createdById: f.owner.id })
      .returning(),
  );
export const page = (f: Fixture, over: Partial<typeof schema.wikiPages.$inferInsert> = {}) =>
  one(
    f.db
      .insert(schema.wikiPages)
      .values({
        ...{ orgId: f.org.id, slug: `page-${++nth}`, title: `Page ${nth}`, body: "How it is done" },
        ...{ createdByType: "person", createdById: f.owner.id, updatedByType: "person", updatedById: f.owner.id },
        ...over,
      } as typeof schema.wikiPages.$inferInsert)
      .returning(),
  );
export const task = (f: Fixture, over: Partial<typeof schema.issues.$inferInsert> = {}) =>
  one(
    f.db
      .insert(schema.issues)
      .values({
        ...{ orgId: f.org.id, number: 1000 + ++nth, title: `Task ${nth}`, channelId: f.general.id },
        ...{ createdByType: "person", createdById: f.owner.id },
        ...over,
      } as typeof schema.issues.$inferInsert)
      .returning(),
  );

type FileOver = Partial<typeof schema.artifacts.$inferInsert> & { bytes?: Uint8Array; type?: string };
/** A file as it is, open to everyone unless it says otherwise. */
export async function file(
  f: Fixture,
  { bytes = new TextEncoder().encode("bytes"), type = "text/plain", ...over }: FileOver,
) {
  const made = await one(
    f.db
      .insert(schema.artifacts)
      .values({
        ...{ orgId: f.org.id, kind: "file" as const, title: `file-${++nth}.txt`, share: "everyone" },
        ...{ createdByType: "person", createdById: f.owner.id, updatedByType: "person", updatedById: f.owner.id },
        ...over,
      } as typeof schema.artifacts.$inferInsert)
      .returning(),
  );
  const { store, storageConfigId } = await f.artifactDeps.blobs.forOrg(f.org.id);
  const blobKey = `test/${made.id}`;
  await store.put(blobKey, bytes, { contentType: type });
  await f.db.insert(schema.artifactVersions).values({
    ...{ orgId: f.org.id, artifactId: made.id, version: 1, storageConfigId, blobKey, contentType: type },
    ...{ size: bytes.byteLength, sha256: "", fileName: made.title, authorType: "person", authorId: f.owner.id },
  });
  return made;
}
