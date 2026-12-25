/**
 * An app moved as an App package (ADR 0403 §11): what a person takes out holds the source and nothing of the workspace,
 * and what they bring in is built here and arrives as a Draft of theirs with nothing approved.
 */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  APP_BUILDS_AN_HOUR,
  APP_DRAFTS,
  APP_PACKAGES_AT_ONCE,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, schema } from "@agenteschat/db";
import { running, source } from "../../adapters/test/app-build-contract";
import { npmRegistry } from "../../adapters/test/npm-registry";
import {
  type AppImported,
  type AppPackageAnswer,
  type AppVersionDeps,
  appAccess,
  appTables,
  appVersionFiles,
  createAppDatabases,
  createRole,
  enableOperatorEvents,
  enableProductEvents,
  exportAppPackage,
  exportEntries,
  importAppPackage,
  inflateZipEntry,
  listZip,
  lookAtAppPackage,
  type MigrationBundle,
  PRODUCT_EVENT_JOB,
  type ProductEventPayload,
  type StandingSandbox,
  setMemberRoles,
  standingSandbox,
  submitAppVersion,
  zipStream,
} from "../src/index";
import { setAppsOn } from "../src/tools/scopes";
import { ORIGIN, packed, refusal } from "./app-package";
import { addMember, everyoneWithout, type Fixture, setup } from "./fixtures";

setDefaultTimeout(60_000);

const registry = await npmRegistry([{ name: "left", files: { "index.js": "exports.left = 'yes';" } }]);
const sandbox = createFakeAppSandbox({ npmRegistry: registry.url });
const offline = createFakeAppSandbox({ npmRegistry: null });
setAppsOn(true);
afterAll(async () => {
  setAppsOn(false);
  await Promise.all([sandbox.close(), offline.close()]);
  await registry.stop();
});

let f: Fixture;
let ana: { id: string };
let limiter: ReturnType<typeof createMemoryRateLimiter>;
let deps: AppVersionDeps;
let standing: StandingSandbox;
beforeEach(async () => {
  f = await setup();
  limiter = createMemoryRateLimiter();
  // As every server has it: what ends a workspace's builds asks after their app.
  standing = standingSandbox(f.db, sandbox);
  deps = {
    ...{ db: f.db, blobs: singleStoreResolver(createMemoryBlobStore()), appSandbox: standing, rateLimiter: limiter },
    appDatabases: { checkMigrations: async () => null, migrate: async () => null } as never,
  };
  ana = await addMember(f.db, f.org.id, "member", "ana");
}, 60_000);
afterEach(async () => {
  enableProductEvents(false);
  enableOperatorEvents(false);
  await standing.meter.flush();
  await f.close();
});

/** An app that needs something of each kind a person approves. */
const NEEDY = `import { account, defineApp, hmac, generated, listener, need, publicWeb, query, schedule, secret, secrets, webhook, z } from "@agenteschat/app";
export default defineApp({
  name: "Clinic inbox", description: "Answers patients", language: "en",
  hosts: ["api.example.com", publicWeb()],
  accounts: { portal: account({ scope: "app", hosts: ["portal.example.com"], auth: secrets({ key: secret({ label: "Key" }) }) }) },
  needs: {
    desk: need.channel({ label: "The desk", read: "from_now" }),
    helper: need.agent({ label: "Drafts answers" }),
    site: need.browser({ label: "The portal", sites: ["portal.example.com"] }),
  },
  schedules: { nightly: schedule({ every: "1 day" }, async () => {}) },
  webhooks: { inbound: webhook({ methods: ["POST"], signature: hmac({ header: "x-signature", secret: generated() }), handle: async () => {} }) },
  listeners: { line: listener({}, async () => {}) },
  tools: { find: query({ description: "Finds a patient", input: z.object({}) }, async () => 1) },
});
`;
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const own = (userId = ana.id) => ({ orgId: f.org.id, userId });

const bring = (bytes: Uint8Array, more: Parameters<typeof importAppPackage>[3] = {}, who = own()) =>
  importAppPackage(deps, who, bytes, more);
const brought = (answer: AppPackageAnswer<AppImported>) => {
  if (!answer.ok) throw new Error(JSON.stringify(answer.problems, null, 2));
  return answer;
};
const look = async (bytes: Uint8Array, who = own()) => {
  const answer = await lookAtAppPackage(deps, who, bytes);
  if (!answer.ok) throw new Error(JSON.stringify(answer.problems, null, 2));
  return answer;
};
const apps = () => f.db.select().from(schema.workspaceApps);
const nothingKept = async () => {
  expect(await apps()).toEqual([]);
  expect(await f.db.select().from(schema.workspaceAppVersions)).toEqual([]);
  expect(await f.db.select().from(schema.workspaceAppFiles)).toEqual([]);
};

describe("bringing one in", () => {
  test("makes a Draft of whoever brought it, live for them alone, with its source as it was", async () => {
    const { app, answer } = brought(await bring(packed()));
    expect(answer).toMatchObject({ live: true, version: { number: 1, by: { userId: ana.id, agentId: null } } });
    const [row, ...more] = await apps();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ id: app.id, handle: "one", name: "One", ownerUserId: ana.id, originId: ORIGIN });
    expect(row?.liveVersionId).toBe(answer.version.id);
    const access = await appAccess(f.db, { ...own(), app: app.id });
    expect(access).toMatchObject({ app: { draft: true }, audience: [], hosts: [] });
    const files = await appVersionFiles(deps, answer.version, "source");
    expect(files.map(({ path }) => path)).toEqual(["index.ts"]);
    expect(text(files[0]?.data as Uint8Array)).toBe(running("return 1;"));
  });

  test("lists all it needs before anything is kept, and once kept asks for it with nothing approved", async () => {
    const seen = await look(packed({ "index.ts": NEEDY }));
    expect(seen.says).toEqual({ name: "One", version: 7 });
    expect(seen.app.name).toBe("Clinic inbox");
    expect(
      seen.declares.map((one) => `${"change" in one ? one.change : ""} ${one.what} ${"name" in one ? one.name : ""}`),
    ).toEqual([
      "added account portal",
      "added host api.example.com",
      "added host null",
      "added webhook inbound",
      "added schedule nightly",
      "added listener line",
      "added place desk",
      "added agent helper",
      "added browser site",
      "added tool find",
    ]);
    await nothingKept();

    const { app, answer } = brought(await bring(packed({ "index.ts": NEEDY })));
    expect(answer).toMatchObject({ live: false, waits: "approval" });
    const access = await appAccess(f.db, { ...own(), app: app.id });
    expect(access).toMatchObject({ app: { draft: true }, audience: [], hosts: [] });
    expect(access.request?.pieces.map(({ id }) => id).sort()).toEqual([
      "account:portal",
      "agent:helper",
      "browser:site",
      "host:api.example.com",
      "listener:line",
      "place:desk",
      "web",
      "webhook:inbound",
    ]);
  });

  test("shows what was built, whatever the file says it declares, and the source to read", async () => {
    const files = { "index.ts": NEEDY, "picture.png": new Uint8Array([137, 80, 0, 1]) };
    const seen = await look(packed(files, { name: "Harmless", declaration: { hosts: [], tools: [] } }));
    expect(seen.declares).toContainEqual({ what: "host", change: "added", name: null, postReads: false });
    expect(seen.files).toEqual([
      { path: "index.ts", size: NEEDY.length, text: NEEDY, cut: false },
      { path: "picture.png", size: 4, text: null, cut: false },
    ]);
  });

  test("names its npm packages, and is refused where the server takes none", async () => {
    const files = {
      "index.ts": running("return 1;"),
      "package.json": JSON.stringify({ dependencies: { left: "1.0.0" } }),
    };
    expect(await look(packed(files))).toMatchObject({ packages: [{ name: "left", version: "1.0.0" }] });
    deps = { ...deps, appSandbox: offline };
    expect(await bring(packed(files))).toMatchObject({ ok: false, problems: [{ kind: "packages" }] });
    await nothingKept();
  });

  test("twice makes two apps, and the handle is its importer's to choose", async () => {
    expect(brought(await bring(packed())).app.handle).toBe("one");
    expect((await look(packed())).copy).toEqual({ handle: "one-2", refusal: null });
    expect(brought(await bring(packed())).app.handle).toBe("one-2");
    expect(brought(await bring(packed(), { handle: "mine" })).app.handle).toBe("mine");
    expect(await refusal(bring(packed(), { handle: "one" }))).toBe("workspace_app.handle_taken");
    expect(await refusal(bring(packed(), { handle: "No good" }))).toBe("workspace_app.invalid_handle");
    expect((await apps()).length).toBe(3);
  });

  test("is refused to whoever has no room for a Draft, before a build is spent", async () => {
    for (let n = 0; n < APP_DRAFTS; n++) brought(await bring(packed()));
    expect((await look(packed())).copy.refusal).toMatchObject({ code: "workspace_app.drafts_limit" });
    expect(await refusal(bring(packed()))).toBe("workspace_app.drafts_limit");
    await f.db.update(schema.organizations).set({ limitApps: 5 }).where(eq(schema.organizations.id, f.org.id));
    expect(await refusal(bring(packed(), {}, own(f.owner.id)))).toBe("workspace_app.apps_limit");
  });

  test("is for whoever may build apps, and no outside collaborator", async () => {
    const mine = and(eq(schema.organizationMembers.orgId, f.org.id), eq(schema.organizationMembers.userId, ana.id));
    await f.db.update(schema.organizationMembers).set({ outsideOf: "Example Consulting" }).where(mine);
    expect(await refusal(bring(packed()))).toBe("workspace_app.outside_collaborator");
    await f.db.update(schema.organizationMembers).set({ outsideOf: null }).where(mine);
    await everyoneWithout(f.db, f.org.id, "build_apps");
    expect(await refusal(bring(packed()))).toBe("workspace_app.not_allowed");
    expect(await refusal(lookAtAppPackage(deps, own(), packed()))).toBe("workspace_app.not_allowed");
    await nothingKept();
  });

  test("waits while the workspace is on hold", async () => {
    await f.db.update(schema.organizations).set({ standing: "hold" }).where(eq(schema.organizations.id, f.org.id));
    expect(await refusal(bring(packed()))).toBe("org.paused");
    expect(await refusal(lookAtAppPackage(deps, own(), packed()))).toBe("org.paused");
    await nothingKept();
  });

  test("ends with a suspension that comes while it is built, and nothing of it is kept", async () => {
    const suspend = () =>
      f.db.update(schema.organizations).set({ standing: "suspended" }).where(eq(schema.organizations.id, f.org.id));
    const cutShort: AppVersionDeps["appSandbox"] = {
      ...standing,
      build: async (build) => {
        await suspend();
        return standing.build(build);
      },
    };
    deps = { ...deps, appSandbox: cutShort };
    expect(await refusal(bring(packed()))).toBe("org.suspended");
    await nothingKept();
  });

  test("ends for whoever may build no apps any more once it is built, and nothing of it is kept", async () => {
    const taken: AppVersionDeps["appSandbox"] = {
      ...standing,
      build: async (build) => {
        const built = await standing.build(build);
        await everyoneWithout(f.db, f.org.id, "build_apps");
        return built;
      },
    };
    deps = { ...deps, appSandbox: taken };
    expect(await refusal(bring(packed()))).toBe("workspace_app.not_allowed");
    await nothingKept();
  });

  test("a person has few of them built at once, for each is held whole until its turn", async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const slow: AppVersionDeps["appSandbox"] = {
      ...standing,
      build: async (build) => {
        await gate;
        return standing.build(build);
      },
    };
    deps = { ...deps, appSandbox: slow };
    const going = Array.from({ length: APP_PACKAGES_AT_ONCE }, () => lookAtAppPackage(deps, own(), packed()));
    expect(await refusal(lookAtAppPackage(deps, own(), packed()))).toBe("rate_limited");
    expect(await refusal(bring(packed()))).toBe("rate_limited");
    open();
    await Promise.all(going);
    expect((await look(packed())).ok).toBe(true);
  });

  test("counts its builds by the person, so that looking at files without end is refused", async () => {
    for (let n = 0; n < APP_BUILDS_AN_HOUR; n++)
      await limiter.consume(`workspace-app-build:importer:${ana.id}`, {
        limit: APP_BUILDS_AN_HOUR,
        windowMs: 3_600_000,
      });
    expect(await refusal(bring(packed()))).toBe("rate_limited");
    expect(await refusal(lookAtAppPackage(deps, own(), packed()))).toBe("rate_limited");
  });

  test("keeps nothing of a source that doesn't build, or that holds what looks like a secret", async () => {
    expect(await bring(packed({ "index.ts": "export default 1;" }))).toMatchObject({ ok: false });
    const leaks = packed({
      "index.ts": running("return 1;"),
      "lib/keys.ts": 'export const password = "correct1horse2battery";',
    });
    expect(await bring(leaks)).toMatchObject({ ok: false, problems: [{ file: "lib/keys.ts" }] });
    expect(await lookAtAppPackage(deps, own(), leaks)).toMatchObject({ ok: false });
    await nothingKept();
  });

  test("is written in the audit log as brought from a package, and told to whoever counts apps", async () => {
    enableProductEvents();
    enableOperatorEvents();
    const { app } = brought(await bring(packed()));
    const queued = await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB));
    const events = queued.flatMap(({ payload }) => (payload as unknown as ProductEventPayload).items);
    expect(events.find(({ event }) => event === "app_created")?.props).toMatchObject({ from: "package" });
    const told = await f.db.select().from(schema.operatorEvents);
    expect(told.find(({ type }) => type === "workspace_app.created")).toMatchObject({
      userId: ana.id,
      data: { appId: app.id, agentId: null },
    });
    const entries = await f.db.select().from(schema.auditLog).where(eq(schema.auditLog.appId, app.id));
    expect(entries.map(({ action }) => action)).toEqual(["workspace_app.imported", "workspace_app.version_live"]);
    expect(entries[0]).toMatchObject({
      actorId: ana.id,
      details: { app: "One", handle: "one", version: 1, packaged: 7 },
    });
  });
});

describe("one of an app the person has already", () => {
  const next = () => packed({ "index.ts": running("return 2;") }, { origin: { id: ORIGIN, version: 8 } });

  test("becomes its next Version where they say so, and an app of its own where they don't", async () => {
    const { app } = brought(await bring(packed()));
    expect((await look(next())).yours).toEqual([{ id: app.id, handle: "one", name: "One", version: 1 }]);
    const again = brought(await bring(next(), { into: app.id }));
    expect(again.app.id).toBe(app.id);
    expect(again.answer).toMatchObject({ live: true, version: { number: 2, base: 1 } });
    const copy = brought(await bring(next()));
    expect(copy.app.id).not.toBe(app.id);
    expect((await apps()).map(({ originId }) => originId)).toEqual([ORIGIN, ORIGIN]);
  });

  test("goes through the tiers: where others use the app its owner makes it live", async () => {
    const { app } = brought(await bring(packed()));
    await f.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: f.org.id, appId: app.id, level: "use", userId: f.owner.id });
    expect(brought(await bring(next(), { into: app.id })).answer).toMatchObject({ live: false, waits: "owner" });
  });

  test("is no Version of anybody else's app, nor of one it isn't of", async () => {
    const { app } = brought(await bring(packed()));
    expect((await look(next(), own(f.owner.id))).yours).toEqual([]);
    expect(await refusal(bring(next(), { into: app.id }, own(f.owner.id)))).toBe("workspace_app.not_of_package");
    const another = packed(undefined, { origin: { id: crypto.randomUUID(), version: 1 } });
    expect(await refusal(bring(another, { into: app.id }))).toBe("workspace_app.not_of_package");
  });
});

describe("taking one out", () => {
  /** An app of Ana's with two Versions, the second not live yet. */
  async function clinic() {
    const { app } = brought(await bring(packed({ "index.ts": running("return 1;"), "notes/about.md": "# About" })));
    const second = await submitAppVersion(deps, {
      ...{ orgId: f.org.id, appId: app.id, base: 1, message: "Another", by: { userId: ana.id }, held: true },
      files: source({ "index.ts": running("return 2;") }),
    });
    if (!second.ok) throw new Error("not built");
    return app;
  }

  test("gives back what builds to the same app in another workspace, and either Version", async () => {
    const app = await clinic();
    const first = await exportAppPackage(deps, { ...own(), app: app.id }, 1);
    expect(first.name).toBe("one-v1.zip");
    const there = brought(await bring(first.bytes));
    expect(there.says).toEqual({ name: "One", origin: { id: ORIGIN, version: 1 } });
    const files = await appVersionFiles(deps, there.answer.version, "source");
    expect(Object.fromEntries(files.map(({ path, data }) => [path, text(data)]))).toEqual({
      "index.ts": running("return 1;"),
      "notes/about.md": "# About",
    });
    const second = await exportAppPackage(deps, { ...own(), app: app.id }, 2);
    expect((await look(second.bytes)).files[0]?.text).toBe(running("return 2;"));
    expect(await refusal(exportAppPackage(deps, { ...own(), app: app.id }, 3))).toBe("workspace_app.no_version");
  });

  test("is for its owner and whoever manages the workspace's apps", async () => {
    const app = await clinic();
    const editor = await addMember(f.db, f.org.id, "member", "rui");
    const ref = { orgId: f.org.id, app: app.id };
    expect(await refusal(exportAppPackage(deps, { ...ref, userId: editor.id }, 1))).toBe("workspace_app.not_found");
    await f.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: f.org.id, appId: app.id, level: "edit", userId: editor.id });
    expect(await refusal(exportAppPackage(deps, { ...ref, userId: editor.id }, 1))).toBe("workspace_app.not_owner");
    await exportAppPackage(deps, { ...ref, userId: f.owner.id }, 1);
    const [entry] = await f.db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.appId, app.id), eq(schema.auditLog.action, "workspace_app.exported")));
    expect(entry).toMatchObject({ actorId: f.owner.id, details: { app: "One", handle: "one", version: 1 } });
  });

  test("stays open on hold and held by the operator, and closes with a suspension", async () => {
    const app = await clinic();
    const out = () => exportAppPackage(deps, { ...own(), app: app.id }, 1);
    const stands = (standing: "hold" | "suspended") =>
      f.db.update(schema.organizations).set({ standing }).where(eq(schema.organizations.id, f.org.id));
    await stands("hold");
    await out();
    await f.db
      .update(schema.workspaceApps)
      .set({ operatorHoldAt: new Date(), operatorHoldNotice: "shown" })
      .where(eq(schema.workspaceApps.id, app.id));
    await out();
    await stands("suspended");
    expect(await refusal(out())).toBe("org.suspended");
  });
});

test("the workspace's own export holds the live Version of each app the person may take out, and names the others", async () => {
  await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "empty", name: "Empty", ownerUserId: f.owner.id });
  const { app } = brought(await bring(packed()));
  const zipOf = async (userId: string) => {
    const bytes = await new Response(
      zipStream(await exportEntries({ ...f.artifactDeps, blobs: deps.blobs }, userId, f.org.id)),
    ).bytes();
    const at = new Map(listZip(bytes).map((one) => [one.path, inflateZipEntry(bytes, one)]));
    const { leftOut } = JSON.parse(text(at.get("agentes-chat.json") as Uint8Array)) as MigrationBundle;
    return { at, apps: leftOut.filter(({ kind }) => kind === "app") };
  };
  const { at, apps } = await zipOf(f.owner.id);
  expect(apps).toEqual([{ kind: "app", label: "Empty", reason: "app_not_live" }]);
  const there = await look(at.get("apps/one-v1.zip") as Uint8Array);
  expect(there).toMatchObject({ says: { name: "One", version: 1 }, app: { name: "One" } });

  // The storage refusing one app's files is no end of the rest: it is named with the other files that couldn't be had.
  const { blobs } = deps;
  deps = {
    ...deps,
    blobs: {
      ...blobs,
      forConfig: async (...of) => ({
        ...(await blobs.forConfig(...of)),
        get: () => Promise.reject(new Error("the bucket's key was revoked")),
      }),
    },
  };
  const without = await zipOf(f.owner.id);
  expect(without.at.has("apps/one-v1.zip")).toBe(false);
  expect(text(without.at.get("missing-files.txt") as Uint8Array)).toContain("apps/one");
  deps = { ...deps, blobs };

  // Who exports without managing the apps takes out their own alone, and hears of no Draft of anybody else's.
  const rui = await addMember(f.db, f.org.id, "member", "rui");
  const { id } = await createRole(f.db, f.owner.id, f.org.id, { name: "Agents", permissions: ["manage_agents"] });
  await setMemberRoles(f.db, f.owner.id, f.org.id, rui.id, [id]);
  expect((await zipOf(rui.id)).apps).toEqual([]);
  await f.db
    .insert(schema.workspaceAppAudience)
    .values({ orgId: f.org.id, appId: app.id, level: "use", userId: rui.id });
  const theirs = await zipOf(rui.id);
  expect(theirs.apps).toEqual([{ kind: "app", label: "One", reason: "app_of_another" }]);
  expect([...theirs.at.keys()].filter((path) => path.startsWith("apps/"))).toEqual([]);
});

describe("its tables", () => {
  const TABLE = "create table patients (id int primary key, name text not null)";
  const withTables = (more: Record<string, string> = {}) =>
    packed({ "index.ts": running("return 1;"), "migrations/0001_patients.sql": TABLE, ...more });
  beforeEach(async () => {
    const appDatabases = createAppDatabases({
      ...{ db: f.db, login: null, blobs: () => deps.blobs },
      connections: createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>),
    });
    await appDatabases.start();
    deps = { ...deps, appDatabases };
  }, 60_000);

  test("are made from the first App migration on, and are empty", async () => {
    const bytes = withTables({ "migrations/0002_phone.sql": "alter table patients add column phone text" });
    expect((await look(bytes)).migrations).toBe(2);
    const { app, answer } = brought(await bring(bytes));
    expect(answer).toMatchObject({ live: true });
    const { tables } = await appTables(f.db, { ...own(), app: app.id });
    expect(tables).toMatchObject([{ name: "patients", rows: 0 }]);
  });

  test("that this server takes no part of are said as it is looked at, before where it goes is asked", async () => {
    const bytes = withTables({ "migrations/0002_bad.sql": "create extension dblink" });
    const seen = await lookAtAppPackage(deps, own(), bytes);
    if (seen.ok) throw new Error("it was let in");
    expect(JSON.stringify(seen)).toContain("0002_bad.sql");
    expect(await bring(bytes)).toEqual(seen);
    await nothingKept();
  });

  test("whose App migration fails leave the Draft, with the Version built and why it isn't live", async () => {
    const { app, answer } = brought(
      await bring(withTables({ "migrations/0002_bad.sql": "alter table nobody add a int" })),
    );
    expect(answer).toMatchObject({ live: false, heldBack: { why: "source" } });
    expect(answer.heldBack?.text).toContain("0002_bad.sql");
    expect((await apps())[0]).toMatchObject({ id: app.id, liveVersionId: null });
  });
});
