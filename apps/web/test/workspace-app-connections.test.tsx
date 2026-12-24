import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { fakeExecution, fakeStep } from "./fakes/workspace-app-executions";
import { fakeListener } from "./fakes/workspace-app-listeners";
import { type FakeSocket, fakeClosedSocket, fakeSocket } from "./fakes/workspace-app-sockets";
import { fakeAppAccess, fakeAppTools } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/* The connections an app's code opened to outside services (ADR 0408 §10). */

const APP = `/org/${ORG_ID}/app-manage/orders`;
async function open(path: string, sockets: FakeSocket[]) {
  const runs = [fakeListener("l1", { key: "+55 11 5550-0101" })];
  const executions = [fakeExecution("e1", { steps: [fakeStep("listen", { id: "s1" })] })];
  const state = seedState({
    appTools: [fakeAppTools()],
    appAccesses: [fakeAppAccess({ runs, sockets })],
    appActivity: { executions },
  });
  await renderApp(path, { api: createFakeApi(state) });
  await settle(10);
}
const rows = (name: string) =>
  within(screen().getByRole("region", { name }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent ?? "");
const has = (name: string) => screen().queryByRole("region", { name }) !== null;

test("among what an app does, each says where it is open to, what opened it and how much went each way", async () => {
  await open(`${APP}?tab=activity`, [
    fakeSocket("c1", { openedBy: "prices" }),
    fakeClosedSocket("c2", { by: "server", reason: "message_too_big", code: 1009 }, { host: "eu.example.com" }),
  ]);
  expect(rows("Conexões abertas")).toEqual([
    expect.stringMatching(/^stream\.example\.com.*Quem abriu: prices.*312 mensagens recebidas \(1,2 MB\)/),
  ]);
  expect(rows("Conexões fechadas")).toEqual([
    expect.stringMatching(/^Uma mensagem era grande demais.*eu\.example\.com/),
  ]);
});

test("an app that opened none says nothing of connections", async () => {
  await open(`${APP}?tab=activity`, []);
  expect([has("Conexões abertas"), has("Conexões fechadas")]).toEqual([false, false]);
});

test("a Listener's page and a Step's show their own alone", async () => {
  const sockets = [
    fakeSocket("c1", { listener: "l1", host: "listener.example.com" }),
    fakeClosedSocket("c2", { by: "service", code: 4001 }, { step: "s1", host: "step.example.com" }),
  ];
  await open(`${APP}/listeners/l1`, sockets);
  expect(rows("Conexões abertas")).toEqual([expect.stringContaining("listener.example.com")]);
  expect(has("Conexões fechadas")).toBe(false);
  cleanup();
  await open(`${APP}/executions/e1?step=s1`, sockets);
  expect(rows("Conexões fechadas")).toEqual([
    expect.stringMatching(/^O serviço encerrou \(código 4001\).*step\.example\.com/),
  ]);
  expect(has("Conexões abertas")).toBe(false);
});

test("what closed long ago is read on a press", async () => {
  const many = Array.from({ length: 30 }, (_, n) => fakeClosedSocket(`c${n}`, { reason: "restarting" }));
  await open(
    `${APP}/listeners/l1`,
    many.map((one) => ({ ...one, listener: "l1" })),
  );
  expect(rows("Conexões fechadas")).toHaveLength(20);
  const older = within(screen().getByRole("region", { name: "Conexões fechadas" })).getByRole("button", {
    name: "Mostrar mais antigos",
  });
  await act(async () => fireEvent.click(older));
  await settle(6);
  expect(rows("Conexões fechadas")).toHaveLength(30);
});
