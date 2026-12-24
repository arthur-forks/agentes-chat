import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup } from "@testing-library/react";
import { createFakeApi, type FakeState, meWithRole, ORG_ID, seedState } from "./fake-api";
import { fakeAppsUsage, fakeAppTools } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const BILLING = "https://billing.example.com";
async function open(usage: Parameters<typeof fakeAppsUsage>[0], over: Partial<FakeState> = {}) {
  const state = seedState({ appTools: [fakeAppTools()], appsUsage: fakeAppsUsage(usage), ...over });
  await renderApp(`/org/${ORG_ID}/settings/connectors`, { api: createFakeApi(state) });
  await settle(8);
  return state;
}
const withBilling = () => ({ authConfig: { ...seedState().authConfig, billingUrl: BILLING } });
const meters = () => screen().queryAllByRole("meter").length;
const options = () => screen().queryByRole("button", { name: "Ver opções" });

describe("what a workspace's apps use, in Settings (ADR 0413 §6)", () => {
  test("with no limit set the numbers stand by themselves, with no bar and no way to a plan", async () => {
    await open({ apps: { count: 3 }, computing: { today: 5400 }, most: ["Orders"] }, withBilling());
    expect(screen().getByText("3 · Sem limite")).toBeTruthy();
    expect(screen().getByText("1,5 h · Sem limite")).toBeTruthy();
    expect(screen().getByText("A maior parte: Orders.")).toBeTruthy();
    expect(meters()).toBe(0);
    expect(options()).toBeNull();
  });

  test("near the day's limit whoever manages billing gets the way to more, only where there is a billing service", async () => {
    const near = { apps: { count: 3, limit: 10 }, computing: { today: 2880, limit: 3600 }, most: ["Orders"] };
    await open(near, withBilling());
    expect(screen().getByText("48 min de 1 h")).toBeTruthy();
    expect(meters()).toBe(2);
    expect(options()).toBeTruthy();
    cleanup();
    await open(near);
    expect(meters()).toBe(2);
    expect(options()).toBeNull();
  });

  test("once it is used up, it says that they are paused and until when", async () => {
    await open({ computing: { today: 3601, limit: 3600, pausedUntil: "2026-12-25T00:00:00.000Z" } });
    expect(
      screen().getByText(/chegaram ao limite de processamento de hoje e ficam pausados até amanhã\./),
    ).toBeTruthy();
  });

  test("who doesn't manage the workspace's apps isn't shown them, and nothing is asked", async () => {
    const state = seedState({ appTools: [fakeAppTools()] });
    meWithRole(state, ["create_agents", "manage_connectors"]);
    await renderApp(`/org/${ORG_ID}/settings/connectors`, { api: createFakeApi(state) });
    await settle(8);
    expect(state.calls.some(({ method }) => method === "workspaceApps.usageOfAll")).toBe(false);
    expect(screen().getByRole("heading", { name: "Feitos neste workspace" })).toBeTruthy();
  });
});
