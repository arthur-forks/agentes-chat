/**
 * The App hold (ADR 0414 §10): the operator stops one Workspace app that does harm. Its code is killed at once, wherever it
 * runs, every way in is refused and shows nothing, nobody in the workspace lets it go, and once the operator does
 * everything goes on as from a pause.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { APP_SUSPENDED_TOLD_EVERY_MS, type AppAnswer, type AppCaller, userTopic } from "@agenteschat/adapters";
import { and, eq, isNull, schema } from "@agenteschat/db";
import { toolCall } from "../../adapters/test/app-sandbox-contract";
import {
  type AppOutbound,
  type AppPageDeps,
  appAccess,
  appActivity,
  appExecutionStep,
  appNoticeCounts,
  appsWithData,
  appTools,
  appVersionFile,
  appVersionPage,
  appVersions,
  askAppDownload,
  callFromPage,
  changeAppAccess,
  changeAppState,
  createAgentRuns,
  createAppAgentToolSource,
  createToolGateway,
  decideAppTool,
  insertMessage,
  listAppAudit,
  listAudit,
  listNotifications,
  listWorkspaceApps,
  managedApps,
  openAppPage,
  openPageFile,
  pageNames,
  pagePeople,
  type StandingSandbox,
  setAppHold,
  snoozeNotification,
  standingSandbox,
  type ToolContext,
  wakeSnoozedNotifications,
} from "../src/index";
import { hasAppSkills } from "../src/workspace-apps/agent-skills";
import { type ExecutionsApp, executionsSandbox, MINUTE, type Outside } from "./executions-app";
import { addMember, everyoneWithout } from "./fixtures";
import { listenersApp, listens } from "./listeners-app";
import { hearingApp } from "./posts-app";
import { schedulesApp, declares as schedulesOf } from "./schedules-app";
import { socketService } from "./socket-service";
import { declares, type WebhooksApp, webhooksApp } from "./webhooks-app";

/** Each writes that it began, and ends only once a note says so. On a timer: workerd ends a call that waits for nothing. */
const MORE = `
const opened = async (ctx: Any, what: string) => {
  await note(ctx, what + " began");
  if (!(await isNoted(ctx, "open"))) await new Promise((done) => setTimeout(done, 60_000));
  await note(ctx, what + " ended");
};
Object.assign(tools as Any, {
  waits: mutation({ description: "Waits", input: any }, (ctx) => opened(ctx, "call")),
  raise: mutation({ description: "Raises", input: any }, (ctx: Any, { key }) =>
    ctx.notifications.raise({ key, to: "audience", title: key + " waits", waits: true })),
  talks: mutation({ description: "Talks", input: any }, async (ctx: Any) => {
    const socket = await ctx.openSocket("https://stream.example.com/");
    await opened(ctx, "socket");
    socket.close();
  }),
  keep: mutation({ description: "Keeps a file", input: any }, (ctx: Any) => ctx.files.write("photo.txt", "a photo")),
  show: query({ description: "Shows a file", input: any }, (ctx: Any) => ctx.files.show("photo.txt")),
});
`;
const FUNCTIONS = `{
  works: durable({ input: any }, async (step) => {
    await step.do("first", (ctx) => note(ctx, "first"));
    await step.do("long", (ctx) => opened(ctx, "step"));
    await step.do("last", (ctx) => note(ctx, "last"));
  }),
  hears: durable({ input: any }, async (step) => { await step.waitFor("go"); }),
  sleeps: durable({ input: any }, (step) => step.sleep("a while", "1 minute")),
}`;
const WEBHOOKS = `{
  plain: webhook({ methods: ["POST"], signature: none(), handle: work }),
  asks: webhook({ methods: ["POST"], signature: none(), respond: { POST: async (ctx: Any) => { await opened(ctx, "answer"); return { status: 200 }; } }, handle: async () => {} }),
}`;
const FILES = {
  "page.tsx": "export default function Page() { return <p>Hello</p>; }\n",
  "skills/refunds/SKILL.md":
    "---\nname: refunds\ndescription: When a client wants money back\n---\nAsk for the number.",
};
const PAUSED = { code: "paused", reason: "app_hold" };

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let close: (() => Promise<unknown>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});
const opened = <T>(one: T, its: { close(): Promise<unknown> }): T => {
  close = () => its.close();
  return one;
};

let a: WebhooksApp;
let others: number;
const open = async (outside?: Outside) => {
  others = await processes();
  const source = declares(WEBHOOKS, `hosts: ["stream.example.com"]`, FUNCTIONS).replace(
    "const functions =",
    `${MORE}\nconst functions =`,
  );
  a = await webhooksApp(sandbox, source, { files: FILES, outside });
  opened(a, a);
};
type Its = Pick<ExecutionsApp, "f" | "app" | "appSandbox">;
/** `by`: the server that is asked. Null: one with no App sandbox at hand. */
const hold = (its: Its, held: boolean, { shown = false, by }: { shown?: boolean; by?: StandingSandbox | null } = {}) =>
  setAppHold(
    { db: its.f.db, pubsub: its.f.pubsub, appSandbox: by === undefined ? its.appSandbox : by },
    its.f.org.id,
    its.app.id,
    { held, reason: "It asks people for their passwords", notice: shown ? "shown" : "silent" },
  );
const processes = async () => {
  const status = await sandbox.status();
  return status.state === "on" ? status.processes : -1;
};
/** What it wrote, read with none of its code. */
const wrote = async (): Promise<string[]> =>
  JSON.parse(
    await a.databases.run(a.app, [{ text: "select what from notes order by id", values: [] }], { readOnly: true }),
  )[0].rows.flat();
const until = async (what: string) => {
  for (let i = 0; i < 500; i++) {
    if ((await wrote()).includes(what)) return;
    await Bun.sleep(10);
  }
  throw new Error(`it never wrote "${what}"`);
};
const within = async (ms: number, what: Promise<unknown>) => {
  const from = performance.now();
  await what;
  expect(performance.now() - from).toBeLessThan(ms);
};
const lifts = async () => {
  await hold(a, false);
  await a.call("note", { what: "open" });
  a.later(MINUTE);
  await a.settle();
};
const why = (doing: Promise<unknown>) =>
  doing.then(
    () => "done",
    (error) => error.code ?? error,
  );
const fromPage = (tool: string, input: unknown = {}) =>
  callFromPage(a.pages as AppPageDeps, a.asking, { tool, input, watch: false });

async function agentOf(offered: string[]) {
  const { db } = a.f;
  const { tools } = await appTools(db, a.asking);
  for (const { tool, kind } of tools.filter(({ tool }) => offered.includes(tool)))
    await decideAppTool(db, a.asking, { tool, kind, offered: true, approval: "never" });
  await db
    .insert(schema.agentScopes)
    .values({ orgId: a.f.org.id, agentId: a.f.agent.id, connectionId: a.app.id, scope: "connector:*" });
  const trigger = await insertMessage(db, {
    orgId: a.f.org.id,
    channelId: a.f.general.id,
    author: { type: "person", userId: a.f.owner.id },
    body: "See to it",
  });
  const [run] = await db.transaction((tx) => createAgentRuns(tx, trigger, [a.f.agent.id], "mention"));
  const ctx: ToolContext = {
    ...{ db, orgId: a.f.org.id, agentId: a.f.agent.id, runId: run?.id as string },
    ...{ channelId: a.f.general.id, threadRootId: trigger.id, triggerMessageId: trigger.id },
  };
  const gateway = createToolGateway({ sources: [createAppAgentToolSource(a.pages as never)] });
  return {
    names: async () => (await gateway.list(ctx)).map(({ name }) => name).sort(),
    call: (name: string, input = {}) => gateway.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name, input }),
    hasSkills: () => hasAppSkills(ctx),
  };
}

/**
 * Every way into an app's code, by who calls it: a new one is tried here, or this file doesn't compile. Each is tried
 * before the hold, under it, and once it lifts.
 */
const WAYS: Record<AppCaller["via"] | "takenBack", () => Promise<void>> = {
  async page() {
    await open();
    await a.call("note", { what: "before" });
    expect(await openAppPage(a.pages, a.asking)).toMatchObject({ page: { version: 1 }, without: null });
    await hold(a, true);
    // Not even what a Paused app goes on answering: its page is not drawn, and may be the harm itself.
    expect(await fromPage("notes")).toMatchObject({ ok: false, error: PAUSED });
    expect(await fromPage("note", { what: "during" })).toMatchObject({ ok: false, error: PAUSED });
    expect(await openAppPage(a.pages, a.asking)).toMatchObject({
      page: null,
      without: "held",
      standing: { state: "paused", reason: "app_hold", resumable: false },
    });
    await hold(a, false);
    await a.call("note", { what: "after" });
    expect(await a.notes()).toEqual(["before", "after"]);
    expect(await openAppPage(a.pages, a.asking)).toMatchObject({ page: { version: 1 }, without: null });
  },
  async agent() {
    await open();
    const agent = await agentOf(["notes", "note"]);
    expect(await agent.names()).toEqual(["long-work_note", "long-work_notes"]);
    expect(await agent.hasSkills()).toBe(true);
    await hold(a, true);
    expect(await agent.names()).toEqual([]);
    expect(await agent.hasSkills()).toBe(false);
    // Named all the same, as by a turn that was under way.
    expect(await agent.call("long-work_note", { what: "during" })).toMatchObject({ output: { isError: true } });
    expect(await wrote()).toEqual([]);
    await hold(a, false);
    expect(await agent.names()).toEqual(["long-work_note", "long-work_notes"]);
    expect(await agent.hasSkills()).toBe(true);
    await agent.call("long-work_note", { what: "after" });
    expect(await wrote()).toEqual(["after"]);
  },
  async webhook() {
    await open();
    const address = await a.addressed("plain");
    // Kept, and not handled yet as the hold comes.
    expect((await a.at(address, { body: "before" })).status).toBe(200);
    await hold(a, true);
    await a.settle();
    expect((await a.at(address, { body: "during" })).status).toBe(404);
    expect((await a.rows("plain")).map(({ state }) => state)).toEqual(["kept"]);
    expect(await wrote()).toEqual([]);
    await hold(a, false);
    await a.settle();
    expect((await a.at(address, { body: "after" })).status).toBe(200);
    await a.settle();
    expect(await wrote()).toEqual(["before", "after"]);
  },
  async schedule() {
    const s = await schedulesApp(sandbox, schedulesOf(`{ every: schedule({ every: "1 minute" }, work) }`));
    opened(s, s);
    await s.run(MINUTE);
    const before = (await s.notes()).length;
    expect(before).toBeGreaterThan(0);
    await hold(s, true);
    await s.run(5 * MINUTE);
    const [[count]] = JSON.parse(
      await s.databases.run(s.app, [{ text: "select count(*)::int as count from notes", values: [] }], {
        readOnly: true,
      }),
    )[0].rows;
    expect(Number(count)).toBe(before);
    await hold(s, false);
    await s.run(2 * MINUTE);
    expect((await s.notes()).length).toBeGreaterThan(before);
  },
  async execution() {
    await open();
    const ids = [await a.start("works"), await a.start("hears"), await a.start("sleeps")];
    await hold(a, true);
    a.later(60 * MINUTE);
    await a.settle();
    await a.executions.sweep();
    await a.settle();
    expect(await wrote()).toEqual([]);
    expect(await a.states(ids)).toEqual(["running", "running", "running"]);
    await lifts();
    a.later(2 * MINUTE);
    await a.settle();
    expect(await a.states(ids)).toEqual(["done", "waiting", "done"]);
  },
  async listener() {
    const l = await listenersApp(sandbox, listens("{ line: listener({ keyed: true }, line) }"));
    opened(l, l);
    await l.call("up", { key: "ana" });
    await l.tick();
    await l.up("ana");
    // Its code has said that it began.
    for (let i = 0; i < 500 && (await l.starts()).length === 0; i++) await Bun.sleep(10);
    await hold(l, true);
    await l.after(1000);
    await l.down("ana");
    await l.after(60 * MINUTE);
    expect((await l.row("ana")).holder).toBeNull();
    await hold(l, false);
    await l.after(1000);
    await l.up("ana");
    // With no word to its code as it ended, and told that it goes on.
    expect((await l.notes()).filter((what) => what.startsWith("told"))).toEqual([]);
    expect((await l.starts()).map(([, reason]) => reason)).toEqual(["started", "resumed"]);
  },
  async event() {
    const p = await hearingApp(sandbox);
    opened(p, p.a);
    const { id } = await p.act(`return ctx.needs.results.post({ text: "14 invoices are ready" })`);
    await hold(p.a, true);
    await p.reply(id, "The third is wrong");
    await p.settle();
    expect(await p.waiting()).toHaveLength(1);
    // What it posted before is the channel's, and stays.
    expect((await p.kept()).map(({ body }) => body)).toContain("14 invoices are ready");
    await hold(p.a, false);
    await p.settle();
    expect((await p.told()).map(({ text }) => text)).toEqual(["The third is wrong"]);
  },
  async takenBack() {
    const p = await hearingApp(sandbox);
    opened(p, p.a);
    await hold(p.a, true);
    // Under a hold people take away all the same.
    await changeAppAccess(p.a.deps, p.a.asking, { changes: [], placesOut: ["results"] });
    await p.later(MINUTE);
    await hold(p.a, false);
    expect(await p.lost()).toEqual([]);
    await p.settle();
    expect(await p.lost()).toEqual([{ need: "results" }]);
  },
};

describe("a held app runs nothing and shows nothing, and goes on as it lifts", () => {
  // The app that hears messages runs code that a test hands it as text, which the real App sandbox refuses.
  const real = !!process.env.APP_SANDBOX_TEST_URL;
  for (const [way, tried] of Object.entries(WAYS))
    test.skipIf(real && (way === "event" || way === "takenBack"))(`called by way of: ${way}`, tried);

  test("a file that its page showed, and the person's own on the way in", async () => {
    await open();
    await a.call("keep");
    const { ref } = await a.call("show");
    const bytes = () => openPageFile(a.pages as never, a.asking, ref);
    expect(await why(bytes())).toBe("done");
    await hold(a, true);
    expect(await why(bytes())).toBe("workspace_app.held");
    await hold(a, false);
    expect(await why(bytes())).toBe("done");
  });

  test("the names that its page asks for, and the people it is open to", async () => {
    await open();
    const things = [{ kind: "person" as const, id: a.f.owner.id }];
    const asks = [
      () => pageNames(a.pages as never, a.asking, things),
      () => pagePeople(a.pages as never, a.asking, ""),
    ];
    for (const ask of asks) {
      expect(await why(ask())).toBe("done");
      await hold(a, true);
      expect(await why(ask())).toBe("workspace_app.held");
      await hold(a, false);
    }
  });

  test("its row in lists stays, as one that is Paused, without what the app says of itself", async () => {
    await open();
    const listed = async () => (await listWorkspaceApps(a.f.db, a.f.org.id, a.f.owner.id)).apps;
    const managed = async () => (await managedApps(a.f.db, { orgId: a.f.org.id, userId: a.f.owner.id }))[0];
    expect(await managed()).toMatchObject({ description: "Work that lasts", standing: { state: "live" } });
    await hold(a, true);
    expect(await listed()).toMatchObject([{ handle: "long-work", state: "paused" }]);
    expect(await managed()).toMatchObject({ description: null, standing: { state: "paused", reason: "app_hold" } });
    await hold(a, false);
    expect(await managed()).toMatchObject({ description: "Work that lasts", standing: { state: "live" } });
  });

  test("its source, but to whoever looks after it, who has it to put right", async () => {
    await open();
    const { db } = a.f;
    const editor = await addMember(db, a.f.org.id, "member");
    await db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: a.f.org.id, appId: a.app.id, userId: editor.id, level: "edit" });
    const deps = a.deps as never;
    const reads = async (userId: string) => {
      const by = { ...a.asking, userId };
      return [
        await why(appVersions(db, by)),
        await why(appVersionPage(deps, by, 1)),
        await why(appVersionFile(deps, by, 1, { path: "index.ts" })),
      ];
    };
    const [all, none] = [Array(3).fill("done"), Array(3).fill("workspace_app.held")];
    expect(await reads(editor.id)).toEqual(all);
    await hold(a, true);
    expect([await reads(editor.id), await reads(a.f.owner.id)]).toEqual([none, all]);
    await hold(a, false);
    expect(await reads(editor.id)).toEqual(all);
  });

  test("what it notified people of leaves the inbox and its counts, and is back as it lifts", async () => {
    await open();
    const { db } = a.f;
    const inbox = async () =>
      (await listNotifications({ db }, a.f.owner.id, a.f.org.id, { app: a.app.id })).items
        .filter(({ kind }) => kind === "workspace_app_notice")
        .map(({ latest }) => latest.title);
    const counts = async () => Object.keys((await appNoticeCounts({ db }, a.f.org.id, a.f.owner.id)) ?? {}).length;
    await a.call("raise", { key: "one" });
    a.later(MINUTE);
    await a.settle();
    expect([await inbox(), await counts()]).toEqual([["one waits"], 1]);
    // Put off until a time the hold goes past.
    const { items } = await listNotifications({ db }, a.f.owner.id, a.f.org.id, { app: a.app.id });
    const deps = { db, pubsub: a.f.pubsub, now: a.now };
    const until = new Date(a.now().getTime() + MINUTE);
    await snoozeNotification(deps, a.f.owner.id, a.f.org.id, items[0]?.id as string, until);
    const said: string[] = [];
    a.f.pubsub.subscribe(userTopic(a.f.org.id, a.f.owner.id), (event) => {
      if (event.type === "notification.upserted") said.push(event.type);
    });
    // Asked for, and in nobody's inbox yet as the hold comes.
    await a.call("raise", { key: "two" });
    await hold(a, true);
    a.later(MINUTE);
    await a.settle();
    a.later(MINUTE);
    expect(await wakeSnoozedNotifications(deps)).toBe(0);
    expect([await inbox(), await counts(), said]).toEqual([[], 0, []]);
    await hold(a, false);
    a.later(MINUTE);
    await a.settle();
    expect(await wakeSnoozedNotifications(deps)).toBe(1);
    expect((await inbox()).sort()).toEqual(["one waits", "two waits"]);
  });
});

describe("what runs as the hold comes", () => {
  test("a Step is cut off and counts as not run, a person's call and a webhook's answer end, and nothing is cancelled", async () => {
    await open();
    const id = await a.start("works");
    const address = await a.addressed("asks");
    const working = a.settle();
    await until("step began");
    const cut = [a.call("waits").catch(({ failure }) => failure), a.at(address)] as const;
    await until("call began");
    await until("answer began");
    await hold(a, true);
    await within(1000, working);
    expect(await cut[0]).toMatchObject({ code: "stopping", reason: "paused" });
    expect((await cut[1]).status).toBe(404);
    expect(await processes()).toBe(others);
    expect((await a.stepRows(id)).map(({ name, state, tries }) => [name, state, tries.length])).toEqual([
      ["first", "done", 1],
      ["long", "open", 0],
    ]);
    await lifts();
    expect(await a.states([id])).toEqual(["done"]);
    expect((await wrote()).filter((what) => !/^(call|answer)/.test(what))).toEqual([
      ...["first", "step began", "open", "step ended", "last"],
    ]);
    const long = (await a.stepRows(id)).find(({ name }) => name === "long")?.id as string;
    const step = await appExecutionStep(a.deps, a.asking, { execution: id, step: long });
    expect(step.calls.map(({ failure, counted }) => [failure, counted])).toEqual([
      [null, false],
      [null, false],
    ]);
  });

  test("its sockets close at once, on this server's side and the service's", async () => {
    const service = await socketService(["stream.example.com"]);
    try {
      const resolve = async () => [{ address: "93.184.216.34", family: 4 as const }];
      await open({ resolve, reach: service.reach, ca: service.cert });
      const talking = a.call("talks").catch(({ failure }) => failure);
      await until("socket began");
      const its = () => (a.deps.outbound as AppOutbound).sockets.numbers(a.f.org.id).open;
      expect(its()).toBe(1);
      const [socket] = service.served;
      const gone = new Promise<void>((done) => socket?.socket.once("close", () => done()));
      await hold(a, true);
      await within(1000, Promise.all([gone, talking]));
      expect(its()).toBe(0);
    } finally {
      service.stop();
    }
  });

  test("on another server it is cut off within a second, though nobody told it", async () => {
    await open();
    const id = await a.start("works");
    const working = a.settle();
    await until("step began");
    await hold(a, true, { by: null });
    const gone = async () => {
      await working;
      while ((await processes()) !== others) await Bun.sleep(20);
    };
    await within(2500, gone());
    await lifts();
    expect(await a.states([id])).toEqual(["done"]);
  });

  test("with the App sandbox out of reach the server lets go of it all the same, and tells it as soon as it can", async () => {
    await open();
    let isReached = false;
    const told: string[] = [];
    const away = {
      ...sandbox,
      endApp: async (appId: string) => {
        if (!isReached) return false;
        told.push(appId);
        return sandbox.endApp(appId);
      },
    };
    let now = 0;
    const server = standingSandbox(a.f.db, away, { clock: () => now });
    const { version } = toolCall("wait");
    const theirs = { ...version, orgId: a.f.org.id, appId: a.app.id };
    const call: Promise<AppAnswer> = server.call(toolCall("wait", { ms: 20_000 }, { version: theirs }));
    await Bun.sleep(300);
    await hold(a, true, { by: server });
    expect(await call).toMatchObject({ ok: false, error: { code: "stopping", reason: "paused" } });
    await server.tick();
    expect(told).toEqual([]);
    isReached = true;
    await server.tick();
    expect(told).toEqual([a.app.id]);
    expect(await processes()).toBe(others);
    // And now and then, for what a server that is gone may have left there.
    now += APP_SUSPENDED_TOLD_EVERY_MS;
    await server.tick();
    expect(told).toHaveLength(2);
    await hold(a, false, { by: server });
    now += APP_SUSPENDED_TOLD_EVERY_MS;
    await server.tick();
    expect(told).toHaveLength(2);
  });

  test("none of its code starts, whoever asks, a build among them, and another app's does", async () => {
    await open();
    const { version } = toolCall("add");
    const theirs = { ...version, orgId: a.f.org.id, appId: a.app.id };
    await hold(a, true);
    const before = await processes();
    expect(await a.appSandbox.call(toolCall("add", {}, { version: theirs }))).toMatchObject({
      error: { code: "stopping", reason: "paused" },
    });
    expect(await a.appSandbox.build({ orgId: a.f.org.id, appId: a.app.id, files: [] })).toMatchObject({
      ok: false,
      error: { code: "unreachable", reason: "paused" },
    });
    expect(await processes()).toBe(before);
    const [next] = await a.f.db
      .insert(schema.workspaceApps)
      .values({ orgId: a.f.org.id, handle: "another", name: "Another", ownerUserId: a.f.owner.id })
      .returning();
    const another = { ...theirs, appId: next?.id as string };
    expect(await a.appSandbox.call(toolCall("add", { a: 1, b: 2 }, { version: another }))).toMatchObject({ value: 3 });
  });
});

describe("nobody in the workspace lets it go", () => {
  test("not by resuming, restoring or a new Version, and what an owner takes away still can be", async () => {
    await open();
    await hold(a, true);
    const act = (what: Parameters<typeof changeAppState>[2]) => why(changeAppState(a.deps as never, a.asking, what));
    expect(await act("resume")).toBe("workspace_app.held");
    expect(await why(a.submit({ "index.ts": "export default 1" }, 1))).toBe("workspace_app.held");
    expect([await act("pause"), await act("archive")]).toEqual(["done", "done"]);
    expect(await act("restore")).toBe("workspace_app.held");
    // Archived, it stays as closed as it was, and says why.
    const its = { state: "archived", reason: "app_hold", resumable: false };
    expect(await openAppPage(a.pages, a.asking)).toMatchObject({ page: null, without: "held", standing: its });
    const [managed] = await managedApps(a.f.db, { orgId: a.f.org.id, userId: a.f.owner.id });
    expect(managed).toMatchObject({ description: null, standing: { ...its, reasons: ["app_hold"] } });
    await hold(a, false);
    expect(await openAppPage(a.pages, a.asking)).toMatchObject({ without: "archived", standing: { reasons: [] } });
    expect(await act("restore")).toBe("done");
  });

  test("its tables and its files stay to be downloaded", async () => {
    await open();
    await a.call("keep");
    await hold(a, true);
    const by = { orgId: a.f.org.id, appId: a.app.id, userId: a.f.owner.id };
    expect(await appsWithData(a.f.db, by)).toHaveLength(1);
    for (const what of ["tables", "files"] as const)
      expect(await why(askAppDownload(a.deps, { ...by, what }))).toBe("done");
    expect(await why(appActivity(a.deps as never, a.asking))).toBe("done");
    expect(await why(appAccess(a.f.db, a.asking))).toBe("done");
  });
});

describe("who is told", () => {
  const told = async () => {
    a.later(MINUTE);
    await a.settle();
    return a.f.db
      .select({
        userId: schema.notifications.userId,
        latest: schema.notifications.latest,
        waiting: schema.notifications.waiting,
      })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "workspace_app_paused"), isNull(schema.notifications.doneAt)));
  };
  const audited = async () => {
    const own = await listAppAudit(a.f.db, a.asking, {});
    const all = await listAudit(a.f.db, a.f.owner.id, a.f.org.id);
    const of = (rows: { action: string }[]) =>
      rows.map(({ action }) => action).filter((action) => /held|released/.test(action));
    return [of(own.rows), of(all.rows)];
  };
  const secret = "It asks people for their passwords";

  test("shown: its owner and whoever manages the apps, by a notice each, and the audit log says so, never why", async () => {
    await open();
    await everyoneWithout(a.f.db, a.f.org.id, "manage_apps");
    const admin = await addMember(a.f.db, a.f.org.id, "admin");
    await addMember(a.f.db, a.f.org.id, "member");
    await hold(a, true, { shown: true });
    const rows = await told();
    expect(rows.map(({ userId }) => userId).sort()).toEqual([a.f.owner.id, admin.id].sort());
    expect(rows[0]).toMatchObject({ waiting: false, latest: { reason: "app_hold" } });
    expect(await audited()).toEqual([["workspace_app.held"], ["workspace_app.held"]]);
    expect((await openAppPage(a.pages, a.asking)).standing).toMatchObject({ ownerTold: true });
    expect(JSON.stringify([rows, await listAppAudit(a.f.db, a.asking, {})])).not.toContain(secret);
    // Told once isn't taken back.
    expect(await hold(a, true)).toMatchObject({ notice: "shown" });
    await hold(a, false);
    expect(await told()).toEqual([]);
    expect((await audited())[0]).toEqual(["workspace_app.released", "workspace_app.held"]);
  });

  test("silent: nobody, in no log, and what is said of it doesn't say that its owner was told", async () => {
    await open();
    await hold(a, true);
    expect(await told()).toEqual([]);
    expect((await openAppPage(a.pages, a.asking)).standing).toMatchObject({ reason: "app_hold", ownerTold: false });
    await hold(a, false);
    expect(await told()).toEqual([]);
    expect(await audited()).toEqual([[], []]);
    // One that was silent may be shown later.
    const first = await hold(a, true);
    expect(await hold(a, true, { shown: true })).toMatchObject({ heldAt: first?.heldAt, notice: "shown" });
    expect(await told()).toHaveLength(1);
    expect(await audited()).toEqual([["workspace_app.held"], ["workspace_app.held"]]);
  });
});
