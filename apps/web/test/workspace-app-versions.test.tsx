import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { WorkspaceAppVersion, WorkspaceAppVersionChange, WorkspaceAppWentLive } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, type FakeState, ORG_ID, seedState } from "./fake-api";
import {
  type FakeAppVersions,
  fakeAppVersions,
  fakeNotRebuilt,
  fakeRebuilt,
  fakeVersion,
} from "./fakes/workspace-app-versions";
import { ARCHIVED, fakeAppAccess, fakePause, fakeReachRequest, fakeWorkspaceApp } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

async function open(path: string, app: Partial<FakeAppVersions> = {}, more: Partial<FakeState> = {}) {
  const state = seedState({ appVersions: [fakeAppVersions(app)], ...more });
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(1));
  return { state, router, calls, app: state.appVersions?.[0] as FakeAppVersions };
}
const press = async (name: string | RegExp, at: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(8);
};
const dialog = () => within(screen().getByRole("dialog"));
const API = { id: "host:api.example.com", kind: "host", host: "api.example.com" } as const;
const links = () => screen().getAllByRole("link");
const linkTo = (name: string | RegExp) => screen().getByRole("link", { name }).getAttribute("href");

describe("making a Version live (ADR 0403 §6)", () => {
  test("the dialog says what changes, and the click names the Version it showed as live", async () => {
    const { calls } = await open("/app-versions/orders/8");
    await press("Colocar no ar");
    const said = dialog();
    expect(said.getByText("Ela entra no lugar da Versão 7 para todos que usam Orders.")).toBeTruthy();
    expect(said.getByText(/Ferramenta: Cancel an order/)).toBeTruthy();
    expect(said.getByText(/1 mudança nas tabelas roda antes/)).toBeTruthy();
    await press("Colocar no ar", said);
    expect(calls("makeLive")).toEqual([["orders", 8, 7]]);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(screen().queryByRole("button", { name: "Colocar no ar" })).toBeNull();
  });

  test("another went live meanwhile: nothing happens, and it says what changes now", async () => {
    const { calls } = await open("/app-versions/orders/8", { overtakenBy: 6 });
    await press("Colocar no ar");
    await press("Colocar no ar", dialog());
    const said = dialog();
    expect(said.getByRole("alert").textContent).toContain("A Versão 6 entrou no ar depois que você abriu isto");
    // Said once: a toast as well would lie over the button on a narrow screen.
    expect(screen().queryAllByText(/^Outra Versão entrou no ar/)).toHaveLength(0);
    expect(said.getByText("Ela entra no lugar da Versão 6 para todos que usam Orders.")).toBeTruthy();
    await press("Colocar no ar", said);
    expect(calls("makeLive")).toEqual([
      ["orders", 8, 7],
      ["orders", 8, 6],
    ]);
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("going back says what leaves with it and that the data stays", async () => {
    const { calls } = await open("/app-versions/orders/6");
    await press("Voltar para ela");
    const said = dialog();
    expect(said.getByText("Todos que usam Orders voltam para ela, saindo da Versão 7.")).toBeTruthy();
    expect(said.getByText("Versão 7: Sort the orders by date")).toBeTruthy();
    expect(said.getByText(/^1 mudança posterior nas tabelas/)).toBeTruthy();
    expect(said.getByText(/^Voltar não desfaz nada nos dados/)).toBeTruthy();
    await press("Voltar para ela", said);
    expect(calls("makeLive")).toEqual([["orders", 6, 7]]);
  });

  test("a change to the data that failed stays in the dialog, naming its file", async () => {
    await open("/app-versions/orders/8", {
      went: { state: "not_live", problem: { why: "source", text: "no such table", file: "migrations/0002_a.sql" } },
    });
    await press("Colocar no ar");
    await press("Colocar no ar", dialog());
    expect(dialog().getByRole("alert").textContent).toContain("migrations/0002_a.sql");
    expect(dialog().getByRole("button", { name: "Colocar no ar" })).toBeTruthy();
  });

  test("it may be closed while it goes live, and how that ended is told all the same", async () => {
    let answer = (_: WorkspaceAppWentLive) => {};
    const { app } = await open("/app-versions/orders/8");
    app.wait = new Promise((resolve) => {
      answer = resolve;
    });
    await press("Colocar no ar");
    await press("Colocar no ar", dialog());
    await press("Fechar", dialog());
    expect(screen().queryByRole("dialog")).toBeNull();
    answer({ state: "not_live", problem: { why: "server", text: "busy" } });
    await settle(8);
    expect(screen().getByText(/^A mudança nos dados não passou/)).toBeTruthy();
  });

  test("it names the files that change the tables, and what agents lose until it is approved", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const does = { from: "read" as const, to: "external" as const };
    const changed = {
      what: "tool",
      change: "changed",
      name: "orders.list",
      title: "List",
      agents: true,
      does,
    } as const;
    const version = fakeVersion(8, { ...ready, changes: [changed], endsForAgents: ["orders.list"] });
    await open("/app-versions/orders/8", { versions: [version, ...others] });
    await press("Colocar no ar");
    expect(dialog().getByText("0002_cancelled.sql")).toBeTruthy();
    expect(dialog().getByText("Os agentes perdem ela até isto ser aprovado")).toBeTruthy();
    // It opened from the page that has the source.
    expect(dialog().queryByRole("link", { name: "Ler o código dela" })).toBeNull();
  });

  test("what is in flight says whether it moves, and goes as the person chooses for each", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const executions = [
      { name: "renew", count: 12, halted: 0, moves: true },
      { name: "remind", count: 1, halted: 2, moves: false },
      { name: "import", count: 3, halted: 0, moves: null },
    ];
    const { calls } = await open("/app-versions/orders/8", {
      versions: [fakeVersion(8, { ...ready, executions, tables: { runs: [], stays: [], problem: null } }), ...others],
    });
    await press("Colocar no ar");
    const said = dialog();
    const part = within(said.getByRole("heading", { name: "Execuções em andamento" }).parentElement as HTMLElement);
    const line = (name: RegExp) => within(part.getByText(name).closest("li") as HTMLElement);
    expect(line(/^import: 3 execuções/).queryByRole("checkbox")).toBeNull();
    expect(line(/^import/).getByText(/A Versão 8 não faz mais este trabalho/)).toBeTruthy();
    expect(part.getByText(/^2 execuções paradas ficam como estão/)).toBeTruthy();
    // The tables stay as they are, so nothing is in danger.
    expect(part.queryByText(/^As tabelas mudam/)).toBeNull();
    const box = (name: RegExp) => line(name).getByRole("checkbox");
    expect(box(/^renew: 12/).getAttribute("aria-checked")).toBe("true");
    expect(box(/^remind: 1 execução/).getAttribute("aria-checked")).toBe("false");
    await act(async () => fireEvent.click(box(/^renew/)));
    await press("Colocar no ar", said);
    expect(calls("makeLive")).toEqual([["orders", 8, 7, { renew: false }]]);
  });

  test("where the tables change it warns of what stays behind, and offers to move them all", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const executions = [
      { name: "renew", count: 12, halted: 0, moves: false },
      { name: "remind", count: 1, halted: 0, moves: false },
      { name: "import", count: 3, halted: 0, moves: null },
    ];
    const { calls } = await open("/app-versions/orders/8", {
      versions: [fakeVersion(8, { ...ready, executions }), ...others],
    });
    await press("Colocar no ar");
    expect(dialog().getByText(/^As tabelas mudam e 16 execuções ficam no código antigo/)).toBeTruthy();
    await press("Passar todas", dialog());
    // Those the new Version can't take on.
    expect(dialog().getByText(/^As tabelas mudam e 3 execuções/)).toBeTruthy();
    expect(dialog().queryByRole("button", { name: "Passar todas" })).toBeNull();
    await press("Colocar no ar", dialog());
    expect(calls("makeLive")).toEqual([["orders", 8, 7, { renew: true, remind: true }]]);
  });

  test("what has to be approved first is said first, with no button to make it live", async () => {
    const waits = fakeVersion(8, {
      state: "waits",
      waitsFor: [
        { kind: "host", name: "api.example.com" },
        { kind: "host", name: null },
      ],
    });
    await open("/app-versions/orders/8", { versions: [waits, fakeVersion(7, { state: "live" })] });
    const parts = screen().getAllByRole("heading", { level: 3 });
    expect(parts[0]?.textContent).toBe("Para aprovar antes");
    expect(screen().getByText("Endereço: api.example.com")).toBeTruthy();
    expect(screen().getByText("Qualquer site público")).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Colocar no ar" })).toBeNull();
  });

  test("it says which outside addresses it adds, changes and drops", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const changes = [
      { what: "host", change: "added", name: "api.example.com", postReads: false },
      { what: "host", change: "added", name: null, postReads: false },
      { what: "host", change: "changed", name: "search.example.com", postReads: true },
      { what: "host", change: "removed", name: "old.example.com", postReads: false },
    ] as const;
    await open("/app-versions/orders/8", {
      versions: [fakeVersion(8, { ...ready, changes: [...changes] }), ...others],
    });
    await press("Colocar no ar");
    const under = (heading: string) =>
      [...(dialog().getByRole("heading", { name: heading }).parentElement?.querySelectorAll("li") ?? [])].map(
        (one) => one.textContent,
      );
    expect(under("Novo")).toEqual(["Endereço: api.example.com", "Qualquer site público"]);
    expect(under("Mudou")[0]).toContain("Endereço: search.example.com");
    expect(under("Mudou")[0]).toContain("só pede dados");
    expect(under("Retirado")).toEqual(["Endereço: old.example.com"]);
  });

  test("it says which addresses outside services call open, change and end", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const changes: WorkspaceAppVersionChange[] = [
      { what: "webhook", change: "added", name: "orders", methods: ["GET", "POST"], signed: true },
      {
        what: "webhook",
        change: "changed",
        name: "shop",
        methods: { added: ["PUT"], removed: [] },
        signed: { from: true, to: false },
      },
      { what: "webhook", change: "removed", name: "old", methods: ["POST"], signed: true },
    ];
    const opens = [{ webhook: "orders", methods: ["GET", "POST"], unsigned: false }];
    await open("/app-versions/orders/8", {
      versions: [fakeVersion(8, { ...ready, opens, changes }), ...others],
    });
    await press("Colocar no ar");
    const said = dialog()
      .getAllByRole("listitem")
      .map((one) => one.textContent ?? "");
    // What is new is said once, with what a GET means for whoever has the address.
    expect(said.filter((one) => one.includes("Webhook: orders"))).toHaveLength(1);
    expect(said.find((one) => one.includes("orders"))).toContain("roda o código do app para quem tiver o endereço");
    expect(said.find((one) => one.includes("shop"))).toContain("Ninguém verifica quem chama");
    expect(said.find((one) => one.includes("old"))).toBeTruthy();
  });

  test("it says when its code runs by itself from then on, in the zone of each, and what it did until now", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const nine = { cron: "0 9 * * 1-5", timezone: "America/Sao_Paulo" };
    const eight = { cron: "0 8 * * *", timezone: "Europe/Lisbon" };
    const changes: WorkspaceAppVersionChange[] = [
      { what: "schedule", change: "added", name: "morning", timing: nine },
      { what: "schedule", change: "changed", name: "shelves", timing: { from: eight, to: { every: 7_200_000 } } },
      { what: "schedule", change: "removed", name: "old", timing: eight },
    ];
    const starts = [
      { schedule: "morning", timing: nine, was: null, off: false },
      { schedule: "shelves", timing: { every: 7_200_000 }, was: eight, off: true },
    ];
    await open("/app-versions/orders/8", {
      versions: [fakeVersion(8, { ...ready, starts, changes }), ...others],
    });
    await press("Colocar no ar");
    const said = dialog()
      .getAllByRole("listitem")
      .map((one) => (one.textContent ?? "").replaceAll("\u00a0", " "));
    const of = (name: string) => said.filter((one) => one.includes(name));
    // Each is said once, whether it is new or changed.
    expect(of("morning")).toHaveLength(1);
    expect(of("morning")[0]).toContain("De segunda a sexta, às 09:00 (horário de Brasília)");
    expect(of("shelves")).toHaveLength(1);
    expect(of("shelves")[0]).toMatch(/A cada 2 horas.*Todos os dias, às 08:00.*desligad/i);
    expect(of("old")[0]).toContain("Agendamento: old");
  });

  test("it says what stops for a moment, what starts and what ends for good", async () => {
    const [ready, ...others] = fakeAppVersions().versions;
    const listeners: WorkspaceAppVersion["listeners"] = [
      { listener: "whatsapp", keys: 3, does: "restarts" },
      { listener: "prices", keys: 0, does: "starts" },
      { listener: "stock", keys: 1, does: "stops" },
    ];
    await open("/app-versions/orders/8", {
      versions: [fakeVersion(8, { ...ready, listeners }), ...others],
    });
    await press("Colocar no ar");
    const said = dialog()
      .getAllByRole("listitem")
      .map((one) => one.textContent ?? "");
    expect(said.find((one) => one.includes("whatsapp"))).toContain("3 dele param por um instante e ligam de novo");
    expect(said.find((one) => one.includes("prices"))).toContain("fica rodando o tempo todo");
    expect(said.find((one) => one.includes("stock"))).toContain("Ele desliga de vez");
  });

  test("what it waits for is decided on its page, where the app asks for that", async () => {
    const request = fakeReachRequest({ id: "ask-8", version: 8, pieces: [API] });
    const waits = fakeVersion(8, {
      state: "waits",
      waitsFor: [{ kind: "host", name: "api.example.com" }],
      request: "ask-8",
    });
    const { calls } = await open(
      "/app-versions/orders/8",
      { versions: [waits, fakeVersion(7, { state: "live" })] },
      { appAccesses: [fakeAppAccess({ request })] },
    );
    expect(screen().queryByText("Para aprovar antes")).toBeNull();
    await press("Aprovar");
    expect(calls("decideRequest")).toEqual([["ask-8", [{ id: "host:api.example.com" }]]]);
  });

  test("going back to one whose address was taken back asks for it, right in the dialog", async () => {
    const [ready, live, old] = fakeAppVersions().versions;
    const waits = {
      state: "waits",
      waitsFor: [{ kind: "host" as const, name: "api.example.com" }],
      mayAsk: true,
      executions: [{ name: "renew", count: 12, halted: 0, moves: false }],
    } as const;
    const request = fakeReachRequest({ id: "ask-6", version: 6, pieces: [API] });
    const { calls } = await open(
      "/app-versions/orders/6",
      {
        versions: [ready, live, { ...old, ...waits, waitsFor: [...waits.waitsFor] }] as FakeAppVersions["versions"],
        went: { state: "asked", request: "ask-6" },
      },
      { appAccesses: [fakeAppAccess({ request })] },
    );
    await press("Pedir aprovação");
    expect(dialog().getByText("Endereço: api.example.com")).toBeTruthy();
    await press("Pedir aprovação", dialog());
    expect(calls("makeLive")).toEqual([["orders", 6, 7]]);
    expect(dialog().getByText("Ele pode chamar api.example.com")).toBeTruthy();
    expect(dialog().getByRole("button", { name: "Aprovar" })).toBeTruthy();
    // Approving makes it live as it declares, so nothing is there to choose.
    expect(dialog().getByText(/^renew: 12 execuções/)).toBeTruthy();
    expect(dialog().queryByRole("checkbox", { name: /^Passar/ })).toBeNull();
    expect(dialog().queryByRole("button", { name: "Pedir aprovação" })).toBeNull();
  });

  test("a Paused app takes one, but not in a workspace on hold, and an Archived one doesn't", async () => {
    const offers = async (standing: FakeAppVersions["standing"]) => {
      await open("/app-versions/orders/8", { standing });
      const button = screen().queryByRole("button", { name: "Colocar no ar" });
      cleanup();
      return button !== null;
    };
    expect(await offers(fakePause(["outdated", "person"]))).toBe(true);
    expect(await offers(fakePause(["person", "workspace_hold"]))).toBe(false);
    expect(await offers(ARCHIVED)).toBe(false);
  });

  test("whoever may only have it changed reads it, and makes nothing live", async () => {
    await open("/app-versions/orders/8", { manages: false });
    expect(screen().getByText(/Ferramenta: Cancel an order/)).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Colocar no ar" })).toBeNull();
    cleanup();
    await open("/app-versions/orders", { manages: false });
    expect(screen().queryByRole("switch")).toBeNull();
  });
});

describe("an app's Versions, listed (ADR 0403 §13)", () => {
  test("the newest first with where each stands, and older ones once asked for", async () => {
    const versions = Array.from({ length: 40 }, (_, i) => fakeVersion(40 - i, { state: i === 0 ? "live" : "past" }));
    await open("/app-versions/orders", { live: 40, versions });
    const listed = () => links().filter((link) => /^Versão \d+$/.test(link.textContent ?? ""));
    expect(listed()).toHaveLength(30);
    expect(listed()[0]?.textContent).toBe("Versão 40");
    expect(screen().getAllByText("No ar")).toHaveLength(1);
    await press("Mostrar Versões mais antigas");
    expect(listed()).toHaveLength(40);
    expect(screen().queryByRole("button", { name: "Mostrar Versões mais antigas" })).toBeNull();
  });

  test("its owner has new ones go live by themselves", async () => {
    const { app } = await open("/app-versions/orders");
    const alone = screen().getByRole("switch");
    expect(alone.getAttribute("aria-checked")).toBe("false");
    await act(async () => fireEvent.click(alone));
    await settle(6);
    expect(app.alone).toBe(true);
    expect(screen().getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });
});

describe("a Version's source (ADR 0403 §13)", () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ path: `lib/part-${i}.ts`, size: 100, change: null }));
  const source = () => within(screen().getByRole("region", { name: /^Código/ }));

  test("hundreds of files show the first and a count, one is found by name, and only the changed ones show", async () => {
    const files = [...many, { path: "page.tsx", size: 5120, change: "changed" as const }];
    await open("/app-versions/orders/8", { versions: [fakeVersion(8, { state: "ready", files })] });
    expect(source().getAllByRole("link").length).toBeLessThan(30);
    expect(source().getByRole("button", { name: "Mostrar todos os 300" })).toBeTruthy();
    fireEvent.change(source().getByRole("searchbox"), { target: { value: "part-299" } });
    await settle(3);
    expect(source().getAllByRole("link")).toHaveLength(1);
    fireEvent.change(source().getByRole("searchbox"), { target: { value: "" } });
    await act(async () => fireEvent.click(source().getByRole("radio", { name: "Só os que mudaram" })));
    await settle(3);
    expect(source().getAllByRole("link")).toHaveLength(1);
  });

  const side = (version: number, text: string | null, cut = false) => ({ version, size: 2048, text, cut });
  const file = (now: ReturnType<typeof side> | null, before: ReturnType<typeof side> | null) =>
    open("/app-versions/orders/8?file=index.ts", {
      versions: [fakeVersion(8, { state: "ready", texts: { "index.ts": { now, before } } }), fakeVersion(7)],
    });

  test("a file opens against the live one with what didn't change folded, and as it is", async () => {
    const lines = Array.from({ length: 60 }, (_, i) => `const line${i} = ${i};`);
    const was = lines.with(30, "const old = true;");
    await file(side(8, lines.join("\n")), side(7, was.join("\n")));
    expect(screen().getByText("const old = true;")).toBeTruthy();
    expect(screen().getByText("const line30 = 30;")).toBeTruthy();
    expect(screen().queryByText("const line5 = 5;")).toBeNull();
    expect(screen().getByText("27 linhas iguais")).toBeTruthy();
    await act(async () => fireEvent.click(screen().getByRole("radio", { name: "Como está" })));
    await settle(3);
    expect(screen().getByText("const line5 = 5;")).toBeTruthy();
    expect(screen().queryByText("const old = true;")).toBeNull();
    expect(linkTo("Versão 8")).toBe(`/org/${ORG_ID}/app-versions/orders/8`);
  });

  test("two that read the same but aren't are never called the same file", async () => {
    await file(side(8, "const a = 1;\r\n"), side(7, "const a = 1;\n"));
    expect(screen().getByText("O que aparece aqui é igual nas duas.")).toBeTruthy();
    cleanup();
    await file(side(8, "row", true), side(7, "row", true));
    expect(screen().getByText("O que aparece aqui é igual nas duas.")).toBeTruthy();
    expect(screen().getByText(/^Este arquivo continua/)).toBeTruthy();
    cleanup();
    await file(side(8, "const a = 1;"), side(7, "const a = 1;"));
    expect(screen().getByText("O arquivo é igual nas duas.")).toBeTruthy();
  });

  test("one that isn't text says so, and a long one goes on where it is asked to", async () => {
    await file(side(8, null), side(7, null));
    expect(screen().getByText("Este arquivo não é texto.")).toBeTruthy();
    cleanup();
    const lines = Array.from({ length: 1500 }, (_, i) => `row ${i}`);
    await file(side(8, lines.join("\n"), true), null);
    expect(screen().queryByText("row 1400")).toBeNull();
    await press("Mostrar mais linhas");
    expect(screen().getByText("row 1400")).toBeTruthy();
    expect(screen().getByText(/^Este arquivo continua/)).toBeTruthy();
  });
});

describe("over an app's page, a Version that waits to go live", () => {
  const strip = (over: Parameters<typeof fakeWorkspaceApp>[0]) =>
    open(
      "/apps/orders",
      {},
      { openedApps: [fakeWorkspaceApp({ app: { ...fakeWorkspaceApp().app, draft: false }, ready: 8, ...over })] },
    );

  test("its owner makes it live from there, and whoever has it changed is led to what changes", async () => {
    const { calls } = await strip({ manages: true });
    expect(screen().getByText("A Versão 8 está pronta")).toBeTruthy();
    await press("Colocar no ar");
    expect(dialog().getByRole("link", { name: "Ler o código dela" }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/app-versions/orders/8`,
    );
    await press("Colocar no ar", dialog());
    expect(calls("makeLive")).toEqual([["orders", 8, 7]]);
    cleanup();
    await strip({ manages: false });
    expect(screen().queryByRole("button", { name: "Colocar no ar" })).toBeNull();
    expect(linkTo("Ver o que muda")).toBe(`/org/${ORG_ID}/app-versions/orders/8`);
  });

  test("it stands before what the app asks, and only one line shows", async () => {
    await strip({ manages: true, asks: true });
    expect(screen().getByText("A Versão 8 está pronta")).toBeTruthy();
    expect(screen().queryByRole("button", { name: "Ver o pedido" })).toBeNull();
  });

  test("whoever only uses the app is offered no Versions", async () => {
    const { viewer } = fakeWorkspaceApp();
    await strip({ viewer: { ...viewer, level: "use" }, ready: null });
    expect(screen().queryByRole("link", { name: "Versões" })).toBeNull();
  });
});

describe("a reply's card of an app, once its Version is ready (ADR 0412)", () => {
  const card = { appId: "app-orders", name: "Orders", version: 8, shared: true };
  const reply = (over: Record<string, unknown>) => {
    const { messages, me } = seedState();
    messages.push({
      id: "m-app",
      channelId: ENG_ID,
      threadId: null,
      author: { type: "agent", id: ADA_ID },
      body: "Pronto.",
      mentionedAgentIds: [],
      agentRunId: "r-app",
      createdAt: new Date().toISOString(),
      meta: { workspaceApps: [{ ...card, forUserId: me?.user.id, ...over }] },
    } as never);
    return open(`/c/${ENG_ID}`, {}, { messages });
  };

  test("the person it was made for makes it live right there", async () => {
    const { calls } = await reply({ state: "ready" });
    expect(screen().getByText("Versão 8, pronta")).toBeTruthy();
    await press("Colocar no ar");
    await press("Colocar no ar", dialog());
    expect(calls("makeLive")).toEqual([["app-orders", 8, 7]]);
  });

  test("what failed for a reason that passes is tried again with the Version that was kept", async () => {
    await reply({ state: "failed", code: "workspace_app.data_later", version: 7, kept: 8 });
    await press("Tentar de novo");
    expect(dialog().getByText("Colocar a Versão 8 no ar?")).toBeTruthy();
  });
});

describe("the live Version built again for a newer App kit (ADR 0403 §10)", () => {
  const list = async (over: Partial<FakeAppVersions>, builder = true) => {
    const talk = builder ? { builder: { id: ADA_ID, name: "Ada", handle: "ada" } } : {};
    const app = { ...fakeWorkspaceApp().app, id: "app-orders", handle: "orders", name: "Orders" };
    return open("/app-versions/orders", over, { openedApps: [fakeWorkspaceApp({ app, manages: true, talk })] });
  };

  test("the one it made is offered, until when the live one works is said, and nothing goes live by itself", async () => {
    const { calls, app } = await list(fakeRebuilt());
    const said = within(screen().getByRole("note"));
    expect(said.getByText(/^Orders tem uma atualização pronta para entrar no ar/)).toBeTruthy();
    expect(screen().getByRole("note").textContent).toContain("A Versão no ar funciona até 20 de dezembro de 2027.");
    expect(said.getByRole("link").getAttribute("href")).toBe(`/org/${ORG_ID}/app-versions/orders/9`);
    expect(screen().getByText(/^Refeita pelo agentes.chat/)).toBeTruthy();
    expect([calls("makeLive"), app.live]).toEqual([[], 7]);
  });

  test("one that couldn't be built says what broke, and a press asks the builder to fix it", async () => {
    const { state, router } = await list(fakeNotRebuilt());
    expect(screen().getByRole("note").textContent).toContain("Orders precisa de um conserto antes de ser atualizado");
    expect(screen().getByText(/line 40: Module/, { selector: "pre" })).toBeTruthy();
    await press("Pedir a Ada para corrigir");
    const asked = state.calls.filter((c) => c.method === "workspaceApps.askToFix").map((c) => c.args);
    expect(asked).toEqual([[ORG_ID, "app-orders", { rebuild: true }]]);
    expect(router.state.location.pathname).toStartWith(`/org/${ORG_ID}/apps/`);
  });

  test("with no agent that builds the app, it still says what broke", async () => {
    await list(fakeNotRebuilt(), false);
    expect(screen().getByText(/line 12: Property/, { selector: "pre" })).toBeTruthy();
    expect(screen().queryByRole("button", { name: /para corrigir/ })).toBeNull();
  });
});
