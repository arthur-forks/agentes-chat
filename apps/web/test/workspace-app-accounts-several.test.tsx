import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type WorkspaceAppSeveralLine } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { fileSaver } from "../src/components/artifacts/fileSaver";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { fakeAppVersions } from "./fakes/workspace-app-versions";
import {
  type FakeAppAccess,
  fakeAccountField,
  fakeAccountOfKey,
  fakeAppAccess,
  fakeAppTools,
  fakeFilledAccounts,
} from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

/* Many accounts of one kind that people fill in (ADR 0408 §7): one more, one of them anew, and several from a file. */

const save = fileSaver.save;
afterEach(() => {
  cleanup();
  fileSaver.save = save;
});

const LIST = "/app-manage/orders/accounts/portal";
const NORTH = fakeAccountOfKey("north", { connectedAs: "Client of the north" });
async function open(path: string, access: Partial<FakeAppAccess>, more: Partial<FakeState> = {}) {
  const state = seedState({
    appTools: [fakeAppTools()],
    appVersions: [fakeAppVersions()],
    appAccesses: [fakeAppAccess(access)],
    ...more,
  });
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(2));
  return { state, router, calls };
}
type At = ReturnType<typeof within>;
const dialog = () => within(screen().getByRole("dialog"));
const press = async (name: string | RegExp, at: At = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
const type = (label: string, value: string) =>
  act(async () => fireEvent.change(dialog().getByLabelText(label), { target: { value } }));
const pick = async (label: string, ...names: string[]) => {
  const input = document.querySelector(`[role="dialog"] input[type="file"][aria-label="${label}"]`) as HTMLInputElement;
  await act(async () => fireEvent.change(input, { target: { files: names.map((name) => new File(["x"], name)) } }));
  await settle(3);
};

describe("a collection that people fill in", () => {
  test("is opened from the app's page while it has none, and the first one is asked for its name before its fields", async () => {
    const { calls } = await open("/app-manage/orders", fakeFilledAccounts([]));
    await act(async () => fireEvent.click(screen().getByRole("link", { name: "Adicionar contas: portal" })));
    await settle(8);
    await press("Adicionar uma");
    await type("User", "ana");
    await type("Password", "s3cret-of-ana");
    const connect = () => dialog().getByRole("button", { name: "Conectar" }) as HTMLButtonElement;
    expect(connect().disabled).toBe(true);
    await type("Nome no app", " south ");
    expect(dialog().getByText("3 de 3 preenchidos")).toBeTruthy();
    await press("Conectar", dialog());
    expect(calls("connectAccount")).toEqual([
      [
        "portal",
        { key: "south", over: null, fields: { user: { value: "ana" }, password: { value: "s3cret-of-ana" } } },
      ],
    ]);
    expect(dialog().getByText("Conectada como Client south")).toBeTruthy();
    await press("Pronto", dialog());
    expect(screen().getByText("1 conectada")).toBeTruthy();
    expect(screen().getByText("Client south")).toBeTruthy();
  });

  test("one that stopped comes with its count and is filled in anew by its name, over what it was", async () => {
    const broken = fakeAccountOfKey("south", { why: "app", said: "The password expired", connectedAs: null });
    const { calls } = await open(LIST, fakeFilledAccounts([broken, NORTH]));
    expect(screen().getByText("1 conectada · 1 precisa reconectar")).toBeTruthy();
    await press("Reconectar: south");
    expect(screen().getByRole("dialog", { name: "Reconectar south" })).toBeTruthy();
    expect(dialog().getByText(/The password expired/)).toBeTruthy();
    expect(dialog().queryByLabelText("Nome no app")).toBeNull();
    await press("Mudar: Password", dialog());
    await type("Password", "another");
    await press("Reconectar", dialog());
    expect(calls("connectAccount")).toEqual([
      [
        "portal",
        { key: "south", over: "over south", fields: { user: { keep: true }, password: { value: "another" } } },
      ],
    ]);
  });

  test("a name that is taken is said, and what was typed stays", async () => {
    await open(LIST, fakeFilledAccounts([NORTH]));
    await press("Adicionar uma");
    await type("Nome no app", "north");
    await type("User", "ana");
    await type("Password", "s3cret-of-ana");
    await press("Conectar", dialog());
    expect(dialog().getByText("Já existe uma conta com este nome. Escolha outro.")).toBeTruthy();
    expect((dialog().getByLabelText("User") as HTMLInputElement).value).toBe("ana");
  });
});

describe("several from a file", () => {
  const LINES: WorkspaceAppSeveralLine[] = [
    { kind: "read", total: 5, unnamed: 1 },
    { kind: "had", row: 2, key: "north" },
    { kind: "connected", row: 3, key: "south", unchecked: false },
    { kind: "failed", row: 4, key: "east", refusal: null, check: { why: "failed", said: "401: no such user" } },
    { kind: "wait" },
    {
      ...{ kind: "failed", row: 7, key: "" },
      refusal: { code: "workspace_app.account_field_missing", params: { field: "password" } },
      check: null,
    },
  ];
  const SIGNS = {
    columns: ["key", "User", "Password", "Company", "Company password"],
    form: {
      over: null,
      fields: [
        fakeAccountField("user", { label: "User", kind: "plain" }),
        fakeAccountField("password", { label: "Password" }),
        fakeAccountField("company", { label: "Company", kind: "certificate", takes: null }),
      ],
    },
  };
  const start = async (several: FakeAppAccess["several"]) => {
    const opened = await open(LIST, { ...fakeFilledAccounts([NORTH], SIGNS), several });
    await press("Adicionar várias");
    await pick("Arquivo CSV", "clients.csv");
    await pick("Arquivos dos certificados", "south.pfx", "east.pfx");
    await press("Adicionar todas", dialog());
    return opened;
  };

  test("the empty file has the server's columns, and nothing is sent before a file is picked", async () => {
    const saved: { url: string; name: string }[] = [];
    fileSaver.save = (url, name) => void saved.push({ url, name });
    await open(LIST, fakeFilledAccounts([]));
    await press("Adicionar várias");
    expect((dialog().getByRole("button", { name: "Adicionar todas" }) as HTMLButtonElement).disabled).toBe(true);
    await press("Baixar o arquivo vazio", dialog());
    expect(saved.map(({ name }) => name)).toEqual(["portal.csv"]);
    const bytes = new Uint8Array(await (await fetch(saved[0]?.url ?? "")).arrayBuffer());
    // Portuguese writes 1,5, so its spreadsheets split columns at a semicolon.
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)).toBe("\uFEFFkey;User;Password\r\n");
  });

  test("ends with what came of each, and the lines that failed by their row with the reason", async () => {
    const { calls } = await start({ lines: [...LINES, { kind: "over", stopped: null }] });
    expect(calls("addAccounts")).toEqual([["portal", "clients.csv", "south.pfx", "east.pfx"]]);
    const said = dialog();
    for (const line of [
      "1 conectada",
      "2 não foram conectadas",
      "1 já estava lá e ficou como estava",
      "1 não foi tentada",
      "1 certificado não é citado em nenhuma linha",
      "Linha 4",
      "401: no such user",
      "Linha 7",
      "Sem nome",
      "Password: Todo campo precisa de alguma coisa.",
    ])
      expect(said.getByText(line)).toBeTruthy();
    expect(said.getByText("north")).toBeTruthy();
    await press("Pronto", said);
    expect(screen().getByText("Client south")).toBeTruthy();
  });

  test("while it goes, says that closing the page stops it, and only Stop ends it", async () => {
    const { calls } = await start({ lines: LINES, goes: true });
    expect(dialog().getByText("Fechar esta página interrompe. O que já estiver conectado fica.")).toBeTruthy();
    expect(dialog().getByRole("meter", { name: "Adicionar várias" }).getAttribute("aria-valuetext")).toBe("4 de 5");
    expect((dialog().getByRole("button", { name: "Fechar" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => fireEvent.keyDown(screen().getByRole("dialog"), { key: "Escape" }));
    await settle(3);
    await press("Parar", dialog());
    expect(dialog().getByText("1 não foi tentada")).toBeTruthy();
    // The files are still there, to go on with.
    await press("Adicionar um arquivo de novo", dialog());
    await press("Adicionar todas", dialog());
    expect(calls("addAccounts")).toHaveLength(2);
  });

  test("a file refused as a whole says why, over the files that were picked", async () => {
    const quote = new ApiError(400, "workspace_app.accounts_file_quote", "A quote is open", { row: 12 });
    const { calls } = await start({ lines: [], refused: quote });
    expect(dialog().getByText(/linha 12/)).toBeTruthy();
    expect(dialog().getByDisplayValue("clients.csv")).toBeTruthy();
    await press("Adicionar todas", dialog());
    expect(calls("addAccounts")).toHaveLength(2);
  });

  test("one that stopped before its end says why, over what came of it", async () => {
    const refusal = { code: "workspace_app.accounts_no_answer" };
    await start({ lines: [...LINES, { kind: "over", stopped: refusal }] });
    expect(dialog().getByText(/ficou sem resposta muitas vezes/)).toBeTruthy();
  });
});
