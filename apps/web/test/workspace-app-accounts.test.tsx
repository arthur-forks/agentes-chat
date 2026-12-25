import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import {
  ApiError,
  type WorkspaceAppAccount,
  type WorkspaceAppAccountField,
  type WorkspaceAppAccountItem,
} from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, type FakeState, ORG_ID, seedState } from "./fake-api";
import { fakeAppVersions } from "./fakes/workspace-app-versions";
import {
  type FakeAppAccess,
  type FakeAppTools,
  fakeAccountField,
  fakeAccountPiece,
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeAppHost,
  fakeAppTools,
  fakeCertificate,
  fakeReachRequest,
  fakeWorkspaceApp,
  READY,
} from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "userActivation");
});

/* An account a Workspace app uses, connected in the product's one dialog from the places it opens (ADR 0408 §7). */

const KEPT = { item: null, vault: false, by: null };
const ANA = { id: "u-ana", name: "Ana Souza" };
/** An account someone filled in before, with a field typed and one that uses their Vault item. */
const filledIn = (over: Partial<WorkspaceAppAccount> = {}) =>
  fakeAppAccount("shop", {
    state: "connected",
    connectedAs: "The shop of Ana",
    connectedBy: ANA,
    mayDisconnect: true,
    form: {
      over: "c-1",
      fields: [
        fakeAccountField("user", { label: "User", kind: "plain", readable: true, takes: "username", kept: KEPT }),
        fakeAccountField("password", { label: "Password", kept: { item: null, vault: true, by: ANA } }),
      ],
    },
    ...over,
  });
const ITEMS: WorkspaceAppAccountItem[] = [
  { id: "vi-1", title: "Shop login", username: "ana@example.com", hasSecret: true, personal: false },
  { id: "vi-2", title: "A key", username: null, hasSecret: true, personal: true },
] as WorkspaceAppAccountItem[];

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
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(2));
  return { state, router, calls };
}
const manage = (held: WorkspaceAppAccount[], { access, ...more }: Opened = {}) =>
  open("/app-manage/orders", { access: { ...fakeAccounts(...held), ...access }, ...more });
type At = ReturnType<typeof within>;
const press = async (name: string | RegExp, at: At = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
const type = (label: string | RegExp, value: string) =>
  act(async () => fireEvent.change(dialog().getByLabelText(label), { target: { value } }));
const pick = async (from: HTMLElement, name: string | RegExp) => {
  await act(async () => fireEvent.keyDown(from, { key: "Enter" }));
  await settle(3);
  await act(async () => fireEvent.click(screen().getByRole("option", { name })));
  await settle(3);
};
const dialog = () => within(screen().getByRole("dialog"));
const disabled = (name: string) => (dialog().getByRole("button", { name }) as HTMLButtonElement).disabled;

describe("connecting an account from the app's manage page", () => {
  test("each field is filled, the app's check says who it is, and what was typed goes only in that call", async () => {
    const { calls, state } = await manage([fakeAppAccount("shop")]);
    await press("Conectar: shop");
    // Where the secrets go and what the app's code gets are read before anything is typed.
    expect(dialog().getByText(/vão só para api\.example\.com/)).toBeTruthy();
    expect(dialog().getAllByText("O app pode ler isto")).toHaveLength(1);
    expect(dialog().getByText("0 de 2 preenchidos")).toBeTruthy();
    expect(dialog().getByLabelText("Password").getAttribute("type")).toBe("password");
    await type("User", "ana");
    expect(disabled("Conectar")).toBe(true);
    await type("Password", "s3cret-of-ana");
    await press("Conectar", dialog());
    expect(calls("connectAccount")).toEqual([
      ["shop", { over: null, fields: { user: { value: "ana" }, password: { value: "s3cret-of-ana" } } }],
    ]);
    expect(dialog().getByText("Conectada como The shop of Ana")).toBeTruthy();
    expect(JSON.stringify(state.calls.filter((c) => c.method !== "workspaceApps.connectAccount"))).not.toContain(
      "s3cret-of-ana",
    );
    expect(document.body.innerHTML).not.toContain("s3cret-of-ana");
    await press("Pronto", dialog());
    expect(screen().getByText(/Conectada como The shop of Ana/)).toBeTruthy();
    expect(screen().getByRole("button", { name: "Substituir: shop" })).toBeTruthy();
  });

  test("one Vault item fills the user and the password, and only its name is seen", async () => {
    const { calls } = await manage([fakeAppAccount("shop")], { more: { accountItems: ITEMS } });
    await press("Conectar: shop");
    await pick(dialog().getByRole("combobox", { name: "Preencher com um item do Cofre" }), /Shop login/);
    expect(dialog().getByText("2 de 2 preenchidos")).toBeTruthy();
    await press("Conectar", dialog());
    expect(calls("connectAccount")).toEqual([
      ["shop", { over: null, fields: { user: { item: "vi-1" }, password: { item: "vi-1" } } }],
    ]);
  });

  test("a check that fails keeps what was typed and says what it answered, and it can be connected without one", async () => {
    const { calls } = await manage([fakeAppAccount("shop")], {
      access: { check: () => ({ why: "failed", said: "Wrong password" }) },
    });
    await press("Conectar: shop");
    await type("User", "ana");
    await type("Password", "wrong-one");
    await press("Conectar", dialog());
    expect(dialog().getByText("Wrong password")).toBeTruthy();
    expect((dialog().getByLabelText("Password") as HTMLInputElement).value).toBe("wrong-one");
    expect(dialog().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    await press("Conectar sem a verificação", dialog());
    expect(calls("connectAccount")[1]).toEqual([
      "shop",
      { over: null, fields: { user: { value: "ana" }, password: { value: "wrong-one" } }, unchecked: true },
    ]);
    // Nothing said who it is, so whoever connected it is named.
    expect(dialog().getByText("Conectada por Walter Neto")).toBeTruthy();
  });

  test("a key of many lines pasted in keeps its lines", async () => {
    const { calls } = await manage([
      fakeAppAccount("shop", { form: { over: null, fields: [fakeAccountField("key")] } }),
    ]);
    await press("Conectar: shop");
    await act(async () =>
      fireEvent.paste(dialog().getByLabelText("key"), {
        clipboardData: { getData: () => "line one\nline two\n" },
      }),
    );
    await press("Conectar", dialog());
    expect(calls("connectAccount")).toEqual([
      ["shop", { over: null, fields: { key: { value: "line one\nline two" } } }],
    ]);
  });
});

describe("a certificate", () => {
  const field = (over: Partial<WorkspaceAppAccountField> = {}) =>
    fakeAccountField("company", { label: "Company certificate", kind: "certificate", takes: null, ...over });
  const choose = async (file: File, at = 0) => {
    const input = screen().getByRole("dialog").querySelectorAll('input[type="file"]')[at];
    await act(async () => fireEvent.change(input as HTMLInputElement, { target: { files: [file] } }));
    await settle(4);
  };

  test("goes as its file and the file's password, and one that fails keeps both", async () => {
    const { calls, state } = await manage([fakeAppAccount("shop", { form: { over: null, fields: [field()] } })]);
    await press("Conectar: shop");
    expect(dialog().getByText(/nunca recebe a chave dele/)).toBeTruthy();
    // A password with no file is nothing to send.
    await type("Senha do arquivo, se ele tiver", "s3cret-of-the-file");
    expect(disabled("Conectar")).toBe(true);
    await choose(new File([new Uint8Array([48, 0, 255])], "company.pfx"));
    expect((dialog().getByLabelText("Company certificate", { selector: "[readonly]" }) as HTMLInputElement).value).toBe(
      "company.pfx",
    );
    state.workspaceAppRefusal = new ApiError(400, "workspace_app.certificate_password", "Wrong password");
    await press("Conectar", dialog());
    expect(dialog().getByText("Essa senha não abre o arquivo.")).toBeTruthy();
    state.workspaceAppRefusal = undefined;
    await type("Senha do arquivo, se ele tiver", "the-right-one");
    await press("Conectar", dialog());
    const given = (password: string) => ["shop", { over: null, fields: { company: { file: "MAD/", password } } }];
    expect(calls("connectAccount")).toEqual([given("s3cret-of-the-file"), given("the-right-one")]);
  });

  test("of two files, the one that is refused is named", async () => {
    const fields = [field(), fakeAccountField("branch", { label: "Branch", kind: "certificate", takes: null })];
    const { state } = await manage([fakeAppAccount("shop", { form: { over: null, fields } })]);
    await press("Conectar: shop");
    for (const at of [0, 1]) await choose(new File(["0"], `${at}.pfx`), at);
    state.workspaceAppRefusal = new ApiError(400, "workspace_app.certificate_password", "", { field: "branch" });
    await press("Conectar", dialog());
    expect(dialog().getByText("Branch: Essa senha não abre o arquivo.")).toBeTruthy();
  });

  test("a file too large for one is refused before it is read", async () => {
    await manage([fakeAppAccount("shop", { form: { over: null, fields: [field()] } })]);
    await press("Conectar: shop");
    await choose(new File([new Uint8Array(65 * 1024)], "video.mp4"));
    expect(dialog().getByText("Esse arquivo é grande demais para um certificado.")).toBeTruthy();
    expect(disabled("Conectar")).toBe(true);
  });

  test("one that is kept says whose it is, who issued it and until when, and stays unless another is picked", async () => {
    const certificate = fakeCertificate();
    const fields = [field({ kept: { ...KEPT, certificate } }), fakeAccountField("password", { kept: KEPT })];
    const { calls } = await manage([filledIn({ form: { over: "c-1", fields } })]);
    expect(screen().getByText(/Válido até 4 mai 2027/)).toBeTruthy();
    await press("Substituir: shop");
    expect(dialog().getByText(/Example Company · 11222333000181/)).toBeTruthy();
    expect(dialog().getByText(/Emitido por Example Authority/)).toBeTruthy();
    await press("Mudar: password", dialog());
    await type("password", "a-new-one");
    await press("Substituir", dialog());
    expect(calls("connectAccount")).toEqual([
      ["shop", { over: "c-1", fields: { company: { keep: true }, password: { value: "a-new-one" } } }],
    ]);
  });

  test("one past its last day says so, and the account is connected again with another", async () => {
    const certificate = fakeCertificate({ to: "2026-06-04T12:00:00.000Z" });
    await manage([
      filledIn({
        ...{ state: "needs_reconnect", why: "expired" },
        form: { over: "c-1", fields: [field({ kept: { ...KEPT, certificate } })] },
      }),
    ]);
    expect(screen().getByText(/O certificado dela venceu/)).toBeTruthy();
    expect(screen().getByRole("button", { name: "Reconectar: shop" })).toBeTruthy();
  });
});

describe("an account filled in before", () => {
  test("changes the one field that is opened, and keeps the others", async () => {
    const { calls } = await manage([filledIn()]);
    await press("Substituir: shop");
    expect(dialog().getByText("Um item do Cofre escolhido por Ana Souza")).toBeTruthy();
    expect(disabled("Substituir")).toBe(true);
    await press("Mudar: User", dialog());
    await press("Mudar: Password", dialog());
    // One is open at a time.
    expect(dialog().queryByLabelText("User")).toBeNull();
    await type("Password", "a-new-one");
    await press("Substituir", dialog());
    expect(calls("connectAccount")).toEqual([
      ["shop", { over: "c-1", fields: { user: { keep: true }, password: { value: "a-new-one" } } }],
    ]);
  });

  test("someone else connected it meanwhile: it says so, and the next click is over theirs", async () => {
    const { state, calls } = await manage([filledIn()]);
    await press("Substituir: shop");
    await press("Mudar: Password", dialog());
    await type("Password", "a-new-one");
    state.workspaceAppRefusal = new ApiError(409, "workspace_app.account_changed", "Changed");
    const [held] = state.appAccesses?.[0]?.held ?? [];
    if (held?.form) held.form.over = "c-2";
    await press("Substituir", dialog());
    expect(dialog().getByText(/Alguém conectou ou desconectou esta conta/)).toBeTruthy();
    state.workspaceAppRefusal = undefined;
    await press("Tentar de novo", dialog());
    expect(calls("connectAccount").map(([, given]) => (given as { over: string }).over)).toEqual(["c-1", "c-2"]);
  });

  test("one that stopped working says why, comes first, and is connected again with what it has", async () => {
    const dead = filledIn({ state: "needs_reconnect", said: "The password expired" });
    const { calls } = await manage([fakeAppAccount("aaa"), { ...dead, account: "zzz" }]);
    const buttons = screen()
      .getAllByRole("button", { name: /^(Conectar|Reconectar): / })
      .map((b) => b.getAttribute("aria-label"));
    expect(buttons).toEqual(["Reconectar: zzz", "Conectar: aaa"]);
    expect(screen().getByText(/O app diz: The password expired/)).toBeTruthy();
    await press("Reconectar: zzz");
    await press("Reconectar", dialog());
    expect(calls("connectAccount")[0]).toEqual([
      "zzz",
      { over: "c-1", fields: { user: { keep: true }, password: { keep: true } } },
    ]);
  });

  test("is disconnected, or taken from the app, once a person says so", async () => {
    const { calls } = await manage([filledIn(), { ...filledIn(), account: "bank" }]);
    const menu = async (more: string, item: string) => {
      await act(async () => fireEvent.keyDown(screen().getByRole("button", { name: more }), { key: "Enter" }));
      await settle(3);
      await act(async () => fireEvent.click(screen().getByRole("menuitem", { name: item })));
      await settle(4);
    };
    await menu("Mais ações de shop", "Desconectar");
    expect(calls("disconnectAccount")).toEqual([]);
    await press("Desconectar", dialog());
    expect(calls("disconnectAccount")).toEqual([["shop"]]);
    await menu("Mais ações de bank", "Retirar");
    await press("Retirar", dialog());
    expect(calls("changeAccess")).toEqual([[{ accountsOut: ["bank"] }]]);
    // The live Version still uses it: it is said, and asked for again from here.
    expect(screen().getByText(/A Versão no ar ainda usa esta conta/)).toBeTruthy();
    await press(/: bank$/);
    expect(calls("changeAccess").at(-1)).toEqual([{ accountsAgain: ["bank"] }]);
    expect(dialog().getByRole("button", { name: "Aprovar" })).toBeTruthy();
  });
});

describe("who may not connect it", () => {
  test("asks whoever may, by name, and is offered no Connect", async () => {
    const asks = fakeAppAccount("shop", { mayConnect: false, form: null, ask: ANA });
    await manage([asks], { access: { decides: false, hosts: [fakeAppHost("api.example.com")] } });
    expect(screen().queryByRole("button", { name: "Conectar: shop" })).toBeNull();
    const ask = screen().getByRole("link", { name: "Pedir a Ana Souza" });
    expect(ask.getAttribute("href")).toBe(`/org/${ORG_ID}/dm/person/u-ana`);
    // Accounts come before the outside addresses.
    const outside = screen().getByRole("button", { name: "Retirar api.example.com" });
    expect(ask.compareDocumentPosition(outside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("the other places it opens from", () => {
  const asked = (access: Partial<FakeAppAccess>) =>
    open("/notifications?item=0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001", {
      access,
      more: {
        notifications: [
          {
            id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001",
            kind: "workspace_app_request",
            waiting: true,
            count: 1,
            actors: [],
            source: { requestId: "ask-1", label: "Orders" },
            latest: { title: "Orders", text: "" },
            readAt: null,
            doneAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ] as unknown as FakeState["notifications"],
      },
    });
  const TWO = [fakeAccountPiece("bank"), fakeAccountPiece("shop")];

  test("the request says what the app's code reads, and approving opens each account in turn but the one left for later", async () => {
    const { calls } = await asked({
      ...fakeAccounts(fakeAppAccount("bank"), fakeAppAccount("shop"), fakeAppAccount("mail")),
      request: fakeReachRequest({ pieces: [...TWO, fakeAccountPiece("mail")] }),
    });
    expect(screen().getAllByText("O código do app pode ler “User”.")).toHaveLength(3);
    await pick(screen().getByRole("combobox", { name: "Quando conectar shop" }), "Depois");
    await press("Aprovar 3");
    expect(calls("decideRequest")).toHaveLength(1);
    expect(screen().getByRole("dialog", { name: "Conectar bank" })).toBeTruthy();
    await type("User", "ana");
    await type("Password", "s3cret-of-ana");
    await press("Conectar", dialog());
    await press("Pronto", dialog());
    expect(screen().getByRole("dialog", { name: "Conectar mail" })).toBeTruthy();
    // Closed without connecting it: nothing more opens.
    await act(async () => fireEvent.keyDown(screen().getByRole("dialog"), { key: "Escape" }));
    await settle(4);
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("the card in the chat names the ones that wait, as they stand now", async () => {
    const state = seedState();
    const me = state.me?.user.id ?? "";
    state.messages.push({
      id: "m-app",
      channelId: ENG_ID,
      threadId: null,
      author: { type: "agent", id: ADA_ID },
      body: "Pronto.",
      mentionedAgentIds: [],
      agentRunId: "r-app",
      createdAt: new Date().toISOString(),
      meta: {
        workspaceApps: [
          {
            state: "live",
            version: 1,
            page: true,
            appId: "app-orders",
            name: "Orders",
            forUserId: me,
            accounts: ["shop", "gone"],
          },
        ],
      },
    } as never);
    state.appAccesses = [fakeAppAccess(fakeAccounts(fakeAppAccount("shop"), fakeAppAccount("mail")))];
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
    await settle(8);
    const card = within(screen().getByRole("region", { name: "App do workspace Orders" }));
    expect(card.queryByText("mail")).toBeNull();
    await press("Conectar: shop", card);
    await type("User", "ana");
    await type("Password", "s3cret-of-ana");
    await press("Conectar", dialog());
    await press("Pronto", dialog());
    expect(card.getByText("Conectada como The shop of Ana")).toBeTruthy();
    expect(card.queryByRole("button", { name: /shop/ })).toBeNull();
  });

  test("the app's page opens it over the page, once the person pressed in it, and hears nothing of it", async () => {
    const { calls } = await open("/apps/orders", {
      access: fakeAccounts(fakeAppAccount("shop")),
      more: { openedApps: [fakeWorkspaceApp()] },
    });
    const frame = document.querySelector<HTMLIFrameElement>(".app-page__frame > iframe") as HTMLIFrameElement;
    const heard: string[] = [];
    const page = { postMessage: (said: unknown) => typeof said === "string" && heard.push(said) };
    Object.defineProperty(frame, "contentWindow", { value: page, configurable: true });
    const post = async (data: string) => {
      await act(async () => window.dispatchEvent(new MessageEvent("message", { data, source: page as never })));
      await settle(4);
    };
    await post(READY);
    const touches = (isActive: boolean) =>
      Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });
    const ask = (account: string) => post(JSON.stringify({ agentes: 1, type: "connect", account }));
    touches(false);
    await ask("shop");
    expect(screen().queryByRole("dialog")).toBeNull();
    touches(true);
    fireEvent.pointerOver(frame);
    await ask("nothing");
    expect(screen().queryByRole("dialog")).toBeNull();
    await ask("shop");
    await type("User", "ana");
    await type("Password", "s3cret-of-ana");
    await press("Conectar", dialog());
    expect(calls("connectAccount")).toHaveLength(1);
    expect(heard.join()).not.toContain("s3cret");
  });
});
