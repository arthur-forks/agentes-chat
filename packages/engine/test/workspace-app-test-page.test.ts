/** A Version's page opened as a test (ADR 0412 §9, §10): whose it is, what it works on, and what is read of it after. */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { ForbiddenError, NotFoundError } from "../src/errors";
import {
  type AppOutbound,
  type AppPageAsking,
  type AppWatchers,
  appChanged,
  appExecution,
  appExecutions,
  appPageErrors,
  appPageNow,
  appTestRun,
  appTestRuns,
  callFromPage,
  changeAppState,
  drainOutbox,
  makeVersionLive,
  openAppPage,
  openPageFile,
  openTestPage,
  pageNames,
  reportPageError,
  setAppHold,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { answered, code, everything, outsideService, type TestedApp, testedApp } from "./tested-app";

setDefaultTimeout(60_000);
const PAYS = code(`const { key } = await ctx.accounts.shop.get();
  return (await fetch("https://api.example.com/pay", { method: "POST", headers: { "x-key": key }, body: "10" })).status`);
const TELLS = code(`await ctx.needs.desk.post({ text: "The month is closed" });
  await ctx.notifications.raise({ key: "k", to: "audience", title: "Look at the month" })`);
const TELLS_IN_A_STEP = code(`await ctx.needs.desk.post({ text: "From a Step" })`);
const WRITES_A_FILE = code(`await ctx.files.write("notes/a.txt", "of the page"); return ctx.files.show("notes/a.txt")`);
const MAKES_A_PAGE = code(`return (await ctx.makes.pages.create({ title: "March", text: "All of it" })).id`);
const PAGE = { "page.tsx": "export default function Page() {\n  return <p>Notes</p>;\n}\n" };
const KEEPS = code(`await ctx.sql.exec("insert into notes (what) values ('from the page')")`);
const WHO = code("return ctx.caller.person.level");

const sandbox = executionsSandbox();
const service = outsideService();
afterAll(async () => {
  await sandbox.close();
  await service.stop();
});
let t: TestedApp;
beforeEach(async () => {
  service.seen.length = 0;
  t = await testedApp(sandbox, { outside: service.outside });
});
afterEach(() => t.close());

const asking = (userId = t.f.owner.id) => ({ orgId: t.f.org.id, userId, app: "long-work" });
const nextWithPage = () => t.next(undefined, PAGE);
const open = async (version: number, userId?: string) => {
  const opened = await openTestPage(t.deps, asking(userId), { version });
  const on = (more: Partial<AppPageAsking> = {}): AppPageAsking => ({
    ...{ ...asking(userId), app: opened.app.id, played: { run: opened.test?.run ?? undefined } },
    ...more,
  });
  return { opened, on };
};
const act = async (page: AppPageAsking, sent: string) => {
  const answer = await callFromPage(t.deps, page, { tool: "act", input: { code: sent }, watch: false });
  return answer.ok ? answer.value : answer.error;
};
const notesOf = async (page: AppPageAsking) => {
  const answer = await callFromPage(t.deps, page, { tool: "notes", input: {}, watch: true });
  return answer.ok ? answer.value : answer.error;
};

describe("a Version that isn't live opens as a test", () => {
  test("on data of its own, with a page of that Version", async () => {
    const { number } = await nextWithPage();
    const { opened, on } = await open(number);
    expect(opened).toMatchObject({
      app: { handle: "long-work" },
      page: { version: number },
      test: { of: t.l.app.id, version: number },
      viewer: { level: "edit" },
      ready: null,
    });
    await act(on(), KEEPS);
    expect(await notesOf(on())).toEqual(["from the page"]);
    expect(await t.l.notes()).toEqual([]);
    // The agent's own try of that Version is on the same data.
    expect(answered(await t.test({ run: "tool", name: "notes" }))).toEqual(["from the page"]);
  });

  test("for its owner and the edit level, and nobody else", async () => {
    const { number } = await nextWithPage();
    const [edits, uses, manages] = await Promise.all([
      addMember(t.f.db, t.f.org.id, "member", "bia"),
      addMember(t.f.db, t.f.org.id, "member", "caio"),
      addMember(t.f.db, t.f.org.id, "admin", "dora"),
    ]);
    const { workspaceAppAudience: audience } = schema;
    await t.f.db.insert(audience).values([
      { orgId: t.f.org.id, appId: t.l.app.id, userId: edits.id, level: "edit" },
      { orgId: t.f.org.id, appId: t.l.app.id, userId: uses.id, level: "use" },
    ]);
    const { on } = await open(number, edits.id);
    expect(await notesOf(on())).toEqual([]);
    for (const { id } of [uses, manages]) {
      await expect(openTestPage(t.deps, asking(id), { version: number })).rejects.toBeInstanceOf(ForbiddenError);
      // Nor with the address of one that somebody else opened.
      for (const ask of [openAppPage, appPageNow])
        await expect(ask(t.deps, on({ userId: id }))).rejects.toMatchObject({ code: "workspace_app.not_open" });
      await expect(act(on({ userId: id }), KEEPS)).rejects.toMatchObject({ code: "workspace_app.not_open" });
    }
    await t.f.db.update(audience).set({ level: "use" }).where(eq(audience.userId, edits.id));
    await expect(act(on(), KEEPS)).rejects.toMatchObject({ code: "workspace_app.not_open" });
  });

  test("never the live one, nor a number it has none of", async () => {
    await expect(openTestPage(t.deps, asking(), { version: 1 })).rejects.toMatchObject({
      code: "workspace_app.is_live",
    });
    await expect(openTestPage(t.deps, asking(), { version: 9 })).rejects.toBeInstanceOf(NotFoundError);
  });

  test("who is looking changes what the code is told, and the live page takes no such word", async () => {
    const { number } = await nextWithPage();
    const { opened, on } = await open(number);
    expect(await act(on(), WHO)).toBe("edit");
    expect(await act(on({ played: { run: opened.test?.run ?? undefined, level: "use" } }), WHO)).toBe("use");
    expect(await act({ ...asking(), played: { level: "use" } }, WHO)).toBe("edit");
  });

  test("what goes wrong in it is kept for the builder, under that Version", async () => {
    const { number } = await nextWithPage();
    const { on } = await open(number);
    const error = { version: number, kind: "draw" as const, message: "No such name", route: "/" };
    expect(await reportPageError(t.deps, on(), error)).toBe(true);
    expect(await appPageErrors(t.f.db, t.l.app, 5)).toMatchObject([{ version: number, message: "No such name" }]);
  });
});

/** The changes of apps, told as the workers tell them. */
const tellChanges = () => {
  const { db, pubsub } = t.f;
  const run = ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
    appChanged({ db, pubsub }, { id: String(payload.appId), orgId: String(orgId) }, { state: payload.state === true });
  return drainOutbox(db, { [APP_CHANGED_JOB]: run }, { now: new Date(Date.now() + 5000) });
};
/** Hears what a page's host holds beside its Watches: that something about the app itself may have changed. */
function hears(page: AppPageAsking, seen: string) {
  let heard = 0;
  const { orgId, userId, app: appId } = page;
  (t.deps.watchers as AppWatchers).follow({ orgId, userId, appId }, () => heard++).hold([{ id: 1, seen }]);
  return () => t.l.until(async () => heard > 0, "the page to be told");
}

describe("what a test's page holds is the test's own", () => {
  test("a file and what stands for it, which opens on neither the live page nor for the app", async () => {
    const { number } = await nextWithPage();
    const { on } = await open(number);
    const { ref } = (await act(on(), WRITES_A_FILE)) as { ref: string };
    const file = await openPageFile(t.deps, on(), ref);
    expect(await new Response(await file.read(0, file.size)).text()).toBe("of the page");
    await expect(openPageFile(t.deps, asking(), ref)).rejects.toMatchObject({ code: "workspace_app.file_gone" });
    await expect(openPageFile(t.deps, on(), "nothing of ours")).rejects.toMatchObject({
      code: "workspace_app.file_gone",
    });
  });

  test("a Watch, which hears of no change of the live app's tables", async () => {
    const { number } = await nextWithPage();
    const { on } = await open(number);
    const watch = (page: AppPageAsking) =>
      callFromPage(t.deps, page, { tool: "notes", input: {}, watch: true }).then(({ seen = "" }) => ({ id: 1, seen }));
    const [ours, theirs] = [await watch(on()), await watch(asking())];
    const changed = (page: AppPageAsking, held: { id: number; seen: string }) =>
      callFromPage(t.deps, page, { tool: "act", input: { code: KEEPS }, watch: false, held: [held] });
    expect((await changed(on(), ours)).stale).toEqual([1]);
    const { app, ...who } = on();
    expect(await t.deps.watchers.stale({ ...who, appId: t.l.app.id }, [theirs])).toEqual([]);
    // One held for the other says nothing: it is run again, on its own page.
    expect(await t.deps.watchers.stale({ ...who, appId: app }, [theirs])).toEqual([1]);
  });

  test("the name of what it made, and of nothing the app made", async () => {
    const { number } = await nextWithPage();
    const { on } = await open(number);
    const own = { kind: "wiki", id: String(await act(on(), MAKES_A_PAGE)) } as const;
    const { value } = (await t.l.call("act", { code: MAKES_A_PAGE }).then((value) => ({ value }))) as { value: string };
    expect(await pageNames(t.deps, on(), [own, { kind: "wiki", id: value }])).toEqual([{ name: "March" }, null]);
  });
});

describe("while a test's page is open", () => {
  test("it hears that the test is over, and nothing of it answers", async () => {
    const { number } = await nextWithPage();
    const { opened, on } = await open(number);
    const told = hears(on(), opened.seen);
    await openTestPage(t.deps, asking(), { version: number, anew: true });
    await tellChanges();
    await told();
    for (const ask of [() => appPageNow(t.deps, on()), () => act(on(), KEEPS)])
      await expect(ask()).rejects.toMatchObject({ code: "workspace_app.test_over" });
  });

  test("it hears that the app is paused, and answers its reads alone", async () => {
    const { number } = await nextWithPage();
    const { opened, on } = await open(number);
    const told = hears(on(), opened.seen);
    await changeAppState(t.deps, asking(), "pause");
    await tellChanges();
    await told();
    expect((await appPageNow(t.deps, on())).standing).toMatchObject({ state: "paused", reason: "person" });
    expect(await notesOf(on())).toEqual([]);
    expect(await act(on(), KEEPS)).toMatchObject({ code: "paused", reason: "person" });
  });

  test("it is over once its Version is live, whose page is the app's", async () => {
    const { number } = await nextWithPage();
    const { on } = await open(number);
    await makeVersionLive(t.deps, asking(), { version: number, live: 1 });
    await expect(appPageNow(t.deps, on())).rejects.toMatchObject({ code: "workspace_app.test_over" });
    expect((await openAppPage(t.deps, asking())).page?.version).toBe(number);
  });
});

describe("what a test did is read apart from the app's activity", () => {
  test("a run: what reached nobody first, then the outside calls that were real", async () => {
    const { number } = await nextWithPage();
    const [first, second] = [await open(number), await open(number)];
    await act(first.on(), TELLS);
    expect(await act(first.on(), PAYS)).toBe(200);
    await act(second.on(), KEEPS);
    await (t.deps.outbound as AppOutbound).settled();

    const { runs, readsAll } = await appTestRuns(t.f.db, asking(), { version: number });
    expect(readsAll).toBe(true);
    expect(runs).toMatchObject([
      { id: second.opened.test?.run, does: "page", version: number, notDelivered: 0, realCalls: 0 },
      { id: first.opened.test?.run, does: "page", agent: null, notDelivered: 2, realCalls: 1 },
    ]);
    const run = await appTestRun(t.f.db, asking(), first.opened.test?.run ?? "");
    expect(run.notReached).toMatchObject([
      { what: "post", place: "The desk", to: null, said: { text: "The month is closed" } },
      { what: "notice", place: null, to: "audience", said: { title: "Look at the month" } },
    ]);
    expect(run.calls).toMatchObject([{ host: "api.example.com", method: "POST", status: 200 }]);
  });

  test("of a Version alone for the edit level, all of them for whoever looks after the app, and its facts from outside", async () => {
    const { number } = await nextWithPage();
    const { opened, on } = await open(number);
    await act(on(), TELLS);
    const [edits, manages, other] = await Promise.all([
      addMember(t.f.db, t.f.org.id, "member", "bia"),
      addMember(t.f.db, t.f.org.id, "admin", "dora"),
      addMember(t.f.db, t.f.org.id, "member", "caio"),
    ]);
    const { workspaceAppAudience: audience } = schema;
    await t.f.db.insert(audience).values({ orgId: t.f.org.id, appId: t.l.app.id, userId: edits.id, level: "edit" });
    const run = opened.test?.run ?? "";
    expect((await appTestRuns(t.f.db, asking(edits.id), { version: number })).runs).toHaveLength(1);
    await expect(appTestRuns(t.f.db, asking(edits.id))).rejects.toBeInstanceOf(NotFoundError);
    expect((await appTestRuns(t.f.db, asking(manages.id))).runs).toHaveLength(1);
    const facts = await appTestRun(t.f.db, asking(manages.id), run);
    expect(facts).toMatchObject({ readsAll: false, notDelivered: 2, lines: null });
    expect(JSON.stringify(facts)).not.toContain("month");
    for (const ask of [
      () => appTestRuns(t.f.db, asking(other.id), { version: number }),
      () => appTestRun(t.f.db, asking(other.id), run),
    ])
      await expect(ask()).rejects.toBeInstanceOf(NotFoundError);
  });

  test("its Durable executions, never among the app's, each with what it would have posted", async () => {
    const { number } = await nextWithPage();
    const { on } = await open(number);
    const live = await t.l.start("sleeps");
    const { value } = (await callFromPage(t.deps, on(), {
      ...{ tool: "start", input: { name: "steps", input: TELLS_IN_A_STEP }, watch: false },
    })) as { value: { id: string } };
    await t.l.settle();
    const listed = async (tests?: "all" | number) =>
      (await appExecutions(t.deps, asking(), { tests })).executions.map(({ id, app }) => [id, app.id]);
    expect(await listed()).toEqual([[live, t.l.app.id]]);
    for (const tests of ["all", number] as const) expect(await listed(tests)).toEqual([[value.id, t.l.app.id]]);
    expect(await appExecution(t.deps, asking(), value.id)).toMatchObject({
      isTest: true,
      state: "done",
      acts: { cancel: false },
      notReached: [{ what: "post", said: { text: "From a Step" } }],
    });
    expect((await appExecution(t.deps, asking(), live)).isTest).toBe(false);
  });

  test("its Listener, which goes on after the run that started it, with what it posted and called", async () => {
    const SAYS = `console.log("up");
  await ctx.needs.desk.post({ text: "It is up" });
  await fetch("https://api.example.com/hello");`;
    const { number } = await t.next(everything().replace('console.log("up");', SAYS));
    expect((await appTestRuns(t.f.db, asking(), { version: number })).listeners).toEqual([]);
    await t.test({ run: "listener", name: "line", act: "start" });
    await t.l.tick();
    const line = async () => (await appTestRuns(t.f.db, asking(), { version: number })).listeners[0];
    await t.l.until(async () => (await line())?.realCalls === 1);
    expect(await line()).toMatchObject({ does: "listener", name: "line", version: number, notDelivered: 1, ms: null });
    expect(await appTestRun(t.f.db, asking(), (await line())?.id ?? "")).toMatchObject({
      notReached: [{ what: "post", place: "The desk", said: { text: "It is up" } }],
      calls: [{ host: "api.example.com", method: "GET", status: 200 }],
    });
    // The app's own is no test's.
    const live = (await t.l.rows()).find(({ appId }) => appId === t.l.app.id);
    await expect(appTestRun(t.f.db, asking(), live?.id ?? "")).rejects.toBeInstanceOf(NotFoundError);
  });

  test("while agentes.chat holds the app, by whoever looks after it alone", async () => {
    const { number } = await nextWithPage();
    const { opened, on } = await open(number);
    await act(on(), TELLS);
    const edits = await addMember(t.f.db, t.f.org.id, "member", "bia");
    const { workspaceAppAudience: audience } = schema;
    await t.f.db.insert(audience).values({ orgId: t.f.org.id, appId: t.l.app.id, userId: edits.id, level: "edit" });
    await setAppHold(t.f, t.f.org.id, t.l.app.id, { held: true, reason: "It asks for passwords", notice: "silent" });
    for (const ask of [
      () => appTestRuns(t.f.db, asking(edits.id), { version: number }),
      () => appTestRun(t.f.db, asking(edits.id), opened.test?.run ?? ""),
      () => appExecutions(t.deps, asking(edits.id), { tests: number }),
    ])
      await expect(ask()).rejects.toMatchObject({ code: "workspace_app.held" });
    expect((await appTestRuns(t.f.db, asking(), { version: number })).runs).toHaveLength(1);
  });
});
