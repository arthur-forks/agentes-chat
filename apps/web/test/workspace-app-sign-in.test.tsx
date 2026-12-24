import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type WorkspaceAppAccount, type WorkspaceAppSignInOutcome } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { setSignInReturn } from "@/lib/app-sign-in-return";
import { setNavigateAway } from "@/lib/navigate";
import { showNoticesIn } from "@/lib/return-notices";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { fakeSignInAccount, fakeSignInClient, fakeSignInOutcome, PASTE } from "./fakes/app-sign-in";
import { type FakeAppAccess, fakeAccounts, fakeAppAccess, fakeAppTools } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

/* An account a person connects by signing in at its service, and the clients services know the workspace by (ADR 0408 §6). */

let left: string[] = [];
beforeEach(() => {
  left = [];
  setNavigateAway((url) => left.push(url));
});
afterEach(() => {
  cleanup();
  setSignInReturn(null);
  setNavigateAway((url) => window.location.assign(url));
});

async function open(
  path: string,
  held: WorkspaceAppAccount[],
  more: Partial<FakeState> = {},
  access: Partial<FakeAppAccess> = {},
) {
  const state = seedState({
    appTools: [fakeAppTools()],
    appAccesses: [fakeAppAccess({ ...fakeAccounts(...held), ...access })],
    ...more,
  });
  const { router } = await renderApp(path, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(1));
  return { state, router, calls };
}
const manage = (account: WorkspaceAppAccount, more?: Partial<FakeState>, access?: Partial<FakeAppAccess>) =>
  open(`/org/${ORG_ID}/app-manage/orders`, [account], more, access);
/** Back from the service, as the page's own address says it. */
const back = async (
  outcome: WorkspaceAppSignInOutcome,
  account: WorkspaceAppAccount,
  access?: Partial<FakeAppAccess>,
) => {
  setSignInReturn(outcome.id);
  return manage(account, { appSignIn: { outcomes: [outcome] } }, access);
};
type At = ReturnType<typeof within>;
const dialog = () => within(screen().getByRole("dialog"));
const press = async (name: string | RegExp, at: At = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
const type = (label: string | RegExp, value: string) =>
  act(async () => fireEvent.change(dialog().getByLabelText(label), { target: { value } }));

describe("signing in", () => {
  test("leaves for the service, over the connection the person saw, to come back to the page they were on", async () => {
    const { calls } = await manage(fakeSignInAccount("drive"));
    await press("Conectar: drive");
    // What is asked at the service, and as which client, are read before leaving.
    expect(dialog().getByText("files.read")).toBeTruthy();
    expect(dialog().getByText(/Usa o Cliente de login do workspace client-1/)).toBeTruthy();
    await press("Entrar em login.example.com", dialog());
    expect(calls("startSignIn")).toEqual([
      ["app-orders", "drive", { over: null, returnTo: `${window.location.pathname}${window.location.search}` }],
    ]);
    expect(left).toEqual(["https://login.example.com/authorize?state=s-1"]);
  });

  test("with no client, whoever manages apps pastes one here and goes on to sign in", async () => {
    const { calls, state } = await manage(fakeSignInAccount("drive", { client: null }));
    await press("Conectar: drive");
    expect(dialog().getByText("Este workspace ainda não tem um Cliente de login para login.example.com.")).toBeTruthy();
    expect(dialog().queryByRole("button", { name: /^Entrar em/ })).toBeNull();
    await press("Adicionar um Cliente de login", dialog());
    expect(dialog().getByText(PASTE.workspace.returnUrl)).toBeTruthy();
    await press("Salvar", dialog());
    expect(dialog().getByText("Cole o ID do cliente.")).toBeTruthy();
    await type("ID do cliente", " client-9 ");
    await type("Segredo do cliente", "not-a-real-secret");
    await press("Salvar", dialog());
    expect(calls("saveSignInClient")).toEqual([
      [
        PASTE.workspace.id,
        { clientId: "client-9", secret: "not-a-real-secret", of: { app: "app-orders", account: "drive" } },
      ],
    ]);
    expect(document.body.innerHTML).not.toContain("not-a-real-secret");
    expect(JSON.stringify(state.appSignIn)).not.toContain("not-a-real-secret");
    expect(dialog().getByText(/client-9/)).toBeTruthy();
    await press("Entrar em login.example.com", dialog());
    expect(left).toHaveLength(1);
  });

  test("the form waits for what is saved already: over an empty one, a save would lose the secret", async () => {
    const state = seedState({
      appTools: [fakeAppTools()],
      appAccesses: [fakeAppAccess(fakeAccounts(fakeSignInAccount("drive")))],
      appSignIn: { clients: [fakeSignInClient()] },
    });
    const api = createFakeApi(state);
    const { signInClients } = api.workspaceApps;
    api.workspaceApps.signInClients = async () => {
      throw new ApiError(500, "internal", "Down");
    };
    await renderApp(`/org/${ORG_ID}/app-manage/orders`, { api });
    await settle(8);
    await press("Conectar: drive");
    await press("Mudar", dialog());
    expect(dialog().queryByLabelText("ID do cliente")).toBeNull();
    api.workspaceApps.signInClients = signInClients;
    await press("Tentar de novo", dialog());
    expect((dialog().getByLabelText("ID do cliente") as HTMLInputElement).value).toBe("client-1");
  });

  test("one for this app alone has a return address of its own", async () => {
    const { calls } = await manage(fakeSignInAccount("drive", { client: null }));
    await press("Conectar: drive");
    await press("Adicionar um Cliente de login", dialog());
    await act(async () => fireEvent.click(dialog().getByRole("radio", { name: "Só Orders" })));
    await settle(3);
    expect(dialog().getByText(PASTE.app.returnUrl)).toBeTruthy();
    await type("ID do cliente", "client-9");
    await press("Salvar", dialog());
    expect(calls("saveSignInClient")[0]).toMatchObject([PASTE.app.id, { clientId: "client-9", secret: null }]);
  });

  test("a secret that goes to another address than the sign-in's is said before it is typed", async () => {
    await manage(fakeSignInAccount("drive", { client: null, tokenHost: "tokens.example.net" }));
    await press("Conectar: drive");
    await press("Adicionar um Cliente de login", dialog());
    expect(dialog().getByText(/envia o segredo para tokens\.example\.net, não para login\.example\.com/)).toBeTruthy();
  });

  test("with no client, anyone else is told who adds one", async () => {
    const ana = { id: "u-ana", name: "Ana Souza" };
    await manage(fakeSignInAccount("drive", { client: null, paste: null, manager: ana }));
    await press("Conectar: drive");
    expect(dialog().getByText("Alguém que gerencia apps precisa adicionar um antes.")).toBeTruthy();
    expect(dialog().getByRole("link", { name: "Pedir a Ana Souza" })).toBeTruthy();
    expect(dialog().queryByRole("button", { name: "Adicionar um Cliente de login" })).toBeNull();
  });

  test("a service that registers clients by itself needs none, and its refusal leads to the form", async () => {
    const refusal = new ApiError(409, "workspace_app.no_sign_in_client", "None", {
      host: "login.example.com",
      registers: true,
      said: "registration is closed",
    });
    await manage(fakeSignInAccount("drive", { client: null, registers: true }), { appSignIn: { refusal } });
    await press("Conectar: drive");
    expect(dialog().getByText(/O próprio app pede um Cliente de login/)).toBeTruthy();
    await press("Entrar em login.example.com", dialog());
    expect(left).toEqual([]);
    expect(dialog().getByText("registration is closed")).toBeTruthy();
    await press("Adicionar um Cliente de login", dialog());
    expect(dialog().getByLabelText("ID do cliente")).toBeTruthy();
  });
});

describe("coming back", () => {
  test("the account's dialog opens again over that page and says it is connected", async () => {
    await back(
      fakeSignInOutcome(),
      fakeSignInAccount("drive", {}, { state: "connected", connectedAs: "ana@example.com" }),
    );
    expect(dialog().getByText("Conectada como ana@example.com")).toBeTruthy();
    await press("Pronto", dialog());
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("where the app's check said no, it is tried again or kept without it, with no new sign-in", async () => {
    let tries = 0;
    const check = () => (++tries === 1 ? ({ why: "failed", said: "still closed" } as const) : null);
    const outcome = fakeSignInOutcome({ ended: "check_failed", said: "the drive is closed", waits: true });
    const { calls } = await back(outcome, fakeSignInAccount("drive"), { check });
    expect(dialog().getByText("the drive is closed")).toBeTruthy();
    await press("Tentar de novo", dialog());
    expect(dialog().getByText("still closed")).toBeTruthy();
    await press("Conectar sem a verificação", dialog());
    expect(calls("connectAccount").map(([, , given]) => given)).toEqual([
      { over: null, signedIn: outcome.id },
      { over: null, signedIn: outcome.id, unchecked: true },
    ]);
    expect(dialog().getByText(/^Conectada/)).toBeTruthy();
    expect(left).toEqual([]);
  });

  test("a refusal says what the service said, and signing in again is one press away", async () => {
    await back(fakeSignInOutcome({ ended: "refused", said: "invalid_scope" }), fakeSignInAccount("drive"));
    expect(dialog().getByText("login.example.com não aceitou o login.")).toBeTruthy();
    expect(dialog().getByText("invalid_scope")).toBeTruthy();
    await press("Entrar em login.example.com", dialog());
    expect(left).toHaveLength(1);
  });

  test("in the desktop app the link finishes it, back on the page it was started on", async () => {
    const returnTo = `/org/${ORG_ID}/app-manage/orders`;
    const outcome = fakeSignInOutcome({ returnTo });
    const connected = fakeSignInAccount("drive", {}, { state: "connected", connectedAs: "ana@example.com" });
    const link = `/desktop/connector?org=${ORG_ID}&state=app_sign_in%3As-1&code=a-code`;
    const { calls, router } = await open(link, [connected], { appSignIn: { outcomes: [outcome] } });
    expect(calls("completeSignIn")).toEqual([[{ state: "s-1", code: "a-code" }]]);
    expect(router.state.location.pathname).toBe(returnTo);
    expect(dialog().getByText("Conectada como ana@example.com")).toBeTruthy();
  });

  test("the id leaves the page's address as the app opens, and one that is over says so", () => {
    const shown: string[] = [];
    const at = (query: string) => {
      const url = new URL(`https://chat.example.com/org/o/apps/orders?x=1&${query}`);
      showNoticesIn(((key: string) => key) as never, ((text: string) => shown.push(text)) as never, url);
      return url.search;
    };
    expect(at("app_sign_in=over")).toBe("?x=1");
    expect(shown).toEqual(["workspaceApps.signIn.over"]);
    expect(at(`app_sign_in=${fakeSignInOutcome().id}`)).toBe("?x=1");
    expect(shown).toHaveLength(1);
  });
});

describe("the workspace's Sign-in clients, in Settings", () => {
  const ORDERS = { id: "app-orders", handle: "orders", name: "Orders" };
  const settings = (appSignIn: FakeState["appSignIn"], more: Partial<FakeState> = {}) =>
    open(`/org/${ORG_ID}/settings/connectors`, [], { appSignIn, ...more });
  const menu = async (host: string, item: string) => {
    fireEvent.keyDown(screen().getByRole("button", { name: `Mais ações de ${host}` }), { key: "Enter" });
    await settle(3);
    await act(async () => fireEvent.click(screen().getByRole("menuitem", { name: item })));
    await settle(3);
  };

  test("removing one says which accounts stop, and goes with the number that was read", async () => {
    const { calls } = await settings({ clients: [fakeSignInClient({ accounts: 2, accountsOf: [ORDERS] })] });
    expect(screen().getByText(/2 contas de Orders usam/)).toBeTruthy();
    await menu("login.example.com", "Remover");
    expect(
      dialog().getByText(
        "2 contas de Orders param de funcionar. Apague o cliente em login.example.com também, e remova a autorização por lá.",
      ),
    ).toBeTruthy();
    await press("Remover", dialog());
    expect(calls("removeSignInClient")).toEqual([[PASTE.workspace.id, 2]]);
    expect(screen().queryByText("login.example.com")).toBeNull();
  });

  test("another client ID says how many accounts stop before it takes the saved one's place", async () => {
    const { calls } = await settings({ clients: [fakeSignInClient({ accounts: 1, accountsOf: [ORDERS] })] });
    await menu("login.example.com", "Mudar");
    expect(dialog().getByText("Salvo. Deixe vazio para manter.")).toBeTruthy();
    await type("ID do cliente", "client-2");
    await press("Salvar", dialog());
    expect(dialog().getByText(/1 conta de Orders para de funcionar/)).toBeTruthy();
    await press("Substituir", dialog());
    expect(calls("saveSignInClient").map(([, given]) => given)).toEqual([
      { clientId: "client-2", secret: null },
      { clientId: "client-2", secret: null, accounts: 1 },
    ]);
  });

  test("a service with none saved waits at the top, and one an app registered is only removed", async () => {
    const wanted = {
      host: "id.example.org",
      tokenHost: "id.example.org",
      app: ORDERS,
      account: "drive",
      scopes: [],
      registers: false,
      paste: PASTE,
    };
    await settings({ clients: [fakeSignInClient({ registered: true, savedBy: null, app: ORDERS })], wanted: [wanted] });
    expect(screen().getByText(/Orders entra lá e ainda não tem/)).toBeTruthy();
    fireEvent.keyDown(screen().getByRole("button", { name: "Mais ações de login.example.com" }), { key: "Enter" });
    await settle(3);
    expect(
      screen()
        .getAllByRole("menuitem")
        .map((one) => one.textContent),
    ).toEqual(["Remover"]);
    fireEvent.keyDown(screen().getByRole("menu"), { key: "Escape" });
    await settle(3);
    await press("Adicionar: id.example.org");
    expect(dialog().getByText("Cliente de login para id.example.org")).toBeTruthy();
  });
});
