import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { fakeSignInAccount, fakeSignInClient, fakeSignInOutcome, PASTE } from "../../../web/test/fakes/app-sign-in";
import { type FakeAppAccess, fakeAccounts, fakeAppAccess, fakeAppTools } from "../../../web/test/fakes/workspace-apps";
import { asked, controls, type FakeState, phone, press, pressAction, seedState, show, words } from "../render";

const { ConnectAccountScreen } = await import("../../src/features/workspace-apps/ConnectAccount");
const { ConnectorOAuthReturn } = await import("../../src/features/connectors/OAuthReturn");
const { ConnectorsScreen } = await import("../../src/features/connectors/ConnectorsScreen");

/* Signing in at a service for a Workspace app's account, from the phone (ADR 0408 §6). */

const LINK = "agenteschat://connectors/oauth?org=o";
const back = (state: string, code: string) => `${LINK}&state=${encodeURIComponent(state)}&code=${code}`;
const sent = (state: FakeState, method: string) => asked(state, `workspaceApps.${method}`).map((args) => args.slice(1));
async function opened(
  account: ReturnType<typeof fakeSignInAccount>,
  appSignIn: FakeState["appSignIn"] = {},
  { signedIn, ...access }: Partial<FakeAppAccess> & { signedIn?: string } = {},
) {
  const state = seedState({
    appAccesses: [fakeAppAccess({ ...fakeAccounts(account), ...access })],
    appTools: [fakeAppTools()],
    appSignIn,
  });
  await show(<ConnectAccountScreen app="app-orders" account="drive" {...(signedIn ? { signedIn } : {})} />, { state });
  return state;
}

describe("signing in from the phone", () => {
  test("opens the service in the browser and finishes with the app's own session", async () => {
    const connected = { state: "connected", connectedAs: "ana@example.com" } as const;
    const state = await opened(fakeSignInAccount("drive"), { outcomes: [fakeSignInOutcome()] });
    expect(words()).toContain("files.read");
    phone.broughtBack = back("app_sign_in:s-1", "a-code");
    const [access] = state.appAccesses ?? [];
    if (access) access.held = [fakeSignInAccount("drive", {}, connected)];
    await press("Sign in at login.example.com");
    expect(phone.links).toEqual(["https://login.example.com/authorize?state=s-1"]);
    expect(sent(state, "startSignIn")).toEqual([["app-orders", "drive", { over: null, returnTo: "app:connectors" }]]);
    expect(sent(state, "completeSignIn")).toEqual([[{ state: "s-1", code: "a-code" }]]);
    expect(words()).toContain("Connected as ana@example.com");
  });

  test("closing the browser leaves the screen as it was", async () => {
    const state = await opened(fakeSignInAccount("drive"));
    await press("Sign in at login.example.com");
    expect(sent(state, "completeSignIn")).toEqual([]);
    expect(controls()).toContain("Sign in at login.example.com");
  });

  test("with no client it is added on the web, or asked of who can", async () => {
    await opened(fakeSignInAccount("drive", { client: null }));
    expect(words()).toContain("Add one in agentes.chat on the web, in Settings\u00a0›\u00a0Apps.");
    expect(controls()).not.toContain("Sign in at login.example.com");
    const manager = { id: "u-ana", name: "Ana Souza" };
    await opened(fakeSignInAccount("drive", { client: null, paste: null, manager }));
    expect(controls()).toContain("Ask Ana Souza");
  });

  test("a service that gives the app no client says so", async () => {
    const refusal = new ApiError(409, "workspace_app.no_sign_in_client", "None", {
      host: "login.example.com",
      registers: true,
      said: "registration is closed",
    });
    await opened(fakeSignInAccount("drive", { client: null, registers: true }), { refusal });
    await press("Sign in at login.example.com");
    expect(phone.links).toEqual([]);
    expect(words()).toContain("registration is closed");
    expect(words()).toContain("Add one in agentes.chat on the web");
  });

  test("one that came back after the app was closed is finished, and its account says how it ended", async () => {
    const outcome = fakeSignInOutcome({ ended: "check_failed", said: "the drive is closed", waits: true });
    const state = seedState({ appSignIn: { outcomes: [outcome] } });
    await show(<ConnectorOAuthReturn />, { state, params: { state: "app_sign_in:s-1", code: "a-code" } });
    expect(sent(state, "completeSignIn")).toEqual([[{ state: "s-1", code: "a-code" }]]);
    expect(phone.opened.at(-1)).toBe(`/app-account/app-orders?account=drive&signedIn=${outcome.id}`);
    const there = await opened(fakeSignInAccount("drive"), { outcomes: [outcome] }, { signedIn: outcome.id });
    expect(words()).toContain("the drive is closed");
    await press("Connect without the check");
    expect(sent(there, "connectAccount")).toEqual([
      ["app-orders", "drive", { over: null, signedIn: outcome.id, unchecked: true }],
    ]);
    expect(phone.links).toEqual([]);
  });
});

test("Settings lists the workspace's Sign-in clients, and removing one says which accounts stop", async () => {
  const orders = { id: "app-orders", handle: "orders", name: "Orders" };
  const state = seedState({
    appSignIn: { clients: [fakeSignInClient({ accounts: 2, accountsOf: [orders] })] },
  });
  await show(<ConnectorsScreen />, { state });
  const row = controls().find((name) => name.startsWith("login.example.com")) ?? "";
  expect(row).toContain("2 accounts of Orders use it");
  await pressAction(row, "Remove");
  expect(words()).toContain("2 accounts of Orders stop working at once.");
  expect(sent(state, "removeSignInClient")).toEqual([]);
  await press("Remove");
  expect(sent(state, "removeSignInClient")).toEqual([[PASTE.workspace.id, 2]]);
  expect(controls().some((name) => name.startsWith("login.example.com"))).toBe(false);
});
