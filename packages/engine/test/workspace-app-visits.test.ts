/** An app's Visits on the server (ADR 0411): its own code, and a stand-in for the computer its browser is on. */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { APP_VISIT_IDLE_MS, APP_VISIT_MS, VISITS_PROTOCOL } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  appAccess,
  appProfilesOn,
  appsOnComputer,
  appUsage,
  browserComputers,
  changeAppAccess,
  changeAppState,
  connectAppAccount,
  createAppVisits,
  decideReachRequest,
  deleteAppProfiles,
  deleteWorkspaceApp,
  machineActivity,
  requestReset,
  resetWorkspace,
  setAppHold,
  takeBackOwnAccount,
} from "../src/index";
import { workOffDeletion } from "./deletion-work";
import { executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { addComputer, SHOP, type StandIn, standInComputer, visiting, visitsApp } from "./visits-app";

setDefaultTimeout(60_000);

const sandbox = executionsSandbox();
let app: Awaited<ReturnType<typeof visitsApp>>;
let computer: StandIn;
const open = async (options: Omit<Parameters<typeof visitsApp>[1] & object, "computer"> = {}) => {
  computer = standInComputer();
  app = await visitsApp(sandbox, { computer, ...options });
  return app;
};
afterEach(() => app?.close());
afterAll(() => sandbox.close());

const HOME = `https://${SHOP}/orders`;
const expired = (reason?: string) => ({ code: "visit_expired", retryable: false, ...(reason && { reason }) });
const endings = async () => (await app.rows()).map(({ ending }) => ending);
/** Changes what the computer's owner lets its runner do. */
const lets = (apps: boolean) =>
  app.f.db
    .update(schema.machines)
    .set({ access: { folders: [], tools: { claude: false, codex: false, commands: true, apps } } })
    .where(eq(schema.machines.id, app.machine.id));

describe("an app's code drives a browser", () => {
  test("it opens an approved site, fills a form and reads a table, and the browser closes with the Step", async () => {
    await open();
    const rows = [{ text: "Order 1 R$ 1,00", attributes: { "data-id": "1" } }];
    computer.does = (command) => ({ value: command.verb === "all" ? { rows, cut: false } : null });
    const [said] = await app.visit({
      do: [
        ["open"],
        ["goto", HOME],
        ["fill", "#name", "Ana Prado"],
        ["click", { role: "button", name: "Search" }],
        ["waitFor", "table", { timeout: "2 minutes" }],
        ["all", "tr", { attributes: ["data-id"] }],
      ],
    });
    expect(said).toEqual([null, null, null, null, null, { rows, cut: false }]);
    expect(computer.commands).toEqual([
      { verb: "goto", url: HOME },
      { verb: "fill", target: "#name", text: "Ana Prado" },
      { verb: "click", target: { role: "button", name: "Search" } },
      { verb: "waitFor", target: "table", timeoutMs: 2 * MINUTE },
      { verb: "all", target: "tr", attributes: ["data-id"] },
    ]);
    expect(computer.open.size).toBe(0);
    expect(await endings()).toEqual(["step_ended"]);
  });

  test("what it did is in the execution's log and once in the audit log, never what it typed or read", async () => {
    await open();
    computer.does = ({ verb }) =>
      verb === "text"
        ? { value: "R$ 912,00" }
        : verb === "click"
          ? { refused: { code: "element_not_found", what: "#go", seconds: 10 } }
          : { value: null };
    const [said] = await app.visit({
      do: [
        ...[["open"], ["goto", `${HOME}?client=Ana+Prado`]],
        ...[
          ["fill", "#name", "Ana Prado"],
          ["click", "#go"],
          ["text", "#total"],
        ],
      ],
    });
    expect(said).toEqual([null, null, null, { code: "element_not_found", what: "#go", retryable: true }, "R$ 912,00"]);
    const logs = await app.f.db.select().from(schema.workspaceAppExecutionLogs);
    const line = { at: expect.any(String), ms: expect.any(Number) };
    expect(logs.flatMap(({ visits }) => visits ?? [])).toEqual([
      { ...line, verb: "open", target: "shop" },
      { ...line, verb: "goto", target: SHOP },
      { ...line, verb: "fill", target: "#name" },
      { ...line, verb: "click", target: "#go", error: "element_not_found" },
      { ...line, verb: "text", target: "#total" },
    ]);
    const audited = await app.audited();
    expect(audited).toEqual([
      expect.objectContaining({
        ...{ actorType: "app", actorId: app.app.id, appId: app.app.id, onBehalfOfUserId: app.f.owner.id },
        details: expect.objectContaining({ sites: [SHOP], commands: 4, ending: "step_ended", computer: "Studio" }),
      }),
    ]);
    expect(JSON.stringify([logs, audited])).not.toMatch(/Ana.Prado|912,00/);
  });

  test("only in a Step, and only by what a page can be asked", async () => {
    await open();
    expect(await app.call("now")).toContain("in a Step");
    const [said] = await app.visit({
      do: [["open", { profile: "" }], ["open"], ["press", "Control+c"], ["handTo"], ["goto", 7]],
    });
    const wrong = (what: string) => ({ error: expect.stringContaining(what) });
    expect(said).toEqual([
      ...[
        wrong("a browser profile is named by"),
        null,
        wrong("copies or pastes"),
        wrong("handTo takes the name of a Need"),
      ],
      null,
    ]);
    // Whatever it was given goes as the text it is: the computer says that it's no address.
    expect(computer.commands).toEqual([{ verb: "goto", url: "7" }]);
  });

  test("a Step that fails has its browser closed, and is done again in another", async () => {
    await open();
    await app.start("work", { steps: [{ do: [["open"], ["goto", HOME]], fails: crypto.randomUUID() }] });
    await app.settle();
    app.later(MINUTE);
    await app.settle();
    await app.visits.settled();
    expect(await endings()).toEqual(["step_ended", "step_ended"]);
    expect(computer.open.size).toBe(0);
  });
});

describe("an app's browser profiles, on the page of the computer that keeps them", () => {
  const kept = [
    { id: "aa", usedAt: "2026-12-20T10:00:00.000Z", bytes: 2_000_000 },
    { id: "bb", usedAt: "2026-12-22T10:00:00.000Z", bytes: 1_400_000 },
  ];
  const on = () => appProfilesOn({ db: app.f.db, hub: computer }, app.asking, app.machine.id);
  const drop = (profile?: string) =>
    deleteAppProfiles({ db: app.f.db, hub: computer }, app.asking, app.machine.id, { app: app.app.id, profile });
  const whose = { id: "", handle: "long-work", name: "Long work" };

  test("whoever looks after the computer sees them under the app's name, and deletes one or all", async () => {
    await open();
    computer.keeps = kept;
    expect(await on()).toEqual([]);
    await app.visit({ do: [["open", { profile: "client 7" }]] });
    expect(await on()).toEqual([{ app: { ...whose, id: app.app.id }, profiles: [kept[1], kept[0]] }] as never);
    expect(await drop("aa")).toEqual({ later: false });
    expect(await drop()).toEqual({ later: false });
    expect(computer.lets).toEqual([
      { op: "visit.profile.delete", app: app.app.id, id: "aa" },
      { op: "visit.forget", app: app.app.id },
    ]);
    const said = (await app.f.db.select().from(schema.auditLog)).filter(
      ({ action }) => action === "workspace_app.browser_profiles_deleted",
    );
    expect(said.map(({ appId, details }) => [appId, details])).toEqual([
      [app.app.id, { app: "Long work", computer: "Studio", count: 1 }],
      [app.app.id, { app: "Long work", computer: "Studio" }],
    ]);
  });

  test("the computer away, an app that opened a browser there is shown, and all it kept goes once that is back", async () => {
    await open();
    computer.offline = true;
    expect(await on()).toEqual([]);
    computer.offline = false;
    await app.visit({ do: [["open", { profile: "client 7" }]] });
    computer.offline = true;
    expect(await on()).toMatchObject([{ app: { name: "Long work" }, profiles: null }]);
    expect(await drop()).toEqual({ later: true });
    computer.offline = false;
    await app.tick();
    expect(computer.lets).toEqual([{ op: "visit.forget", app: app.app.id }]);
  });

  test("nobody else sees or deletes them, and in system mode they are on no list", async () => {
    await open();
    computer.keeps = kept;
    await app.visit({ do: [["open", { profile: "client 7" }]] });
    const rui = await addMember(app.f.db, app.f.org.id, "member", "Rui");
    const his = { orgId: app.f.org.id, userId: rui.id };
    const deps = { db: app.f.db, hub: computer };
    await expect(appProfilesOn(deps, his, app.machine.id)).rejects.toMatchObject({ code: "machine.forbidden" });
    const which = { app: app.app.id };
    await expect(deleteAppProfiles(deps, his, app.machine.id, which)).rejects.toMatchObject({
      code: "machine.forbidden",
    });
    await expect(
      deleteAppProfiles(deps, app.asking, app.machine.id, { app: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: "workspace_app.not_found" });
    await app.f.db
      .update(schema.machines)
      .set({ executors: { mode: "system" } })
      .where(eq(schema.machines.id, app.machine.id));
    expect(await on()).toEqual([]);
    expect(computer.lets).toEqual([]);
  });
});

describe("who lets it", () => {
  test("whoever manages the apps picks a computer whose owner lets apps, and the others say why not", async () => {
    await open({ approves: false });
    const { f, asking } = app;
    const access = (apps?: boolean) => ({ folders: [], tools: { claude: true, codex: true, commands: true, apps } });
    const good = await addComputer(f, { name: "Studio" });
    const off = await addComputer(f, { name: "Attic", access: access() });
    await addComputer(f, { name: "Barn", protocol: VISITS_PROTOCOL - 1, access: access(true) });
    // One user of the system for each agent and app: its switch still says, as a person paired it.
    await addComputer(f, { name: "Rack", executors: { mode: "system" }, access: access() });
    // Nobody paired the workspace's own, so it has no switch to turn on. Asleep, it is there all the same.
    const own = { name: "Cloud", kind: "managed", pairedByUserId: null, access: null } as const;
    await addComputer(f, { ...own, online: false, standbyAt: new Date() });
    expect((await browserComputers(f.db, asking)).map(({ name, online, why }) => [name, online, why])).toEqual([
      ["Cloud", true, null],
      ["Studio", true, null],
      ["Attic", true, "switched_off"],
      ["Barn", true, "old_runner"],
      ["Rack", true, "switched_off"],
    ]);
    const rui = await addMember(f.db, f.org.id, "member", "Rui");
    await expect(browserComputers(f.db, { orgId: f.org.id, userId: rui.id })).rejects.toThrow("manage Workspace apps");

    const { request } = await appAccess(f.db, asking);
    const [piece] = request?.pieces ?? [];
    expect(piece).toMatchObject({ kind: "browser", need: "shop", sites: [SHOP] });
    const decide = (computer?: string) =>
      decideReachRequest(app.deps, { ...asking, request: request?.id as string }, [
        { id: piece?.id as string, computer },
      ]);
    await expect(decide()).rejects.toMatchObject({ code: "workspace_app.no_such_computer" });
    await expect(decide(off.id)).rejects.toMatchObject({ code: "workspace_app.no_such_computer" });
    await decide(good.id);
    expect(await app.visit({ do: [["open"]] })).toEqual([[null]]);
    expect(await appsOnComputer(f.db, asking, good.id)).toEqual([
      { app: { id: app.app.id, handle: "long-work", name: "Long work" }, openedAt: app.now() },
    ]);
    expect((await appAccess(f.db, asking)).browsers).toMatchObject([
      { need: "shop", sites: [SHOP], computer: { id: good.id, why: null } },
    ]);
  });

  test("the workspace's own computer has no switch, and stays awake for an open Visit", async () => {
    await open();
    const { db } = app.f;
    const its = eq(schema.machines.id, app.machine.id);
    const set = { kind: "managed", access: { folders: [], tools: { claude: true, codex: true, commands: true } } };
    await db
      .update(schema.machines)
      .set(set as never)
      .where(its);
    let isBusy = false;
    computer.does = async () => {
      await app.visits.tick();
      isBusy = (await machineActivity(db, app.machine)).busy;
      return { value: null };
    };
    expect(await app.visit({ do: [["open"], ["goto", HOME]] })).toEqual([[null, null]]);
    expect(isBusy).toBe(true);
    await app.visits.tick();
    expect((await machineActivity(db, app.machine)).busy).toBe(false);
  });

  test("a later Version's new site waits for a person, and a Visit has no site that nobody approved", async () => {
    await open();
    const more = await app.submit(visiting({ sites: [SHOP, "bank.example.com"] }), 1);
    expect(more).toMatchObject({ ok: true, live: false });
    const { request } = await appAccess(app.f.db, app.asking);
    expect(request?.pieces).toMatchObject([{ kind: "browser", adds: ["bank.example.com"], now: app.machine.id }]);
    let sites: string[] = [];
    computer.does = () => {
      sites = [...computer.open.values()].flat();
      return { value: null };
    };
    await app.visit({ do: [["open"], ["goto", HOME]] });
    expect(sites).toEqual([SHOP]);
    // The computer stays the one it has, unless another is picked.
    await decideReachRequest(app.deps, { ...app.asking, request: request?.id as string }, [
      { id: request?.pieces[0]?.id as string },
    ]);
    await app.visit({ do: [["open"], ["goto", HOME]] });
    expect(sites).toEqual([SHOP, "bank.example.com"]);
  });

  test("taken back, its kept browser is closed at once, nothing opens, and it can be asked for again", async () => {
    await open();
    await app.start("work", { steps: [{ do: [["open"], ["keep"]] }, "5 minutes", { do: [["resume"], ["open"]] }] });
    await app.settle();
    expect(computer.open.size).toBe(1);
    await changeAppAccess(app.deps, app.asking, { changes: [], browsersOut: ["shop"] });
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect(await endings()).toEqual(["taken_back"]);
    const { browsers, browsersMissing } = await appAccess(app.f.db, app.asking);
    expect(browsers).toEqual([]);
    expect(browsersMissing).toMatchObject([{ need: "shop", sites: [SHOP] }]);
    expect(await app.visit({ do: [["open"]] })).toEqual([[{ code: "not_bound", what: "shop", retryable: false }]]);
    await changeAppAccess(app.deps, app.asking, { changes: [], browsersAgain: ["shop"] });
    const { request } = await appAccess(app.f.db, app.asking);
    await decideReachRequest(app.deps, { ...app.asking, request: request?.id as string }, [
      { id: request?.pieces[0]?.id as string, computer: app.machine.id },
    ]);
    expect(await app.visit({ do: [["open"]] })).toEqual([[null]]);
  });

  test("the computer's switch turned off closes them, and the app is told why nothing opens", async () => {
    await open();
    await app.start("work", { steps: [{ do: [["open"], ["keep"]] }, "5 minutes"] });
    await app.settle();
    await lets(false);
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect(await endings()).toEqual(["switched_off"]);
    const none = (reason?: string) => [[{ code: "no_browser", retryable: true, ...(reason && { reason }) }]];
    expect(await app.visit({ do: [["open"]] })).toEqual(none("switched_off"));
    await lets(true);
    computer.refuses = "paused";
    expect(await app.visit({ do: [["open"]] })).toEqual(none("computer_paused"));
  });
});

describe("how long one lasts", () => {
  const KEPT = { do: [["open"], ["goto", HOME], ["keep"]] };
  const GOES_ON = { do: [["resume"], ["goto", HOME]] };
  /** One Step kept its browser, and its execution sleeps a minute. */
  async function resting(rest = "1 minute") {
    const id = await app.start("work", { steps: [KEPT, rest, GOES_ON] });
    await app.settle();
    expect(computer.open.size).toBe(1);
    return id;
  }
  const said = async (id: string, ms = MINUTE) => {
    app.later(ms);
    await app.settle();
    await app.visits.settled();
    return ((await app.row(id)).result as unknown[][])[1];
  };

  test("a kept one waits for a later Step, which goes on in the same browser", async () => {
    await open();
    const id = await resting();
    expect(await said(id)).toEqual([null, null]);
    const [row, ...rest] = await app.rows();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ commands: 2, ending: "step_ended" });
    expect(computer.open.size).toBe(0);
    expect(await app.audited()).toHaveLength(1);
  });

  test("ten minutes with no command end it, and the next one says so", async () => {
    await open();
    const id = await resting("11 minutes");
    app.later(APP_VISIT_IDLE_MS + 1000);
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect(await said(id)).toEqual([expired("idle"), { error: expect.any(String) }]);
  });

  test("its ten minutes run from the end of its last command, however long that took", async () => {
    await open();
    computer.does = () => {
      app.later(3 * MINUTE);
      return { value: null };
    };
    await resting("20 minutes");
    app.later(APP_VISIT_IDLE_MS - 1000);
    await app.tick();
    expect(computer.open.size).toBe(1);
    app.later(2000);
    await app.tick();
    expect(await endings()).toEqual(["idle"]);
  });

  test("a quarter of an hour ends it, used or not, and its minutes are counted", async () => {
    await open();
    const steps = [KEPT, "8 minutes", { do: [["resume"], ["goto", HOME], ["keep"]] }, "8 minutes", GOES_ON];
    const id = await app.start("work", { steps });
    await app.settle();
    app.later(8 * MINUTE);
    await app.settle();
    app.later(APP_VISIT_MS - 8 * MINUTE + 1000);
    await app.tick();
    expect(await endings()).toEqual(["time"]);
    expect(computer.open.size).toBe(0);
    app.later(MINUTE);
    await app.settle();
    expect(((await app.row(id)).result as unknown[][])[2]?.[0]).toEqual(expired("time"));
    const used = await app.f.db.select().from(schema.workspaceAppUsageDays);
    const of = (measure: string) => used.filter((one) => one.measure === measure).map(({ amount }) => Number(amount));
    expect(of("visits")).toEqual([1]);
    expect(of("browser_ms")).toEqual([APP_VISIT_MS + 1000]);
  });

  test("the end its computer gave it is what the code hears, and what is written down", async () => {
    await open();
    computer.does = () => ({ refused: { code: "visit_expired", reason: "commands" } });
    const did = await app.visit({ do: [["open"], ["text", "#total"], ["text", "#total"]] });
    expect(did).toEqual([[null, expired("commands"), expired("commands")]]);
    expect(await endings()).toEqual(["commands"]);
  });

  test("a runner that started again has none of them", async () => {
    await open();
    const id = await resting();
    computer.restart();
    expect(await said(id)).toEqual([null, expired("computer_restarted")]);
  });

  test("another server's process takes a kept one up, and closes what a lost one left", async () => {
    await open();
    const id = await resting();
    // The one that opened it is gone: this one knows the rows alone.
    const other = createAppVisits({ db: app.f.db, blobs: app.deps.blobs, machines: computer, now: app.now });
    await other.tick();
    expect(computer.open.size).toBe(1);
    app.executions.deps.visits = other;
    expect(await said(id)).toEqual([null, null]);
    // A server that ended while a Step held one: the Step's claim is gone with it.
    const [row] = await app.rows();
    await app.f.db.update(schema.workspaceAppVisits).set({ endedAt: null, ending: null, isThere: true });
    computer.open.set(row?.id as string, [SHOP]);
    await other.tick();
    await other.settled();
    expect(computer.open.size).toBe(0);
  });

  test("a computer that is away is told to close it once it is back", async () => {
    await open();
    await resting();
    computer.offline = true;
    app.later(APP_VISIT_IDLE_MS + 1000);
    await app.tick();
    expect(computer.open.size).toBe(1);
    computer.offline = false;
    await app.tick();
    expect(computer.open.size).toBe(0);
    computer.closed.splice(0);
    await app.tick();
    expect(computer.closed).toEqual([]);
  });

  test("an execution that ends takes the browsers its Steps kept with it", async () => {
    await open();
    await app.visit(KEPT);
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect(await endings()).toEqual(["step_ended"]);
  });

  const STOPS = ["pause", "archive", "hold", "delete"] as const;
  async function stop(how: (typeof STOPS)[number]) {
    if (how === "delete") await deleteWorkspaceApp(app.deps as never, app.asking);
    else if (how === "hold")
      await setAppHold(app.deps as never, app.f.org.id, app.app.id, { held: true, reason: null, notice: "silent" });
    else await changeAppState(app.deps, app.asking, how);
  }

  test.each(STOPS)("an app stopped by %p lets its kept browser go", async (how) => {
    await open();
    await resting();
    await stop(how);
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect(await endings()).toEqual(["stopped"]);
  });

  test("deleted while its computer is away, its kept browser closes there once that is back", async () => {
    await open();
    await resting();
    computer.offline = true;
    await stop("delete");
    await app.tick();
    expect(computer.open.size).toBe(1);
    computer.offline = false;
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect(computer.lets).toEqual([{ op: "visit.forget", app: app.app.id }]);
  });

  // Null: its code is ended there and then, and asks for no more.
  test.each([
    ["pause", "person"],
    ["archive", "archived"],
    ["hold", null],
    ["delete", null],
  ] as const)("%p while a command is in flight: that one ends, and no other gets there", async (how, reason) => {
    await open();
    computer.does = async () => {
      if (computer.commands.length === 0) await stop(how);
      return { value: "read" };
    };
    const id = await app.start("work", { steps: [{ do: [["open"], ["text", "#a"], ["text", "#b"]] }] });
    await app.settle();
    await app.tick();
    expect(computer.commands).toHaveLength(1);
    expect(computer.open.size).toBe(0);
    const [step] = await app.stepRows(id);
    const said = [null, "read", expect.objectContaining({ code: "paused", reason })];
    expect(JSON.parse(step?.result ?? "{}").said).toEqual(reason ? said : undefined);
  });
});

test("one taken back while its browser opens leaves none on the computer", async () => {
  await open();
  const { call } = computer;
  computer.call = (async (...asked: Parameters<typeof call>) => {
    if (asked[1].op !== "visit.open") return call(...asked);
    // Every close asked for meanwhile finds nothing to close.
    await changeAppAccess(app.deps, app.asking, { changes: [], browsersOut: ["shop"] });
    await app.tick();
    return call(...asked);
  }) as typeof call;
  const [said] = await app.visit({ do: [["open"]] });
  expect(said).toEqual([expired("taken_back")]);
  expect(computer.open.size).toBe(0);
});

describe("many at once", () => {
  test("run side by side, and one too many waits for a browser", async () => {
    await open();
    computer.atOnce = 2;
    let most = 0;
    computer.does = async () => {
      most = Math.max(most, computer.open.size);
      await Bun.sleep(50);
      return { value: null };
    };
    const steps = [{ do: [["open"], ["goto", HOME]] }];
    const ids = await Promise.all([1, 2, 3, 4].map(() => app.start("work", { steps })));
    await app.settle();
    for (const id of ids) expect((await app.row(id)).result).toEqual([[null, null]]);
    expect(most).toBe(2);
    expect(computer.asked).toBeGreaterThan(4);
    const { counts } = await appUsage(app.f.db, app.asking, app.now());
    expect(counts).toContainEqual({ measure: "visits", word: "", today: 4, total: 4 });
  });

  test("a browser that is never free in time is said so, and leaves nothing behind", async () => {
    await open({ againMs: 100_000_000 });
    computer.atOnce = 0;
    expect(await app.visit({ do: [["open"]] })).toEqual([[{ code: "no_browser", retryable: true }]]);
    expect(await app.rows()).toEqual([]);
    expect(await app.audited()).toEqual([]);
  });
});

describe("the browser profiles it comes back to", () => {
  const removals = () => app.f.db.select().from(schema.workspaceAppBrowserRemovals);

  test("the same key is the same profile there, without the key itself, and no key is a new browser", async () => {
    await open();
    await app.visit(
      { do: [["open", { profile: "Ana Prado" }]] },
      { do: [["open", { profile: "Ana Prado" }]] },
      { do: [["open", { profile: "Rui Prado" }]] },
      { do: [["open"]] },
    );
    const [ana, again, rui, none] = computer.profiles;
    expect(ana).toMatch(/^[0-9a-f]{64}$/);
    expect([again, none]).toEqual([ana, undefined]);
    expect(rui).not.toBe(ana);
    const kept = await app.f.db.select().from(schema.workspaceAppVisits);
    expect(JSON.stringify(kept)).not.toContain("Prado");
  });

  test("one that another Visit has open is waited for, and is said so at the end", async () => {
    await open();
    computer.inUse = true;
    const waits = app.visit({ do: [["open", { profile: "ana" }]] });
    while (computer.asked < 3) await Bun.sleep(1);
    computer.inUse = false;
    expect(await waits).toEqual([[null]]);
    computer.inUse = true;
    const { asked } = computer;
    const late = app.visit({ do: [["open", { profile: "ana" }]] });
    while (computer.asked < asked + 2) await Bun.sleep(1);
    app.later(6 * MINUTE);
    expect(await late).toEqual([[{ code: "no_browser", reason: "profile_in_use", retryable: true }]]);
  });

  test("its code lets go of one, anywhere it may write, and a computer that is away hears it later", async () => {
    await open();
    await app.visit({ do: [["open", { profile: "ana" }]] });
    const [ana] = computer.profiles;
    expect(await app.call("forgets", "ana")).toBe(null);
    expect(computer.lets).toEqual([{ op: "visit.profile.delete", app: app.app.id, key: ana as string }]);
    expect(await removals()).toEqual([]);
    computer.offline = true;
    expect(await app.call("forgets", "ana")).toBe(null);
    expect(await removals()).toHaveLength(1);
    computer.offline = false;
    await app.tick();
    expect(computer.lets).toHaveLength(2);
    expect(await removals()).toEqual([]);
    expect(await app.call("forgets", "")).toContain("a browser profile is named by");
  });

  test("a computer that takes long to let go of one holds up the closing of no browser", async () => {
    await open();
    await app.start("work", { steps: [{ do: [["open"], ["keep"]] }, "1 hour"] });
    await app.settle();
    expect(computer.open.size).toBe(1);
    computer.offline = true;
    await app.call("forgets", "ana");
    computer.offline = false;
    const { call } = computer;
    const slow = Promise.withResolvers<void>();
    computer.call = (async (id, request) => {
      if (request.op === "visit.profile.delete") await slow.promise;
      return call(id, request);
    }) as typeof call;
    app.later(APP_VISIT_IDLE_MS + 1000);
    await app.visits.tick();
    while (computer.open.size > 0) await Bun.sleep(5);
    slow.resolve();
    await app.visits.settled();
    expect(computer.lets).toHaveLength(1);
  });

  test("all of them go once it is deleted, though its computer is away then", async () => {
    await open();
    computer.offline = true;
    await deleteWorkspaceApp(app.deps as never, app.asking);
    await workOffDeletion({ ...app.f, appSandbox: app.deps.appSandbox as never, blobs: app.deps.blobs });
    expect(await app.f.db.$count(schema.workspaceApps)).toBe(0);
    computer.offline = false;
    await app.tick();
    expect(computer.lets).toEqual([{ op: "visit.forget", app: app.app.id }]);
    expect(await removals()).toEqual([]);
  });

  test("and once its workspace starts over, on a computer that stays in it", async () => {
    await open();
    const { f, asking } = app;
    await app.visit({ do: [["open", { profile: "ana" }]] });
    computer.offline = true;
    await app.call("forgets", "ana");
    await requestReset(f.db, asking.userId, asking.orgId);
    const { blobs, appSandbox } = app.deps;
    expect(await resetWorkspace({ ...f, artifacts: f.artifactDeps, blobs, appSandbox } as never, asking.orgId)).toBe(
      true,
    );
    expect(await f.db.$count(schema.workspaceApps)).toBe(0);
    computer.offline = false;
    await app.tick();
    // All of it at once: the one it owed before is among them.
    expect(computer.lets).toEqual([{ op: "visit.forget", app: app.app.id }]);
    expect(await removals()).toEqual([]);
  });

  test("and once its browser is taken back, or opens on another computer", async () => {
    await open();
    const { f, asking } = app;
    computer.offline = true;
    await changeAppAccess(app.deps, asking, { changes: [], browsersOut: ["shop"] });
    expect(await removals()).toMatchObject([{ machineId: app.machine.id, profile: null }]);
    computer.offline = false;
    // Bound there again before it heard: what is opened then isn't what goes.
    await changeAppAccess(app.deps, asking, { changes: [], browsersAgain: ["shop"] });
    const { request } = await appAccess(f.db, asking);
    await decideReachRequest(app.deps, { ...asking, request: request?.id as string }, [
      { id: request?.pieces[0]?.id as string, computer: app.machine.id },
    ]);
    await app.visit({ do: [["open", { profile: "ana" }]] });
    expect(computer.lets).toHaveLength(1);
    await app.tick();
    expect(computer.lets).toHaveLength(1);
  });
});

describe("a password the platform types", () => {
  const VALUE = "Tr0ub4dor and three";
  const connect = (over: object = {}) =>
    connectAppAccount(app.deps, app.asking, "portal", {
      ...{ over: null, unchecked: true, fields: { user: { value: "ana.prado" }, password: { value: VALUE } } },
      ...over,
    });
  const signIn = [
    ["open", { profile: "ana", account: "portal" }],
    ["goto", HOME],
    ["fillSecret", "#pass", "password"],
  ];

  test("goes sealed to that Visit's computer, for the account's hosts, and nowhere else", async () => {
    await open({ files: visiting({ portal: "app" }) });
    await connect();
    expect(await app.visit({ do: signIn })).toEqual([[null, null, null]]);
    expect(computer.typed).toEqual([{ value: VALUE, hosts: [SHOP, "api.example.com"], target: "#pass" }]);
    const logs = await app.f.db.select().from(schema.workspaceAppExecutionLogs);
    expect(logs.flatMap(({ visits }) => visits ?? []).at(-1)).toMatchObject({ verb: "fillSecret", target: "#pass" });
    const kept = await Promise.all([
      app.rows(),
      app.audited(),
      app.f.db.select().from(schema.workspaceAppExecutionSteps),
    ]);
    expect(JSON.stringify([logs, kept, computer.commands])).not.toContain("Tr0ub");
  });

  test("of a person's own account, only on the hosts they agreed to, and never once they took it back", async () => {
    await open({ files: visiting({ portal: "person" }) });
    const person = app.f.owner.id;
    const does = [["open", { account: "portal", person }], signIn[2] as unknown[]];
    const notLent = { code: "not_lent", what: "portal", reason: "account", retryable: false };
    expect(await app.visit({ do: does })).toEqual([[null, notLent]]);
    await connect({ lends: { away: true, hosts: [SHOP] } });
    expect(await app.visit({ do: does })).toEqual([[null, null]]);
    expect(computer.typed).toEqual([{ value: VALUE, hosts: [SHOP], target: "#pass" }]);
    await takeBackOwnAccount(app.deps, app.asking, "portal");
    expect(await app.visit({ do: does })).toEqual([[null, notLent]]);
  });

  test("a Visit that was kept goes on with its account", async () => {
    await open({ files: visiting({ portal: "app" }) });
    await connect();
    await app.visit({ do: [...signIn.slice(0, 2), ["keep"]] }, { do: [["resume"], ["fillSecret", "#user", "user"]] });
    expect(computer.typed.map(({ value }) => value)).toEqual(["ana.prado"]);
  });

  test("without an account, a field of it or a value long enough, its code is told what is missing", async () => {
    await open({ files: visiting({ portal: "app" }) });
    const wrong = (what: string) => ({ error: expect.stringContaining(what) });
    const [said] = await app.visit({
      do: [["open", { account: "bank" }], ["open"], ["fillSecret", "#pass", "password"]],
    });
    expect(said).toEqual([{ code: "not_bound", what: "bank", retryable: false }, null, wrong("open({ account })")]);
    const [none] = await app.visit({ do: [...signIn, ["fillSecret", "#pass", "pin"], ["fillSecret", 7, "password"]] });
    expect(none).toEqual([
      ...[null, null, { code: "not_bound", what: "portal", retryable: false }],
      ...[wrong("no field pin"), wrong("a target is")],
    ]);
    await connect({ fields: { user: { value: "ana" }, password: { value: VALUE } } });
    const [short] = await app.visit({ do: [...signIn.slice(0, 2), ["fillSecret", "#user", "user"]] });
    expect(short).toEqual([null, null, wrong("shorter than 4 characters")]);
    expect(computer.typed).toEqual([]);
  });

  test("a refusal of the page is the code's to read, with no word of the value", async () => {
    await open({ files: visiting({ portal: "app" }) });
    await connect();
    computer.does = ({ verb }) =>
      verb === "fillSecret"
        ? { refused: { code: "host_not_approved", what: "other.example.com", reason: "account" } }
        : verb === "text"
          ? { refused: { code: "field_masked", what: "#pass" } }
          : { value: null };
    const [said] = await app.visit({ do: [...signIn, ["text", "#pass"]] });
    expect(said?.slice(2)).toEqual([
      { code: "host_not_approved", what: "other.example.com", reason: "account", retryable: false },
      { code: "field_masked", what: "#pass", retryable: false },
    ]);
  });
});
