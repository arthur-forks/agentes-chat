/** When a Workspace app's schedules fire, and what becomes of a firing (ADR 0406 §2). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AppSandboxStatus } from "@agenteschat/adapters";
import { and, eq, isNull, schema } from "@agenteschat/db";
import {
  appActivity,
  appExecution,
  appFirings,
  appSchedulePage,
  appVersionPage,
  changeAppState,
  pauseForComputing,
  setOrgStanding,
} from "../src/index";
import { slotAfter, slotsIn } from "../src/workspace-apps/schedules/timing";
import { DAY, executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { declares, given, MINUTE, type SchedulesApp, SECOND, schedulesApp } from "./schedules-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let s: SchedulesApp;
afterEach(() => s?.close());

const HOUR = 60 * MINUTE;
const { notifications } = schema;
const inbox = (kind: "workspace_app_halted" | "workspace_app_paused") =>
  s.f.db
    .select()
    .from(notifications)
    .where(and(eq(notifications.kind, kind), isNull(notifications.doneAt)));
const asked = (schedule = "every") => ({ ...s.asking, schedule });
const page = (schedule?: string) => appSchedulePage(s.f.db, asked(schedule), s.now());
const lines = async (schedule?: string) => (await appFirings(s.f.db, asked(schedule))).firings;
const slots = async () => (await given(s)).map(({ slot, missed }) => [slot.slice(5, 16), missed]);

describe("when its slots are", () => {
  const at = (timing: Parameters<typeof slotAfter>[0], from: string, times: number) => {
    const found: string[] = [];
    let after = new Date(from);
    for (let i = 0; i < times; i++) {
      after = slotAfter(timing, after);
      found.push(after.toISOString().slice(0, 16));
    }
    return found;
  };
  test("an interval counts from a fixed point, whenever it is asked for", () => {
    const every = { every: 15 * MINUTE };
    expect(at(every, "2026-06-01T12:07:31Z", 3)).toEqual(["2026-06-01T12:15", "2026-06-01T12:30", "2026-06-01T12:45"]);
    expect(slotsIn(every, new Date("2026-06-01T12:15:00Z"), new Date("2026-06-01T13:14:59Z"))).toEqual({
      count: 4,
      last: new Date("2026-06-01T13:00:00Z"),
    });
    expect(slotsIn(every, new Date("2026-06-01T12:15:00Z"), new Date("2026-06-01T12:14:59Z")).count).toBe(0);
  });
  test("an hour that doesn't exist comes as soon as the clocks went on, and one that comes twice fires once", () => {
    const berlin = { cron: "30 2 * * *", timezone: "Europe/Berlin" };
    expect(at(berlin, "2026-03-28T12:00:00Z", 2)).toEqual(["2026-03-29T01:00", "2026-03-30T00:30"]);
    expect(at(berlin, "2026-10-24T12:00:00Z", 2)).toEqual(["2026-10-25T00:30", "2026-10-26T01:30"]);
  });
});

test("the Building guide's own example reminds of what is owed at nine, once and only on a weekday", async () => {
  const guide = await Bun.file(new URL("../../app/skills/schedules.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, file = "", text = ""] = /```sql\n-- migrations\/(\S+)\n([\s\S]*?)```/.exec(guide) ?? [];
  // A Friday, at noon in São Paulo. Its tables go beside those of every app of these tests.
  s = await schedulesApp(sandbox, index, {
    at: "2026-06-05T15:00:00Z",
    files: { [`migrations/${file.replace("0001", "0002")}`]: text },
  });
  await s.call("add", { who: "Ana", due: "2026-06-01T00:00:00Z" });
  await s.call("add", { who: "Bruno", due: "2026-07-01T00:00:00Z" });
  const owed = () => s.call("open");
  await s.until("2026-06-08T11:59:00Z");
  await s.settle();
  expect(await owed()).toEqual([
    { who: "Ana", reminders: 0 },
    { who: "Bruno", reminders: 0 },
  ]);
  await s.run(3 * MINUTE);
  expect(await owed()).toEqual([
    { who: "Ana", reminders: 1 },
    { who: "Bruno", reminders: 0 },
  ]);
  const [morning] = await lines("morning");
  expect(morning).toMatchObject({ slot: new Date("2026-06-08T12:00:00Z"), missed: 0, executions: { count: 1 } });
});

const EVERY = declares(
  `{ every: schedule({ every: "10 minutes" }, work) }`,
  `{
  asks: durable({ input: any }, (step) => step.do("asks", { retries: { limit: 0 } }, async (ctx) => {
    if (!(await isNoted(ctx, "open"))) throw new AppError("closed", "It is closed");
  })),
  sleeps: durable({ input: any }, (step) => step.sleep("long", "60 days")),
}`,
);

describe("an interval", () => {
  beforeEach(async () => {
    s = await schedulesApp(sandbox, EVERY);
  });

  test("fires once for each slot, with the slot's own time whatever its offset", async () => {
    await s.f.db
      .update(schema.workspaceAppSchedules)
      .set({ offsetMs: 40 * SECOND, dueAt: new Date("2026-06-01T12:10:40Z") });
    await s.until("2026-06-01T12:10:39Z");
    await s.settle();
    expect(await given(s)).toEqual([]);
    await s.run(21 * MINUTE);
    expect(await given(s)).toEqual([
      { via: "schedule", slot: "2026-06-01T12:10:00.000Z", missed: 0 },
      { via: "schedule", slot: "2026-06-01T12:20:00.000Z", missed: 0 },
      { via: "schedule", slot: "2026-06-01T12:30:00.000Z", missed: 0 },
    ]);
    expect(await lines()).toMatchObject([{ outcome: "done" }, { outcome: "done" }, { outcome: "done" }]);
    expect(await page()).toMatchObject({
      timing: { every: 10 * MINUTE },
      nextAt: new Date("2026-06-01T12:40:00Z"),
      missed: 0,
      last: { slot: new Date("2026-06-01T12:30:00Z"), outcome: "done" },
    });
  });

  test("a slow firing passes over the slots that come meanwhile, and counts them", async () => {
    await s.until("2026-06-01T12:10:00Z");
    await s.its.tick();
    // Taken, and no worker is free for it.
    for (const at of ["12:20", "12:30"]) {
      await s.until(`2026-06-01T${at}:01Z`);
      await s.its.tick();
    }
    await s.settle();
    expect(await slots()).toEqual([["06-01T12:10", 0]]);
    await s.run(10 * MINUTE);
    expect(await slots()).toEqual([
      ["06-01T12:10", 0],
      ["06-01T12:40", 0],
    ]);
    expect(await lines()).toMatchObject([{ skipped: 0 }, { skipped: 2, outcome: "done" }]);
  });

  for (const [stopped, stop, goOn] of [
    [
      "a stopped app",
      () => changeAppState(s.deps as never, s.asking, "pause"),
      () => changeAppState(s.deps as never, s.asking, "resume"),
    ],
    [
      "an app whose workspace used up the day's computing",
      () => pauseForComputing(s.deps, s.f.org.id, () => new Date(Date.now() + 60 * MINUTE)),
      () => pauseForComputing(s.deps, s.f.org.id, () => null),
    ],
  ] as const)
    test(`${stopped} fires once as it is back, for the last slot and told how many it missed`, async () => {
      await stop();
      await s.run(65 * MINUTE, 5 * MINUTE);
      expect(await given(s)).toEqual([]);
      expect(await page()).toMatchObject({ missed: 6, nextAt: null });
      expect((await appActivity({ db: s.f.db }, s.asking)).schedules).toMatchObject([{ nextAt: null }]);
      await goOn();
      await s.settle();
      expect(await slots()).toEqual([["06-01T13:00", 5]]);
      await s.run(10 * MINUTE);
      expect(await slots()).toEqual([
        ["06-01T13:00", 5],
        ["06-01T13:10", 0],
      ]);
    });

  test("so it does after a workspace's hold, which tells nobody that it ends", async () => {
    const stands = (state: "hold" | "active") =>
      setOrgStanding({ db: s.f.db, pubsub: s.f.pubsub }, s.f.org.id, { state, reason: null, notice: "silent" });
    await stands("hold");
    await s.run(25 * MINUTE, 5 * MINUTE);
    await stands("active");
    await s.its.sweep();
    await s.settle();
    expect(await slots()).toEqual([["06-01T12:20", 1]]);
  });

  test("so it does after the server or the App sandbox was away, over a firing it left", async () => {
    await s.until("2026-06-01T12:10:00Z");
    await s.its.tick();
    // The server ends with the slot taken: its job is another's.
    await s.until("2026-06-01T12:45:00Z");
    await s.settle();
    expect(await slots()).toEqual([
      ["06-01T12:10", 0],
      ["06-01T12:40", 2],
    ]);
    const status = { state: "unreachable" } as unknown as AppSandboxStatus;
    const real = s.deps.appSandbox.status;
    s.deps.appSandbox.status = async () => status;
    await s.run(30 * MINUTE, 5 * MINUTE);
    s.deps.appSandbox.status = real;
    await s.settle();
    expect((await slots()).slice(2)).toEqual([["06-01T13:10", 2]]);
  });

  test("one that is switched off passes over its slots", async () => {
    await s.its.change(asked(), "switch_off");
    await s.run(35 * MINUTE, 5 * MINUTE);
    expect(await page()).toMatchObject({ offAt: expect.any(Date), nextAt: null, missed: 0 });
    await s.its.change(asked(), "switch_on");
    await s.settle();
    expect(await given(s)).toEqual([]);
    await s.run(5 * MINUTE);
    expect(await slots()).toEqual([["06-01T12:40", 0]]);
    const said = (await s.f.db.select().from(schema.auditLog)).map(({ action }) => action);
    expect(said).toContain("workspace_app.schedule_switched_off");
    expect(said).toContain("workspace_app.schedule_switched_on");
  });

  test("one that keeps failing is tried five times each, told of, and paused alone after five", async () => {
    await s.call("note", { what: "fail" });
    await s.until("2026-06-01T12:10:00Z");
    await s.settle();
    expect(await lines()).toMatchObject([
      { outcome: "retrying", attempts: 1, dueAt: new Date("2026-06-01T12:10:10Z"), failure: { cause: "refused" } },
    ]);
    // 10 s, 1, 5 and 15 minutes: two slots come meanwhile.
    await s.run(22 * MINUTE);
    expect((await s.firings())[0]).toMatchObject({ state: "failed", attempts: 5, skipped: 2, failed: true });
    expect(await inbox("workspace_app_halted")).toMatchObject([
      { userId: s.f.owner.id, waiting: false, latest: { schedule: "every", halted: 1 } },
    ]);
    await s.run(3 * HOUR, 2 * MINUTE);
    expect((await s.firings()).map(({ state }) => state)).toEqual(Array(5).fill("failed"));
    const { pausedAt } = await page();
    expect(pausedAt).not.toBeNull();
    expect(await inbox("workspace_app_halted")).toEqual([]);
    expect(await inbox("workspace_app_paused")).toMatchObject([
      { userId: s.f.owner.id, waiting: true, latest: { schedule: "every", reason: "schedule" } },
    ]);
    const activity = await appActivity({ db: s.f.db }, s.asking);
    expect(activity.needs).toMatchObject({ count: 1, rows: [{ kind: "schedule", schedule: "every" }] });
    expect(activity.schedules).toMatchObject([{ schedule: "every", pausedAt, last: { outcome: "failed" } }]);
    // The app goes on: its page answers.
    await s.call("note", { what: "still here" });

    await s.its.change(asked(), "resume");
    expect(await page()).toMatchObject({ pausedAt: null });
    await s.settle();
    expect(await inbox("workspace_app_paused")).toEqual([]);
  }, 60_000);

  test("a firing that only started executions is judged by how those end", async () => {
    await s.call("note", { what: "start" });
    for (let i = 0; i < 5; i++) {
      await s.run(10 * MINUTE, 5 * MINUTE);
      await s.its.sweep();
    }
    await s.settle();
    expect((await s.firings()).map(({ state, failed }) => [state, failed])).toEqual(Array(5).fill(["done", true]));
    expect((await page()).pausedAt).not.toBeNull();
    const [line] = await lines();
    expect(line).toMatchObject({ outcome: "halted", executions: { count: 1, first: [{ function: "asks" }] } });
    const execution = await appExecution({ db: s.f.db }, s.asking, line?.executions.first[0]?.id as string);
    expect(execution.startedBy).toMatchObject({ via: "schedule", schedule: "every" });
  });

  test("what an Archived app missed is owed to nobody once it is restored", async () => {
    await changeAppState(s.deps as never, s.asking, "archive");
    await s.run(35 * MINUTE, 5 * MINUTE);
    await changeAppState(s.deps as never, s.asking, "restore");
    // It is restored by the server's own clock, which the test's is behind.
    expect((await s.row()).nextAt?.getTime()).toBeGreaterThan(Date.now());
    await s.settle();
    expect(await given(s)).toEqual([]);
  });

  test("work that was cut by an archive and a restore counts against no schedule", async () => {
    await s.call("note", { what: "sleep" });
    await s.run(60 * MINUTE, 5 * MINUTE);
    expect((await lines()).map(({ outcome }) => outcome)).toEqual(Array(6).fill("started"));
    await changeAppState(s.deps as never, s.asking, "archive");
    await changeAppState(s.deps as never, s.asking, "restore");
    await s.its.sweep();
    expect(await s.row()).toMatchObject({ pausedAt: null, failedInARow: 0 });
    // What they started waits for a person, and the record says so.
    expect((await lines()).map(({ outcome }) => outcome)).toEqual(Array(6).fill("halted"));
  });

  test("whoever manages the apps from outside its audience reads the facts, and nobody else anything", async () => {
    await s.call("note", { what: "fail" });
    await s.run(10 * MINUTE);
    const admin = await addMember(s.f.db, s.f.org.id, "admin");
    const theirs = { ...asked(), userId: admin.id };
    expect(await appSchedulePage(s.f.db, theirs, s.now())).toMatchObject({ readsAll: false });
    const { firings } = await appFirings(s.f.db, theirs);
    expect(firings).toMatchObject([{ failure: { cause: "refused", error: null } }]);
    const member = await addMember(s.f.db, s.f.org.id, "member");
    expect(appSchedulePage(s.f.db, { ...asked(), userId: member.id }, s.now())).rejects.toThrow();
    expect(s.its.change({ ...asked(), userId: member.id }, "switch_off")).rejects.toThrow();
  });

  test("the record keeps 30 days", async () => {
    await s.run(10 * MINUTE);
    s.later(29 * DAY);
    await s.its.prune();
    expect(await s.firings()).toHaveLength(1);
    s.later(2 * DAY);
    await s.its.prune();
    expect(await s.firings()).toHaveLength(0);
  });

  test("the record keeps what isn't judged yet, however old", async () => {
    await s.call("note", { what: "sleep" });
    await s.run(10 * MINUTE);
    s.later(40 * DAY);
    await s.its.prune();
    expect(await lines()).toMatchObject([{ outcome: "started" }]);
  });
});

describe("another Version", () => {
  const TWO = `{ every: schedule({ every: "10 minutes" }, work), nightly: schedule({ cron: "0 3 * * *", timezone: "America/Sao_Paulo" }, work) }`;
  beforeEach(async () => {
    s = await schedulesApp(sandbox, declares(TWO));
  });
  const live = async (schedules: string, base: number) => {
    const kept = await s.submit({ "index.ts": declares(schedules), "migrations/0001_notes.sql": NOTES }, base);
    if (!kept.ok) throw new Error(JSON.stringify(kept));
    return kept;
  };
  const NOTES = "create table notes (id bigint generated always as identity primary key, what text not null);";

  test("keeps a schedule's switch by its name, and says what starts and what changed", async () => {
    await s.its.change(asked("nightly"), "switch_off");
    await live(`{ every: schedule({ every: "10 minutes" }, work) }`, 1);
    expect(await page("nightly")).toMatchObject({ timing: null, offAt: expect.any(Date), nextAt: null });
    const three = `{ every: schedule({ every: "1 hour" }, work), nightly: schedule({ cron: "0 4 * * *" }, work), hourly: schedule({ every: "1 hour" }, work) }`;
    await live(three, 2);
    expect(await page("nightly")).toMatchObject({
      timing: { cron: "0 4 * * *", timezone: "UTC" },
      offAt: expect.any(Date),
      nextAt: null,
    });
    expect((await page("every")).nextAt?.getUTCMinutes()).toBe(0);
    expect((await page("hourly")).nextAt).not.toBeNull();
    const { changes, starts } = await appVersionPage(s.deps as never, s.asking, 2);
    expect(changes.filter(({ what }) => what === "schedule")).toEqual([
      {
        what: "schedule",
        change: "changed",
        name: "every",
        timing: { from: { every: HOUR }, to: { every: 10 * MINUTE } },
      },
      { what: "schedule", change: "removed", name: "hourly", timing: { every: HOUR } },
      { what: "schedule", change: "removed", name: "nightly", timing: { cron: "0 4 * * *", timezone: "UTC" } },
    ]);
    expect(starts).toEqual([{ schedule: "every", timing: { every: 10 * MINUTE }, was: { every: HOUR }, off: false }]);
    // Going back to the first, one that a person switched off stays so.
    expect((await appVersionPage(s.deps as never, s.asking, 1)).starts).toMatchObject([
      { schedule: "every", off: false },
      { schedule: "nightly", timing: { timezone: "America/Sao_Paulo" }, off: true },
    ]);
  });

  test("gives up a firing that waits to be tried again for a schedule it doesn't have", async () => {
    await s.call("note", { what: "fail" });
    await s.run(10 * MINUTE);
    await live(`{ nightly: schedule({ cron: "0 3 * * *", timezone: "America/Sao_Paulo" }, work) }`, 1);
    await s.settle();
    expect(await s.firings("every")).toMatchObject([{ state: "left", why: "not_declared" }]);
  });
});
