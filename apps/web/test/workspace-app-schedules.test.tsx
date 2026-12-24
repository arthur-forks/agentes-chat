import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { type FakeSchedule, fakeFiring, fakeSchedule } from "./fakes/workspace-app-schedules";
import { ARCHIVED, fakeAppAccess, fakeAppTools } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/* When an app's code runs by itself (ADR 0406 §2, §10). */

const REACH = `/org/${ORG_ID}/app-manage/orders`;
const PAGE = `${REACH}/schedules/morning`;
const AT = "2026-12-23T12:00:00.000Z";
async function open(path: string, timed: FakeSchedule[]) {
  const state = seedState({ appTools: [fakeAppTools()], appAccesses: [fakeAppAccess({ timed })] });
  const api = createFakeApi(state);
  const { router } = await renderApp(path, { api });
  await settle(8);
  return { state, api, at: () => router.state.location.pathname };
}
const asked = (state: FakeState, method: string) =>
  state.calls.filter((call) => call.method === `workspaceApps.${method}`).map(({ args }) => args);
const press = async (name: string | RegExp, role = "button") => {
  await act(async () => fireEvent.click(screen().getByRole(role, { name })));
  await settle(6);
};
const runs = () => screen().getByRole("switch", { name: /Roda sozinho/ });
const record = () => within(screen().getByRole("region", { name: "Quando rodou" })).getAllByRole("listitem");
const words = () => document.body.textContent ?? "";

describe("among what an app reaches", () => {
  test("each schedule is a row that says when it runs, and opens its own page", async () => {
    const { at } = await open(REACH, [
      fakeSchedule("morning"),
      fakeSchedule("shelves", { timing: { every: 900_000 } }),
    ]);
    const section = within(screen().getByRole("region", { name: "Agendamentos" }));
    const rows = section.getAllByRole("button").filter((one) => /morning|shelves/.test(one.textContent ?? ""));
    expect(rows.map((one) => one.textContent)).toEqual([
      expect.stringContaining("Todos os dias, às"),
      expect.stringContaining("A cada 15 minutos"),
    ]);
    await act(async () => fireEvent.click(rows[0] as HTMLElement));
    await settle(6);
    expect(at()).toBe(PAGE);
  });

  test("an app with none isn't told what a schedule is", async () => {
    await open(REACH, []);
    expect(screen().queryByRole("region", { name: "Agendamentos" })).toBeNull();
  });
});

describe("a schedule's page", () => {
  test("it is switched off and on again there, and says how it stands", async () => {
    const { state } = await open(PAGE, [fakeSchedule("morning")]);
    expect(words()).toContain("Próxima vez");
    await act(async () => fireEvent.click(runs()));
    await settle(6);
    expect(asked(state, "changeSchedule").at(-1)?.slice(2)).toEqual(["morning", "switch_off"]);
    expect(runs().getAttribute("aria-checked")).toBe("false");
    expect(words()).toContain("Ele pula os horários até alguém ligar de novo");
    expect(words()).not.toContain("Próxima vez");
    await act(async () => fireEvent.click(runs()));
    await settle(6);
    expect(asked(state, "changeSchedule").at(-1)?.at(3)).toBe("switch_on");
    expect(words()).toContain("Próxima vez");
  });

  test("one paused for its failures says what it makes up for, and goes on from a press", async () => {
    const { state } = await open(PAGE, [fakeSchedule("morning", { pausedAt: AT, missed: 3 })]);
    expect(words()).toMatch(/falhava toda vez.*já perdeu 3 vezes/);
    await press("Retomar");
    expect(asked(state, "changeSchedule").at(-1)?.at(3)).toBe("resume");
    expect(words()).not.toContain("falhava toda vez");
  });

  test("a change that is refused is told, and the switch stays as it was", async () => {
    const { state } = await open(PAGE, [fakeSchedule("morning")]);
    state.workspaceAppRefusal = new ApiError(409, "workspace_app.schedule_not_live", "Not live");
    await act(async () => fireEvent.click(runs()));
    await settle(6);
    expect(words()).toContain("A Versão no ar não tem este agendamento. Nada mudou.");
    expect(runs().getAttribute("aria-checked")).toBe("true");
  });

  test("the record says what became of each time, opens what it started, and goes further back on a press", async () => {
    const first = [{ id: "e1", function: "fulfil", title: "Order 7" }];
    const firings = [
      fakeFiring({ outcome: "started", missed: 4, executions: { count: 12, first } }),
      fakeFiring({ outcome: "failed", failure: { cause: "threw", error: { code: "app_error", message: "No stock" } } }),
      ...Array.from({ length: 40 }, () => fakeFiring()),
    ];
    const { at } = await open(PAGE, [fakeSchedule("morning", { firings })]);
    expect(record()).toHaveLength(30);
    expect(record()[0]?.textContent).toMatch(/Também por 4 que perdeu.*Começou 12 execuções: Order 7/);
    expect(record()[1]?.textContent).toMatch(/Falhou.*No stock/);
    await press("Mostrar as mais antigas");
    expect(record()).toHaveLength(42);
    await press("Order 7", "link");
    expect(at()).toBe(`${REACH}/executions/e1`);
  });

  test("whoever manages it outside the app's audience is told what is left out, and lets themselves in", async () => {
    const firings = [fakeFiring({ outcome: "failed", failure: { cause: "threw", error: null } })];
    const { state } = await open(PAGE, [fakeSchedule("morning", { readsAll: false, firings })]);
    await press("Me adicionar a quem pode usar");
    expect(asked(state, "joinAudience")).toHaveLength(1);
  });

  test("nothing is switched of an Archived app, nor of one the live Version has no more", async () => {
    await open(PAGE, [fakeSchedule("morning", { standing: ARCHIVED })]);
    expect(words()).toContain("Orders está arquivado");
    expect(screen().queryByRole("switch")).toBeNull();
    cleanup();
    await open(PAGE, [fakeSchedule("morning", { timing: null, nextAt: null, firings: [fakeFiring()] })]);
    expect(words()).toContain("A Versão no ar não tem este agendamento");
    expect(screen().queryByRole("switch")).toBeNull();
    // What it did is still read.
    expect(record()).toHaveLength(1);
  });

  test("whoever doesn't look after the app finds no page", async () => {
    await open(PAGE, []);
    expect(words()).toContain("Isso não está mais aqui");
  });
});
