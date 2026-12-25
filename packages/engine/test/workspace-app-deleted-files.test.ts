/** A file an app deleted is kept 7 days, and whoever looks after the app restores it (ADR 0415 §10, ADR 0414). */
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { APP_FILES, type BlobStore, createMemoryBlobStore, singleStoreResolver } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  changeAppState,
  createRole,
  type DeletedAppFiles,
  deletedAppFiles,
  filesKept,
  type OrgLimits,
  removeWorkspaceApp,
  restoreAppFiles,
  setMemberRoles,
  setOrgLimits,
  sweepStoredFiles,
} from "../src/index";
import { storageUsage } from "../src/limits";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";

const { auditLog, organizations, workspaceApps, workspaceAppStoredFiles, workspaceAppStoredTotals } = schema;
const HOUR = 3600_000;
const DAY = 24 * HOUR;

const INDEX = `${PRELUDE}
Object.assign(tools, {
  act: mutation({ description: "Runs code", input: z.object({ code: z.string() }) }, (ctx, { code }) =>
    new (Object.getPrototypeOf(async () => {}).constructor)("ctx", code)(ctx)),
});
export default app({});
`;
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
let store: BlobStore;
/** How much later it is for whoever restores and for the workers. The app's code writes and deletes today. */
let since = 0;
beforeEach(async () => {
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES }, undefined, () => {
    store = createMemoryBlobStore();
    return singleStoreResolver(store);
  });
  since = 0;
});
afterEach(() => a.close());

const act = (code: string) => a.call("act", { code });
const later = (ms: number) => {
  since += ms;
};
const now = () => new Date(Date.now() + since);
const deps = () => ({ ...a.deps, now });
const sweep = () => sweepStoredFiles(deps());
const listed = (asked: Parameters<typeof deletedAppFiles>[2] = {}, asking = a.asking) =>
  deletedAppFiles(deps(), asking, asked);
const paths = ({ files }: DeletedAppFiles) => files.map(({ path }) => path);
const restore = (which: Parameters<typeof restoreAppFiles>[2], asking = a.asking) =>
  restoreAppFiles(deps(), asking, which);
/** By its path, the last one deleted there. */
const restorePath = async (path: string) => {
  const found = (await listed({ find: path })).files.find((file) => file.path === path);
  return restore({ id: found?.id as string });
};
const text = (path: string) => act(`return (await ctx.files.read(${JSON.stringify(path)})).text()`);
const there = () => act(`return (await ctx.files.list("")).files.map(({ path }) => path)`);
const keys = () => store.list(`orgs/${a.app.orgId}/workspace-apps/${a.app.id}/files/`);
const limit = (over: Partial<OrgLimits>) =>
  setOrgLimits(a.f.db, a.app.orgId, {
    ...{ members: null, membersMax: null, payerUserId: null, storageBytes: null, uploadBytesPerDay: null },
    ...{ platformUsdPerMonth: null, connectorUsdPerMonth: null, biggerComputer: null, biggerDisk: null },
    ...{ mcpCallsPer10Min: null, apps: null, appSecondsPerDay: null },
    ...over,
  });
const audited = async () =>
  (await a.f.db.select().from(auditLog).where(eq(auditLog.action, "workspace_app.files_restored"))).map(
    ({ actorId, targetId, details }) => ({ actorId, targetId, details }),
  );

test("a deleted file is out of the app's sight and of every count, and comes back as it was", async () => {
  await act(`await ctx.files.write("cases/42/a.txt", "hello"); await ctx.files.write("b.txt", "other")`);
  const { usedBytes } = await storageUsage(a.f.db, a.app.orgId);
  await act(`await ctx.files.delete("cases/42/a.txt")`);
  expect(await there()).toEqual(["b.txt"]);
  expect(await act(`return ctx.files.stat("cases/42/a.txt")`)).toBeNull();
  expect(await filesKept(a.f.db, a.app)).toMatchObject({ count: 1, bytes: 5 });
  expect((await storageUsage(a.f.db, a.app.orgId)).usedBytes).toBe(usedBytes - 5);

  later(6 * DAY);
  await sweep();
  const { count, files } = await listed();
  expect(count).toBe(1);
  expect(files).toMatchObject([{ path: "cases/42/a.txt", size: 5, type: "text/plain; charset=utf-8" }]);
  expect(files[0]?.until.getTime()).toBe((files[0]?.deletedAt.getTime() ?? 0) + 7 * DAY);

  expect(await restore({ id: files[0]?.id as string })).toEqual({
    ...{ restored: 1, numbered: 0, path: "cases/42/a.txt", left: 0 },
  });
  expect(await text("cases/42/a.txt")).toBe("hello");
  expect(await filesKept(a.f.db, a.app)).toMatchObject({ count: 2, bytes: 10 });
  expect((await listed()).count).toBe(0);
  // Never its path, which is the app's own data.
  expect(await audited()).toEqual([
    { actorId: a.f.owner.id, targetId: a.app.id, details: { app: "Long work", handle: "long-work", count: 1 } },
  ]);
});

test("after 7 days it is gone, for whoever asks at that very moment too", async () => {
  await act(`await ctx.files.write("a", "x"); await ctx.files.delete("a")`);
  const [file] = (await listed()).files;
  later(7 * DAY);
  expect((await listed()).count).toBe(0);
  expect(restore({ id: file?.id as string })).rejects.toMatchObject({ code: "workspace_app.file_gone" });
  expect(await keys()).toHaveLength(1);
  expect(await sweep()).toEqual({ dropped: 1, failed: 0 });
  expect(await keys()).toEqual([]);
  expect(await a.f.db.select().from(workspaceAppStoredTotals)).toMatchObject([{ files: 0, deletedFiles: 0 }]);
  expect(await audited()).toEqual([]);
});

test("a replaced file is no deleted one", async () => {
  await act(`await ctx.files.write("a", "one"); await ctx.files.write("a", "two");
    await ctx.files.write("b", "three"); await ctx.files.move("b", "a")`);
  expect((await listed()).count).toBe(0);
  later(2 * HOUR);
  expect(await sweep()).toEqual({ dropped: 2, failed: 0 });
});

test("what is at the path by now stays, and the one that comes back gets a number", async () => {
  await act(
    `for (const n of [1, 2]) { await ctx.files.write("in/plan.pdf", "v" + n); await ctx.files.delete("in/plan.pdf") }`,
  );
  await act(`await ctx.files.write("in/plan.pdf", "now")`);
  expect(paths(await listed())).toEqual(["in/plan.pdf", "in/plan.pdf"]);
  expect(await restorePath("in/plan.pdf")).toMatchObject({ numbered: 1, path: "in/plan (2).pdf" });
  expect(await restorePath("in/plan.pdf")).toMatchObject({ numbered: 1, path: "in/plan (3).pdf" });
  expect(await Promise.all(["in/plan.pdf", "in/plan (2).pdf", "in/plan (3).pdf"].map(text))).toEqual([
    ...["now", "v2", "v1"],
  ]);
});

test("a number never makes a path longer than the app's code can name", async () => {
  const [long, deep] = [`${"é".repeat(254)}.pdf`, `${"d".repeat(509)}/a`];
  await act(`for (const path of ${JSON.stringify([long, deep])}) {
    await ctx.files.write(path, "old"); await ctx.files.delete(path); await ctx.files.write(path, "new") }`);
  const { path } = await restorePath(long);
  expect(path).toEndWith("é (2).pdf");
  expect(await text(path as string)).toBe("old");
  // Where the folder's name leaves no room for one, it comes back at the top.
  const other = await restorePath(deep);
  expect(other.path).not.toContain("/");
  expect(await text(other.path as string)).toBe("old");
});

test("all of a prefix deleted by mistake comes back at once, and nothing deleted since", async () => {
  await act(`for (const n of [1, 2, 3]) await ctx.files.write("cases/" + n + "/A 100%.txt", "" + n);
    await ctx.files.write("other", "x"); await ctx.files.deletePrefix("cases/"); await ctx.files.delete("other")`);
  const found = await listed({ find: "CASES/" });
  expect(paths(found)).toEqual(["cases/1/A 100%.txt", "cases/2/A 100%.txt", "cases/3/A 100%.txt"]);
  // Looked for letter by letter.
  expect((await listed({ find: "%" })).count).toBe(3);
  expect((await listed({ find: "a_1" })).count).toBe(0);
  await Bun.sleep(5);
  await act(`await ctx.files.write("cases/late", "x"); await ctx.files.delete("cases/late")`);
  expect(await restore({ find: "cases/", before: found.asOf })).toEqual({
    ...{ restored: 3, numbered: 0, path: null, left: 0 },
  });
  expect(await there()).toEqual(["cases/1/A 100%.txt", "cases/2/A 100%.txt", "cases/3/A 100%.txt"]);
  expect(paths(await listed())).toEqual(["cases/late", "other"]);
  expect((await audited()).map(({ details }) => (details as { count: number }).count)).toEqual([3]);
});

test("of one path deleted twice, the last one gets it back", async () => {
  await act(
    `for (const n of [1, 2]) { await ctx.files.write("a.txt", "v" + n); await ctx.files.delete("a.txt"); await new Promise((r) => setTimeout(r, 5)) }`,
  );
  expect(await restore({ find: "", before: now() })).toMatchObject({ restored: 2, numbered: 1 });
  expect([await text("a.txt"), await text("a (2).txt")]).toEqual(["v2", "v1"]);
});

test("a page of the list goes on where the one before ended", async () => {
  await act(`await Promise.all(Array.from({ length: 120 }, (_, i) => ctx.files.write("n/" + String(i).padStart(3, "0"), "x")));
    await ctx.files.deletePrefix("n/")`);
  const seen: string[] = [];
  let after: string | undefined;
  do {
    const page = await listed({ after });
    expect(page.count).toBe(120);
    seen.push(...paths(page));
    after = page.next ?? undefined;
  } while (after);
  expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => `n/${String(i).padStart(3, "0")}`));
  expect(listed({ after: "made up" })).rejects.toThrow("Invalid cursor");
});

test("with no room in the workspace, or for one file more in the app, nothing comes back and nothing is lost", async () => {
  await act(`await ctx.files.write("a", "0123456789"); await ctx.files.delete("a")`);
  const { usedBytes } = await storageUsage(a.f.db, a.app.orgId);
  await limit({ storageBytes: usedBytes + 9 });
  expect(restorePath("a")).rejects.toMatchObject({ code: "storage.full" });
  // The day's uploads are for what arrives, and it comes back.
  await limit({ storageBytes: usedBytes + 10, uploadBytesPerDay: 1 });
  await a.f.db.update(workspaceAppStoredTotals).set({ files: APP_FILES });
  expect(restorePath("a")).rejects.toMatchObject({ code: "workspace_app.full" });
  expect((await listed()).count).toBe(1);
  await a.f.db.update(workspaceAppStoredTotals).set({ files: 0 });
  expect(await restorePath("a")).toMatchObject({ restored: 1 });
});

test("its owner and whoever manages the workspace's apps restore, and nobody else sees a thing", async () => {
  const [bia, caio] = [
    await addMember(a.f.db, a.f.org.id, "member", "Bia"),
    await addMember(a.f.db, a.f.org.id, "member", "Caio"),
  ];
  const keepers = await createRole(a.f.db, a.f.owner.id, a.f.org.id, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(a.f.db, a.f.owner.id, a.f.org.id, caio.id, [keepers.id]);
  await act(`await ctx.files.write("a", "x"); await ctx.files.delete("a")`);
  const [file] = (await listed()).files;
  const asBia = { ...a.asking, userId: bia.id };
  // The edit level is no management.
  await a.f.db.insert(schema.workspaceAppAudience).values({ orgId: a.f.org.id, appId: a.app.id, level: "edit" });
  expect(listed({}, asBia)).rejects.toMatchObject({ code: "workspace_app.not_found" });
  expect(restore({ id: file?.id as string }, asBia)).rejects.toMatchObject({ code: "workspace_app.not_found" });
  expect(await restore({ id: file?.id as string }, { ...a.asking, userId: caio.id })).toMatchObject({ restored: 1 });
  expect(await audited()).toMatchObject([{ actorId: caio.id }]);
});

test("a hold and an archive leave it open, for the 7 days go on; a deletion on its way and a suspension don't", async () => {
  const stands = (set: Partial<typeof organizations.$inferInsert>) =>
    a.f.db.update(organizations).set(set).where(eq(organizations.id, a.f.org.id));
  await act(
    `await ctx.files.write("a", "x"); await ctx.files.write("b", "y"); await ctx.files.deletePrefix("a"); await ctx.files.deletePrefix("b")`,
  );
  const [one, two] = (await listed()).files.map(({ id }) => id) as [string, string];
  await stands({ standing: "hold" });
  expect(await restore({ id: one })).toMatchObject({ restored: 1 });
  await stands({ standing: "active", deletionRequestedAt: new Date(), deletionDueAt: new Date(Date.now() + DAY) });
  expect(restore({ id: two })).rejects.toMatchObject({ code: "org.deleting" });
  await stands({ standing: "suspended", deletionRequestedAt: null, deletionDueAt: null });
  expect(listed()).rejects.toMatchObject({ code: "org.suspended" });
  expect(restore({ id: two })).rejects.toMatchObject({ code: "org.suspended" });
  await stands({ standing: "active" });
  await changeAppState(a.deps, a.asking, "archive");
  expect(await restore({ id: two })).toMatchObject({ restored: 1 });
});

test("deleting the app takes its kept deletes at once", async () => {
  await act(`await ctx.files.write("a", "x"); await ctx.files.delete("a"); await ctx.files.write("b", "y")`);
  await removeWorkspaceApp(a.deps, a.app);
  expect(await sweep()).toEqual({ dropped: 2, failed: 0 });
  expect(await keys()).toEqual([]);
  expect(await a.f.db.$count(workspaceAppStoredFiles)).toBe(0);
  expect(await a.f.db.$count(workspaceApps)).toBe(0);
});
