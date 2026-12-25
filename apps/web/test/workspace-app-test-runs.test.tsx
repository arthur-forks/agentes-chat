import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { WorkspaceAppNotReached } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { type FakeAppActivity, fakeExecution, fakeFailure, fakeTestRun } from "./fakes/workspace-app-executions";
import { fakeAppVersions } from "./fakes/workspace-app-versions";
import { fakeAppAccess, fakeAppTools, fakeWorkspaceApp } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/* What the tests of an app's Versions did (ADR 0412 §10): the switch on its Activity tab, the list, and the page of one. */

const ORG = `/org/${ORG_ID}`;
const TAB = `${ORG}/app-manage/orders?tab=activity`;
async function open(path: string, appActivity: FakeAppActivity, more: Partial<FakeState> = {}) {
  const state = seedState({
    appTools: [fakeAppTools()],
    appAccesses: [fakeAppAccess()],
    appVersions: [fakeAppVersions()],
    appActivity,
    ...more,
  });
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(8);
  return { state, at: () => router.history.location.href };
}
const press = async (name: string | RegExp, role = "button") => {
  await act(async () => void fireEvent.click(screen().getByRole(role, { name })));
  await settle(6);
};
const main = () => within(screen().getByRole("main"));
const region = (name: string) => within(screen().getByRole("region", { name }));
const kept = (what: WorkspaceAppNotReached["what"], over: Partial<WorkspaceAppNotReached> = {}) => ({
  ...{ what, at: "2026-12-23T12:00:00.000Z", kind: null, place: null, to: null, people: [], said: null },
  ...over,
});

describe("the Activity tab", () => {
  test("keeps what tests did apart from what the app did, and says which it shows", async () => {
    const { at } = await open(TAB, {
      executions: [fakeExecution("live-one"), fakeExecution("tried-one", { isTest: true, version: 8 })],
      testRuns: [fakeTestRun("run-1", { notReached: [kept("post")] })],
    });
    expect(main().getByRole("link", { name: "Order live-one" })).toBeTruthy();
    expect(main().queryByRole("link", { name: "Order tried-one" })).toBeNull();
    expect(main().queryByText("Chamou orders.add")).toBeNull();
    await press("Testes", "radio");
    expect(at()).toBe(`${TAB}&of=tests`);
    expect(main().getByRole("link", { name: "Order tried-one" })).toBeTruthy();
    expect(main().queryByRole("link", { name: "Order live-one" })).toBeNull();
    const run = main().getByRole("link", { name: "Chamou orders.add" });
    expect(run.closest("li")?.textContent).toContain("1 não entregue");
    expect(run.closest("li")?.textContent).toContain("Versão 8");
  });
});

describe("the runs of one Version's test", () => {
  test("are read by who may only change the app, who has no page to look after it on", async () => {
    await open(
      `${ORG}/app-test-runs/orders?version=8`,
      { testRuns: [fakeTestRun("run-1"), fakeTestRun("run-2", { version: 7, name: "orders.old" })] },
      { appTools: [], openedApps: [fakeWorkspaceApp()] },
    );
    expect(main().getByRole("heading", { name: "Testes da Versão 8" })).toBeTruthy();
    expect(main().getByRole("link", { name: "Chamou orders.add" })).toBeTruthy();
    expect(main().queryByText("Chamou orders.old")).toBeNull();
  });

  test("lead to what went on by itself after them, and back", async () => {
    const listens = fakeTestRun("l-1", { does: "listener", name: "phone", ms: null, notReached: [kept("post")] });
    const { at } = await open(
      `${ORG}/app-test-runs/orders?version=8`,
      {
        ...{ testRuns: [fakeTestRun("run-1")], testListeners: [listens] },
        executions: [
          fakeExecution("e-8", { isTest: true, version: 8 }),
          fakeExecution("e-7", { isTest: true, version: 7 }),
        ],
      },
      { appTools: [], openedApps: [fakeWorkspaceApp()] },
    );
    const listener = region("Listeners").getByRole("listitem");
    expect(listener.textContent).toContain("1 não entregue");
    expect(main().queryByRole("link", { name: "Order e-7" })).toBeNull();
    await press("Order e-8", "link");
    await press("Testes da Versão 8", "link");
    expect(at()).toBe(`${ORG}/app-test-runs/orders?version=8`);
  });
});

describe("one Test run", () => {
  test("says first what nobody got, as it would have looked, and then what really happened", async () => {
    const { at } = await open(`${ORG}/app-test-runs/orders/run-1`, {
      testRuns: [
        fakeTestRun("run-1", {
          notReached: [
            kept("post", { place: "Vendas", said: { text: "Chegou o pedido **o-7**", link: "/orders/o-7" } }),
            kept("notice", { people: ["Ana", "Rui"], said: { title: "Aprove o pedido", waits: true } }),
            kept("hand_off", { place: "Vendas", said: { text: "Resolva o captcha do extrato" } }),
          ],
          calls: [
            { host: "api.example.com", method: "POST", status: 201, error: null, at: "2026-12-23T12:00:00.000Z" },
          ],
          answered: '{"id":"o-7"}',
        }),
      ],
    });
    const [first, second] = ["Não entregue", "O que aconteceu de verdade"].map((name) =>
      screen().getByRole("region", { name }),
    );
    expect(first && second && first.compareDocumentPosition(second)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const kepts = region("Não entregue").getAllByRole("listitem");
    expect(kepts[0]?.textContent).toContain("Mensagem em Vendas");
    // As the channel would have drawn it: the app's name over its words, and those are not its Markdown.
    expect(within(kepts[0] as HTMLElement).getByText("o-7").tagName).toBe("STRONG");
    expect(kepts[1]?.textContent).toContain("Para Ana e Rui");
    expect(kepts[1]?.textContent).toContain("Aprove o pedido");
    expect(kepts[1]?.textContent).toContain("Espera por eles");
    expect(kepts[2]?.textContent).toContain("Navegador que precisa de uma pessoa, pedida em Vendas");
    expect(kepts[2]?.textContent).toContain("Resolva o captcha do extrato");
    expect(region("O que aconteceu de verdade").getByText("api.example.com")).toBeTruthy();
    // Where the post would have led is on the test's own page.
    await press("Abrir em Orders", "link");
    expect(at()).toBe(`${ORG}/app-tests/orders/8/orders/o-7`);
  });

  test("what it did in a browser really happened too, though it called nothing else outside", async () => {
    const at = "2026-12-23T12:00:00.000Z";
    const visits = [
      { at, ms: 420, verb: "goto", target: "shop.example.com", error: null },
      { at, ms: 10_000, verb: "click", target: 'button "Send"', error: "element_not_found" },
    ];
    await open(`${ORG}/app-test-runs/orders/run-1`, { testRuns: [fakeTestRun("run-1", { visits })] });
    const really = region("O que aconteceu de verdade");
    const did = within(really.getByRole("group", { name: "Navegador" }));
    expect(did.getByText("goto shop.example.com")).toBeTruthy();
    expect(did.getByText('click button "Send"')).toBeTruthy();
    expect(really.queryByText("Ele não chamou nenhum serviço externo.")).toBeNull();
  });

  test("one that failed says why, and one that is gone says that", async () => {
    await open(`${ORG}/app-test-runs/orders/run-1`, {
      testRuns: [fakeTestRun("run-1", { failure: fakeFailure("There is no table called lines") })],
    });
    expect(main().getByText("There is no table called lines")).toBeTruthy();
    cleanup();
    await open(`${ORG}/app-test-runs/orders/run-9`, {});
    expect(main().getByText("Este app não tem esse teste.")).toBeTruthy();
  });
});

describe("the way in", () => {
  test("is on the app's page while a Version waits, for whoever may change it alone", async () => {
    const app = fakeWorkspaceApp({ ready: 8 });
    await open(`${ORG}/apps/orders`, {}, { openedApps: [app] });
    expect(main().getByRole("link", { name: "Abrir como teste" }).getAttribute("href")).toBe(
      `${ORG}/app-tests/orders/8`,
    );
  });

  test("is on the page of a Version that can be tried", async () => {
    const versions = fakeAppVersions();
    versions.versions = versions.versions.map((one) => ({ ...one, tries: one.number === 8 }));
    await open(`${ORG}/app-versions/orders/8`, {}, { appVersions: [versions] });
    expect(main().getByRole("link", { name: "Abrir como teste" })).toBeTruthy();
    cleanup();
    await open(`${ORG}/app-versions/orders/7`, {}, { appVersions: [versions] });
    expect(main().queryByRole("link", { name: "Abrir como teste" })).toBeNull();
  });
});

describe("a test's own execution", () => {
  test("says of which test it is and what nobody got of it", async () => {
    await open(`${ORG}/app-manage/orders/executions/e-1`, {
      executions: [
        fakeExecution("e-1", {
          ...{ isTest: true, version: 8, link: "/orders/o-7" },
          notReached: [kept("make", { kind: "tasks", said: { title: "Conferir o estoque" } })],
        }),
      ],
    });
    expect(main().getByText(/· Teste da Versão 8$/)).toBeTruthy();
    expect(region("Não entregue").getByText("Conferir o estoque")).toBeTruthy();
    expect(main().getByRole("link", { name: "/orders/o-7" }).getAttribute("href")).toBe(
      `${ORG}/app-tests/orders/8/orders/o-7`,
    );
  });
});
