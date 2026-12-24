import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import {
  type FakeWebhook,
  fakeHaltedCalls,
  fakeWebhook,
  fakeWebhookCall,
  fakeWebhookPiece,
  fakeWebhooks,
} from "./fakes/workspace-app-webhooks";
import { ARCHIVED, type FakeAppAccess, fakeAppAccess, fakeAppTools, fakeReachRequest } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/* The addresses outside services call an app at (ADR 0406 §9, §10). */

const REACH = `/org/${ORG_ID}/app-manage/orders`;
const PAGE = `${REACH}/webhooks/orders`;
async function open(path: string, hooks: FakeWebhook[], access: Partial<FakeAppAccess> = {}) {
  const state = seedState({
    appTools: [fakeAppTools()],
    appAccesses: [fakeAppAccess({ ...fakeWebhooks(...hooks), ...access })],
  });
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(8);
  return { state, router };
}
const asked = (state: FakeState, method: string) =>
  state.calls.filter((call) => call.method === `workspaceApps.${method}`).map(({ args }) => args);
const press = async (name: string | RegExp, at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
const dialog = () => within(screen().getByRole("dialog"));
const words = () => document.body.textContent ?? "";

describe("among what an app reaches", () => {
  test("each webhook is a row that says how it stands and opens its own page", async () => {
    const { router } = await open(REACH, [
      fakeWebhook("quiet"),
      fakeWebhook("orders", { pausedAt: "2026-12-23T12:00:00.000Z", halted: { count: 5, groups: [] } }),
    ]);
    const section = within(screen().getByRole("region", { name: "Webhooks" }));
    const rows = section.getAllByRole("button").filter((one) => /quiet|orders/.test(one.textContent ?? ""));
    // What waits for a person comes first.
    expect(rows.map((one) => one.textContent)).toEqual([
      expect.stringContaining("5 chamadas paradas esperam uma decisão"),
      expect.stringContaining("Chamado com POST"),
    ]);
    await act(async () => fireEvent.click(rows[0] as HTMLElement));
    await settle(6);
    expect(router.state.location.pathname).toBe(PAGE);
  });
});

describe("a webhook's page", () => {
  test("its address is out of sight, and out of what the page loads, until somebody asks for it", async () => {
    const { state } = await open(PAGE, [fakeWebhook("orders")]);
    expect(asked(state, "webhookAddress")).toEqual([]);
    expect(words()).not.toContain("api/app-hooks");
    await press("Mostrar o endereço");
    expect(words()).toContain("https://chat.example.com/api/app-hooks/orders-1");
  });

  test("another address takes a yes, and is shown in place of the one that stopped", async () => {
    const { state } = await open(PAGE, [fakeWebhook("orders")]);
    await press("Criar um endereço novo");
    expect(asked(state, "newWebhookAddress")).toEqual([]);
    expect(dialog().getByText(/O de agora para na hora/)).toBeTruthy();
    await press("Criar um endereço novo", dialog());
    expect(asked(state, "newWebhookAddress")).toHaveLength(1);
    expect(words()).toContain("api/app-hooks/orders-2");
    expect(words()).not.toContain("api/app-hooks/orders-1");
  });

  test("an app's owner who doesn't manage the workspace's apps reads the address and makes no other", async () => {
    await open(PAGE, [fakeWebhook("orders")], { decides: false });
    expect(screen().getByRole("button", { name: "Mostrar o endereço" })).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Criar um endereço novo" })).toBeNull();
  });

  test("Halted calls are tried again or dropped by group, and all at once", async () => {
    const groups = [fakeHaltedCalls(3), fakeHaltedCalls(2, { what: "gone", why: "not_declared", failure: null })];
    const { state } = await open(PAGE, [fakeWebhook("orders", { halted: { count: 9, groups } })]);
    // More are Halted than the groups name, which it says.
    expect(words()).toContain("As outras entram quando você tenta ou descarta todas");
    await press("Tentar de novo: The order 3 has no customer");
    expect(asked(state, "decideCalls").at(-1)?.at(3)).toEqual({ act: "retry", what: "failed 3" });
    await press("Descartar todas");
    expect(asked(state, "decideCalls")).toHaveLength(1);
    expect(dialog().getByText("Descartar 6 chamadas?")).toBeTruthy();
    await press("Descartar", dialog());
    expect(asked(state, "decideCalls").at(-1)?.at(3)).toEqual({ act: "discard" });
    expect(words()).not.toContain("Esperando uma decisão");
  });

  test("whoever manages it outside the app's audience is told what is left out, and lets themselves in", async () => {
    const groups = [fakeHaltedCalls(3, { failure: { cause: "threw", error: null } })];
    const { state } = await open(PAGE, [fakeWebhook("orders", { readsAll: false, halted: { count: 1, groups } })]);
    await press("Me adicionar a quem pode usar");
    expect(asked(state, "joinAudience")).toHaveLength(1);
  });

  test("so are they told of a call in the record that failed, and of nothing where none did", async () => {
    const failed = fakeWebhookCall({ state: "unanswered", failure: { cause: "threw", error: null } });
    await open(PAGE, [fakeWebhook("orders", { readsAll: false, calls: [failed] })]);
    expect(screen().getByRole("button", { name: "Me adicionar a quem pode usar" })).toBeTruthy();
    cleanup();
    await open(PAGE, [fakeWebhook("orders", { readsAll: false, calls: [fakeWebhookCall()] })]);
    expect(screen().queryByRole("button", { name: "Me adicionar a quem pode usar" })).toBeNull();
  });

  test("one paused for its failures says so and goes on from a press", async () => {
    const { state } = await open(PAGE, [fakeWebhook("orders", { pausedAt: "2026-12-23T12:00:00.000Z" })]);
    expect(words()).toContain("as chamadas falhavam toda vez");
    await press("Retomar");
    expect(asked(state, "resumeWebhook")).toHaveLength(1);
    expect(words()).not.toContain("as chamadas falhavam toda vez");
  });

  test("the secret agentes.chat makes is shown once, and another takes a yes", async () => {
    const made = fakeWebhook("orders");
    if (made.declared) made.declared.check.made = { at: null };
    const { state } = await open(PAGE, [made]);
    expect(words()).toContain("Até existir um, as chamadas assinadas são recusadas");
    await press("Criar o segredo");
    expect(words()).toContain("whsec_made-up-for-a-test");
    expect(words()).toContain("Ele não aparece de novo");
    await press("Trocar o segredo");
    expect(asked(state, "makeWebhookSecret")).toHaveLength(1);
    await press("Trocar o segredo", dialog());
    expect(asked(state, "makeWebhookSecret")).toHaveLength(2);
  });

  test("a call that nobody signs, and a GET, are said plainly", async () => {
    const open_ = fakeWebhook("orders");
    if (open_.declared) {
      open_.declared.methods = ["GET", "POST"];
      open_.declared.check = { kind: "none", header: null, account: null, field: null, made: null };
    }
    await open(PAGE, [open_]);
    expect(words()).toContain("Ninguém verifica quem chama");
    cleanup();
    const signed = fakeWebhook("orders");
    if (signed.declared) signed.declared.methods = ["GET", "POST"];
    await open(PAGE, [signed]);
    expect(words()).toContain("roda o código do app para quem tiver o endereço");
  });

  test("the record says what became of each call, and loads older ones on a press", async () => {
    const calls = [
      fakeWebhookCall({ state: "refused", why: "signature", status: 401 }),
      fakeWebhookCall({ state: "kept", attempts: 2, failure: { cause: "timed_out", error: { code: "timed_out" } } }),
      ...Array.from({ length: 40 }, () => fakeWebhookCall()),
    ];
    await open(PAGE, [fakeWebhook("orders", { calls })]);
    const record = () => within(screen().getByRole("region", { name: "Chamadas" })).getAllByRole("listitem");
    expect(record()).toHaveLength(30);
    expect(record()[0]?.textContent).toContain("Recusada");
    expect(record()[0]?.textContent).toContain("A assinatura falta ou está errada");
    expect(record()[1]?.textContent).toContain("2 tentativas falharam");
    await press("Mostrar chamadas mais antigas");
    expect(record()).toHaveLength(42);
  });

  test("taken back it answers nobody, and is asked for again where the live Version still has it", async () => {
    const { state } = await open(PAGE, [fakeWebhook("orders")]);
    await press("Retirar");
    expect(asked(state, "changeAccess")).toEqual([]);
    await press("Retirar", dialog());
    expect(asked(state, "changeAccess").at(-1)?.at(2)).toEqual({ webhooksOut: ["orders"] });
    expect(words()).toContain("Retirado. Ele não responde a ninguém.");
    expect(screen().queryByRole("button", { name: "Mostrar o endereço" })).toBeNull();
    await press("Pedir aprovação");
    expect(asked(state, "changeAccess").at(-1)?.at(2)).toEqual({ webhooksAgain: ["orders"] });
  });

  test("of an Archived app nothing is decided until it is restored", async () => {
    const halted = { count: 3, groups: [fakeHaltedCalls(3)] };
    await open(PAGE, [fakeWebhook("orders", { standing: ARCHIVED, halted })]);
    expect(words()).toContain("Orders está arquivado");
    expect(screen().queryByRole("button", { name: /^Tentar de novo/ })).toBeNull();
    expect(screen().queryByRole("button", { name: "Mostrar o endereço" })).toBeNull();
    expect(screen().queryByRole("button", { name: /^Descartar/ })).toBeNull();
  });

  test("whoever doesn't look after the app finds no page", async () => {
    await open(PAGE, []);
    expect(words()).toContain("Isso não está mais aqui");
  });
});

test("the request says with what it is called, and that nobody checks who calls", async () => {
  const check = { kind: "none" as const, header: null, account: null, field: null, made: null };
  const pieces = [
    fakeWebhookPiece("orders", { methods: ["GET", "POST"], respond: ["GET"] }),
    fakeWebhookPiece("anyone", { check }),
  ];
  await open(`/org/${ORG_ID}/app-manage/orders`, [], { request: fakeReachRequest({ pieces }) });
  const said = screen();
  expect(said.getByText(/roda o código do app para quem tiver o endereço/)).toBeTruthy();
  expect(said.getByText(/Ninguém verifica quem chama/)).toBeTruthy();
});
