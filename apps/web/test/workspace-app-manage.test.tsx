import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { WorkspaceAppAccess } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { fakeAppVersions } from "./fakes/workspace-app-versions";
import {
  ARCHIVED,
  type FakeAppAccess,
  type FakeAppTools,
  fakeAppAccess,
  fakeAppHost,
  fakeAppTools,
  fakeComputing,
} from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const AT = `/org/${ORG_ID}/app-manage/orders`;
interface Opened {
  access?: Partial<FakeAppAccess>;
  app?: Partial<FakeAppTools>;
  more?: Partial<FakeState>;
}
async function open(path: string, { access, app, more }: Opened = {}) {
  const state = seedState({
    appTools: [fakeAppTools(app)],
    appAccesses: [fakeAppAccess(access)],
    appVersions: [fakeAppVersions()],
    ...more,
  });
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(8);
  const changes = () =>
    state.calls.filter(({ method }) => method === "workspaceApps.changeAccess").map(({ args }) => args[2]);
  return { state, changes, router };
}
const press = async (name: string | RegExp, at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
const tab = async (name: string) => {
  // Radix takes a tab on the mouse going down.
  await act(async () => fireEvent.mouseDown(screen().getByRole("tab", { name })));
  await settle(6);
};
const dialog = () => within(screen().getByRole("dialog"));
const when = "2026-12-01T00:00:00.000Z";
const person = (id: string): WorkspaceAppAccess["audience"][number] => ({
  who: { type: "person", id },
  level: "use",
  approvedAt: when,
});

describe("an app's manage page (ADR 0401 §5)", () => {
  test("whoever has access is taken off the app once a person says so", async () => {
    const { changes } = await open(AT, {
      access: { audience: [person("u-joao"), { who: { type: "everyone" }, level: "use", approvedAt: when }] },
    });
    await press(/^Retirar o acesso: João/);
    expect(changes()).toEqual([]);
    await press("Retirar", dialog());
    expect(changes()).toEqual([{ changes: [{ who: { type: "person", id: "u-joao" }, level: null }] }]);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(screen().queryByRole("button", { name: /^Retirar o acesso: João/ })).toBeNull();
    expect(screen().getByRole("button", { name: /^Retirar o acesso: Todos/ })).toBeTruthy();
  });

  test("an outside host taken back stays in sight while the live Version calls it, and is asked for again", async () => {
    const hosts = [fakeAppHost("api.example.com"), fakeAppHost("*", { used: false })];
    const { changes } = await open(AT, { access: { hosts } });
    expect(screen().getByText("Qualquer site público")).toBeTruthy();
    await press("Retirar api.example.com");
    expect(changes()).toEqual([]);
    await press("Retirar", dialog());
    expect(changes()).toEqual([{ hostsOut: ["api.example.com"] }]);
    expect(screen().getByText(/A Versão no ar ainda chama este endereço/)).toBeTruthy();
    await press(/: api\.example\.com$/);
    expect(changes().at(-1)).toEqual({ hostsAgain: ["api.example.com"] });
    // Who decides reads the request at once, and says yes or no there.
    expect(dialog().getByRole("button", { name: "Aprovar" })).toBeTruthy();
  });

  test("its owner, who doesn't decide, is told whom the host is asked of", async () => {
    await open(AT, {
      access: {
        decides: false,
        decider: { id: "u-bia", name: "Bia Lima" },
        hostsMissing: [{ host: "api.example.com", postReads: false, asked: false }],
      },
    });
    await press(/: api\.example\.com$/);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(screen().getAllByText("Enviado a Bia Lima").length).toBeGreaterThan(0);
    expect(screen().queryByRole("button", { name: /: api\.example\.com$/ })).toBeNull();
  });

  test("whoever it may notify beyond those who can open it is taken back once a person says so", async () => {
    const { changes } = await open(AT, {
      access: { notifies: [{ id: "u-joao", name: "João Lima", approvedAt: when }] },
    });
    await press(/João Lima/);
    expect(changes()).toEqual([]);
    await press("Retirar", dialog());
    expect(changes()).toEqual([{ notify: [{ person: "u-joao", on: false }] }]);
    expect(screen().queryByRole("button", { name: /João Lima/ })).toBeNull();
  });

  test("an Archived one still gives back what it had, and asks for nothing", async () => {
    await open(AT, {
      app: { listed: { standing: ARCHIVED } },
      access: {
        audience: [person("u-joao")],
        hosts: [fakeAppHost("api.example.com")],
        hostsMissing: [{ host: "maps.example.com", postReads: false, asked: false }],
      },
    });
    expect(screen().getByRole("button", { name: "Retirar api.example.com" })).toBeTruthy();
    expect(screen().getByRole("button", { name: /^Retirar o acesso: João/ })).toBeTruthy();
    expect(screen().queryByRole("button", { name: /: maps\.example\.com$/ })).toBeNull();
    expect(screen().queryByRole("button", { name: "Compartilhar" })).toBeNull();
  });

  test("a long list shows its first ones and opens whole on a press", async () => {
    const hosts = Array.from({ length: 20 }, (_, n) => fakeAppHost(`api-${n}.example.com`));
    await open(AT, { access: { hosts } });
    const rows = () => screen().getAllByRole("button", { name: /^Retirar api-/ });
    expect(rows()).toHaveLength(10);
    await press("Ver tudo (20)");
    expect(rows()).toHaveLength(20);
  });

  test("each tab has its address", async () => {
    const { router } = await open(AT);
    await tab("Ferramentas");
    expect(router.history.location.search).toBe("?tab=tools");
    expect(screen().getByRole("heading", { name: "Ferramentas para agentes" })).toBeTruthy();
    await tab("Alcance");
    expect(router.history.location.search).toBe("");
  });

  test("what it keeps is said by table, with the one file of all of it", async () => {
    const { state } = await open(`${AT}?tab=data`, {
      app: {
        tables: [
          { name: "orders", rows: 1240, more: false, bytes: 2 * 1024 ** 2 },
          { name: "order_lines", rows: 100_000, more: true, bytes: 40 * 1024 ** 2 },
          { name: "locked", rows: null, more: false, bytes: 8192 },
        ],
        files: { count: 1204, bytes: 3 * 1024 ** 3 },
      },
      more: {
        workspaceAppData: [
          { id: "app-orders", name: "Orders", handle: "orders", mine: true, bytes: 1, download: null },
          { id: "app-other", name: "Other", handle: "other", mine: true, bytes: 1, download: null },
        ],
      },
    });
    expect(screen().getByText("1.240 linhas · 2 MB")).toBeTruthy();
    expect(screen().getByText("Mais de 100.000 linhas · 40 MB")).toBeTruthy();
    expect(screen().getByText("1.204 arquivos")).toBeTruthy();
    expect(screen().getByText("3 GB")).toBeTruthy();
    await press(/^Preparar o arquivo/);
    expect(state.calls.some(({ method, args }) => method.includes("prepare") && args.includes("app-orders"))).toBe(
      true,
    );
  });

  test("data that didn't pass the server's check isn't read", async () => {
    await open(`${AT}?tab=data`, { app: { tables: null, files: { count: 1, bytes: 2048 } } });
    expect(screen().getByText(/não passaram em uma verificação de segurança/)).toBeTruthy();
    // Its files are kept apart from its tables, and say how they are.
    expect(screen().getByText("1 arquivo")).toBeTruthy();
    expect(screen().queryByRole("button", { name: /^Preparar o arquivo/ })).toBeNull();
  });

  test("what it used is said in numbers, with what refused it, and compared to no limit", async () => {
    await open(`${AT}?tab=usage`, {
      app: {
        usage: {
          computing: fakeComputing([30, 90]),
          counts: [
            { measure: "calls", word: "agent", today: 3, total: 1240 },
            { measure: "refusals", word: "limit_reached.calls_in_flight", today: 2, total: 2 },
            { measure: "kills", word: "memory", today: 0, total: 1 },
          ],
          bytes: { database: 2 * 1024 ** 2, files: 0, source: 4096 },
        },
      },
    });
    expect(screen().getByText("Hoje: 3. Últimos 30 dias: 1.240.")).toBeTruthy();
    expect(screen().getByText("Chamadas demais ao mesmo tempo")).toBeTruthy();
    expect(screen().getByText("O app usou memória demais")).toBeTruthy();
    expect(screen().getByRole("img", { name: "Processamento por dia nos últimos 30 dias" })).toBeTruthy();
    expect(screen().queryByRole("meter")).toBeNull();
  });

  test("there is no such page for whoever doesn't look after the app", async () => {
    await open(AT, { more: { appTools: [] } });
    expect(screen().queryByRole("tab")).toBeNull();
    expect(screen().queryByRole("button", { name: "Pausar" })).toBeNull();
  });

  test("its Versions are a tab for whoever manages it, and a page of their own for whoever only edits it", async () => {
    await open(`/org/${ORG_ID}/app-versions/orders`);
    expect(screen().getByRole("tab", { name: "Versões" }).getAttribute("aria-selected")).toBe("true");
    cleanup();
    await open(`/org/${ORG_ID}/app-versions/orders`, { more: { appTools: [] } });
    expect(screen().queryByRole("tab")).toBeNull();
    expect(screen().getByRole("heading", { name: "Versões" })).toBeTruthy();
    expect(screen().getByRole("link", { name: "Versão 7" })).toBeTruthy();
  });
});
