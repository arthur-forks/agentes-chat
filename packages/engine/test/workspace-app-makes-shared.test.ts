/** Who sees what a Workspace app made, as its audience changes, and where its files' copies are kept (ADR 0409 §9, ADR 0415 §8). */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema, sql } from "@agenteschat/db";
import {
  getArtifact,
  getIssueDetail,
  getWikiPage,
  removeMember,
  saveStorage,
  setFileSharing,
  setIssueAudience,
  setWikiFolderAudience,
  setWikiPageAudience,
  storageUsage,
  testStorage,
  updateIssue,
} from "../src/index";
import { executionsSandbox } from "./executions-app";
import { type MakesApp, makesApp } from "./makes-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

let m: MakesApp;
let bia: string;
let caio: string;
let dora: string;
beforeEach(async () => {
  m = await makesApp(sandbox);
  [bia, caio, dora] = [await m.member("bia"), await m.member("caio"), await m.member("dora")];
});
afterEach(() => m.a.close());

type Ids = { file: string; page: string; task: string };
const person = (userId: string) => ({ type: "person" as const, userId });
const sees = async (read: Promise<unknown>) =>
  read.then(
    () => true,
    () => false,
  );
/** Which of the three somebody sees, as the workspace itself would answer them. */
async function seenBy(who: string, { file, page, task }: Ids) {
  const { f } = m;
  const orgId = f.org.id;
  const [aFile, aPage, aTask] = [
    await sees(getArtifact(f.artifactDeps, person(who), orgId, file)),
    await sees(getWikiPage(f.db, person(who), orgId, page)),
    await sees(getIssueDetail(f.db, person(who), orgId, { id: task })),
  ];
  return [aFile && "file", aPage && "page", aTask && "task"].filter(Boolean);
}
const ALL = ["file", "page", "task"];

async function makeAll(sharedWith?: string[], has = m.f.owner.id): Promise<Ids> {
  await m.write("a.txt", "a");
  const shared = sharedWith && { sharedWith };
  return {
    file: (await m.make("files", { file: "a.txt", ...shared })).id,
    page: (await m.make("pages", { title: "Decided", text: "Yes", ...shared })).id,
    task: (await m.make("tasks", { title: "Check", for: has, ...shared })).id,
  };
}

describe("who may use the app sees what it makes", () => {
  test("and nobody else: whoever comes to it sees it from then on, and whoever leaves it no more", async () => {
    await m.open({ type: "person", id: bia });
    const ids = await makeAll();
    expect([await seenBy(bia, ids), await seenBy(caio, ids)]).toEqual([ALL, []]);
    await m.open({ type: "person", id: caio });
    expect([await seenBy(bia, ids), await seenBy(caio, ids)]).toEqual([ALL, ALL]);
    await m.open({ type: "person", id: bia }, null);
    expect([await seenBy(bia, ids), await seenBy(caio, ids), await seenBy(m.f.owner.id, ids)]).toEqual([[], ALL, ALL]);
  });

  test("the whole workspace, until it is no longer the app's audience", async () => {
    await m.open({ type: "everyone" });
    const ids = await makeAll();
    expect(await seenBy(dora, ids)).toEqual(ALL);
    await m.open({ type: "everyone" }, null);
    expect(await seenBy(dora, ids)).toEqual([]);
    await m.open({ type: "everyone" });
    expect(await seenBy(dora, ids)).toEqual(ALL);
  });

  test("whoever leaves the workspace is off the lists, and has no task of the app's", async () => {
    await m.open({ type: "person", id: bia });
    const ids = await makeAll(undefined, bia);
    await removeMember(m.f.db, m.f.owner.id, m.f.org.id, bia, { pubsub: m.f.pubsub });
    await m.drain();
    const lists = [
      (await m.file(ids.file)).shareUserIds,
      (await m.page(ids.page)).audienceUserIds,
      (await m.task(ids.task)).audienceUserIds,
    ];
    expect(lists).toEqual([[m.f.owner.id], [m.f.owner.id], [m.f.owner.id]]);
  });
});

describe("shared with fewer", () => {
  test("only they see it, never wider as the audience grows, and only while they are of it", async () => {
    await m.open({ type: "person", id: bia });
    await m.open({ type: "person", id: caio });
    const ids = await makeAll([bia], bia);
    expect([await seenBy(bia, ids), await seenBy(caio, ids)]).toEqual([ALL, []]);
    await m.open({ type: "everyone" });
    expect([await seenBy(bia, ids), await seenBy(caio, ids), await seenBy(dora, ids)]).toEqual([ALL, [], []]);
    await m.open({ type: "everyone" }, null);
    await m.open({ type: "person", id: bia }, null);
    expect(await seenBy(bia, ids)).toEqual([]);
    expect(await getIssueDetail(m.f.db, person(m.f.owner.id), m.f.org.id, { id: ids.task })).toMatchObject({
      assignees: [],
    });
  });

  test("nobody outside the audience can be named, and then nothing is made", async () => {
    await m.write("a.txt", "a");
    for (const asked of [
      `files.create({ file: "a.txt", sharedWith: ["${bia}"] })`,
      `pages.create({ title: "Decided", text: "", sharedWith: ["${bia}"] })`,
      `tasks.create({ title: "Check", for: "${m.f.owner.id}", sharedWith: ["${bia}"] })`,
    ])
      expect(await m.heard(`await ctx.makes.${asked}`)).toMatchObject({
        message: expect.stringContaining("nobody in"),
      });
    expect(await m.rows()).toEqual([]);
  });
});

describe("what a person shared since is theirs", () => {
  test("it stays with whom they gave it to, and goes from whom the app did", async () => {
    const { f } = m;
    await m.open({ type: "person", id: bia });
    const ids = await makeAll();
    const wider = [m.f.owner.id, bia, dora];
    await setFileSharing(f.artifactDeps, f.owner.id, f.org.id, ids.file, {
      mode: "people",
      userIds: wider,
      roleIds: [],
    });
    await setWikiPageAudience({ db: f.db }, f.owner.id, f.org.id, ids.page, { userIds: wider, roleIds: [] });
    await setIssueAudience(f, person(f.owner.id), f.org.id, ids.task, {
      ...{ mode: "people", userIds: wider, channelId: null },
    });
    await m.open({ type: "person", id: caio });
    expect([await seenBy(dora, ids), await seenBy(caio, ids)]).toEqual([ALL, []]);
    await m.open({ type: "person", id: bia }, null);
    expect([await seenBy(dora, ids), await seenBy(bia, ids)]).toEqual([ALL, []]);
  });

  test("whom they left out stays out, however the audience goes", async () => {
    const { f } = m;
    for (const id of [bia, caio]) await m.open({ type: "person", id });
    const ids = await makeAll();
    const fewer = [f.owner.id, bia];
    await setFileSharing(f.artifactDeps, f.owner.id, f.org.id, ids.file, {
      ...{ mode: "people", userIds: fewer, roleIds: [] },
    });
    await setWikiPageAudience({ db: f.db }, f.owner.id, f.org.id, ids.page, { userIds: fewer, roleIds: [] });
    await setIssueAudience(f, person(f.owner.id), f.org.id, ids.task, {
      ...{ mode: "people", userIds: fewer, channelId: null },
    });
    // The very people they chose, for a while.
    await m.open({ type: "person", id: caio }, null);
    await m.open({ type: "everyone" });
    expect([await seenBy(bia, ids), await seenBy(caio, ids), await seenBy(dora, ids)]).toEqual([ALL, [], []]);
  });

  test("whom they gave it to by hand keeps it, also one who came to the app and left it", async () => {
    const { f } = m;
    await m.open({ type: "person", id: bia });
    const ids = await makeAll();
    const share = async (userIds: string[]) => {
      await setFileSharing(f.artifactDeps, f.owner.id, f.org.id, ids.file, { mode: "people", userIds, roleIds: [] });
      await setWikiPageAudience({ db: f.db }, f.owner.id, f.org.id, ids.page, { userIds, roleIds: [] });
      await setIssueAudience(f, person(f.owner.id), f.org.id, ids.task, { mode: "people", userIds });
    };
    await share([f.owner.id, bia, dora]);
    await m.open({ type: "person", id: caio });
    await share([f.owner.id, bia, dora, caio]);
    await m.open({ type: "person", id: caio }, null);
    expect([await seenBy(caio, ids), await seenBy(dora, ids)]).toEqual([ALL, ALL]);
  });

  test("a task they opened to all, or one in a channel, is no longer with who left the app", async () => {
    const { f } = m;
    await m.open({ type: "person", id: bia });
    const tasks = [
      await m.make("tasks", { title: "In the channel", in: "results", for: bia }),
      await m.make("tasks", { title: "Everyone's", for: bia }),
    ];
    await setIssueAudience(f, person(f.owner.id), f.org.id, tasks[1]?.id as string, {
      ...{ mode: "everyone", userIds: [], channelId: null },
    });
    await m.open({ type: "person", id: bia }, null);
    for (const { id } of tasks) {
      const task = await getIssueDetail(f.db, person(dora), f.org.id, { id });
      expect(task).toMatchObject({ assignees: [] });
    }
  });

  test("a task a person was put on by somebody else keeps them", async () => {
    await m.open({ type: "person", id: bia });
    const { id } = await m.make("tasks", { title: "Check", for: m.f.owner.id });
    await updateIssue(m.f, person(m.f.owner.id), m.f.org.id, id, {
      assignees: [
        { type: "person", id: m.f.owner.id },
        { type: "person", id: bia },
      ],
    });
    await m.open({ type: "person", id: bia }, null);
    const task = await getIssueDetail(m.f.db, person(bia), m.f.org.id, { id });
    expect(task.assignees).toMatchObject([{ id: m.f.owner.id }, { id: bia }]);
  });
});

test("a page in a folder that few see is seen by no more than they", async () => {
  await m.open({ type: "person", id: bia });
  const few = { userIds: [m.f.owner.id, caio], roleIds: [] };
  await setWikiFolderAudience({ db: m.f.db }, m.f.owner.id, m.f.org.id, "Reports", few, null);
  const { id } = await m.make("pages", { title: "Decided", text: "Yes", folder: "Reports" });
  const mayRead = async (who: string) => sees(getWikiPage(m.f.db, person(who), m.f.org.id, id));
  expect([await mayRead(m.f.owner.id), await mayRead(bia), await mayRead(caio)]).toEqual([true, false, false]);
  await m.open({ type: "person", id: caio });
  expect([await mayRead(bia), await mayRead(caio)]).toEqual([false, true]);
});

test("a folder that is opened again opens no page of the app's past its audience, and gives back what it held", async () => {
  const { f } = m;
  for (const id of [bia, caio]) await m.open({ type: "person", id });
  const limit = (userIds: string[] | null) =>
    setWikiFolderAudience({ db: f.db }, f.owner.id, f.org.id, "Finance", userIds && { userIds, roleIds: [] }, null);
  const { id: before } = await m.make("pages", { title: "Before", text: "Yes", folder: "Finance" });
  const readers = async (id: string) => {
    const may = await Promise.all([bia, caio, dora].map((who) => sees(getWikiPage(f.db, person(who), f.org.id, id))));
    return ["bia", "caio", "dora"].filter((_, i) => may[i]);
  };
  // The app's very audience, then fewer.
  await limit([f.owner.id, bia, caio]);
  const { id: within } = await m.make("pages", { title: "Within", text: "Yes", folder: "Finance" });
  await limit([f.owner.id, bia]);
  expect([await readers(before), await readers(within)]).toEqual([["bia"], ["bia"]]);
  await limit(null);
  expect([await readers(before), await readers(within)]).toEqual([
    ["bia", "caio"],
    ["bia", "caio"],
  ]);
  await m.settle();
  expect([await readers(before), await readers(within)]).toEqual([
    ["bia", "caio"],
    ["bia", "caio"],
  ]);
  // One that a person gave to fewer, the folder's very people, stays with those.
  await setWikiPageAudience({ db: f.db }, f.owner.id, f.org.id, before, { userIds: [f.owner.id, bia], roleIds: [] });
  await limit([f.owner.id, bia]);
  await limit(null);
  await m.settle();
  await m.open({ type: "everyone" });
  expect([await readers(before), await readers(within)]).toEqual([["bia"], ["bia", "caio", "dora"]]);
});

test("whoever loses the app as a thing is made doesn't have it", async () => {
  await m.open({ type: "person", id: bia });
  // Between its reading of the audience and its end, with nobody told of it after that.
  const { f } = m;
  await f.db.execute(sql`create function leaves() returns trigger language plpgsql as
    'begin delete from workspace_app_audience where user_id is not null; return null; end'`);
  await f.db.execute(sql`create trigger leaves after insert on workspace_app_made execute function leaves()`);
  const ids = {} as Ids;
  for (const what of ["files", "pages", "tasks"] as const) {
    await f.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: f.org.id, appId: m.app.id, userId: bia, level: "use" })
      .onConflictDoNothing();
    const given = {
      files: { file: "a.txt" },
      pages: { title: "Decided", text: "" },
      tasks: { title: "Check", for: bia },
    };
    if (what === "files") await m.write("a.txt", "a");
    ids[({ files: "file", pages: "page", tasks: "task" } as const)[what]] = (await m.make(what, given[what])).id;
  }
  expect(await seenBy(bia, ids)).toEqual([]);
  expect(await seenBy(f.owner.id, ids)).toEqual(ALL);
});

test("in the workspace's own bucket the copy is made there, in its folder, and counts for nothing here", async () => {
  const { f } = m;
  const bucket = {
    ...{ endpoint: "https://s3.example.com", region: "us-east-1", bucket: "acme-files", prefix: "agentes" },
    ...{ pathStyle: true, accessKeyId: "AKIATEST", secretAccessKey: "secret-test-key-123456" },
  };
  // Kept here, and copied from here into the bucket once there is one.
  await m.write("before.txt", "0123456789");
  expect((await testStorage(f.storage, f.owner.id, f.org.id, bucket)).ok).toBe(true);
  await saveStorage(f.storage, f.owner.id, f.org.id, { kind: "s3", s3: bucket });
  await m.write("after.txt", "9876543210");
  const used = (await storageUsage(f.db, f.org.id)).usedBytes;
  for (const [file, holds] of [
    ["before.txt", "0123456789"],
    ["after.txt", "9876543210"],
  ] as const) {
    const { id } = await m.make("files", { file });
    const { artifactVersions } = schema;
    const [version] = await f.db.select().from(artifactVersions).where(eq(artifactVersions.artifactId, id));
    expect(version?.storageConfigId).not.toBeNull();
    const store = await f.artifactDeps.blobs.forConfig(f.org.id, version?.storageConfigId ?? null);
    expect(new TextDecoder().decode((await store.get(version?.blobKey as string))?.body)).toBe(holds);
  }
  expect((await storageUsage(f.db, f.org.id)).usedBytes).toBe(used);
});
