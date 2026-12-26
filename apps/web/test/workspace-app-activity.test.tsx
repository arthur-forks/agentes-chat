import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { notification } from "./fakes/notifications";
import {
  type FakeAppActivity,
  fakeAppEntry,
  fakeExecution,
  fakeFailedStep,
  fakeFailure,
  fakeStep,
  fakeTry,
} from "./fakes/workspace-app-executions";
import { fakeSchedule } from "./fakes/workspace-app-schedules";
import { fakeWebhook, fakeWebhooks } from "./fakes/workspace-app-webhooks";
import { type FakeAppAccess, fakeAppAccess, fakeAppTools } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/* What an app does and did (ADR 0405 §11): its Activity tab, the lists of its executions and the page of one. */

const APP = `/org/${ORG_ID}/app-manage/orders`;
const TAB = `${APP}?tab=activity`;
const page = (id: string) => `${APP}/executions/${id}`;
async function open(
  path: string,
  appActivity: FakeAppActivity,
  more: Partial<FakeState> & { access?: Partial<FakeAppAccess> } = {},
) {
  const { access, ...state_ } = more;
  const state = seedState({
    appTools: [fakeAppTools(), fakeAppTools({ app: { id: "app-stock", handle: "stock", name: "Stock" }, tools: [] })],
    appAccesses: [fakeAppAccess(access)],
    appActivity,
    ...state_,
  });
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(8);
  return { state, router, at: () => router.state.location.pathname + router.state.location.searchStr };
}
const asked = (state: FakeState, method: string) =>
  state.calls.filter((call) => call.method === `workspaceApps.${method}`).map(({ args }) => args);
const press = async (name: string | RegExp, role = "button", at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole(role, { name })));
  await settle(6);
};
const region = (name: string) => within(screen().getByRole("region", { name }));
const dialog = () => within(screen().getByRole("dialog"));
const words = () => document.body.textContent ?? "";
const STOCK = { id: "app-stock", handle: "stock", name: "Stock" };
const failing = (id: string, over: Parameters<typeof fakeExecution>[1] = {}) =>
  fakeExecution(id, { state: "halted", steps: [fakeFailedStep("charge", "The card was refused")], ...over });

describe("the Activity tab", () => {
  test("what needs a person comes before the executions, and is counted on the tab", async () => {
    const { at } = await open(
      TAB,
      { executions: [failing("1"), failing("2"), fakeExecution("3")] },
      { access: fakeWebhooks(fakeWebhook("paid", { pausedAt: "2026-12-23T12:00:00.000Z" })) },
    );
    expect(screen().getByRole("tab", { name: /Atividade/ }).textContent).toBe("Atividade 2");
    const [first, second] = ["Precisa de alguém", "Execuções"].map((name) => screen().getByRole("region", { name }));
    expect(first && second && first.compareDocumentPosition(second)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const rows = region("Precisa de alguém").getAllByRole("listitem");
    expect(rows[0]?.textContent).toContain("A etapa “charge” falhou");
    expect(rows[0]?.textContent).toContain("2 paradas");
    expect(rows[1]?.textContent).toContain("Pausado, porque as chamadas falhavam toda vez");
    await press("fulfil", "link", region("Precisa de alguém"));
    expect(at()).toBe(`${APP}/executions?function=fulfil&why=step_failed&step=charge`);
  });

  test("the one execution that Halted opens at its own address, as a webhook does", async () => {
    const hooks = fakeWebhooks(fakeWebhook("paid", { pausedAt: "2026-12-23T12:00:00.000Z" }));
    const { at } = await open(TAB, { executions: [failing("1")] }, { access: hooks });
    await press("fulfil", "link", region("Precisa de alguém"));
    expect(at()).toBe(page("1"));
    cleanup();
    const again = await open(TAB, { executions: [failing("1")] }, { access: hooks });
    await press("paid", "link", region("Precisa de alguém"));
    expect(again.at()).toBe(`${APP}/webhooks/paid`);
  });

  test("a paused schedule needs a person, and every one says when it runs next and did last", async () => {
    const timed = [
      fakeSchedule("morning"),
      fakeSchedule("shelves", { pausedAt: "2026-12-23T12:00:00.000Z", last: null }),
      fakeSchedule("night", { offAt: "2026-12-23T12:00:00.000Z", nextAt: null }),
    ];
    const { at } = await open(TAB, {}, { access: { timed } });
    const needs = region("Precisa de alguém").getAllByRole("listitem");
    expect(needs.map((one) => one.textContent)).toEqual([expect.stringMatching(/^shelvesPausado, porque falhava/)]);
    const rows = region("Agendamentos e webhooks").getAllByRole("listitem");
    expect(rows.map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^morningTodos os dias.*Próxima vez.*Rodou/),
      expect.stringMatching(/^shelvesPausado.*Ainda não rodou$/),
      expect.stringMatching(/^nightDesligado(?!.*Próxima)/),
    ]);
    await press("shelves", "link", region("Precisa de alguém"));
    expect(at()).toBe(`${APP}/schedules/shelves`);
  });

  test("one whose code kept failing on what it was told says so, and it is told again on a press", async () => {
    const failure = fakeFailure("No order in it");
    const since = "2026-12-23T12:00:00.000Z";
    const lost = [{ need: "orders_room", since, failure }];
    const { state } = await open(TAB, { messages: { since, skipped: 5, failure }, lost });
    const [row, place] = region("Precisa de alguém").getAllByRole("listitem");
    expect(row?.textContent).toContain("No order in it");
    expect(row?.textContent).toContain("5");
    expect(place?.textContent).toMatch(/^orders_roomFoi tirado dele.*No order in it/);
    expect(within(place as HTMLElement).getByRole("button", { name: "Tentar de novo: orders_room" })).toBeTruthy();
    await press(/^Retomar/, "button", within(row as HTMLElement));
    expect(asked(state, "resumeMessages")).toEqual([[ORG_ID, "orders"]]);
    expect(screen().queryByRole("region", { name: "Precisa de alguém" })).toBeNull();
  });

  test("an app that never did anything says what shows here", async () => {
    await open(TAB, {});
    expect(words()).toContain("O trabalho que o app faz sozinho aparece aqui");
    expect(screen().queryByRole("region", { name: "Execuções" })).toBeNull();
  });

  test("whoever manages it outside its audience reads facts alone, and lets themselves in", async () => {
    const { state } = await open(TAB, { executions: [failing("1", { title: "Order of Ana" })], outside: ["orders"] });
    expect(words()).toContain("Você não está entre quem pode usar este app");
    expect(words()).not.toContain("Order of Ana");
    await press("Me adicionar a quem pode usar");
    expect(asked(state, "joinAudience")).toEqual([[ORG_ID, "app-orders"]]);
    expect(words()).toContain("Order of Ana");
    expect(words()).not.toContain("Você não está entre quem pode usar este app");
  });
});

describe("its entries of the audit log", () => {
  const ana = { id: "u-ana", name: "Ana Souza" };

  test("under what it does: what was changed of it and what it did, each opening with who asked", async () => {
    const post = fakeAppEntry("post", {
      action: "workspace_app.posted",
      details: { app: "Orders", handle: "orders" },
      channel: { id: "c-sales", name: "sales", kind: "channel" },
      onBehalfOf: ana,
    });
    const pause = fakeAppEntry("pause", {
      actor: { type: "person", ...ana },
      action: "workspace_app.paused",
      details: { app: "Orders", handle: "orders" },
    });
    await open(TAB, { audit: [post, pause], executions: [fakeExecution("1")] });
    const [first, second] = ["Execuções", "Auditoria"].map((name) => screen().getByRole("region", { name }));
    expect(first && second && first.compareDocumentPosition(second)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const rows = region("Auditoria").getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("pedido por Ana Souza");
    expect(rows[1]?.textContent).toContain("Ana Souza");
    expect(rows[1]?.textContent).not.toContain("pedido por");
    await press(/^Orders/, "button", region("Auditoria"));
    const asker = screen().getByText("Quem pediu").closest("div");
    expect(asker?.textContent).toContain("Ana Souza");
  });

  test("an app that never ran anything still shows them, a page at a time", async () => {
    const audit = Array.from({ length: 25 }, (_, i) => fakeAppEntry(`e-${i}`));
    const { state } = await open(TAB, { audit });
    expect(words()).toContain("O trabalho que o app faz sozinho aparece aqui");
    expect(region("Auditoria").getAllByRole("listitem")).toHaveLength(20);
    await press("Carregar mais", "button", region("Auditoria"));
    expect(region("Auditoria").getAllByRole("listitem")).toHaveLength(25);
    expect(asked(state, "audit").at(-1)).toEqual([ORG_ID, "orders", "e-19"]);
  });

  test("whoever manages it outside its audience reads them too", async () => {
    await open(TAB, { audit: [fakeAppEntry("one")], outside: ["orders"] });
    expect(region("Auditoria").getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("the lists of executions", () => {
  const many = [
    failing("rio", { title: "Order for Rio" }),
    ...Array.from({ length: 30 }, (_, i) => fakeExecution(`${i}`)),
  ];

  test("one app's: by state, by title, and further back on a press", async () => {
    const { state, at } = await open(`${APP}/executions`, { executions: many });
    const rows = () => within(screen().getByRole("main")).getAllByRole("listitem");
    expect(rows()).toHaveLength(20);
    await press("Mostrar execuções mais antigas");
    expect(rows()).toHaveLength(31);
    await act(async () => {
      fireEvent.change(screen().getByRole("searchbox"), { target: { value: "rio" } });
      await new Promise((done) => setTimeout(done, 350));
    });
    await settle(6);
    expect(asked(state, "executions").at(-1)?.[1]).toMatchObject({ app: "orders", title: "rio" });
    expect(at()).toBe(`${APP}/executions?title=rio`);
    expect(rows()).toHaveLength(1);
  });

  test("a search that finds nothing yet can look further back, and be taken off", async () => {
    await open(`${APP}/executions?state=waiting`, { executions: many });
    expect(words()).toContain("Nenhuma execução assim");
    await press("Limpar filtros");
    expect(within(screen().getByRole("main")).getAllByRole("listitem")).toHaveLength(20);
  });

  test("those that Halted together are decided at once, and cancelling them takes a yes", async () => {
    const { state } = await open(`${APP}/executions?function=fulfil&why=step_failed&step=charge`, {
      executions: [
        fakeExecution("done"),
        ...Array.from({ length: 25 }, (_, i) => failing(`${i}`)),
        failing("last", { acts: { cancel: true, retry: { same: 3, current: 1, before: null } } }),
      ],
    });
    const on = { function: "fulfil", why: "step_failed", step: "charge" };
    expect(asked(state, "executions")[0]?.[1]).toEqual({ app: "orders", state: "halted", on });
    // The last of them, which isn't listed yet, is on a Version that isn't live.
    expect(screen().getByRole("button", { name: "Tentar todas de novo na Versão 1" })).toBeTruthy();
    await press("Cancelar todas");
    expect(asked(state, "decideExecutions")).toEqual([]);
    expect(dialog().getByText("Cancelar 26 execuções?")).toBeTruthy();
    await press("Cancelar todas", "button", dialog());
    expect(asked(state, "decideExecutions")[0]?.[2]).toEqual({ act: "cancel", which: on });
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(words()).toContain("Nenhuma execução ainda");
  });

  test("every app's, for whoever manages them, says whose each is and leads to it", async () => {
    const { at } = await open(`/org/${ORG_ID}/app-executions`, {
      executions: [fakeExecution("1"), fakeExecution("2", { app: STOCK, title: "Count the shelves" })],
    });
    const row = screen().getByText("Count the shelves").closest("li");
    expect(row?.textContent).toContain("Stock");
    await press("Count the shelves", "link");
    expect(at()).toBe(`/org/${ORG_ID}/app-manage/stock/executions/2`);
  });

  test("Settings leads there for whoever manages the apps", async () => {
    const { at } = await open(`/org/${ORG_ID}/settings/connectors`, { executions: [fakeExecution("1")] });
    await press("Ver as execuções de todos os apps", "link");
    expect(at()).toBe(`/org/${ORG_ID}/app-executions`);
  });
});

describe("an execution's page", () => {
  test("a Halted one says why and what its code failed with, shows the Step, and is tried again", async () => {
    const { state } = await open(page("1"), {
      executions: [failing("1", { steps: [fakeStep("reserve"), fakeFailedStep("charge", "The card was refused")] })],
    });
    expect(words()).toContain("Ela nunca continua sozinha");
    expect(words()).toContain("O código do app falhou");
    // The one it Halted on is picked.
    expect(screen().getByRole("link", { current: true }).textContent).toContain("charge");
    expect(region("Tentativas").getAllByText("The card was refused")).toHaveLength(2);
    await press("Tentar de novo");
    expect(asked(state, "decideExecutions")[0]?.[2]).toEqual({ act: "retry", which: { id: "1" } });
    expect(words()).toContain("1 execução continua");
    expect(words()).not.toContain("Ela nunca continua sozinha");
  });

  test("the app's own link opens its page as the app wrote it, what it asks for included", async () => {
    const { router } = await open(page("1"), { executions: [fakeExecution("1", { link: "/orders?id=5#notes" })] });
    await press("/orders?id=5#notes", "link");
    expect(router.history.location.href).toBe(`/org/${ORG_ID}/apps/orders/orders?id=5#notes`);
  });

  test("with a newer Version live it goes on there or on its own, and cancelling takes a yes", async () => {
    const acts = { cancel: true, retry: { same: 1, current: 4, before: null } };
    const { state } = await open(page("1"), { executions: [failing("1", { acts })] });
    await press("Tentar de novo na Versão 4");
    expect(asked(state, "decideExecutions")[0]?.[2]).toEqual({ act: "retry", which: { id: "1" }, on: "current" });
    await press("Cancelar execução");
    expect(asked(state, "decideExecutions")).toHaveLength(1);
    await press("Cancelar execução", "button", dialog());
    expect(asked(state, "decideExecutions")[1]?.[2]).toEqual({ act: "cancel", which: { id: "1" } });
  });

  test("a running one is only cancelled, one that ended has nothing to decide", async () => {
    await open(page("1"), { executions: [fakeExecution("1", { state: "running" })] });
    expect(screen().queryByRole("button", { name: /Tentar de novo/ })).toBeNull();
    expect(screen().getByRole("button", { name: "Cancelar execução" })).toBeTruthy();
    cleanup();
    await open(page("1"), { executions: [fakeExecution("1")] });
    expect(screen().queryByRole("button", { name: "Cancelar execução" })).toBeNull();
  });

  test("work that waits for a computer that is off is said on top of the app's pages, and on the Step", async () => {
    const step = fakeStep("portal", { state: "browser", tries: 0, endedAt: null, calls: [], result: null });
    const executions = [fakeExecution("1", { state: "running", steps: [step] })];
    const away = { computer: "Studio", count: 12, since: "2026-12-23T10:00:00.000Z" };
    await open(APP, { executions, away });
    expect(words()).toContain("Esperando o navegador.");
    expect(words()).toContain("Studio está offline agora.");
    cleanup();
    await open(page("1"), { executions, away });
    expect(screen().getByRole("link", { name: /^portal/ }).textContent).toContain("Esperando o navegador");
  });

  test("a Step has an address, and says what it answered, logged, changed and called", async () => {
    const steps = [
      fakeStep("reserve", {
        result: { text: '{"kept":3}', cut: false },
        calls: [
          fakeTry({
            log: { lines: [{ level: "warn", text: "<b>low</b> stock", at: "2026-12-23T12:00:00.500Z" }], cut: false },
            changes: { items: 3 },
          }),
        ],
        outside: {
          calls: [
            {
              host: "api.example.com",
              method: "POST",
              status: 503,
              error: null,
              ms: 900,
              at: "2026-12-23T12:00:01.000Z",
            },
          ],
          more: false,
        },
      }),
      fakeStep("ship"),
    ];
    const { at } = await open(page("1"), { executions: [fakeExecution("1", { steps })] });
    await press(/^reserve/, "link");
    expect(at()).toBe(`${page("1")}?step=step-reserve`);
    expect(words()).toContain('"kept": 3');
    // What the app wrote is text, whatever it looks like.
    expect(words()).toContain("<b>low</b> stock");
    expect(words()).toContain("items: 3 linhas");
    expect(region("Chamadas para fora").getByText("api.example.com")).toBeTruthy();
    expect(words()).toContain("POST · 503");
  });

  test("a long error shows how it begins and the rest on a press", async () => {
    const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    await open(page("1"), {
      executions: [
        fakeExecution("1", {
          state: "halted",
          halted: { why: "body_failed", step: null, stepId: null, at: null, failure: fakeFailure(long) },
        }),
      ],
    });
    expect(words()).toContain("line 5");
    expect(words()).not.toContain("line 6");
    await press(/^Mostrar tudo/);
    expect(words()).toContain("line 39");
  });

  test("many Steps: those that need a look alone, and more of them on a press", async () => {
    const steps = [...Array.from({ length: 50 }, (_, i) => fakeStep(`n${i}`)), fakeFailedStep("charge", "No")];
    await open(page("1"), { executions: [failing("1", { steps })] });
    const rows = () =>
      region("Etapas")
        .getAllByRole("link")
        .filter((one) => /^(n\d|charge)/.test(one.textContent ?? ""));
    expect(rows()).toHaveLength(20);
    await press("Mostrar mais etapas");
    expect(rows()).toHaveLength(40);
    await press(/Para olhar/, "radio");
    expect(rows().map((one) => one.textContent)).toEqual([expect.stringContaining("charge")]);
  });

  test("one whose detail is gone says so and has no Steps to read", async () => {
    await open(page("1"), { executions: [fakeExecution("1", { detailed: false })] });
    expect(words()).toContain("Terminou há mais de 30 dias");
    expect(screen().queryByRole("region", { name: "Etapas" })).toBeNull();
  });

  test("an address of none says there is no such execution", async () => {
    await open(page("7"), {});
    expect(words()).toContain("Este app não tem essa execução");
  });
});

test("the notice of a Halted execution opens its page", async () => {
  const { at } = await open(
    `/org/${ORG_ID}/notifications`,
    { executions: [failing("1")] },
    {
      notifications: [
        notification({
          id: "n1",
          kind: "workspace_app_halted",
          source: { workspaceAppId: "app-orders", label: "Orders" },
          latest: { function: "fulfil", reason: "step_failed", step: "charge", execution: "1" },
        }),
      ],
    },
  );
  await act(async () => fireEvent.click(document.querySelector('.ib-list [data-n="n1"]') as HTMLElement));
  await settle(8);
  await press("Abrir", "button", within(document.querySelector("section.ib-read") as HTMLElement));
  expect(at()).toBe(`/org/${ORG_ID}/app-manage/app-orders/executions/1`);
});
