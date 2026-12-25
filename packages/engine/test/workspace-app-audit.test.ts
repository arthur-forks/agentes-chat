/** An app's own entries of the audit log, and who reads them (ADR 0414 §12); what product analytics hears of apps (§13). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { asc, eq, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import { recordAudit } from "../src/audit";
import {
  type AuditRow,
  changeAppAccess,
  changeAppState,
  createOrganization,
  createRole,
  createWorkspaceApp,
  decideReachRequest,
  deleteWorkspaceApp,
  enableProductEvents,
  forgetAppsUsed,
  listAppAudit,
  listAudit,
  openAppPage,
  PRODUCT_EVENT_JOB,
  type ProductEventPayload,
  setMemberRoles,
  shareFileWithApps,
  submitAppVersion,
  trackAppUsed,
} from "../src/index";
import { callAppTool } from "../src/workspace-apps/call";
import { versionOf } from "../src/workspace-apps/versions";
import { workOffDeletion } from "./deletion-work";
import { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { join, placesApp } from "./places-app";
import { type PostsApp, postsApp } from "./posts-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

let p: PostsApp;
/** Ana, a member, owns the app. Bia manages the workspace's apps. Caio may change it. Dora uses it. */
let [ana, bia, caio, dora] = ["", "", "", ""];
beforeEach(async () => {
  p = await postsApp(sandbox);
  const { db, org, owner } = p.f;
  const member = async (name: string) => (await addMember(db, org.id, "member", name)).id;
  [ana, bia, caio, dora] = [await member("Ana"), await member("Bia"), await member("Caio"), await member("Dora")];
  const keepers = await createRole(db, owner.id, org.id, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(db, owner.id, org.id, bia, [keepers.id]);
  await db.insert(schema.workspaceAppAudience).values([
    { orgId: org.id, appId: p.a.app.id, userId: caio, level: "edit", approvedByUserId: bia },
    { orgId: org.id, appId: p.a.app.id, userId: dora, level: "use", approvedByUserId: bia },
  ]);
  await db.update(schema.workspaceApps).set({ ownerUserId: ana }).where(eq(schema.workspaceApps.id, p.a.app.id));
});
afterEach(async () => {
  enableProductEvents(false);
  forgetAppsUsed();
  await p.a.close();
});

const as = (userId: string) => ({ ...p.a.asking, userId });
const read = async (userId: string, page = {}) => (await listAppAudit(p.f.db, as(userId), page)).rows;
const actionsOf = (rows: AuditRow[]) => rows.map(({ action }) => action.replace("workspace_app.", ""));
const refusal = (asked: Promise<unknown>) =>
  asked.then(
    () => "answered",
    (error: { code?: string }) => error.code,
  );

describe("an app's entries", () => {
  test("are read by its owner and by whoever manages apps, without view_audit, and by nobody else", async () => {
    expect(await refusal(listAudit(p.f.db, ana, p.f.org.id))).not.toBe("answered");
    const rows = await read(ana);
    expect(actionsOf(rows)).toContain("version_live");
    expect(await read(bia)).toEqual(rows);
    for (const other of [caio, dora, (await addMember(p.f.db, p.f.org.id, "member")).id])
      expect(await refusal(listAppAudit(p.f.db, as(other)))).toBe("workspace_app.not_found");
  });

  test("come newest first, a page at a time, and none is another app's", async () => {
    const { db, org, agent } = p.f;
    await createWorkspaceApp(db, { orgId: org.id, ownerUserId: ana, agentId: agent.id, name: "Stock" });
    await changeAppState(p.a.deps, as(ana), "pause");
    await changeAppState(p.a.deps, as(ana), "resume");
    const all = await read(ana);
    expect(actionsOf(all).slice(0, 2)).toEqual(["resumed", "paused"]);
    expect(all.every(({ details }) => details.app === "Long work")).toBeTrue();
    const paged: AuditRow[] = [];
    let before: string | undefined;
    do {
      const { rows, next } = await listAppAudit(db, as(ana), { before, limit: 2 });
      paged.push(...rows);
      before = next ?? undefined;
    } while (before);
    expect(paged).toEqual(all);
  });

  test("say who is behind what the app did, and where, only where there is a person", async () => {
    const post = 'return ctx.needs.results.post({ text: "Ready" })';
    await p.a.call("act", { code: post }, dora);
    // Work that goes on by itself is still whose it was that started it.
    await p.a.call("start", { name: "steps", input: post }, caio);
    await p.a.settle();
    const [row] = await p.f.db.select().from(schema.workspaceAppVersions);
    const version = versionOf(row as NonNullable<typeof row>);
    const tool = version.declaration.tools.find(({ path }) => path.join(".") === "act");
    if (!tool) throw new Error("no such tool");
    const caller = { via: "schedule" } as const;
    const call = { kind: "action" as const, input: { code: post }, caller };
    const answer = await callAppTool(p.a.deps, version, tool, { state: "live" }, call);
    expect(answer).toMatchObject({ ok: true });
    const posts = (await read(ana)).filter(({ action }) => action === "workspace_app.posted");
    const its = { actor: { type: "app", id: p.a.app.id, name: "Long work" }, channel: { name: "results" } };
    expect(posts).toMatchObject([
      { ...its, onBehalfOf: null },
      { ...its, onBehalfOf: { id: caio, name: "Caio" } },
      { ...its, onBehalfOf: { id: dora, name: "Dora" } },
    ]);
  });

  test("don't name a private channel to whoever doesn't know of it", async () => {
    const { db } = p.f;
    const bound = async (userId: string) =>
      (await read(userId)).find(({ details }) => details.need === "results" && details.kind === "place");
    expect((await bound(ana))?.details).toMatchObject({ place: "results" });
    await p.a.call("act", { code: 'return ctx.needs.results.post({ text: "Ready" })' }, dora);
    await db.update(schema.channels).set({ visibility: "private" }).where(eq(schema.channels.id, p.results));

    expect((await bound(ana))?.details).not.toHaveProperty("place");
    expect(JSON.stringify(await read(ana))).not.toContain(p.results);
    const posted = (await read(ana)).find(({ action }) => action === "workspace_app.posted");
    expect(posted).toMatchObject({ channel: null, channelId: null });

    await join(db, p.f, p.results, ana);
    expect((await bound(ana))?.details).toMatchObject({ place: "results" });
  });

  test("don't name a private agent to whoever doesn't know of it", async () => {
    const { db, org, owner, agent } = p.f;
    const { id: appId } = p.a.app;
    const entry = { orgId: org.id, appId };
    await recordAudit(db, {
      ...entry,
      actor: { type: "app", id: appId },
      action: "workspace_app.work_given",
      target: { type: "agent", id: agent.id },
      details: { app: "Long work", agent: agent.name },
    });
    await recordAudit(db, {
      ...entry,
      actor: { type: "person", id: bia },
      action: "workspace_app.reach_approved",
      target: { type: "workspace_app", id: appId },
      details: { app: "Long work", kind: "agent", need: "reader", agentId: agent.id, agentName: agent.name },
    });
    const its = async () =>
      (await read(ana)).filter((row) => /work_given|reach_approved/.test(row.action)).map((row) => JSON.stringify(row));
    const [approved, gave] = await its();
    for (const one of [approved, gave]) expect(one).toContain(agent.name);

    await db
      .update(schema.agents)
      .set({ audienceMode: "owner", ownerUserId: owner.id })
      .where(eq(schema.agents.id, agent.id));
    for (const one of (await its()).slice(0, 2)) {
      expect(one).not.toContain(agent.name);
      expect(one).not.toContain(agent.id);
    }
  });

  test("outlive the app, with the name it had", async () => {
    const { db, org, owner, agent } = p.f;
    const { id } = await createWorkspaceApp(db, { orgId: org.id, ownerUserId: ana, agentId: agent.id, name: "Stock" });
    await db.delete(schema.workspaceApps).where(eq(schema.workspaceApps.id, id));
    const { rows } = await listAudit(db, owner.id, org.id);
    expect(rows.find(({ target }) => target.id === id)).toMatchObject({
      action: "workspace_app.created",
      actor: { type: "agent", id: agent.id },
      onBehalfOf: { id: ana, name: "Ana" },
      details: { app: "Stock", handle: "stock" },
    });
  });

  test("leave out what a person lent it, which the workspace's log has", async () => {
    const { db, org, owner } = p.f;
    const app = { type: "workspace_app", id: p.a.app.id };
    const lent = { orgId: org.id, actor: { type: "person" as const, id: dora }, target: app };
    // A kind of lending of a later day too, by its name.
    for (const what of ["account_lent", "view_lent"])
      await recordAudit(db, { ...lent, action: `workspace_app.own_${what}`, details: { app: "Long work" } });
    for (const reader of [ana, bia]) expect((await read(reader)).filter(({ actor }) => actor.id === dora)).toEqual([]);
    const { rows } = await listAudit(db, owner.id, org.id, { actorId: dora });
    expect(rows).toHaveLength(2);
  });
});

test("a file shared with an app is named only to whoever reads it", async () => {
  const its = await placesApp(sandbox);
  try {
    const { db, org, owner, artifactDeps } = its.f;
    const owns = (await addMember(db, org.id, "member")).id;
    for (const file of [{ title: "wages.txt", share: "conversation" as const }, { title: "menu.txt" }])
      await shareFileWithApps(artifactDeps, org.id, owner.id, (await its.file(file)).id, [its.a.app.id]);
    await db.update(schema.workspaceApps).set({ ownerUserId: owns }).where(eq(schema.workspaceApps.id, its.a.app.id));
    const shared = async (userId: string) =>
      (await listAppAudit(db, { ...its.a.asking, userId })).rows
        .filter(({ action }) => action === "artifact.shared_with_app")
        .map(({ details, target }) => [details.title, typeof target.id]);
    expect(await shared(owner.id)).toEqual([
      ["menu.txt", "string"],
      ["wages.txt", "string"],
    ]);
    expect(await shared(owns)).toEqual([
      ["menu.txt", "string"],
      [undefined, "object"],
    ]);
  } finally {
    await its.a.close();
  }
});

describe("product analytics", () => {
  /** What is queued, as the name of the event, who did it and what it says beside the workspace and the app. */
  const queued = async () => {
    const jobs = await p.f.db
      .select({ payload: schema.outbox.payload })
      .from(schema.outbox)
      .where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB))
      .orderBy(asc(schema.outbox.createdAt), asc(schema.outbox.id));
    return jobs.flatMap(({ payload }) => {
      const { userId, items } = payload as unknown as ProductEventPayload;
      return items.map(({ event, props: { workspace, app, ...more } }) => [event, userId, more]);
    });
  };
  const forget = () => p.f.db.delete(schema.outbox).where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB));

  test("hears nothing without a collector", async () => {
    const { db, org, agent } = p.f;
    await createWorkspaceApp(db, { orgId: org.id, ownerUserId: ana, agentId: agent.id, name: "Stock" });
    await changeAppState(p.a.deps, as(ana), "archive");
    trackAppUsed(db, p.a.app, dora, "web");
    await Bun.sleep(20);
    expect(await queued()).toEqual([]);
  });

  test("hears of an app made and archived, and of the workspace's first alone", async () => {
    enableProductEvents();
    const { db, org, owner, agent } = p.f;
    const make = (name: string) => createWorkspaceApp(db, { orgId: org.id, ownerUserId: ana, agentId: agent.id, name });
    const { handle } = await make("Stock");
    // The one of this test's setting was there before.
    expect(await queued()).toEqual([["app_created", ana, { from: "agent" }]]);
    await forget();
    await changeAppState(p.a.deps, { ...as(ana), app: handle }, "archive");
    expect(await queued()).toEqual([["app_archived", ana, {}]]);
    await forget();
    const { organization } = await createOrganization(db, owner.id, { name: "New" });
    const [hers] = await db
      .insert(schema.agents)
      .values({ ...agent, id: undefined, orgId: organization.id })
      .returning();
    await forget();
    const ask = { orgId: organization.id, ownerUserId: owner.id, agentId: hers?.id as string };
    await createWorkspaceApp(db, { ...ask, name: "Stock" });
    await createWorkspaceApp(db, { ...ask, name: "Orders" });
    expect((await queued()).map(([event]) => event)).toEqual(["app_created", "first_app_created", "app_created"]);
  });

  test("hears of an app deleted, also once all of it is gone, whose entries stay", async () => {
    enableProductEvents();
    const { db, org, owner } = p.f;
    await deleteWorkspaceApp(p.a.deps as never, as(ana));
    await workOffDeletion({ ...p.f, appSandbox: p.a.appSandbox, blobs: p.a.deps.blobs });
    expect(await db.$count(schema.workspaceApps, eq(schema.workspaceApps.id, p.a.app.id))).toBe(0);
    expect(await queued()).toEqual([["app_deleted", ana, {}]]);
    const [entry] = (await listAudit(db, owner.id, org.id)).rows;
    expect(entry).toMatchObject({ action: "workspace_app.deleted", actor: { id: ana }, target: { id: p.a.app.id } });
  });

  test("hears of a Draft shared once it is, of each piece approved by its kind, and never of whom", async () => {
    enableProductEvents();
    const { db, org } = p.f;
    const deciding = as(bia);
    const share = async (id: string) => {
      const { request } = await changeAppAccess(p.a.deps, deciding, {
        changes: [{ who: { type: "person", id }, level: "use" }],
      });
      if (!request) throw new Error("nothing is asked");
      const approve = request.pieces.map((piece) => ({ id: piece.id }));
      await decideReachRequest(p.a.deps, { ...deciding, request: request.id }, approve);
    };
    await db.delete(schema.workspaceAppAudience).where(eq(schema.workspaceAppAudience.orgId, org.id));
    await share(dora);
    await share(caio);
    expect(await queued()).toEqual([
      ["app_shared", bia, {}],
      ["first_app_shared", bia, {}],
      ["app_reach_approved", bia, { kind: "audience" }],
      ["app_reach_approved", bia, { kind: "audience" }],
    ]);
    // Closed and shared again, long after: a Draft that is shared, and no first.
    await forget();
    await db.delete(schema.workspaceAppAudience).where(eq(schema.workspaceAppAudience.orgId, org.id));
    await share(dora);
    expect((await queued()).map(([event]) => event)).toEqual(["app_shared", "app_reach_approved"]);
  });

  test("hears of a Version live, and whether it is the app's first", async () => {
    enableProductEvents();
    const { db, org, owner } = p.f;
    await db.delete(schema.workspaceAppAudience).where(eq(schema.workspaceAppAudience.orgId, org.id));
    const [draft] = await db
      .insert(schema.workspaceApps)
      .values({ orgId: org.id, handle: "stock", name: "Stock", ownerUserId: owner.id })
      .returning();
    const live = async (description: string, base: number | null) => {
      const index = `import { defineApp } from "@agenteschat/app";
export default defineApp({ name: "Stock", description: "${description}", language: "en", tools: {} });
`;
      const kept = await submitAppVersion(p.a.deps, {
        ...{ orgId: org.id, appId: draft?.id as string, base, files: source({ "index.ts": index }) },
        ...{ message: "Another", by: { userId: owner.id } },
      });
      if (!kept.ok) throw new Error(JSON.stringify(kept));
    };
    await live("What there is", null);
    await live("What is left", 1);
    expect(await queued()).toEqual([
      ["app_live", owner.id, { first: true }],
      ["app_live", owner.id, { first: false }],
    ]);
  });

  test("hears once a day that a person used an app, and once of the workspace's first", async () => {
    enableProductEvents();
    const { db } = p.f;
    const day = (n: number) => new Date(Date.UTC(2027, 0, n, 12));
    const use = async (who: string, surface: "web" | "phone", at: Date) => {
      trackAppUsed(db, p.a.app, who, surface, at);
      await Bun.sleep(30);
    };
    // The fixture's app was called from its page already today, which is before those days.
    await db.delete(schema.workspaceAppUsageDays);
    await use(dora, "phone", day(1));
    await use(dora, "web", day(1));
    // Another server, which hasn't seen them.
    forgetAppsUsed();
    await use(dora, "web", day(1));
    await use(caio, "web", day(1));
    await use(dora, "web", day(2));
    expect(await queued()).toEqual([
      ["app_used", dora, { surface: "phone" }],
      ["first_app_used", dora, { surface: "phone" }],
      ["app_used", caio, { surface: "web" }],
      ["app_used", dora, { surface: "web" }],
    ]);
  });

  test("the first is told by what came before, whenever that was", async () => {
    enableProductEvents();
    const { db, org } = p.f;
    const days = schema.workspaceAppUsageDays;
    await db.delete(days);
    await db
      .insert(days)
      .values({ orgId: org.id, appId: p.a.app.id, day: "2026-01-05", measure: "calls", word: "page", amount: 1 });
    trackAppUsed(db, p.a.app, dora, "web");
    await Bun.sleep(30);
    expect((await queued()).map(([event]) => event)).toEqual(["app_used"]);
  });

  test("opening a page asks the database nothing for it but once", async () => {
    enableProductEvents();
    let asked = 0;
    const db = new Proxy(p.f.db, {
      get(of, key, self) {
        asked++;
        return Reflect.get(of, key, self);
      },
    });
    trackAppUsed(db, p.a.app, dora, "web");
    await Bun.sleep(30);
    const once = asked;
    trackAppUsed(db, p.a.app, dora, "web");
    expect([once > 0, asked - once]).toEqual([true, 0]);
    expect((await openAppPage(p.a.deps, as(dora))).app.id).toBe(p.a.app.id);
  });
});
