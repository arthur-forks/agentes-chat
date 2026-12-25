/**
 * What an app's page is told of the ids it holds (ADR 0410 §3, §6): the name of what the app itself may read, and of
 * whoever is in its audience. Of anything else, nothing: neither its name, nor why there is none.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  APP_PAGE_LOOKUPS_A_MINUTE,
  APP_READS_A_DAY,
  APP_READS_A_MINUTE,
  createMemoryRateLimiter,
} from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  changeAppState,
  markThreadConfidential,
  openDm,
  openPersonAgentDm,
  type PageThing,
  pageNames,
  pagePeople,
  removeMember,
  setAvatar,
  setUserBlocked,
  takeBackView,
} from "../src/index";
import { executionsSandbox } from "./executions-app";
import { addMember, makeAdmin } from "./fixtures";
import { type PlacesApp, placesApp } from "./places-app";
import { LENT, type ViewsApp, viewsApp } from "./views-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

type App = Pick<PlacesApp | ViewsApp, "a" | "f">;
const as = (p: App, userId = p.f.owner.id) => ({ ...p.a.asking, userId });
const names = (p: App, things: PageThing[], userId?: string) => pageNames(p.a.deps, as(p, userId), things);
/** The word of what refused it. */
const why = (doing: Promise<unknown>) =>
  doing.then(
    () => "done",
    (error) => error.code ?? error,
  );
const freshMinute = ({ a }: App) => {
  const rateLimiter = createMemoryRateLimiter();
  Object.assign(a.deps, { rateLimiter });
  Object.assign(a.deps.places as object, { rateLimiter });
};

describe("what an app reads, by its id", () => {
  let p: PlacesApp;
  beforeAll(async () => {
    p = await placesApp(sandbox);
  });
  beforeEach(() => freshMinute(p));
  afterAll(() => p.a.close());

  test("is told by its name, in the order it was asked for", async () => {
    const file = await p.file({ title: "Quote.pdf", folderId: p.papers });
    const page = await p.page({ title: "How we ship" });
    const task = await p.task({ channelId: p.room, title: "Call the supplier" });
    expect(
      await names(p, [
        { kind: "task", id: task.id },
        { kind: "channel", id: p.room },
        { kind: "person", id: p.f.owner.id },
        { kind: "file", id: file.id },
        { kind: "wiki", id: page.id },
        { kind: "channel", id: p.room },
      ]),
    ).toEqual([
      { name: "Call the supplier" },
      { name: "requests" },
      { name: p.f.owner.name },
      { name: "Quote.pdf" },
      { name: "How we ship" },
      { name: "requests" },
    ]);
  });

  const about = "the kestrel plan";
  /** A channel, and a file and a task that live there. */
  const inChannel = async (channelId: string, more: { threadId?: string } = {}): Promise<PageThing[]> => [
    { kind: "channel", id: channelId },
    { kind: "file", id: (await p.file({ channelId, title: about, share: "conversation", ...more })).id },
    { kind: "task", id: (await p.task({ channelId, title: about })).id },
  ];
  const never: Record<string, () => Promise<PageThing[]>> = {
    "a direct conversation of the person who looks": async () => {
      const { id } = await openDm(p.f.db, p.f.owner.id, p.f.org.id, { userId: (await p.person()).id });
      return inChannel(id);
    },
    "their own conversation with an agent": async () => {
      const { id } = (await openPersonAgentDm(p.f.db, p.f.org.id, p.f.owner.id, p.f.agent.id)) as { id: string };
      return inChannel(id);
    },
    "a private channel they are in, and that the app doesn't read": async () => {
      const { id } = await p.channel({ name: about, visibility: "private" });
      await p.f.db.insert(schema.channelMembers).values({ orgId: p.f.org.id, channelId: id, userId: p.f.owner.id });
      return inChannel(id);
    },
    "a public channel that the app doesn't read": async () => {
      const [channel, , task] = await inChannel((await p.channel({ name: `${about}, open` })).id);
      return [channel, task] as PageThing[];
    },
    "a file of a confidential thread in a channel it reads": async () => {
      const root = await p.said({ channelId: p.room, body: about });
      const file = await p.file({ channelId: p.room, threadId: root.id, title: about, folderId: p.papers });
      await p.f.db.transaction((tx) =>
        markThreadConfidential(tx, { orgId: p.f.org.id, channelId: p.room, rootId: root.id }),
      );
      return [{ kind: "file", id: file.id }];
    },
    "what was deleted": async () => {
      const deletedAt = new Date();
      return [
        { kind: "file", id: (await p.file({ title: about, folderId: p.papers, deletedAt })).id },
        { kind: "wiki", id: (await p.page({ title: about, deletedAt })).id },
      ];
    },
    "what is limited to some people, the one who looks among them": async () => {
      const mine = { restricted: true, audienceUserIds: [p.f.owner.id] };
      return [
        { kind: "file", id: (await p.file({ title: about, share: "people", shareUserIds: [p.f.owner.id] })).id },
        { kind: "wiki", id: (await p.page({ title: about, ...mine })).id },
        { kind: "task", id: (await p.task({ channelId: p.room, title: about, ...mine })).id },
      ];
    },
    "another workspace": async () => {
      const [org] = await p.f.db
        .insert(schema.organizations)
        .values({ name: about, slug: `other-${crypto.randomUUID()}` } as never)
        .returning();
      const orgId = org?.id as string;
      const outsider = await addMember(p.f.db, orgId, "member", about);
      const file = await p.file({ title: about });
      await p.f.db.update(schema.artifacts).set({ orgId }).where(eq(schema.artifacts.id, file.id));
      return [
        { kind: "channel", id: (await p.channel({ orgId, name: about })).id },
        { kind: "file", id: file.id },
        { kind: "wiki", id: (await p.page({ orgId, title: about })).id },
        { kind: "task", id: (await p.task({ orgId, title: about })).id },
        { kind: "person", id: outsider.id },
      ];
    },
    "a colleague outside its audience": async () => [
      { kind: "person", id: (await addMember(p.f.db, p.f.org.id, "member", about)).id },
    ],
    "an agent, a message, and what is there under another kind's name": async () => [
      { kind: "person", id: p.f.agent.id },
      { kind: "task", id: (await p.said({ channelId: p.room, body: about })).id },
      { kind: "file", id: p.room },
      { kind: "channel", id: (await p.page({ title: about })).id },
    ],
    "what is no id at all": async () => [
      { kind: "channel", id: "" },
      { kind: "file", id: "' or true --" },
      { kind: "person", id: "%" },
    ],
  };
  test.each(Object.keys(never))("says nothing of %s", async (name) => {
    const made = await (never[name] as () => Promise<PageThing[]>)();
    expect(await names(p, made)).toEqual(made.map(() => null));
  });

  test("is told to nobody the app isn't open to, and to nobody at all while it is archived", async () => {
    const outsider = await p.person();
    const room = [{ kind: "channel" as const, id: p.room }];
    expect(await why(names(p, room, outsider.id))).toBe("workspace_app.not_open");
    expect(await why(pagePeople(p.a.deps, as(p, outsider.id), ""))).toBe("workspace_app.not_open");
    await changeAppState(p.a.deps, p.a.asking, "archive");
    expect(await why(names(p, room))).toBe("workspace_app.archived");
    await changeAppState(p.a.deps, p.a.asking, "restore");
  });

  test("a Paused app reads nothing of the workspace, and its people keep their names", async () => {
    await changeAppState(p.a.deps, p.a.asking, "pause");
    expect(
      await names(p, [
        { kind: "channel", id: p.room },
        { kind: "person", id: p.f.owner.id },
      ]),
    ).toEqual([null, { name: p.f.owner.name }]);
    await changeAppState(p.a.deps, p.a.asking, "resume");
  });

  test("a channel taken back from the app has no name from then on", async () => {
    const { id } = await p.channel({ name: "sales" });
    await p.f.db
      .update(schema.workspaceAppBoundPlaces)
      .set({ channelId: id })
      .where(eq(schema.workspaceAppBoundPlaces.need, "room"));
    expect(await names(p, [{ kind: "channel", id }])).toEqual([{ name: "sales" }]);
    await p.f.db.update(schema.channels).set({ visibility: "private" }).where(eq(schema.channels.id, id));
    expect(await names(p, [{ kind: "channel", id }])).toEqual([null]);
    await p.f.db
      .update(schema.workspaceAppBoundPlaces)
      .set({ channelId: p.room })
      .where(eq(schema.workspaceAppBoundPlaces.need, "room"));
  });

  test("a hundred things are two questions, and each counts as one read of the app's", async () => {
    const things = Array.from({ length: 50 }, () => ({ kind: "file" as const, id: crypto.randomUUID() }));
    const read = async () =>
      (await p.f.db.select().from(schema.workspaceAppReadDays)).reduce((sum, { reads }) => sum + reads, 0);
    const before = await read();
    await names(p, things);
    await names(p, things);
    expect((await read()) - before).toBe(2);
    // Who its people are is no read of a place.
    await names(p, [{ kind: "person", id: p.f.owner.id }]);
    expect((await read()) - before).toBe(2);
    expect(await why(names(p, [...things, { kind: "channel", id: p.room }]))).toBe("invalid_request");
  });

  test("a page that asks without end is told to wait", async () => {
    const one = [{ kind: "person" as const, id: p.f.owner.id }];
    for (let n = 0; n < APP_PAGE_LOOKUPS_A_MINUTE; n++) await names(p, one);
    expect(await why(names(p, one))).toBe("rate_limited");
    // Searching for people is the same count.
    expect(await why(pagePeople(p.a.deps, as(p), "a"))).toBe("rate_limited");
  });

  test("where the app may read no more in this minute it waits, and in this day it has no name to say", async () => {
    const room = [{ kind: "channel" as const, id: p.room }];
    const { rateLimiter } = p.a.deps;
    for (let n = 0; n < APP_READS_A_MINUTE; n++)
      await rateLimiter.consume(`workspace-app-reads:${p.a.app.id}`, { limit: APP_READS_A_MINUTE, windowMs: 60_000 });
    expect(await why(names(p, room))).toBe("rate_limited");
    freshMinute(p);
    const day = new Date().toISOString().slice(0, 10);
    const spent = { orgId: p.f.org.id, appId: p.a.app.id, need: "drive", day, reads: APP_READS_A_DAY };
    const { workspaceAppReadDays: days } = schema;
    await p.f.db
      .insert(days)
      .values(spent)
      .onConflictDoUpdate({
        target: [days.appId, days.day, days.need],
        set: { reads: APP_READS_A_DAY },
      });
    expect(await names(p, room)).toEqual([null]);
    await p.f.db.delete(days);
  });
});

describe("what only the person who looks lent it", () => {
  let p: ViewsApp;
  beforeAll(async () => {
    p = await viewsApp(sandbox, { more: LENT });
  });
  afterAll(() => p.a.close());

  test("has a name on their own page alone, and they read how much of it was looked at", async () => {
    const task = await p.task({ channelId: p.team, title: "Renew the lease" });
    const things: PageThing[] = [
      { kind: "channel", id: p.team },
      { kind: "task", id: task.id },
    ];
    const none = [null, null];
    // Everyone sees that task, and still the app reads it through nobody.
    expect(await names(p, things, p.bia)).toEqual(none);
    await p.lend(p.bia);
    expect(await names(p, things, p.bia)).toEqual([{ name: "team" }, { name: "Renew the lease" }]);
    expect(await names(p, things, p.caio)).toEqual(none);
    const read = (await p.reads()).map(({ userId, kind, place, items, reads }) => [userId, kind, place, items, reads]);
    expect(read.sort()).toEqual([
      [p.bia, "channel", "", 1, 1],
      [p.bia, "tasks", "", 1, 1],
    ]);
    await takeBackView(p.a.deps, p.as(p.bia));
    expect(await names(p, things, p.bia)).toEqual(none);
  });

  test("an administrator's page is told no more than anyone's", async () => {
    await makeAdmin(p.f.db, p.f.org.id, p.caio);
    await p.lend(p.caio);
    // They could open it: they aren't in it.
    const { id } = await p.channel({ name: "board", visibility: "private" });
    expect(await names(p, [{ kind: "channel", id }], p.caio)).toEqual([null]);
  });
});

describe("the people of its audience", () => {
  let p: ViewsApp;
  beforeAll(async () => {
    p = await viewsApp(sandbox, { more: LENT });
  });
  beforeEach(() => freshMinute(p));
  afterAll(() => p.a.close());
  const found = async (typed: string) => {
    const { people, more } = await pagePeople(p.a.deps, as(p, p.bia), typed);
    return { names: people.map(({ name }) => name), more };
  };

  test("are found by any part of their name, however it is accented", async () => {
    const joao = await addMember(p.f.db, p.f.org.id, "member", "João Prado");
    expect((await found("joao")).names).toEqual([]);
    await p.openTo([joao.id]);
    expect((await found("prado jo")).names).toEqual(["João Prado"]);
    expect((await found("")).names).toEqual(expect.arrayContaining(["Bia", "Caio", "João Prado"]));
    await p.openTo([joao.id], null);
    expect((await found("joao")).names).toEqual([]);
    expect(await names(p, [{ kind: "person", id: joao.id }], p.bia)).toEqual([null]);
  });

  test("are fifty at most, and the page is told that there are more", async () => {
    const many = [];
    for (let n = 0; n < 51; n++) many.push((await addMember(p.f.db, p.f.org.id, "member", `Quim ${n}`)).id);
    await p.f.db
      .insert(schema.workspaceAppAudience)
      .values(many.map((userId) => ({ orgId: p.f.org.id, appId: p.a.app.id, level: "use" as const, userId })) as never);
    const all = await found("quim");
    expect([all.names.length, all.more]).toEqual([50, true]);
    expect(await found("quim 50")).toEqual({ names: ["Quim 50"], more: false });
  });

  test("lose their name there as their account is blocked, or they leave", async () => {
    const caio = [{ kind: "person" as const, id: p.caio }];
    expect(await names(p, caio, p.bia)).toEqual([{ name: "Caio" }]);
    await setUserBlocked(p.f, p.caio, { blocked: true, reason: null });
    expect(await names(p, caio, p.bia)).toEqual([null]);
    await setUserBlocked(p.f, p.caio, { blocked: false, reason: null });
    expect(await names(p, caio, p.bia)).toEqual([{ name: "Caio" }]);
    await removeMember(p.f.db, p.f.owner.id, p.f.org.id, p.caio);
    expect(await names(p, caio, p.bia)).toEqual([null]);
  });

  test("are shown with the photo they keep here, made small", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNoUBAAIgYIBQAVDgLBZdObVwAAAABJRU5ErkJggg==";
    const blobs = await p.a.deps.blobs.forConfig(p.f.org.id, null);
    await setAvatar({ db: p.f.db, blobs }, p.bia, { imageBase64: PNG, contentType: "image/png" });
    const [bia] = await names(p, [{ kind: "person", id: p.bia }], p.bia);
    expect(
      Buffer.from(bia?.picture ?? "", "base64")
        .subarray(8, 12)
        .toString(),
    ).toBe("WEBP");
    // One kept on another site: the frame reaches none, and the page isn't told where it is.
    await p.f.db
      .update(schema.users)
      .set({ image: "https://pictures.example.com/bia.png" })
      .where(eq(schema.users.id, p.bia));
    expect(await names(p, [{ kind: "person", id: p.bia }], p.bia)).toEqual([{ name: "Bia" }]);
  });
});
