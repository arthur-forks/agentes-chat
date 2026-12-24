import { describe, expect, test } from "bun:test";
import { type FakeSchedule, fakeFiring, fakeSchedule } from "../../../web/test/fakes/workspace-app-schedules";
import { ARCHIVED, fakeAppAccess, fakeAppTools } from "../../../web/test/fakes/workspace-apps";
import { asked, controls, phone, press, seedState, show, words } from "../render";

const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppScheduleScreen } = await import("../../src/features/workspace-apps/AppSchedule");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");
const { hrefForPush, notificationHref } = await import("../../src/features/links/logic");

/* When an app's code runs by itself (ADR 0406 §2, §10), as on the web. */

const AT = "2026-12-23T12:00:00.000Z";
const stateOf = (...timed: FakeSchedule[]) =>
  seedState({ appTools: [fakeAppTools()], appAccesses: [fakeAppAccess({ timed })] });
async function open(over: Partial<FakeSchedule> = {}) {
  const state = stateOf(fakeSchedule("morning", over));
  await show(<AppScheduleScreen app="orders" schedule="morning" />, { state });
  return () => asked(state, "workspaceApps.changeSchedule").map((args) => args.at(3));
}

test("among what an app reaches, a schedule's row says when it runs and opens its screen", async () => {
  await show(<AppManageTabScreen app="orders" tab="reach" />, { state: stateOf(fakeSchedule("morning")) });
  expect(words()).toContain("Every day, at");
  await press(/^morning/);
  expect(phone.opened).toEqual(["/app-manage/orders/schedules/morning"]);
});

test("on the Activity screen a paused one waits for a person, and is listed with how it stands", async () => {
  const state = stateOf(fakeSchedule("morning", { pausedAt: AT }));
  await show(<AppManageTabScreen app="orders" tab="activity" />, { state });
  expect(words()).toContain("Paused, for it kept failing");
  expect(words()).toContain("Schedules and webhooks");
  await press(/^morning.*kept failing/s);
  expect(phone.opened.at(-1)).toBe("/app-manage/orders/schedules/morning");
});

describe("a schedule's screen", () => {
  test("it is switched off and on again there", async () => {
    const changes = await open();
    expect(words()).toContain("Next time");
    await press("Runs by itself");
    expect(words()).toContain("It skips its times until someone switches it on");
    expect(words()).not.toContain("Next time");
    await press("Runs by itself");
    expect(changes()).toEqual(["switch_off", "switch_on"]);
  });

  test("one paused for its failures goes on from a tap", async () => {
    const changes = await open({ pausedAt: AT, missed: 3 });
    expect(words()).toContain("It has missed 3 times.");
    await press("Resume");
    expect(changes()).toEqual(["resume"]);
    expect(words()).not.toContain("kept failing");
  });

  test("a time it ran opens the execution it started, or says each where there are several", async () => {
    const [seven, eight] = ["7", "8"].map((id) => ({ id: `e${id}`, function: "fulfil", title: `Order ${id}` }));
    if (!seven || !eight) throw new Error("two");
    await open({ firings: [fakeFiring({ outcome: "started", executions: { count: 1, first: [seven] } })] });
    await press(/Order 7/);
    expect(phone.opened.at(-1)).toBe("/app-manage/orders/executions/e7");
    await open({ firings: [fakeFiring({ outcome: "started", executions: { count: 2, first: [seven, eight] } })] });
    expect(words()).toContain("Started 2 executions: Order 7 · Order 8");
  });

  test("nothing is switched of an Archived app", async () => {
    await open({ standing: ARCHIVED, missed: 2 });
    expect(words()).toContain("Orders is archived");
    expect(controls()).not.toContain("Runs by itself");
  });
});

test("its address on the web, a notice and a push about it open its screen", () => {
  const [org, app] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  expect(appLinkFromUrl(`https://chat.example.com/org/${org}/app-manage/orders/schedules/morning`, org)).toEqual({
    href: "/app-manage/orders/schedules/morning",
  });
  const at = `/app-manage/${app}/schedules/morning` as const;
  const kind = "workspace_app_halted" as const;
  expect(notificationHref({ kind, source: { workspaceAppId: app }, latest: { schedule: "morning" } })).toBe(at);
  expect(hrefForPush({ orgId: org, kind, workspaceAppId: app, schedule: "morning" })).toBe(at);
});
