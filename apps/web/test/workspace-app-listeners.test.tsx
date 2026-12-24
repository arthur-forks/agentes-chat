import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { type FakeListener, fakeEnding, fakeListener, fakeListenerPiece } from "./fakes/workspace-app-listeners";
import {
  ARCHIVED,
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppTools,
  fakePause,
  fakeReachRequest,
} from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/* Code of an app's own that keeps running (ADR 0407 §10). */

const APP = `/org/${ORG_ID}/app-manage/orders`;
const PAGE = `${APP}/listeners/l1`;
const AT = "2026-12-23T12:00:00.000Z";
async function open(path: string, runs: FakeListener[], over: Partial<FakeAppAccess> = {}) {
  const state = seedState({ appTools: [fakeAppTools()], appAccesses: [fakeAppAccess({ runs, ...over })] });
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(8);
  return { state, at: () => router.state.location.pathname };
}
const asked = (state: FakeState, method: string) =>
  state.calls.filter((call) => call.method === `workspaceApps.${method}`).map(({ args }) => args);
const press = async (name: string | RegExp, role = "button") => {
  await act(async () => fireEvent.click(screen().getByRole(role, { name })));
  await settle(6);
};
const region = (name: string) => within(screen().getByRole("region", { name }));
const words = () => document.body.textContent ?? "";

describe("among what an app does", () => {
  test("each one is a row that says how it stands and why it last ended, and opens its own page", async () => {
    const { at } = await open(`${APP}?tab=activity`, [
      fakeListener("l1", { key: "+55 11 5550-0101", status: "Connected, 3 chats", restarts: 2 }),
      fakeListener("l2", {
        key: "+55 11 5550-0102",
        state: "stopped",
        stoppedBy: "person",
        last: { at: AT, reason: "person" },
      }),
    ]);
    const rows = region("Listeners").getAllByRole("listitem");
    expect(rows[0]?.textContent).toMatch(/\+55 11 5550-0101Rodando.*Connected, 3 chats.*Encerrou 2 vezes em 24 horas/);
    expect(rows[1]?.textContent).toMatch(/5550-0102Desligado.*Uma pessoa desligou.*Encerrou por último/);
    await press("+55 11 5550-0101", "link");
    expect(at()).toBe(PAGE);
  });

  test("a Halted one needs a person, who gets to it from there", async () => {
    const { at } = await open(`${APP}?tab=activity`, [
      fakeListener("l1", { state: "halted", haltedFor: "endings", restarts: 5 }),
    ]);
    const [need] = region("Precisa de alguém").getAllByRole("listitem");
    expect(need?.textContent).toContain("Encerrou 5 vezes seguidas");
    await act(async () => fireEvent.click(within(need as HTMLElement).getByRole("link")));
    await settle(6);
    expect(at()).toBe(PAGE);
  });

  test("many are folded, and shown on a press", async () => {
    const many = Array.from({ length: 50 }, (_, i) => fakeListener(`l${i}`, { key: `number ${i}` }));
    await open(`${APP}?tab=activity`, many);
    expect(region("Listeners").getAllByRole("listitem").length).toBeLessThan(20);
    await press(/50/);
    expect(region("Listeners").getAllByRole("listitem")).toHaveLength(50);
  });
});

describe("a Listener's page", () => {
  test("a person stops it, starts it and starts it anew from there", async () => {
    const { state } = await open(PAGE, [fakeListener("l1", { status: "Connected" })]);
    expect(words()).toContain("Connected");
    await press("Reiniciar");
    await press("Desligar");
    expect(words()).toContain("O app não pode ligar de novo, só uma pessoa pode");
    await press("Ligar");
    expect(asked(state, "changeListener").map((args) => args.at(3))).toEqual(["restart", "stop", "start"]);
    expect(words()).not.toContain("só uma pessoa pode");
  });

  test("a Halted one says why, what it failed with each time and what it logged", async () => {
    const log = [
      { level: "error", text: "Could not dial", at: AT },
      { level: "log", text: "Dialing <b>now</b>", at: AT },
    ];
    const endings = Array.from({ length: 40 }, () => fakeEnding());
    await open(PAGE, [fakeListener("l1", { state: "halted", haltedFor: "endings", endings, log })]);
    expect(words()).toMatch(/Encerrou 5 vezes seguidas\..*Ele volta a rodar quando alguém ligar/);
    const record = region("Como encerrou");
    expect(record.getAllByRole("listitem")).toHaveLength(30);
    expect(record.getAllByRole("listitem")[0]?.textContent).toMatch(
      /O código falhou.*Rodou 3 h.*The connection dropped/,
    );
    await press("Mostrar mais antigos");
    expect(record.getAllByRole("listitem")).toHaveLength(40);
    expect(words()).toContain("Could not dial");
    // The app's own words are text.
    expect(words()).toContain("Dialing <b>now</b>");
  });

  test("a change that is refused is told, and nothing moved", async () => {
    const { state } = await open(PAGE, [fakeListener("l1", { state: "stopped", stoppedBy: "app" })]);
    state.workspaceAppRefusal = new ApiError(409, "workspace_app.listener_not_live", "Not live");
    await press("Ligar");
    expect(words()).toContain("A Versão no ar não tem este Listener. Nada mudou.");
    expect(screen().getByRole("button", { name: "Ligar" })).toBeTruthy();
  });

  test("whoever manages it outside the app's audience reads the facts, and lets themselves in for the rest", async () => {
    const { state } = await open(PAGE, [
      fakeListener("l1", {
        readsAll: false,
        status: "Connected as Joana",
        endings: [fakeEnding()],
        log: [{ level: "log", text: "Message from Joana", at: AT }],
      }),
    ]);
    expect(words()).not.toContain("Joana");
    expect(words()).not.toContain("The connection dropped");
    expect(words()).toContain("O código falhou");
    await press("Me adicionar a quem pode usar");
    expect(asked(state, "joinAudience")).toHaveLength(1);
  });

  test("nothing is decided on one of an Archived app, and one of a paused app can only be stopped", async () => {
    await open(PAGE, [fakeListener("l1", { state: "paused", standing: ARCHIVED })]);
    expect(words()).toContain("Orders está arquivado");
    expect(screen().queryByRole("button", { name: /Ligar|Desligar|Reiniciar/ })).toBeNull();
    cleanup();
    await open(PAGE, [fakeListener("l1", { state: "paused", standing: fakePause(["person"]) })]);
    expect(words()).toContain("Orders está pausado");
    expect(screen().getByRole("button", { name: "Desligar" })).toBeTruthy();
    expect(screen().queryByRole("button", { name: /Ligar|Reiniciar/ })).toBeNull();
  });
});

describe("among what an app reaches", () => {
  const approved = { listener: "whatsapp", approvedAt: AT, used: true, keys: 3 };

  test("one is taken back after a warning, and asked for again", async () => {
    const { state } = await open(APP, [], { listeners: [approved] });
    expect(words()).toContain("O app ligou 3");
    await press("Retirar whatsapp");
    expect(words()).toContain("Impedir Orders de manter whatsapp rodando?");
    await press("Retirar");
    expect(asked(state, "changeAccess").at(-1)?.at(2)).toEqual({ listenersOut: ["whatsapp"] });
    expect(words()).toContain("A Versão no ar ainda tem este Listener, e ele não roda");
    await press("Pedir aprovação: whatsapp");
    expect(asked(state, "changeAccess").at(-1)?.at(2)).toEqual({ listenersAgain: ["whatsapp"] });
    expect(words()).toContain("Ele roda mesmo quando ninguém usa o app");
  });

  test("a request says that it always runs and where it may hold a connection open", async () => {
    await open(APP, [], {
      request: fakeReachRequest({ pieces: [fakeListenerPiece("whatsapp", { hosts: ["*.example.com"] })] }),
    });
    expect(words()).toContain("manter o Listener whatsapp rodando o tempo todo");
    expect(words()).toContain("manter uma conexão aberta com *.example.com");
  });
});
