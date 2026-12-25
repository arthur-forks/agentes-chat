import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { WorkspaceAppAccess, WorkspaceAppData } from "@agenteschat/client";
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
  fakeDeletedFile,
  fakePause,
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

describe("deleting an app (ADR 0414 §6)", () => {
  /** Radix opens a menu by keyboard here. */
  const ask = async () => {
    await act(async () => fireEvent.keyDown(screen().getByRole("button", { name: "Mais opções" }), { key: "Enter" }));
    await settle(6);
    await act(async () => fireEvent.click(screen().getByRole("menuitem", { name: "Apagar" })));
    await settle(6);
  };

  test("asks first, with what goes and what stays, and leaves the page that goes with it", async () => {
    const { state, router } = await open(AT, { app: { listed: { signIns: ["login.example.com"] } } });
    const deleted = () =>
      state.calls.filter(({ method }) => method === "workspaceApps.remove").map(({ args }) => args[1]);
    await ask();
    const read = screen().getByRole("dialog").textContent;
    for (const said of [
      "Apagar Orders?",
      "de vez",
      "As postagens ficam",
      "login.example.com podem continuar listados",
      "backups",
    ])
      expect(read).toContain(said);
    await press("Cancelar", dialog());
    expect(deleted()).toEqual([]);
    await ask();
    await press("Apagar", dialog());
    expect(deleted()).toEqual(["app-orders"]);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/settings/connectors`);
    expect(document.body.textContent).toContain("Orders foi apagado.");
  });

  test("tells of a service it couldn't log out of", async () => {
    await open(AT, { app: { notLoggedOut: ["mail.example.com"] } });
    await ask();
    await press("Apagar", dialog());
    expect(document.body.textContent).toContain("Não deu para sair de mail.example.com.");
  });

  test("is offered for an Archived app, and not while the whole workspace is being deleted", async () => {
    await open(AT, { app: { listed: { standing: ARCHIVED } } });
    expect(screen().queryByRole("button", { name: "Mais opções" })).not.toBeNull();
    cleanup();
    await open(AT, { app: { listed: { standing: fakePause(["deleting"]) } } });
    expect(screen().queryByRole("button", { name: "Mais opções" })).toBeNull();
  });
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

  const kept = (id: string, over: Partial<WorkspaceAppData> = {}): WorkspaceAppData => ({
    ...{ id, name: "Orders", handle: "orders", mine: true },
    ...{ tables: { bytes: 1, download: null }, files: { count: 1204, bytes: 3 * 1024 ** 3, download: null } },
    ...over,
  });
  const asked = (state: FakeState) =>
    state.calls.filter(({ method }) => method === "imports.prepareApp").map(({ args }) => args.slice(1));

  test("what it keeps is said by table, with the one file of all of it", async () => {
    const { state } = await open(`${AT}?tab=data`, {
      app: {
        tables: [
          { name: "orders", rows: 1240, more: false, bytes: 2 * 1024 ** 2 },
          { name: "order_lines", rows: 100_000, more: true, bytes: 40 * 1024 ** 2 },
          { name: "locked", rows: null, more: false, bytes: 8192 },
        ],
      },
      more: { workspaceAppData: [kept("app-other"), kept("app-orders", { files: null })] },
    });
    expect(screen().getByText("1.240 linhas · 2 MB")).toBeTruthy();
    expect(screen().getByText("Mais de 100.000 linhas · 40 MB")).toBeTruthy();
    await press(/^Preparar o arquivo/);
    expect(asked(state)).toEqual([["app-orders", { what: "tables" }]]);
  });

  test("its files are taken out, all of them or one folder's, a level at a time", async () => {
    const orders = kept("app-orders", { tables: null });
    const { state } = await open(`${AT}?tab=data`, {
      app: {
        files: { count: 1204, bytes: 3 * 1024 ** 3 },
        folders: ["invoices/2026/", "invoices/2025/", "photos/"],
      },
      more: { workspaceAppData: [orders] },
    });
    expect(screen().getByText("1.204 arquivos")).toBeTruthy();
    expect(screen().getByText("3 GB")).toBeTruthy();
    await press("Escolher uma pasta");
    const take = () => dialog().getByRole<HTMLButtonElement>("button", { name: "Baixar esta pasta" });
    expect(take().disabled).toBe(true);
    await press("photos", dialog());
    expect(dialog().getByText("Não há pastas dentro desta.")).toBeTruthy();
    await press(/^Voltar para/, dialog());
    await press("invoices", dialog());
    await press("2026", dialog());
    await act(async () => fireEvent.click(take()));
    await settle(6);
    expect(asked(state)).toEqual([["app-orders", { what: "files", folder: "invoices/2026/" }]]);
    expect(screen().queryByRole("dialog")).toBeNull();
    // One at a time, and it says which.
    expect(screen().getByText("invoices/2026/")).toBeTruthy();
    expect(screen().getByRole<HTMLButtonElement>("button", { name: "Baixar todos os arquivos" }).disabled).toBe(true);
  });

  test("a file it deleted is restored, or all that a search finds once a person says so", async () => {
    const paths = Array.from({ length: 60 }, (_, n) => `reports/${n + 1}.pdf`);
    const { state } = await open(`${AT}?tab=data`, {
      app: {
        deleted: [fakeDeletedFile("invoices/plan.pdf", 0.5, 2048), ...paths.map((path) => fakeDeletedFile(path))],
      },
    });
    const sent = () =>
      state.calls.filter(({ method }) => method === "workspaceApps.restoreFiles").map(({ args }) => args[2]);
    const rows = () => screen().getAllByRole("button", { name: /^Restaurar: / });
    expect(screen().getByText("2 kB · Some hoje")).toBeTruthy();
    expect(rows()).toHaveLength(50);
    await press("Carregar mais");
    expect(rows()).toHaveLength(61);
    await press("Restaurar: invoices/plan.pdf");
    expect(sent()).toEqual([{ id: "deleted-invoices/plan.pdf" }]);
    expect(screen().getByText("1 arquivo restaurado.")).toBeTruthy();
    expect(screen().queryByText("invoices/plan.pdf")).toBeNull();

    await act(async () => fireEvent.change(screen().getByRole("searchbox"), { target: { value: "reports/1" } }));
    await act(async () => new Promise((done) => setTimeout(done, 320)));
    await settle(6);
    expect(rows()).toHaveLength(11);
    await press("Restaurar o que foi encontrado");
    expect(dialog().getByText("Restaurar 11 arquivos?")).toBeTruthy();
    await press("Restaurar", dialog());
    expect(sent().at(-1)).toMatchObject({ find: "reports/1" });
    expect(screen().getByText("Nenhum arquivo apagado tem isso no nome.")).toBeTruthy();
  });

  test("data that didn't pass the server's check isn't read", async () => {
    await open(`${AT}?tab=data`, {
      app: { tables: null, files: { count: 1, bytes: 2048 } },
      more: { workspaceAppData: [kept("app-orders")] },
    });
    expect(screen().getByText(/não passaram em uma verificação de segurança/)).toBeTruthy();
    // Its files are kept apart from its tables, and can still be taken out.
    expect(screen().getByText("1 arquivo")).toBeTruthy();
    expect(screen().getByRole("button", { name: "Baixar todos os arquivos" })).toBeTruthy();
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
