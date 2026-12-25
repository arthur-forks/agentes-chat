/** A person is asked for their view of the workspace, lends it and takes it back, and who is told what of it (ADR 0409 §8). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { APP_VIEWS } from "@agenteschat/adapters";
import { and, eq, isNull, schema } from "@agenteschat/db";
import {
  answerLending,
  appAccess,
  appsInChannel,
  appView,
  changeAppAccess,
  changeAppState,
  decideReachRequest,
  listAppAudit,
  listLentApps,
  openAppPage,
  removeMember,
  setOrgStanding,
  takeBackView,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { placesSource } from "./places-app";
import { AWAY, IN_USE, VIEW_OF, type ViewsApp, viewsApp } from "./views-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

const code = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (error: { code?: string }) => error.code,
  );

describe("that an app may ask for it", () => {
  let a: ExecutionsApp;
  afterEach(() => a?.close());
  const asks = (label: string) => {
    const files = placesSource("");
    return { ...files, "index.ts": files["index.ts"].replace("needs: {", `lentView: { label: "${label}" }, needs: {`) };
  };

  test("is approved by whoever manages apps first, of an owner's own Draft too, and holds for later Versions", async () => {
    a = await executionsApp(sandbox, placesSource(""));
    expect(await a.submit(asks("Finds what waits on you"), 1)).toMatchObject({ live: false });
    const { request } = await appAccess(a.f.db, a.asking);
    expect(request?.pieces).toEqual([{ id: "view", kind: "view", label: "Finds what waits on you" }]);
    const max = (await addMember(a.f.db, a.f.org.id, "member", "Max")).id;
    const ownedBy = (ownerUserId: string) =>
      a.f.db.update(schema.workspaceApps).set({ ownerUserId }).where(eq(schema.workspaceApps.id, a.app.id));
    await ownedBy(max);
    const own = { ...a.asking, userId: max };
    expect(await code(decideReachRequest(a.deps, { ...own, request: request?.id as string }, [{ id: "view" }]))).toBe(
      "workspace_app.not_manager",
    );
    // Nobody lends it anything meanwhile.
    expect((await appView(a.f.db, own)).label).toBeNull();
    expect((await openAppPage(a.deps, own)).lending).toBeNull();
    await decideReachRequest(a.deps, { ...a.asking, request: request?.id as string }, [{ id: "view" }]);
    expect((await appView(a.f.db, own)).label).toBe("Finds what waits on you");
    expect((await appAccess(a.f.db, a.asking)).view).toMatchObject({ used: true, hears: false, lent: 0 });
    await ownedBy(a.f.owner.id);
    expect(await a.submit(asks("Says it in other words"), 2)).toMatchObject({ live: true });
  });
});

let p: ViewsApp;
const open = () =>
  beforeEach(async () => {
    p = await viewsApp(sandbox);
  });
const close = () => afterEach(() => p?.a.close());
const deps = () => ({ ...p.a.deps, pubsub: p.f.pubsub });
const asked = async (userId = p.bia) => (await openAppPage(p.a.deps, p.as(userId))).lending;
const view = (userId = p.bia) => appView(p.f.db, p.as(userId));
const access = () => appAccess(p.f.db, p.a.asking);
const audited = async () =>
  (await p.f.db.select().from(schema.auditLog))
    .filter(({ action }) => action.startsWith("workspace_app.own_view"))
    .map(
      ({ action, actorId, details }): Record<string, unknown> => ({
        ...{ what: action.replace("workspace_app.own_view_", ""), by: actorId },
        ...(({ app: _, handle: __, ...more }) => more)(details as Record<string, unknown>),
      }),
    );
const STRIP = { shows: "strip", why: "not_lent", account: null } as const;

describe("what a person is asked, and says", () => {
  open();
  close();

  test("a card once, a strip after they said no, and nothing while they lend it", async () => {
    expect(await asked()).toEqual({ ...STRIP, shows: "card" });
    await answerLending(deps(), p.as(p.bia), { accounts: [], view: true });
    expect(await asked()).toEqual(STRIP);
    expect(await asked(p.caio)).toMatchObject({ shows: "card" });
    expect(await view()).toEqual({ label: "Finds what waits on you", lent: null, takenBackAt: null });
    await p.lend(p.bia, IN_USE);
    expect(await asked()).toBeNull();
    expect(await view()).toMatchObject({ lent: { away: false, history: true }, takenBackAt: null });
    await takeBackView(p.a.deps, p.as(p.bia));
    expect(await asked()).toEqual(STRIP);
    expect(await view()).toMatchObject({ lent: null, takenBackAt: expect.any(Date) });
    expect(await code(takeBackView(p.a.deps, p.as(p.bia)))).toBe("workspace_app.no_view");
  });

  test("each change is an entry of theirs in the audit log, and none in the app's own list", async () => {
    await p.lend(p.bia, AWAY);
    await p.lend(p.bia, AWAY);
    await p.lend(p.bia, { away: false, history: false });
    await takeBackView(p.a.deps, p.as(p.bia));
    expect(await audited()).toEqual([
      { what: "lent", by: p.bia, level: "away", history: true },
      { what: "level_changed", by: p.bia, level: "in_use", history: false, from: { level: "away", history: true } },
      { what: "taken_back", by: p.bia, level: "in_use", history: false },
    ]);
    const { rows } = await listAppAudit(p.f.db, p.a.asking);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter(({ action }) => action.includes("own_view"))).toEqual([]);
  });

  test("whoever manages the app reads how many lend it, and never who", async () => {
    await p.lend(p.bia, AWAY);
    const { view } = await access();
    expect(view).toMatchObject({ label: "Finds what waits on you", used: true, hears: true, lent: 1 });
    expect(JSON.stringify(view)).not.toContain(p.bia);
    // Nor by opening it, though they own the workspace.
    expect((await appView(p.f.db, p.a.asking)).lent).toBeNull();
  });

  test("under a hold it may be lent for less, and for no more", async () => {
    await p.lend(p.bia, AWAY);
    await setOrgStanding({ db: p.f.db, pubsub: p.f.pubsub }, p.f.org.id, {
      state: "hold",
      reason: null,
      notice: "silent",
    });
    await p.lend(p.bia, IN_USE);
    expect(await code(p.lend(p.bia, AWAY))).toBeString();
    expect(await code(p.lend(p.caio, IN_USE))).toBeString();
    expect(await view()).toMatchObject({ lent: { away: false } });
    await takeBackView(p.a.deps, p.as(p.bia));
    expect((await view()).lent).toBeNull();
  });

  test("an app holds so many views and no more", async () => {
    const rows = Array.from({ length: APP_VIEWS }, (_, nth) => ({
      ...{ id: `p${nth}`, name: `P ${nth}`, email: `p${nth}@example.com` },
    }));
    const people = await p.f.db.insert(schema.users).values(rows).returning();
    await p.f.db
      .insert(schema.organizationMembers)
      .values(people.map(({ id }) => ({ orgId: p.f.org.id, userId: id, role: "member" as const, handle: id })));
    await p.f.db
      .insert(schema.workspaceAppViews)
      .values(
        people.map(({ id }) => ({ orgId: p.f.org.id, appId: p.a.app.id, userId: id, away: false, withHistory: true })),
      );
    expect(await code(p.lend(p.bia, IN_USE))).toBe("workspace_app.views_full");
    await p.f.db.delete(schema.workspaceAppViews).where(eq(schema.workspaceAppViews.userId, people[0]?.id as string));
    const both = await Promise.all([code(p.lend(p.bia, IN_USE)), code(p.lend(p.caio, IN_USE))]);
    expect(both.filter((one) => one === "workspace_app.views_full")).toHaveLength(1);
  });

  test("an app closed to them, or Archived, is lent nothing", async () => {
    await p.openTo([p.bia], null);
    expect(await code(p.lend(p.bia, IN_USE))).toBe("workspace_app.not_found");
    await changeAppState(deps(), p.a.asking, "archive");
    expect(await code(p.lend(p.caio, IN_USE))).toBeString();
    expect(await asked(p.caio)).toBeNull();
  });
});

describe("what ends it", () => {
  open();
  close();
  const lent = () => p.f.db.$count(schema.workspaceAppViews);

  test("whoever manages apps ends it for all, and asks for it again", async () => {
    await p.lend(p.bia, AWAY);
    await p.lend(p.caio, IN_USE);
    await changeAppAccess(p.a.deps, p.a.asking, { changes: [], viewOut: true });
    expect(await lent()).toBe(0);
    expect(await access()).toMatchObject({
      view: null,
      viewMissing: { label: "Finds what waits on you", asked: false },
    });
    expect(await asked()).toBeNull();
    expect(await code(p.lend(p.bia, IN_USE))).toBe("workspace_app.view_not_asked");
    const { request } = await changeAppAccess(p.a.deps, p.a.asking, { changes: [], viewAgain: true });
    expect(request?.pieces).toMatchObject([{ kind: "view" }]);
    await decideReachRequest(p.a.deps, { ...p.a.asking, request: request?.id as string }, [{ id: "view" }]);
    // It asks each of them again, and has nobody's until they answer.
    expect(await access()).toMatchObject({ view: { lent: 0 }, viewMissing: null });
    expect(await asked()).toEqual(STRIP);
    await p.lend(p.bia, IN_USE);
    expect(await audited()).toContainEqual(
      expect.objectContaining({ what: "taken_back", by: p.f.owner.id, person: p.bia, why: "reach" }),
    );
  });

  test("the app closes to them: it asks anew if it opens to them again", async () => {
    await p.lend(p.bia, AWAY);
    await p.openTo([p.bia], null);
    expect(await lent()).toBe(0);
    await p.openTo([p.bia]);
    expect(await asked()).toEqual({ ...STRIP, shows: "card" });
  });

  test("they leave: it goes with what was read in their name, and their settings hold nothing", async () => {
    await p.lend(p.bia, AWAY);
    await p.away(`await ${VIEW_OF(p.bia)}.channels.list();`);
    expect(await p.reads()).toHaveLength(1);
    await removeMember(p.f.db, p.bia, p.f.org.id, p.bia);
    expect(await lent()).toBe(0);
    expect(await p.reads()).toEqual([]);
  });
});

describe("where it shows", () => {
  open();
  close();

  test("their settings list the app with it, also once it closed to them, for what it read", async () => {
    const mine = async (userId = p.bia) => (await listLentApps(p.f.db, { orgId: p.f.org.id, userId }))[0];
    expect(await mine()).toMatchObject({ view: null, closed: false });
    await p.lend(p.bia, AWAY);
    expect(await mine()).toMatchObject({ view: { away: true } });
    expect(await mine(p.caio)).toMatchObject({ view: null });
    await p.by(p.bia, `await ${VIEW_OF(p.bia)}.channels.list();`);
    await p.openTo([p.bia], null);
    expect(await mine()).toMatchObject({ view: null, closed: true });
  });

  test("Apps here names whoever has it read there while away, and nobody who only uses it", async () => {
    const here = async () => (await appsInChannel(p.f.db, p.f.org.id, p.bia, p.team)).map(({ lentBy }) => lentBy);
    await p.lend(p.bia, IN_USE);
    expect(await here()).toEqual([]);
    await p.lend(p.bia, AWAY);
    // One who isn't in it has it read nothing there.
    await p.lend(p.caio, AWAY);
    expect(await here()).toEqual([["Bia"]]);
    await takeBackView(p.a.deps, p.as(p.bia));
    expect(await here()).toEqual([]);
  });
});
