/** Who deletes an app, what is over at once, its own code logging out, and a deletion that is cut short (ADR 0414 §6). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, rowsOf, schema, sql } from "@agenteschat/db";
import {
  askAppDownload,
  connectAppAccount,
  createWorkspaceApp,
  deletedAppFiles,
  deleteWorkspaceApp,
  enqueueLeftAppDeletions,
  managedApps,
  restoreAppFiles,
  setAppHold,
  setOrgStanding,
  writeAppDownload,
} from "../src/index";
import { eraseApp } from "../src/workspace-apps/deletion/erase";
import { logOutsOf, runLogOuts, servicesOf } from "../src/workspace-apps/deletion/log-out";
import { postedBy } from "../src/workspace-apps/posts/author";
import { workOffDeletion } from "./deletion-work";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";
import { listenersApp, listens } from "./listeners-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
afterEach(() => a.close());

const SLOW = `(tools as Any).waits = mutation({ description: "Waits", input: any },
  async (ctx) => { await note(ctx, "began"); await new Promise((done) => setTimeout(done, 60_000)); });
export default app({ works: durable({ input: any }, async (step) => { await step.do("one", (ctx) => note(ctx, "one")); }) });`;
const { workspaceApps, workspaceAppAudience, workspaceAppAccounts, auditLog } = schema;

const work = (ahead?: number) => workOffDeletion({ ...a.f, appSandbox: a.appSandbox, blobs: a.deps.blobs }, ahead);
const remove = (userId = a.f.owner.id, app = a.asking.app) =>
  deleteWorkspaceApp(a.deps as never, { ...a.asking, userId, app });
const isGone = async () => {
  const { db } = a.f;
  const [left] = rowsOf<{ apps: number; roles: number }>(
    await db.execute(sql`select (select count(*)::int from workspace_apps) as apps,
      (select count(*)::int from pg_roles where rolname ~ '^app_') as roles`),
  );
  return left?.apps === 0 && left.roles === 0;
};
const refusal = (what: Promise<unknown>) =>
  what.then(
    () => null,
    (error) => error.code ?? String(error),
  );

describe("who deletes one", () => {
  beforeEach(async () => {
    a = await executionsApp(sandbox, { "index.ts": PRELUDE + SLOW, ...TABLES });
  });

  test("its owner, and whoever manages the workspace's apps; to anyone else it isn't theirs", async () => {
    const { db, org } = a.f;
    const other = await addMember(db, org.id, "member", "other");
    await db.insert(workspaceAppAudience).values({ orgId: org.id, appId: a.app.id, userId: other.id, level: "edit" });
    expect(await refusal(remove(other.id))).toBe("workspace_app.not_found");
    await db.update(workspaceApps).set({ ownerUserId: other.id });
    const admin = await addMember(db, org.id, "admin", "admin");
    await remove(admin.id);
    await work();
    expect(await isGone()).toBe(true);
    const said = await db.select().from(auditLog).where(eq(auditLog.action, "workspace_app.deleted"));
    expect(said).toMatchObject([
      { actorId: admin.id, targetId: a.app.id, details: { app: "Long work", handle: "long-work" } },
    ]);
  });

  test("under a hold it is deleted, and in a workspace that is suspended or being deleted it is not", async () => {
    const { db, pubsub, org } = a.f;
    const stands = (state: "hold" | "suspended") =>
      setOrgStanding({ db, pubsub }, org.id, { state, reason: null, notice: "silent" });
    await stands("suspended");
    expect(await refusal(remove())).toBe("org.suspended");
    await stands("hold");
    await db.update(schema.organizations).set({ deletionDueAt: new Date(Date.now() + 1e8) });
    expect(await refusal(remove())).toBe("org.deleting");
    await db.update(schema.organizations).set({ deletionDueAt: null });
    await remove();
    await work();
    expect(await isGone()).toBe(true);
  });
});

describe("at once", () => {
  beforeEach(async () => {
    a = await executionsApp(sandbox, { "index.ts": PRELUDE + SLOW, ...TABLES });
  });

  test("nobody finds it, and another app may have its handle, before anything of it was taken away", async () => {
    const { db, org, owner } = a.f;
    await remove();
    expect(await managedApps(db, a.asking)).toEqual([]);
    expect(await refusal(a.call("notes"))).toBe("workspace_app.not_found");
    expect(await refusal(remove(owner.id, a.app.id))).toBe("workspace_app.not_found");
    const next = await createWorkspaceApp(db, {
      orgId: org.id,
      ownerUserId: owner.id,
      handle: "long-work",
      name: "Long work",
    } as never);
    await work();
    expect(await db.select({ id: workspaceApps.id, handle: workspaceApps.handle }).from(workspaceApps)).toEqual([
      { id: next.id, handle: "long-work" },
    ]);
  });

  test("a call that runs is cut off, and an execution goes no further", async () => {
    await a.start("works");
    const cut = a.call("waits").catch(({ failure }) => failure);
    while (!(await a.notes()).includes("began")) await Bun.sleep(20);
    const from = performance.now();
    await remove();
    expect(await cut).toMatchObject({ code: "stopping", reason: "suspended" });
    expect(performance.now() - from).toBeLessThan(3000);
    await a.settle();
    await work();
    expect(await isGone()).toBe(true);
  });

  test("what it posted is marked as from an app that is gone, by the name it had", async () => {
    const { db, org } = a.f;
    const message = {
      id: Bun.randomUUIDv7(),
      authorType: "app",
      meta: { app: { id: a.app.id, name: "Before", workspace: true } },
    };
    await db.insert(schema.workspaceAppPosts).values({
      ...{ orgId: org.id, appId: a.app.id, messageId: message.id, channelId: a.f.general.id, appName: "Before" },
    } as never);
    const by = async () => (await postedBy(db, org.id, [message as never])).get(message.id);
    expect(await by()).toMatchObject({ name: "Long work", handle: "long-work" });
    await remove();
    const gone = { id: a.app.id, name: "Long work", workspace: true as const };
    expect(await by()).toEqual(gone);
    await work();
    expect(await by()).toEqual(gone);
  });
});

describe("its own code logs out", () => {
  const account = (host: string, onChange: string) =>
    `account({ scope: "app", hosts: ["${host}"], auth: secrets({ key: secret({ label: "Key" }) }), onChange: ${onChange} })`;
  const source = `import { account, defineApp, secret, secrets } from "@agenteschat/app";
export default defineApp({ name: "Long work", description: "Work that lasts", language: "en", tools: {}, accounts: {
  phone: ${account("phone.example.com", `async (ctx, { key, state }) => { if (state !== "removed" || key !== "") throw new Error(state); }`)},
  desk: ${account("desk.example.com", `async () => { throw new Error("it answers no more"); }`)},
  spare: ${account("spare.example.com", `() => { throw new Error("nobody connected it"); }`)},
  slow: ${account("slow.example.com", `async () => { await new Promise((done) => setTimeout(done, 60_000)); }`)},
} });`;
  /** As a later server lets one go live: today a Version that hears of its accounts waits. */
  const connect = async (...names: string[]) => {
    const { db, org } = a.f;
    const [version] = await db.select().from(schema.workspaceAppVersions);
    await db.update(workspaceApps).set({ liveVersionId: version?.id });
    for (const name of names)
      await db
        .insert(workspaceAppAccounts)
        .values({ orgId: org.id, appId: a.app.id, account: name, revision: crypto.randomUUID() });
  };
  beforeEach(async () => {
    a = await executionsApp(sandbox, { "index.ts": source }, undefined, undefined, null);
  });

  test("of each connected account that hears of it, and the services it stays signed in at are said", async () => {
    await connect("phone", "desk");
    expect(await remove()).toEqual({ notLoggedOut: ["desk.example.com"] });
    await work();
    expect(await isGone()).toBe(true);
  });

  test("whoever looks after it is told beforehand where a sign-in may stay listed, connected ones alone", async () => {
    const { db, org } = a.f;
    const at = async () => (await managedApps(db, a.asking))[0]?.signIns;
    expect(await at()).toEqual([]);
    await connect("slow", "phone");
    expect(await at()).toEqual(["phone.example.com", "slow.example.com"]);
    // One signed in to with "Sign in with …" is listed where its page to sign in is.
    const [slow] = await db.select().from(workspaceAppAccounts).where(eq(workspaceAppAccounts.account, "slow"));
    await db.insert(schema.workspaceAppAccountSignIns).values({
      ...{ accountId: slow?.id as string, orgId: org.id },
      signIn: { authorizationUrl: "https://login.example.com/authorize" } as never,
    });
    expect(await at()).toEqual(["login.example.com", "phone.example.com"]);
  });

  test("an Archived app does so on its last live Version", async () => {
    await connect("phone");
    await a.f.db.update(workspaceApps).set({ archivedAt: new Date() });
    expect(await remove()).toEqual({ notLoggedOut: [] });
  });

  // The operator's hold of the app alone lets none of its code run either (ADR 0414 §10).
  const change = { reason: null, notice: "silent" } as const;
  const HOLDS = {
    "the workspace": () => setOrgStanding(a.f, a.f.org.id, { state: "hold", ...change }),
    "the app": () => setAppHold(a.f, a.f.org.id, a.app.id, { held: true, ...change }),
  };
  test.each(Object.entries(HOLDS))("with %s on hold it is deleted all the same, and says so", async (_, hold) => {
    await connect("phone");
    await hold();
    let calls = 0;
    const counted = {
      ...a.appSandbox,
      call: (...asked: Parameters<typeof a.appSandbox.call>) => {
        calls++;
        return a.appSandbox.call(...asked);
      },
    };
    expect(await deleteWorkspaceApp({ ...a.deps, appSandbox: counted } as never, a.asking)).toEqual({
      notLoggedOut: ["phone.example.com"],
    });
    expect(calls).toBe(0);
    await work();
    expect(await isGone()).toBe(true);
  });

  test("with the App sandbox out of reach it is deleted all the same, and says so", async () => {
    await connect("phone");
    const down = async () => ({ ok: false, error: { code: "unreachable", retryable: true }, logs: [] });
    const outOfReach = { ...a.appSandbox, call: down, endApp: async () => false };
    expect(await deleteWorkspaceApp({ ...a.deps, appSandbox: outOfReach } as never, a.asking)).toEqual({
      notLoggedOut: ["phone.example.com"],
    });
    await work();
    expect(await isGone()).toBe(true);
  });

  test("whatever hasn't ended in its time is left", async () => {
    await connect("phone", "slow");
    const leaving = await logOutsOf(a.f.db, a.app);
    if (!leaving) throw new Error("it logs out of nothing");
    const from = performance.now();
    const left = await runLogOuts(a.deps, leaving.version, leaving.logOuts, 1500);
    expect(performance.now() - from).toBeLessThan(4000);
    expect(servicesOf(left)).toEqual(["slow.example.com"]);
  });

  test("a server that ends meanwhile leaves it to the job, which waits for the log-out's time and runs none again", async () => {
    await connect("phone");
    // As it stands where the server went right after the marking.
    const ended = { ...a.appSandbox, endApp: () => Promise.reject(new Error("the server ended")) };
    await expect(deleteWorkspaceApp({ ...a.deps, appSandbox: ended } as never, a.asking)).rejects.toThrow("ended");
    await work(30_000);
    expect(await isGone()).toBe(false);
    await a.f.db.update(workspaceApps).set({ eraseFrom: new Date() });
    await work(120_000);
    expect(await isGone()).toBe(true);
  });
});

describe("what was on its way as the app went", () => {
  const slowCheck = `import { account, defineApp, secret, secrets } from "@agenteschat/app";
export default defineApp({ name: "Long work", description: "Work that lasts", language: "en", tools: {}, accounts: {
  phone: account({ scope: "app", hosts: ["phone.example.com"], auth: secrets({ key: secret({ label: "Key" }) }),
    check: async (ctx) => { await ctx.accounts.phone.get(); await new Promise((done) => setTimeout(done, 1500)); return { as: "Ana" }; } }),
} });`;
  /** Deleted, with all of it taken away. */
  const goes = async () => {
    await remove();
    await work();
    expect(await isGone()).toBe(true);
  };
  const nothingLeft = async () => {
    expect(await stored()).toEqual([]);
    for (const table of [schema.workspaceAppVersions, schema.workspaceAppFiles, schema.workspaceAppAccounts])
      expect(await a.f.db.$count(table)).toBe(0);
  };
  const stored = async () =>
    (await (await a.deps.blobs.forConfig(a.f.org.id, null)).list("")).filter((key) => key.includes(a.app.id));
  const index = { "index.ts": PRELUDE + SLOW, ...TABLES };

  test("a build that runs ends with no such app, and leaves none of its files", async () => {
    a = await executionsApp(sandbox, index);
    const { promise: isBuilding, resolve: begun } = Promise.withResolvers<void>();
    const { promise: end, resolve: finish } = Promise.withResolvers<void>();
    const { build } = a.deps.appSandbox as NonNullable<typeof a.deps.appSandbox>;
    a.deps.appSandbox = {
      ...a.deps.appSandbox,
      build: async (asked) => {
        begun();
        await end;
        return build(asked);
      },
    } as typeof a.deps.appSandbox;
    const second = refusal(a.submit({ ...index, "migrations/0002_more.sql": "create table more (id int);" }, 1));
    await isBuilding;
    await goes();
    finish();
    expect(await second).toBe("workspace_app.not_found");
    await work();
    await nothingLeft();
  });

  test("an account whose check runs isn't connected", async () => {
    a = await executionsApp(sandbox, { "index.ts": slowCheck });
    const given = { over: null, fields: { key: { value: "a key of the tests" } } };
    const connecting = connectAppAccount(a.deps, a.asking, "phone", given);
    await Bun.sleep(700);
    await goes();
    expect(await connecting).toEqual({ said: null, why: "unavailable" });
    await nothingLeft();
  });

  test("a download that is being written is given up, with the parts of it", async () => {
    a = await executionsApp(sandbox, index);
    const { store } = await a.deps.blobs.forOrg(a.f.org.id);
    const { promise: isWriting, resolve: begun } = Promise.withResolvers<void>();
    const { promise: end, resolve: finish } = Promise.withResolvers<void>();
    const put = store.parts.put;
    store.parts.put = async (...asked) => {
      begun();
      await end;
      return put(...asked);
    };
    await askAppDownload(a.deps, { ...a.asking, appId: a.app.id });
    const [row] = await a.f.db.select().from(schema.workspaceAppDownloads);
    const writing = writeAppDownload(a.deps, row?.id as string, { finalAttempt: true }).catch(() => {});
    await isWriting;
    await goes();
    finish();
    await writing;
    await work();
    await nothingLeft();
  });

  test("a zip whose request went first, as with its person's account, goes from the store too", async () => {
    a = await executionsApp(sandbox, index);
    await askAppDownload(a.deps, { ...a.asking, appId: a.app.id });
    const [row] = await a.f.db.select().from(schema.workspaceAppDownloads);
    await writeAppDownload(a.deps, row?.id as string, { finalAttempt: true });
    await a.f.db.delete(schema.workspaceAppDownloads);
    expect(await stored()).toContain(row?.blobKey as string);
    await goes();
    await nothingLeft();
  });

  test("a deleted file that is restored is of no app that person has", async () => {
    const keep = `(tools as Any).keep = mutation({ description: "Keeps files", input: any }, async (ctx) => {
  await ctx.files.write("gone", "y"); await ctx.files.delete("gone"); });
export default app({});`;
    a = await executionsApp(sandbox, { "index.ts": PRELUDE + keep, ...TABLES });
    await a.call("keep");
    const [file] = (await deletedAppFiles(a.deps, a.asking)).files;
    await remove();
    expect(await refusal(restoreAppFiles(a.deps, a.asking, { id: file?.id as string }))).toBe(
      "workspace_app.not_found",
    );
    await work();
    await nothingLeft();
  });

  test("a Listener that writes ends, and no server starts it again", async () => {
    const beats = `{ line: listener({}, async (ctx: Any) => {
      for (;;) { await note(ctx, "beat"); await new Promise((done) => setTimeout(done, 20)); } }) }`;
    const l = await listenersApp(sandbox, listens(beats));
    a = l as unknown as ExecutionsApp;
    await l.tick();
    await l.until(async () => (await l.notes()).length > 3, "a beat");
    await goes();
    await l.after(60_000);
    expect(await a.f.db.$count(schema.workspaceAppListeners)).toBe(0);
    await nothingLeft();
    l.first.its.vanish();
  });
});

describe("a deletion that is cut short", () => {
  beforeEach(async () => {
    a = await executionsApp(sandbox, { "index.ts": PRELUDE + SLOW, ...TABLES });
    await a.start("works");
    await a.settle();
  });

  test("goes on from wherever it ended, whichever step that was", async () => {
    await remove();
    let cuts = 0;
    for (let at = 1; !(await isGone()); at++) {
      let steps = 0;
      const cut = async () => {
        if (++steps > at) throw new Error("the server ended");
        return true;
      };
      const done = await eraseApp({ ...a.f }, a.app, cut).catch(() => false);
      if (!done) cuts++;
      if (at > 200) throw new Error("it never came to its end");
    }
    expect(cuts).toBeGreaterThan(5);
    // The rows that need no foreign key, too.
    const [left] = rowsOf<{ n: number }>(
      await a.f.db.execute(sql`select count(*)::int as n from outbox where payload::text like ${`%${a.app.id}%`}`),
    );
    expect(left?.n).toBe(0);
  });

  test("is taken up again where its job is gone, once", async () => {
    const { db } = a.f;
    await remove();
    await db.delete(schema.outbox);
    expect(await enqueueLeftAppDeletions(db)).toBe(0);
    const later = new Date(Date.now() + 11 * 60_000);
    expect(await enqueueLeftAppDeletions(db, later)).toBe(1);
    expect(await enqueueLeftAppDeletions(db, later)).toBe(0);
    await work();
    expect(await isGone()).toBe(true);
  });
});
