import { describe, expect, test } from "bun:test";
import type { WorkspaceAppComputer } from "@agenteschat/client";
import { fakeMachinesOf } from "../../../web/test/fake-api";
import { fakeAppComputer, fakeBrowserPiece, fakeGivenBrowser } from "../../../web/test/fakes/workspace-app-browsers";
import { fakeExecution, fakeStep, fakeTry } from "../../../web/test/fakes/workspace-app-executions";
import {
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppTools,
  fakeReachRequest,
  fakeWorkspaceApp,
} from "../../../web/test/fakes/workspace-apps";
import { asked, controls, type FakeState, press, pressAction, pressable, seedState, show, words } from "../render";

const { AppRequestScreen } = await import("../../src/features/workspace-apps/AppRequest");
const { AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { MachineBrowserScreen } = await import("../../src/features/settings/MachineScreen");
const { AppStepScreen } = await import("../../src/features/workspace-apps/AppExecution");

/* An app drives a browser on a connected computer (ADR 0411), on the phone. */

const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));
const named = (start: string) => controls().find((name) => name.startsWith(start)) ?? "";
const on = (row: string, action: string) => pressAction(named(row), action);

describe("a browser it asks to drive", () => {
  const PICK = "Pick a computer: Filing the monthly report";
  const ROW = "It can open portal.example.com";
  const open = async (computers: WorkspaceAppComputer[], piece = fakeBrowserPiece("portal")) => {
    const request = fakeReachRequest({ pieces: [piece] });
    const state = seedState({
      appAccesses: [fakeAppAccess({ request })],
      appTools: [fakeAppTools()],
      appComputers: { computers },
    });
    await show(<AppRequestScreen id="ask-1" />, { state });
    return state;
  };

  test("nothing is approved until a computer is picked, and one that opens none says why", async () => {
    const mac = fakeAppComputer("Office Mac");
    const state = await open([fakeAppComputer("Studio", { why: "switched_off" }), mac]);
    expect(controls()).toContain("Approve (off)");
    await on(ROW, PICK);
    expect(words()).toContain("The computer's owner lets no app open a browser there");
    expect(named("Studio")).toMatch(/\(off\)$/);
    await press(/^Office Mac/);
    await press("Approve");
    expect(sent(state, "decideRequest")).toEqual([["ask-1", [{ id: "browser:portal", computer: mac.id }]]]);
  });

  test("one that shows a certificate says so, and goes to no computer where apps share a user", async () => {
    const computers = [fakeAppComputer("Studio", { whyNoCertificate: "no_certificates" }), fakeAppComputer("Server")];
    await open(computers, fakeBrowserPiece("portal", { certificates: ["portal"] }));
    expect(words()).toContain("It shows the certificate of portal, only at the account's addresses.");
    await on(ROW, PICK);
    expect(words()).toContain("where each app works as its own user (system mode)");
    expect(named("Studio")).toMatch(/\(off\)$/);
    expect(named("Server")).not.toMatch(/\(off\)$/);
  });

  test("where no computer is connected, that is what it says", async () => {
    await open([]);
    expect(words()).toContain("No computer");
    expect(controls()).toContain("Approve (off)");
  });
});

test("a browser it was given is taken back once a person says so, and asked for again", async () => {
  const access: Partial<FakeAppAccess> = { browsers: [fakeGivenBrowser("portal")] };
  const state = seedState({ appAccesses: [fakeAppAccess(access)], appTools: [fakeAppTools()] });
  await show(<AppManageTabScreen app="orders" tab="reach" />, { state });
  expect(named("Office Mac")).toContain("portal.example.com");
  await on("Office Mac", "Take back Office Mac");
  expect(sent(state, "changeAccess")).toEqual([]);
  await press("Take back");
  await on("Browser: ", "Ask for approval: Browser: Filing the monthly report");
  expect(sent(state, "changeAccess")).toEqual([
    ["app-orders", { browsersOut: ["portal"] }],
    ["app-orders", { browsersAgain: ["portal"] }],
  ]);
});

test("the browser profiles that an app keeps on a computer are deleted once a person says so", async () => {
  const app = { id: "app-orders", handle: "orders", name: "Orders" };
  const profiles = [{ id: "p1", usedAt: new Date().toISOString(), bytes: 1_500_000 }];
  const state = seedState({
    openedApps: [fakeWorkspaceApp()],
    appComputers: { profiles: { m1: [{ app, profiles }] } },
  });
  await show(<MachineBrowserScreen machineId="m1" />, {
    state,
    server: (api) => void fakeMachinesOf.get(api)?.pair({ id: "m1", name: "Studio" }),
  });
  expect(words()).toContain("1 profile");
  await on("Orders", "Delete all: Orders");
  expect(sent(state, "deleteBrowserProfiles")).toEqual([]);
  await press("Delete all");
  expect(asked(state, "workspaceApps.deleteBrowserProfiles")).toEqual([["m1", { app: "app-orders" }]]);
  expect(words()).not.toContain("Orders");
});

test("a Step lists the end of what it did in a browser, and the rest on a press", async () => {
  const at = "2026-12-23T12:00:00.500Z";
  const visits = [
    ...Array.from({ length: 40 }, (_, i) => ({ at, ms: 5, verb: "text", target: `#row-${i}`, error: null })),
    { at, ms: 10_000, verb: "click", target: "#send", error: "element_not_found" },
  ];
  const steps = [fakeStep("file", { calls: [fakeTry({ visits })] })];
  const state = seedState({
    appAccesses: [fakeAppAccess()],
    appTools: [fakeAppTools()],
    appActivity: { executions: [fakeExecution("1", { steps })] },
  });
  await show(<AppStepScreen app="orders" execution="1" id="step-file" />, { state });
  expect(words()).toContain("click #send");
  expect(words()).toContain("Something that wasn't on a page");
  expect(words()).not.toContain("text #row-0");
  await press("See all 41");
  expect(words()).toContain("text #row-0");
  expect(pressable("See all 41")).toBeNull();
});
