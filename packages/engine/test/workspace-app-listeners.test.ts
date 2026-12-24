/** When a Listener's copies start, end and start again, and that there is one of each key (ADR 0407). */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { request as httpRequest, type RequestOptions } from "node:http";
import { and, eq, isNull, schema } from "@agenteschat/db";
import {
  type AppListenerAct,
  appActivity,
  appListenerLog,
  appListenerPage,
  appSockets,
  appVersionPage,
  changeAppAccess,
  changeAppState,
  decideReachRequest,
  pauseForComputing,
  type ReachPieceView,
  type StandingSandbox,
  setOrgStanding,
} from "../src/index";
import { executionsSandbox, MINUTE, type Outside } from "./executions-app";
import { type ListenersApp, listenersApp, listens, SECOND } from "./listeners-app";
import { type Served, type SocketService, socketService } from "./socket-service";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let l: ListenersApp;
afterEach(() => l?.close());

const KEYED = listens(`{ line: listener({ keyed: true }, line) }`);
const BARE = listens(`{ line: listener({}, line) }`);

const { workspaceAppListeners: listeners } = schema;
/** Has these keys run. */
const running = async (...keys: string[]) => {
  for (const key of keys) await l.call("up", { key });
  await l.tick();
  for (const key of keys) await l.up(key);
};
const startsOf = async (key: string) =>
  (await l.starts()).filter(([its]) => its === key).map(([, reason, attempt]) => [reason, attempt]);
const page = async (key: string, userId = l.f.owner.id) =>
  appListenerPage(l.f.db, { ...l.asking, userId, listener: (await l.row(key)).id });
const change = async (key: string, act: AppListenerAct, userId = l.f.owner.id) =>
  l.listeners.change({ ...l.asking, userId, listener: (await l.row(key)).id }, act);
const inbox = async (kind: "workspace_app_halted" | "workspace_app_paused" = "workspace_app_halted") => {
  await l.work();
  // What changes within two seconds is told together.
  l.later(2 * SECOND);
  const { notifications } = schema;
  return l.f.db
    .select()
    .from(notifications)
    .where(and(eq(notifications.kind, kind), isNull(notifications.doneAt)));
};

describe("a key", () => {
  test("starts once its app's code starts it, and is stopped by it", async () => {
    l = await listenersApp(sandbox, KEYED);
    await l.tick();
    expect(await l.rows()).toEqual([]);
    await running("ana");
    // One that runs already.
    await l.call("up", { key: "ana" });
    await l.after(SECOND);
    expect(await l.starts()).toEqual([["ana", "started", 1]]);
    expect(await page("ana")).toMatchObject({ state: "running", restarts: 0, last: null });
    await l.until(async () => (await page("ana")).status === "up ana");
    await l.call("down", { key: "ana" });
    await l.after(SECOND);
    await l.down("ana");
    expect(await l.notes()).toContain("told ana app");
    expect(await l.ends("ana")).toEqual(["app"]);
    await l.after(60 * SECOND);
    expect(await l.starts()).toHaveLength(1);
    expect(await page("ana")).toMatchObject({ state: "stopped", stoppedBy: "app", status: null, restarts: 0 });
    await running("ana");
    expect(await l.starts()).toHaveLength(2);
  });

  test("of a Listener without keys there is one, which runs as its Version is live", async () => {
    l = await listenersApp(sandbox, BARE);
    await l.tick();
    await l.up();
    expect(await l.starts()).toEqual([["", "started", 1]]);
    expect(await l.call("tell", { message: 5 })).toEqual({ key: "", message: 5 });
    await l.call("down");
    await l.after(SECOND);
    await l.down();
    // Another Version doesn't start what was stopped on purpose.
    await l.version(`${BARE}// 2`);
    await l.after(SECOND);
    expect(await page("")).toMatchObject({ key: null, state: "stopped" });
    await l.call("up");
    await l.tick();
    await l.up();
  });

  test("that stopped itself stays stopped, with its reason, until it is started", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana", "bia");
    await l.call("tell", { key: "ana", message: "stop" });
    await l.down("ana");
    await l.after(10 * MINUTE);
    expect(await page("ana")).toMatchObject({ state: "stopped", stoppedBy: "app", stopReason: "It was told to" });
    expect((await l.endings("ana")).map(({ reason, said }) => [reason, said])).toEqual([["app", "It was told to"]]);
    expect((await page("bia")).state).toBe("running");
    expect(await inbox()).toEqual([]);
    await running("ana");
    expect(await page("ana")).toMatchObject({ state: "running", stopReason: null });
  });

  test("keeps why it stopped itself without the secrets that its code wrote there", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    const secret = `sk-${"4f9a".repeat(10)}`;
    await l.call("tell", { key: "ana", message: { stop: `Signed out, with Authorization: Bearer ${secret}` } });
    await l.down("ana");
    const { stopReason } = await page("ana");
    expect(stopReason).toStartWith("Signed out");
    expect(stopReason).not.toContain(secret);
    expect((await l.endings("ana"))[0]?.said).toBe(stopReason);
  });

  test("past the most an app keeps running is refused, and one stopped makes room", async () => {
    l = await listenersApp(sandbox, KEYED);
    const { id: appId, orgId } = l.app;
    const some = Array.from({ length: 50 }, (_, i) => ({ appId, orgId, name: "line", key: `n${i}` }));
    await l.f.db.insert(listeners).values(some);
    await expect(l.call("up", { key: "one more" })).rejects.toMatchObject({
      failure: { code: "limit_reached", what: "listener_keys" },
    });
    await l.call("down", { key: "n7" });
    await l.call("up", { key: "one more" });
  });

  test("past the most a workspace's apps keep running is refused, whichever app's they are, but for an archived one's", async () => {
    l = await listenersApp(sandbox, KEYED);
    const { orgId } = l.app;
    const more = Array.from({ length: 4 }, (_, i) => ({ orgId, handle: `more-${i}`, name: "More" }));
    const apps = await l.f.db.insert(schema.workspaceApps).values(more).returning({ id: schema.workspaceApps.id });
    for (const { id: appId } of apps)
      await l.f.db
        .insert(listeners)
        .values(Array.from({ length: 50 }, (_, i) => ({ appId, orgId, name: "line", key: `n${i}` })));
    await expect(l.call("up", { key: "ana" })).rejects.toMatchObject({
      failure: { code: "limit_reached", what: "listener_keys", reason: "workspace" },
    });
    // Nobody could stop its keys there.
    await l.f.db
      .update(schema.workspaceApps)
      .set({ archivedAt: new Date() })
      .where(eq(schema.workspaceApps.id, apps[0]?.id as string));
    await l.call("up", { key: "ana" });
  });
});

describe("as many as may run", () => {
  test("do so and no more, however many are started: the others wait for one of them to end", async () => {
    l = await listenersApp(sandbox, KEYED);
    const { id: appId, orgId } = l.app;
    const [other] = await l.f.db
      .insert(schema.workspaceApps)
      .values({ orgId, handle: "other", name: "Other" })
      .returning({ id: schema.workspaceApps.id });
    const held = { holder: crypto.randomUUID(), leaseUntil: new Date(l.now().getTime() + 60 * MINUTE) };
    const some = (of: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({ appId: of, orgId, name: "line", key: `n${i}`, ...held }));
    await l.f.db.insert(listeners).values({ appId, orgId, name: "line", key: "ana", dueAt: l.now() });
    const isLeft = async () => {
      await l.after(SECOND);
      expect((await l.row("ana")).holder).toBe(null);
    };
    // As many as an app may run: another Version may bring back ones that were started before.
    await l.f.db.insert(listeners).values(some(appId, 50));
    await isLeft();
    await l.f.db.delete(listeners).where(and(eq(listeners.appId, appId), eq(listeners.key, "n0")));
    // As many as a workspace may.
    await l.f.db.insert(listeners).values(some(other?.id as string, 151));
    await isLeft();
    await l.f.db.delete(listeners).where(and(eq(listeners.appId, other?.id as string), eq(listeners.key, "n0")));
    await l.after(SECOND);
    await l.up("ana");
  });

  test("are listed first, however many were stopped", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("zoe");
    const { id: appId, orgId } = l.app;
    const stopped = { name: "line", stoppedBy: "app" as const, stoppedAt: l.now() };
    const some = Array.from({ length: 230 }, (_, i) => ({ appId, orgId, key: `a${i}`, ...stopped }));
    await l.f.db.insert(listeners).values(some);
    const { listeners: listed } = await appActivity({ db: l.f.db }, l.asking);
    expect(listed[0]).toMatchObject({ key: "zoe", state: "running" });
  });
});

describe("one copy", () => {
  const holding = async (key: string) => (await l.row(key)).holder;

  test("runs for a key, whichever of two servers comes first", async () => {
    l = await listenersApp(sandbox, KEYED);
    const second = l.server();
    const keys = ["a", "b", "c", "d", "e"];
    for (const key of keys) await l.call("up", { key });
    for (let i = 0; i < 4; i++) await Promise.all([l.tick(), second.tick()]);
    for (const key of keys) await l.up(key);
    expect((await l.starts()).map(([key]) => key).sort()).toEqual(keys);
    for (const { holder, generation } of await l.rows()) {
      expect([l.first.door.holder, second.door.holder]).toContain(holder as string);
      expect(generation).toBe(1);
    }
  });

  test("starts elsewhere once the lease of a server that vanished is over, and not before", async () => {
    l = await listenersApp(sandbox, KEYED);
    const second = l.server();
    await running("ana");
    l.first.its.vanish();
    l.later(19 * SECOND);
    await second.tick();
    expect(await holding("ana")).toBe(l.first.door.holder);
    l.later(2 * SECOND);
    await second.tick();
    await l.up("ana");
    expect(await holding("ana")).toBe(second.door.holder);
    expect(await startsOf("ana")).toEqual([
      ["started", 1],
      ["new_process", 1],
    ]);
    expect(await l.ends("ana")).toEqual(["platform"]);
  });

  test("starts elsewhere at once where its server is told to end, and is told so", async () => {
    l = await listenersApp(sandbox, KEYED);
    const second = l.server();
    await running("ana");
    await l.first.its.stop();
    expect(await l.notes()).toContain("told ana new_process");
    await second.tick();
    await l.up("ana");
    expect(await holding("ana")).toBe(second.door.holder);
    expect(await l.ends("ana")).toEqual(["new_process"]);
  });

  test("that lost its lease as it runs may ask for nothing more, and is cut off", async () => {
    l = await listenersApp(sandbox, KEYED);
    // An App sandbox of its own, which the first server knows nothing of.
    const second = l.server();
    await running("ana");
    const old = l.first.door.mailbox({ id: (await l.row("ana")).id, generation: 1 });
    if (!old) throw new Error("the first server runs none");
    // The first server is stuck: it renews nothing, and its copy runs on.
    l.later(21 * SECOND);
    await second.tick();
    await l.up("ana");
    expect((await l.row("ana")).generation).toBe(2);
    await old.send(JSON.stringify("note"), 5 * SECOND);
    expect(await l.notes()).not.toContain("a message of ana");
    // Back again, it finds the key another's.
    await l.tick();
    await l.first.its.settled();
    expect(await holding("ana")).toBe(second.door.holder);
    expect(await l.starts()).toHaveLength(2);
    await l.call("tell", { key: "ana", message: "note" });
    expect(await l.notes()).toContain("a message of ana");
  });

  test("is cut off by a server that can't renew its lease, before another may start one", async () => {
    let deaf = false;
    l = await listenersApp(sandbox, KEYED);
    l.first.its.vanish();
    const lone = l.server({
      leaseMs: 2 * SECOND,
      db: new Proxy(l.f.db, {
        get(db, name) {
          if (deaf) throw new Error("the database is out of reach");
          return Reflect.get(db, name);
        },
      }),
    });
    await l.call("up", { key: "ana" });
    await lone.tick();
    await l.up("ana");
    deaf = true;
    await expect(lone.its.renew()).rejects.toThrow();
    const from = performance.now();
    await lone.its.settled();
    expect(performance.now() - from).toBeLessThan(2 * SECOND);
    expect(lone.door.mailbox({ id: (await l.row("ana")).id, generation: 1 })).toBe(null);
  });

  test("is there of each key, whichever way the clock jumps", async () => {
    l = await listenersApp(sandbox, KEYED);
    const second = l.server();
    await running("ana");
    // Forward: every lease is over at once.
    l.later(60 * MINUTE);
    await second.tick();
    await l.up("ana");
    expect(await holding("ana")).toBe(second.door.holder);
    await l.tick();
    await l.first.its.settled();
    // Back: the lease would last for an hour more, and its server vanishes just then.
    l.later(-60 * MINUTE);
    second.its.vanish();
    await l.tick();
    expect(await holding("ana")).toBe(second.door.holder);
    await l.after(21 * SECOND);
    await l.up("ana");
    expect(await holding("ana")).toBe(l.first.door.holder);
    expect((await l.row("ana")).generation).toBe(3);
  });

  test("starts again as soon as it would have, where the clock is set back as it waits", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    await l.call("tell", { key: "ana", message: "end" });
    await l.down("ana");
    l.later(-4 * MINUTE);
    await l.tick();
    await l.after(11 * SECOND);
    await l.up("ana");
  });
});

/** Its next copies each end as they start: `what` is `throw` or `return`. */
const spoil = (what: "throw" | "return", key: string) => l.call("note", { what: `${what} ${key}` });
const mend = (key: string) => l.call("mend", { what: `throw ${key}` });
/** Has one run that ends as it starts. */
const begin = async (key: string) => {
  await l.call("up", { key });
  await l.tick();
};
/** Has them end as they start until they are Halted. */
const halt = async (...keys: string[]) => {
  for (const key of keys) await spoil("throw", key);
  for (const key of keys) await l.call("up", { key });
  await l.until(async () => {
    await l.after(8 * SECOND);
    return (await Promise.all(keys.map((key) => l.row(key)))).every(({ haltedAt }) => haltedAt);
  }, "the Halt");
};

describe("endings in a row", () => {
  /** What is waited after each of the first four. */
  const WAITS = [1, 2, 4, 8].map((some) => some * SECOND);

  for (const [what, reason] of [
    ["throw", "threw"],
    ["return", "returned"],
  ] as const)
    test(`that ${reason === "threw" ? "threw" : "came back"} wait twice as long each, and the fifth halts its key alone`, async () => {
      l = await listenersApp(sandbox, KEYED);
      await running("bia");
      await spoil(what, "ana");
      await begin("ana");
      for (const [i, wait] of WAITS.entries()) {
        await l.until(async () => (await l.ends("ana")).length === i + 1, "its end");
        expect((await page("ana")).state).toBe("waiting");
        await l.after(wait - 100);
        expect((await l.row("ana")).generation).toBe(i + 1);
        await l.after(100);
        expect((await l.row("ana")).generation).toBe(i + 2);
      }
      await l.until(async () => (await page("ana")).state === "halted", "the Halt");
      expect(await startsOf("ana")).toEqual([
        ["started", 1],
        ["ended", 2],
        ["ended", 3],
        ["ended", 4],
        ["ended", 5],
      ]);
      expect(await l.ends("ana")).toEqual(Array(5).fill(reason));
      expect(await page("ana")).toMatchObject({ haltedFor: "endings", restarts: 5, last: { reason }, together: 0 });
      // It stays so, whatever time goes by and whatever its app's code asks.
      await l.call("up", { key: "ana" });
      await l.after(60 * MINUTE);
      expect((await l.row("ana")).generation).toBe(5);
      expect((await page("bia")).state).toBe("running");
      expect(await startsOf("bia")).toHaveLength(1);
    });

  test("are told to its owner once, with the app's others, until none is left", async () => {
    l = await listenersApp(sandbox, KEYED);
    await halt("ana", "bia");
    const [told, ...more] = await inbox();
    expect(more).toEqual([]);
    expect(told?.userId).toBe(l.f.owner.id);
    expect(told?.latest).toMatchObject({ listener: "line", reason: "endings", halted: 2 });
    await mend("ana");
    await change("ana", "start");
    await l.tick();
    await l.up("ana");
    expect((await inbox())[0]?.latest).toMatchObject({ listener: "line", halted: 1 });
    await change("bia", "stop");
    expect(await inbox()).toEqual([]);
  });

  test("start over once a copy ran for five minutes", async () => {
    l = await listenersApp(sandbox, KEYED);
    await spoil("throw", "ana");
    await begin("ana");
    for (const wait of WAITS) {
      await l.down("ana");
      if (wait === WAITS.at(-1)) await mend("ana");
      await l.after(wait);
    }
    await l.up("ana");
    expect((await startsOf("ana")).at(-1)).toEqual(["ended", 5]);
    l.later(5 * MINUTE);
    await l.first.its.renew();
    await l.call("tell", { key: "ana", message: "end" });
    await l.down("ana");
    await l.after(SECOND);
    await l.up("ana");
    expect((await startsOf("ana")).at(-1)).toEqual(["ended", 1]);
  });

  test("are over as a person starts their key, or as another Version is live", async () => {
    l = await listenersApp(sandbox, KEYED);
    await halt("ana");
    await mend("ana");
    await change("ana", "start");
    await l.tick();
    await l.up("ana");
    expect((await startsOf("ana")).at(-1)).toEqual(["started", 1]);
    await l.call("tell", { key: "ana", message: "end" });
    await l.down("ana");
    await halt("ana");
    await mend("ana");
    await l.version(`${KEYED}// 2`);
    await l.after(60 * SECOND);
    await l.up("ana");
    expect((await startsOf("ana")).at(-1)).toEqual(["new_version", 1]);
    expect(await inbox()).toEqual([]);
  });
});

describe("a process that is killed", () => {
  /** Its process passes a limit, and every key is there again. */
  const kill = async (...keys: string[]) => {
    const before = new Map((await l.rows()).map(({ key, generation }) => [key, generation]));
    sandbox.kill(l.app.id, "memory");
    await l.until(async () => {
      await l.after(SECOND);
      const rows = await l.rows();
      return keys.every((key) =>
        rows.some((row) => row.key === key && row.upAt && row.generation > (before.get(key) ?? 0)),
      );
    }, "every key again");
  };
  const killed = async () => {
    await Promise.all((await l.rows()).map(({ key }) => l.up(key)));
    sandbox.kill(l.app.id, "memory");
    await l.first.its.settled();
  };

  test("starts every key again a moment apart, and counts for none of them", async () => {
    l = await listenersApp(sandbox, KEYED);
    const keys = Array.from({ length: 8 }, (_, i) => `n${i}`);
    for (const key of keys) await l.call("up", { key });
    await l.after(0);
    // Five of an app in a second.
    expect(await l.rows().then((rows) => rows.filter(({ holder }) => holder))).toHaveLength(5);
    await l.after(SECOND);
    for (const key of keys) await l.up(key);
    await kill(...keys);
    for (const key of keys) {
      expect(await l.ends(key)).toEqual(["memory"]);
      expect((await startsOf(key)).at(-1)).toEqual(["killed", 1]);
    }
    expect(await inbox()).toEqual([]);
  });

  test("five times in a row halts them all together, and five more pause the app", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana", "bia");
    for (let i = 0; i < 4; i++) await kill("ana", "bia");
    await killed();
    for (const key of ["ana", "bia"])
      expect(await page(key)).toMatchObject({ state: "halted", haltedFor: "memory", together: 2 });
    const told = await inbox();
    expect(told).toHaveLength(1);
    expect(told[0]?.latest).toEqual({ reason: "memory", halted: 2 });
    await l.after(60 * MINUTE);
    expect((await l.rows()).every(({ holder }) => holder === null)).toBe(true);
    // Its app goes on without them.
    await l.call("note", { what: "still here" });

    // A person's start of one starts them all.
    await change("ana", "start");
    await l.tick();
    await l.up("ana");
    await l.up("bia");
    expect(await inbox()).toEqual([]);
    for (let i = 0; i < 4; i++) await kill("ana", "bia");
    await killed();
    expect((await page("ana")).state).toBe("paused");
    expect(await inbox("workspace_app_paused")).toHaveLength(1);
    expect(await inbox()).toEqual([]);
    // Resumed, they are there again.
    await changeAppState(l.deps, l.asking, "resume");
    await l.after(SECOND);
    await l.up("ana");
    await l.up("bia");
    expect((await startsOf("ana")).at(-1)).toEqual(["killed", 1]);
  });

  test("by nobody waits longer each time, and is never held against the key", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    const crash = async () => {
      sandbox.down();
      sandbox.up();
      await l.down("ana");
    };
    for (const wait of [1, 2, 4, 8, 8, 8]) {
      await crash();
      await l.after(wait * SECOND - 100);
      expect((await l.row("ana")).holder).toBe(null);
      await l.after(100);
      await l.up("ana");
    }
    expect(await l.ends("ana")).toEqual(Array(6).fill("crashed"));
    expect(await inbox()).toEqual([]);
  });
});

describe("a Listener whose App sandbox is out of reach", () => {
  test("has no failure of its own: it is there again once the App sandbox is", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana", "bia");
    sandbox.down();
    await l.down("ana");
    await l.down("bia");
    for (let i = 0; i < 20; i++) await l.after(MINUTE);
    expect(await page("ana")).toMatchObject({ state: "starting", restarts: 1, last: { reason: "platform" } });
    // What is started meanwhile starts with the rest.
    sandbox.up();
    await l.tick();
    await l.up("ana");
    await l.up("bia");
    expect(await startsOf("ana")).toEqual([
      ["started", 1],
      ["new_process", 1],
    ]);
    expect(await inbox()).toEqual([]);
  });
});

describe("a stop", () => {
  test("by a person holds until a person's start: the app's code doesn't lift it", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    await change("ana", "stop");
    await l.after(SECOND);
    await l.down("ana");
    expect(await l.notes()).toContain("told ana person");
    for (const act of ["up", "down", "up"]) await l.call(act, { key: "ana" });
    await l.version(`${KEYED}// 2`);
    await l.after(60 * MINUTE);
    expect(await page("ana")).toMatchObject({ state: "stopped", stoppedBy: "person" });
    await change("ana", "start");
    await l.tick();
    await l.up("ana");
    expect(await startsOf("ana")).toEqual([
      ["started", 1],
      ["started", 1],
    ]);
  });

  test("and a start at once are a restart: the old copy ends, then the new one starts", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    await change("ana", "restart");
    await l.after(SECOND);
    await l.down("ana");
    await l.after(SECOND);
    await l.up("ana");
    const notes = (await l.notes()).filter((what) => what !== "up ana");
    expect(notes).toEqual(['["ana","started",1]', "told ana person", '["ana","started",1]']);
    expect(await page("ana")).toMatchObject({ restarts: 0 });
  });

  test("of a copy that doesn't end within ten seconds cuts it off", async () => {
    l = await listenersApp(
      sandbox,
      listens(
        "{ line: listener({}, deaf) }",
        `async function deaf(ctx: Any, run: Any) {
  run.signal.addEventListener("abort", () => note(ctx, "told"));
  await new Promise(() => {});
}`,
      ),
    );
    await l.tick();
    await l.up();
    const from = performance.now();
    await change("", "stop");
    await l.after(SECOND);
    await l.down();
    expect(performance.now() - from).toBeGreaterThan(9500);
    expect(await l.ends()).toEqual(["person"]);
    expect(await l.notes()).toEqual(["told"]);
  }, 30_000);
});

describe("an app that does nothing", () => {
  const standing = (state: "active" | "hold" | "suspended") =>
    setOrgStanding({ db: l.f.db, pubsub: l.f.pubsub, appSandbox: l.deps.appSandbox as StandingSandbox }, l.f.org.id, {
      ...{ state, reason: null, notice: "shown" },
    });

  for (const [what, off, on, told] of [
    [
      "is Paused",
      () => changeAppState(l.deps, l.asking, "pause"),
      () => changeAppState(l.deps, l.asking, "resume"),
      "paused",
    ],
    [
      "is Archived",
      () => changeAppState(l.deps, l.asking, "archive"),
      () => changeAppState(l.deps, l.asking, "restore"),
      "paused",
    ],
    [
      "has used up the day's computing",
      () => pauseForComputing(l.deps, l.f.org.id, () => new Date(Date.now() + 60 * MINUTE)),
      () => pauseForComputing(l.deps, l.f.org.id, () => null),
      "paused",
    ],
    ["is of a workspace on hold", () => standing("hold"), () => standing("active"), "workspace_hold"],
  ] as const)
    test(`as it ${what} has its copies told so, and has the same keys again after`, async () => {
      l = await listenersApp(sandbox, KEYED);
      await running("ana", "bia", "caio");
      await l.call("down", { key: "caio" });
      await l.after(SECOND);
      await l.down("caio");
      await off();
      await l.after(SECOND);
      await l.down("ana");
      await l.down("bia");
      expect(await l.ends("ana")).toEqual([told]);
      await l.after(60 * MINUTE);
      expect((await page("ana")).state).toBe("paused");
      await on();
      await l.after(SECOND);
      await l.up("ana");
      await l.up("bia");
      expect(await l.notes()).toContain(`told ana ${told}`);
      expect((await startsOf("ana")).at(-1)).toEqual(["resumed", 1]);
      expect((await page("caio")).state).toBe("stopped");
    });

  test("as its workspace is Suspended is ended with no word to its code", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    await standing("suspended");
    await l.after(SECOND);
    await l.down("ana");
    expect(await l.ends("ana")).toEqual(["workspace_hold"]);
    await l.after(60 * SECOND);
    await standing("active");
    expect((await l.notes()).filter((what) => what.startsWith("told"))).toEqual([]);
    await l.after(SECOND);
    await l.up("ana");
    expect((await startsOf("ana")).at(-1)).toEqual(["resumed", 1]);
  });
});

describe("a person's approval", () => {
  test("is waited for by a Version that keeps something running, and is enough for every key", async () => {
    const asked: ReachPieceView[] = [];
    l = await listenersApp(sandbox, KEYED, {
      approves: (_, pieces) => {
        asked.push(...pieces);
        return pieces.map(({ id }) => ({ id }));
      },
    });
    expect(asked).toMatchObject([{ kind: "listener", listener: "line", hosts: [] }]);
    await running("ana", "bia");
    // Another Listener is another thing to approve.
    const kept = await l.version(listens("{ line: listener({ keyed: true }, line), mail: listener({}, line) }"));
    expect(kept).toMatchObject({ live: false });
    await l.after(SECOND);
    expect((await l.rows()).map(({ name }) => name)).toEqual(["line", "line"]);
  });

  test("taken back stops every key as a person would, until it is given again", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana", "bia");
    await changeAppAccess(l.deps, l.asking, { changes: [], listenersOut: ["line"] });
    await l.after(SECOND);
    await l.down("ana");
    await l.down("bia");
    expect(await l.ends("ana")).toEqual(["person"]);
    await l.call("up", { key: "caio" });
    await l.after(60 * MINUTE);
    for (const key of ["ana", "caio"])
      expect(await page(key)).toMatchObject({ state: "stopped", stoppedBy: "approval" });
    const { request } = await changeAppAccess(l.deps, l.asking, { changes: [], listenersAgain: ["line"] });
    if (!request) throw new Error("nothing was asked");
    await decideReachRequest(
      l.deps,
      { ...l.asking, request: request.id },
      request.pieces.map(({ id }) => ({ id })),
    );
    await l.after(SECOND);
    for (const key of ["ana", "bia", "caio"]) await l.up(key);
    expect((await startsOf("ana")).at(-1)).toEqual(["resumed", 1]);
  });
});

describe("another Version live", () => {
  test("stops the old copy, then starts the new one, and forgets a Listener it doesn't have", async () => {
    l = await listenersApp(sandbox, listens("{ line: listener({ keyed: true }, line), mail: listener({}, line) }"));
    await running("ana");
    await l.up("", "mail");
    await l.version(`${KEYED}// 2`);
    await l.after(SECOND);
    await l.down("ana");
    await l.after(SECOND);
    await l.up("ana");
    const notes = (await l.notes()).filter((what) => what.includes("ana"));
    expect(notes).toEqual(['["ana","started",1]', "told ana new_version", '["ana","new_version",1]']);
    expect(await l.ends("", "mail")).toEqual(["new_version"]);
    await l.after(60 * MINUTE);
    expect((await l.row("", "mail")).holder).toBe(null);
    // Back at the Version that has it, it runs again.
    await l.version(listens("{ line: listener({ keyed: true }, line), mail: listener({}, line) }", "// 3"));
    await l.after(SECOND);
    await l.up("", "mail");
  });

  test("is read before: which Listeners start again, which end and which start", async () => {
    l = await listenersApp(sandbox, listens("{ line: listener({ keyed: true }, line), mail: listener({}, line) }"));
    for (const key of ["ana", "bia", "caio"]) await l.call("up", { key });
    await l.call("down", { key: "caio" });
    await l.version(listens("{ line: listener({ keyed: true }, line), news: listener({}, line) }"));
    const { changes, listeners: moves } = await appVersionPage(l.deps, l.asking, 2);
    expect(changes.filter(({ what }) => what === "listener")).toEqual([
      { what: "listener", change: "added", name: "news", keyed: false },
      { what: "listener", change: "removed", name: "mail", keyed: false },
    ]);
    expect(moves).toEqual([
      { listener: "line", keys: 2, does: "restarts" },
      { listener: "mail", keys: 1, does: "stops" },
      { listener: "news", keys: 1, does: "starts" },
    ]);
  });

  test("that fails to be leaves the old copy running", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    const kept = await l.version(`${KEYED}// 2`, { "migrations/0002_a.sql": "alter table nothing add column a int;" });
    expect(kept).toMatchObject({ live: false, heldBack: {} });
    await l.after(SECOND);
    await Bun.sleep(300);
    expect((await page("ana")).state).toBe("running");
    expect(await startsOf("ana")).toHaveLength(1);
  });
});

describe("a message", () => {
  const refused = (key: string, message: unknown = 1) =>
    l.call("tell", { key, message }).then(
      () => null,
      (error) => error.failure,
    );

  test("goes to the copy that runs, whichever server runs it, and its handler's answer comes back", async () => {
    l = await listenersApp(sandbox, KEYED);
    const second = l.server();
    await l.call("up", { key: "ana" });
    await second.tick();
    await l.up("ana");
    await running("bia");
    // Asked of the first server.
    expect(await l.call("tell", { key: "ana", message: { text: "Oi" } })).toEqual({
      key: "ana",
      message: { text: "Oi" },
    });
    expect(await l.call("tell", { key: "bia", message: 2 })).toEqual({ key: "bia", message: 2 });
    for (const key of ["ana", "bia"]) {
      expect(await refused(key, "fail")).toMatchObject({ code: "app_error", appCode: "no", message: "Not now" });
      expect(await refused(key, "x".repeat(1024 * 1024))).toMatchObject({ code: "message_too_large" });
    }
    // Its copy ended before the answer: the sender hears of it at once.
    const slow = refused("ana", "slow");
    await Bun.sleep(100);
    await second.its.stop();
    expect(await slow).toMatchObject({ code: "not_running" });
  });

  test("is refused by a copy that is on its way out, whoever stopped it", async () => {
    l = await listenersApp(sandbox, KEYED);
    await l.call("note", { what: "linger ana" });
    await running("ana");
    await l.call("tell", { key: "ana", message: "stop" });
    expect(await refused("ana")).toMatchObject({ code: "stopping", retryable: true });
    await l.down("ana");
  });

  test("is refused at once where nothing runs, and kept for nobody", async () => {
    l = await listenersApp(sandbox, KEYED);
    expect(await refused("ana")).toMatchObject({ code: "not_running", retryable: true });
    await l.call("up", { key: "ana" });
    expect(await refused("ana", "note")).toMatchObject({ code: "not_running" });
    await l.tick();
    await l.up("ana");
    const second = l.server();
    await l.first.its.stop();
    expect(await refused("ana")).toMatchObject({ code: "not_running" });
    await second.tick();
    await l.up("ana");
    // Its server vanished, and nothing knows yet.
    second.its.vanish();
    const from = performance.now();
    expect(await refused("ana", "note")).toMatchObject({ code: "not_running" });
    expect(performance.now() - from).toBeLessThan(5000);
    expect(await l.notes()).not.toContain("a message of ana");
  });
});

describe("what a copy that lost its key asks", () => {
  test("is refused at every way in, and nothing of it is kept", async () => {
    l = await listenersApp(
      sandbox,
      listens(
        "{ line: listener({}, asks) }",
        `async function asks(ctx: Any, run: Any) {
  const tries: Record<string, () => Promise<unknown>> = {
    sql: () => note(ctx, "late"),
    batch: () => ctx.sql.batch([["insert into notes (what) values ('late')"]]),
    read: () => ctx.sql.exec("select 1"),
    execution: () => of(ctx, "work").start({}),
    event: () => of(ctx, "work").send({ id: "0198d3a4-0000-7000-8000-000000000000" }, "x"),
    notice: () => ctx.notifications.raise({ key: "late", to: { level: "use" }, title: "Late" }),
    file: () => ctx.files.write("late.txt", "late"),
    files: () => ctx.files.list(),
    listener: () => ctx.listeners.line.stop(),
    outside: () => fetch("https://api.example.com/"),
    account: () => ctx.accounts.shop.get(),
  };
  const over = Promise.withResolvers<void>();
  run.onMessage(async () => {
    const outcomes: Record<string, unknown> = {};
    for (const [name, one] of Object.entries(tries))
      outcomes[name] = await one().then(() => "done", (error: Any) => error.code ?? String(error));
    console.log(JSON.stringify(outcomes));
    over.resolve();
  });
  await over.promise;
}
functions.work = durable({ input: any, events: { x: any } } as Any, async () => 1);`,
      )
        .replace("{ AppError,", "{ account, secret, secrets, AppError,")
        .replace(
          "listeners: {",
          `accounts: { shop: account({ scope: "app", hosts: ["api.example.com"], auth: secrets({ key: secret({ label: "Key" }) }) }) },
listeners: {`,
        ),
    );
    await l.tick();
    await l.up();
    const { id } = await l.row();
    const mailbox = l.first.door.mailbox({ id, generation: 1 });
    await l.until(() => mailbox?.takes === true, "its handler");
    // Another server took the key over, and this copy doesn't know.
    await l.f.db.update(listeners).set({ generation: 2 });
    void mailbox?.send("1", 5000);
    await l.first.its.settled();
    const { lines } = await appListenerLog(l.f.db, { ...l.asking, listener: id });
    const outcomes = JSON.parse(lines?.at(-1)?.text ?? "") as Record<string, string>;
    expect(Object.keys(outcomes)).toHaveLength(11);
    expect(new Set(Object.values(outcomes))).toEqual(new Set(["stopping"]));
    expect(await l.notes()).toEqual([]);
    expect(await l.f.db.$count(schema.workspaceAppExecutions)).toBe(0);
    expect(await l.f.db.$count(schema.workspaceAppNotices)).toBe(0);
    expect(await l.f.db.$count(schema.workspaceAppStoredFiles)).toBe(0);
    expect((await l.row()).stoppedAt).toBe(null);
  });
});

test("the Building guide's own example follows a depot, and goes on after what it kept once the feed hangs up", async () => {
  const guide = await Bun.file(new URL("../../app/skills/listeners.md", import.meta.url)).text();
  const [, index = ""] = /```ts index.ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, file = "", text = ""] = /```sql\n-- migrations\/(\S+)\n([\s\S]*?)```/.exec(guide) ?? [];
  /** What each connection was asked to go on after, and what sends to the newest. */
  const from: (string | null)[] = [];
  let feed: ReadableStreamDefaultController<Uint8Array> | undefined;
  const service = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch(request) {
      from.push(request.headers.get("last-event-id"));
      return new Response(
        new ReadableStream<Uint8Array>({
          start(it) {
            feed = it;
          },
        }),
      );
    },
  });
  const request = ({ hostname, method, path, headers, agent }: RequestOptions, onAnswer: never) =>
    httpRequest(
      {
        hostname: "127.0.0.1",
        port: service.port,
        method,
        path,
        headers: { host: hostname, ...headers },
        agent,
      } as never,
      onAnswer,
    );
  const outside = {
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
    request: request as never,
  } as Outside;
  try {
    // Its tables go beside those of every app of these tests.
    l = await listenersApp(sandbox, index, {
      outside,
      files: { [`migrations/${file.replace("0001", "0002")}`]: text },
    });
    const send = (id: string, parcel: string, state: string) => {
      const line = new TextEncoder().encode(`${JSON.stringify({ id, parcel, state })}\n`);
      // In two pieces, as a network may.
      feed?.enqueue(line.slice(0, 9));
      feed?.enqueue(line.slice(9));
    };
    const holds = (state: string) => async () =>
      ((await l.call("parcels")) as { state: string }[]).some((one) => one.state === state);
    await l.call("follow", { depot: "north" });
    await l.tick();
    await l.until(() => from.length === 1, "the first connection");
    send("7", "P1", "packed");
    await l.until(holds("packed"), "the parcel");
    feed?.close();
    await l.down("north");
    await l.after(SECOND);
    await l.until(() => from.length === 2, "the second connection");
    expect(from).toEqual(["", "7"]);
    send("8", "P1", "sent");
    await l.until(holds("sent"), "what came after");
    await l.call("leave", { depot: "north" });
    await l.after(SECOND);
    await l.down("north");
    // One that throws because it was told to stop didn't fail.
    expect(await l.ends("north")).toEqual(["returned", "app"]);
  } finally {
    await service.stop(true);
  }
});

describe("the Building guide's sockets", () => {
  const read = (topic: string) => Bun.file(new URL(`../../app/skills/${topic}.md`, import.meta.url)).text();
  const over = async (
    upgraded: (one: Served) => void,
    run: (outside: Outside, service: SocketService) => Promise<void>,
  ) => {
    const service = await socketService(["stream.example.com"], upgraded);
    try {
      const resolve = async () => [{ address: "93.184.216.34", family: 4 as const }];
      await run({ resolve, reach: service.reach, ca: service.cert }, service);
    } finally {
      service.stop();
    }
  };

  test("a Listener keeps what the scales weigh, sets one to zero, and dials again after what it kept", async () => {
    const [, guide = ""] = (await read("listeners")).split("## Over a WebSocket");
    const [, index = ""] = /```ts index.ts\n([\s\S]*?)```/.exec(guide) ?? [];
    const [, file = "", text = ""] = /```sql\n-- migrations\/(\S+)\n([\s\S]*?)```/.exec(guide) ?? [];
    await over(
      () => {},
      async (outside, { served }) => {
        l = await listenersApp(sandbox, index, {
          outside,
          files: { [`migrations/${file.replace("0001", "0002")}`]: text },
        });
        const kept = (count: number) => async () => ((await l.call("readings")) as unknown[]).length === count;
        await l.tick();
        await l.until(() => served[0]?.messages.length === 1, "its first word");
        const reading = (id: number) => JSON.stringify({ id, scale: "till", grams: id * 100 });
        for (const id of [1, 2, 3]) served[0]?.send(reading(id));
        await l.until(kept(3), "the readings");
        await l.call("zero", { scale: "till" });
        await l.until(() => served[0]?.messages.length === 2, "the scale set to zero");
        expect(served[0]?.messages).toEqual(['{"after":0}', '{"zero":"till"}']);
        served[0]?.close(4000, "bye");
        await l.down();
        await l.after(SECOND);
        await l.until(() => served[1]?.messages.length === 1, "the second connection");
        expect(served[1]?.messages).toEqual(['{"after":3}']);
        const its = async () => appSockets(l.f.db, l.asking, { listener: (await l.row()).id });
        await l.until(async () => (await its()).closed.length === 1, "the first connection's end");
        const { open, closed } = await its();
        expect([open.length, closed[0]?.closed]).toMatchObject([1, { by: "service", code: 4000 }]);
      },
    );
  });

  test("a tool asks over one and has its answer before it returns", async () => {
    const [, guide = ""] = (await read("outside")).split("## A connection that stays open");
    const [, asks = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
    await over(
      (one) => one.socket.on("data", () => one.send("4.20")),
      async (outside, { served }) => {
        l = await listenersApp(
          sandbox,
          `import { defineApp, mutation, z } from "@agenteschat/app";
export default defineApp({ name: "Prices", description: "Asks prices", language: "en", hosts: ["stream.example.com"],
  tools: { price: mutation({ description: "Asks", input: z.object({}), output: z.string() }, async (ctx) => {
${asks}
    return price;
  }) } });`,
          { outside },
        );
        expect(await l.call("price")).toBe("4.20");
        expect(served[0]?.headers.get("x-client")).toBe("prices");
      },
    );
  });
});

describe("what is written down of a key", () => {
  test("goes after thirty days, and with it a key that the app stopped for good, and no other", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana", "bia", "caio");
    await l.call("down", { key: "ana" });
    await change("bia", "stop");
    await l.after(SECOND);
    for (const key of ["ana", "bia"]) await l.down(key);
    await l.listeners.prune();
    expect(await l.ends("ana")).toEqual(["app"]);
    const DAYS = 24 * 60 * MINUTE;
    // The one that runs is renewed as the days go by.
    for (let day = 0; day < 31; day++) {
      l.later(DAYS);
      await l.listeners.renew();
    }
    await l.listeners.prune();
    expect((await l.rows()).map(({ key }) => key)).toEqual(["bia", "caio"]);
    expect(await page("bia")).toMatchObject({ state: "stopped", stoppedBy: "person" });
    expect(await l.ends("bia")).toEqual([]);
  });

  test("is its newest thousand endings, where it ended more often", async () => {
    l = await listenersApp(sandbox, KEYED);
    await running("ana");
    const { id: listenerId, appId, orgId } = await l.row("ana");
    const at = l.now();
    const { workspaceAppListenerEndings: endings } = schema;
    const some = Array.from({ length: 1003 }, (_, i) => ({
      appId,
      orgId,
      listenerId,
      startedAt: at,
      endedAt: at,
      said: `${i}`,
    }));
    await l.f.db.insert(endings).values(some.map((one) => ({ ...one, reason: "returned" as const })));
    await l.listeners.prune();
    const left = await l.endings("ana");
    expect([left.length, left[0]?.said, left.at(-1)?.said]).toEqual([1000, "3", "1002"]);
  });
});
