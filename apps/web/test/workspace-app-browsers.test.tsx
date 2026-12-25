import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { Machine, WorkspaceAppReachRequest } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, type FakeState, fakeMachinesOf, ORG_ID, seedState } from "./fake-api";
import { notification } from "./fakes/notifications";
import { fakeAppComputer, fakeBrowserPiece, fakeGivenBrowser } from "./fakes/workspace-app-browsers";
import { fakeExecution, fakeFailure, fakeStep, fakeTry } from "./fakes/workspace-app-executions";
import {
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppTools,
  fakeReachRequest,
  fakeWorkspaceApp,
} from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(cleanup);

/* An app drives a browser on a connected computer (ADR 0411): whose it is, who lets it, and where people see it. */

async function open(path: string, more: Partial<FakeState>) {
  const state = seedState({ appTools: [fakeAppTools()], ...more });
  await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(1));
  return { calls };
}
const press = async (name: string | RegExp, role = "button", at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole(role, { name })));
  await settle(6);
};
const region = (name: string) => within(screen().getByRole("region", { name }));

describe("what whoever manages apps approves", () => {
  const MAC = fakeAppComputer("Office Mac");
  const PICK = "Escolher computador: Filing the monthly report";
  const inbox = (asks: Partial<WorkspaceAppReachRequest>, computers = [MAC]) => {
    const ask = notification({
      id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001",
      kind: "workspace_app_request",
      waiting: true,
      source: { requestId: "ask-1", label: "Orders" },
    });
    return open(`/notifications?item=${ask.id}`, {
      appAccesses: [fakeAppAccess({ request: fakeReachRequest(asks) })],
      notifications: [ask],
      appComputers: { computers },
    });
  };
  const options = async (name: string) => {
    const list = screen().getByRole("combobox", { name });
    await act(async () => fireEvent.click(list));
    await settle(3);
    if (screen().queryAllByRole("option").length === 0) {
      await act(async () => fireEvent.keyDown(list, { key: "Enter" }));
      await settle(3);
    }
    return screen().getAllByRole("option");
  };
  const choose = async (from: string, name: RegExp) => {
    const one = (await options(from)).find((option) => name.test(option.textContent ?? ""));
    await act(async () => fireEvent.click(one as HTMLElement));
    await settle(3);
  };

  test("nothing is given until a computer is picked, and one for all of the app's browsers", async () => {
    const { calls } = await inbox({
      pieces: [fakeBrowserPiece("portal"), fakeBrowserPiece("bank", { label: "Statements", sites: ["*.example.net"] })],
    });
    expect(screen().getByText(/portal\.example\.com/)).toBeTruthy();
    const boxes = () =>
      screen()
        .getAllByRole("checkbox")
        .map((box) => (box as HTMLButtonElement).disabled);
    expect(boxes()).toEqual([true, true]);
    await choose(PICK, /Office Mac/);
    expect(boxes()).toEqual([false, false]);
    // Only the one it was picked for is ticked.
    expect(screen().getByRole("button", { name: "Aprovar 1" })).toBeTruthy();
    await press(/example\.net/, "checkbox");
    await press("Aprovar 2");
    expect(calls("decideRequest")).toEqual([
      [
        "ask-1",
        [
          { id: "browser:portal", computer: MAC.id },
          { id: "browser:bank", computer: MAC.id },
        ],
      ],
    ]);
  });

  test("a computer that opens none for apps is listed, can't be picked and says why", async () => {
    await inbox({ pieces: [fakeBrowserPiece("portal")] }, [
      fakeAppComputer("Laptop", { online: false }),
      fakeAppComputer("Studio", { why: "switched_off" }),
      fakeAppComputer("Server", { why: "old_runner" }),
    ]);
    const said = (await options(PICK)).map((one) => [one.textContent, one.getAttribute("aria-disabled") === "true"]);
    expect(said).toEqual([
      [expect.stringContaining("Offline"), false],
      [expect.stringMatching(/Studio.+/), true],
      [expect.stringMatching(/Server.+/), true],
    ]);
  });

  test("where no computer is connected, that is what it says", async () => {
    await inbox({ pieces: [fakeBrowserPiece("portal")] }, []);
    const list = screen().getByRole("combobox", { name: PICK }) as HTMLButtonElement;
    expect([list.disabled, list.textContent]).toEqual([true, "Nenhum computador"]);
  });
});

describe("the browsers an app drives, on its Reach tab", () => {
  const manage = (access: Partial<FakeAppAccess>) =>
    open("/app-manage/orders", { appAccesses: [fakeAppAccess(access)] });

  test("one is taken back after a warning, and asked for again", async () => {
    const { calls } = await manage({ browsers: [fakeGivenBrowser("portal")] });
    expect(region("Navegador").getByText(/portal\.example\.com/)).toBeTruthy();
    await press(/Office Mac/, "button", region("Navegador"));
    await press("Retirar", "button", within(screen().getByRole("dialog")));
    expect(calls("changeAccess")).toEqual([["app-orders", { browsersOut: ["portal"] }]]);
    await press(/^Pedir/, "button", region("Navegador"));
    expect(calls("changeAccess").at(-1)).toEqual(["app-orders", { browsersAgain: ["portal"] }]);
  });

  test("one whose computer lets no app any more says so", async () => {
    const computer = fakeAppComputer("Office Mac", { why: "switched_off" });
    await manage({ browsers: [fakeGivenBrowser("portal", { computer })] });
    expect(region("Navegador").getByText(/não deixa nenhum app/)).toBeTruthy();
  });

  test("an app that drives none has no such section", async () => {
    await manage({});
    expect(screen().queryByRole("region", { name: "Navegador" })).toBeNull();
  });
});

describe("Workspace apps on a computer's page", () => {
  const page = async (
    tools: Partial<NonNullable<Machine["access"]>["tools"]>,
    more: Partial<Machine> = {},
    on = true,
  ) => {
    const state = seedState(on ? { openedApps: [fakeWorkspaceApp()] } : {});
    const api = createFakeApi(state);
    const machines = fakeMachinesOf.get(api) as NonNullable<ReturnType<typeof fakeMachinesOf.get>>;
    const machine = machines.pair({
      name: "MacBook do Walter",
      os: "darwin",
      arch: "arm64",
      agents: [{ id: ADA_ID, name: "Ada", handle: "ada" }],
      access: { folders: [], tools: { claude: true, codex: false, commands: true, ...tools } },
      ...more,
    });
    state.appComputers = {
      apps: {
        [machine.id]: [
          { app: { id: "app-orders", handle: "orders", name: "Orders" }, openedAt: null },
          { app: { id: "app-filings", handle: "filings", name: "Filings" }, openedAt: new Date().toISOString() },
        ],
      },
    };
    await renderApp(`/org/${ORG_ID}/settings/computers/${machine.id}`, { api });
    await settle(8);
    return state;
  };
  const card = () => screen().queryByRole("region", { name: "Apps do workspace" });

  test("off until its owner turns it on, on the computer itself", async () => {
    const state = await page({ apps: false });
    expect(within(card() as HTMLElement).getByText("Desligado")).toBeTruthy();
    expect(within(card() as HTMLElement).queryByRole("button", { name: /^Desligar/ })).toBeNull();
    expect(state.calls.some(({ method }) => method === "machines.allowTool")).toBe(false);
  });

  test("on, it lists the apps and is turned off after a warning", async () => {
    const state = await page({ apps: true });
    const on = within(card() as HTMLElement);
    expect(on.getByText("Ligado")).toBeTruthy();
    expect(on.getByText("Orders")).toBeTruthy();
    expect(on.getByText("Filings")).toBeTruthy();
    await press(/^Desligar/, "button", on);
    await press("Remover", "button", within(screen().getByRole("dialog")));
    expect(state.calls.filter(({ method }) => method === "machines.reduceAccess").map(({ args }) => args[2])).toEqual([
      { disableTool: "apps" },
    ]);
  });

  test("a computer whose agentes.chat is of before it could says to update it", async () => {
    await page({});
    expect(within(card() as HTMLElement).getByText(/MacBook do Walter/)).toBeTruthy();
    expect(within(card() as HTMLElement).queryByRole("button", { name: /^Desligar/ })).toBeNull();
  });

  test("not where the server runs no apps, nor on a computer that can't serve them yet", async () => {
    await page({ apps: false }, {}, false);
    expect(card()).toBeNull();
    cleanup();
    await page({ apps: false }, { mode: "system" });
    expect(card()).toBeNull();
  });
});

describe("what a Step did in a browser", () => {
  const at = "2026-12-23T12:00:00.500Z";
  const step = async (visits: NonNullable<Parameters<typeof fakeTry>[0]>["visits"]) => {
    const calls = [fakeTry({ visits, failure: fakeFailure("No such button", { cause: "refused" }) })];
    await open("/app-manage/orders/executions/1?step=step-file", {
      appAccesses: [fakeAppAccess()],
      appActivity: { executions: [fakeExecution("1", { steps: [fakeStep("file", { state: "failed", calls })] })] },
    });
    return within(screen().getByRole("group", { name: /Navegador/ }));
  };

  test("its commands are listed with what stopped one", async () => {
    const did = await step([
      { at, ms: 420, verb: "goto", target: null, error: null },
      { at, ms: 10_000, verb: "click", target: "#send", error: "element_not_found" },
    ]);
    expect(did.getByText("goto")).toBeTruthy();
    expect(did.getByText("click #send")).toBeTruthy();
    expect(did.queryByRole("button")).toBeNull();
  });

  test("a long run shows its end, and the rest on a press", async () => {
    const did = await step(
      Array.from({ length: 40 }, (_, i) => ({ at, ms: 5, verb: "text", target: `#row-${i}`, error: null })),
    );
    expect([did.queryByText("text #row-0"), did.queryByText("text #row-39") !== null]).toEqual([null, true]);
    await press(/40/, "button", did);
    expect(did.getByText("text #row-0")).toBeTruthy();
  });
});
