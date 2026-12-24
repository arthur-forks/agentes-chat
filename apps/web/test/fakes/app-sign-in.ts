import {
  type ApiClient,
  ApiError,
  type WorkspaceAppAccount,
  type WorkspaceAppSignInClient,
  type WorkspaceAppSignInClients,
  type WorkspaceAppSignInOutcome,
} from "@agenteschat/client";
import { type FakeAppAccess, fakeAppAccount } from "./workspace-apps";

/** The workspace's Sign-in clients, what sign-ins came back, and what a service says to one that starts (ADR 0408 §6). */
export interface FakeAppSignIn {
  clients?: WorkspaceAppSignInClient[];
  wanted?: WorkspaceAppSignInClients["wanted"];
  outcomes?: WorkspaceAppSignInOutcome[];
  refusal?: ApiError;
}
type SignIn = NonNullable<WorkspaceAppAccount["signIn"]>;
const returnUrl = (id: string) => `https://chat.example.com/api/app/workspace-app-sign-in/${id}`;
const returns = (id: string) => ({ id, returnUrl: returnUrl(id) });
export const PASTE = {
  workspace: returns("0b6f0c0e-3f0a-8d53-9d0e-6f1f4e1a2b3c"),
  app: returns("7a1d5c42-91be-8c1f-a2f7-2d3c4b5a6978"),
};
export const fakeSignIn = (over: Partial<SignIn> = {}): SignIn => ({
  host: "login.example.com",
  tokenHost: "login.example.com",
  scopes: ["files.read", "profile"],
  client: { id: PASTE.workspace.id, clientId: "client-1", name: null, from: "workspace" },
  registers: false,
  paste: PASTE,
  manager: null,
  ...over,
});
/** An account that is connected by signing in at its service. */
export const fakeSignInAccount = (
  account: string,
  signIn: Partial<SignIn> = {},
  over: Partial<WorkspaceAppAccount> = {},
): WorkspaceAppAccount =>
  fakeAppAccount(account, { form: { over: null, fields: [] }, signIn: fakeSignIn(signIn), ...over });
export const fakeSignInClient = (over: Partial<WorkspaceAppSignInClient> = {}): WorkspaceAppSignInClient => ({
  id: PASTE.workspace.id,
  host: "login.example.com",
  tokenHost: "login.example.com",
  clientId: "client-1",
  name: null,
  hasSecret: true,
  registered: false,
  app: null,
  returnUrl: PASTE.workspace.returnUrl,
  savedBy: { id: "u-walter", name: "Walter Neto" },
  savedAt: "2026-12-23T12:00:00.000Z",
  apps: [{ id: "app-orders", handle: "orders", name: "Orders" }],
  accounts: 0,
  accountsOf: [],
  scopes: ["files.read", "profile"],
  ...over,
});
export const fakeSignInOutcome = (over: Partial<WorkspaceAppSignInOutcome> = {}): WorkspaceAppSignInOutcome => ({
  id: "5f0c7f0a-6b1e-7c33-8a55-0d9b1c2e3f40",
  app: { id: "app-orders", handle: "orders", name: "Orders" },
  account: "drive",
  ended: "connected",
  said: null,
  waits: false,
  returnTo: "/",
  ...over,
});

/** `workspaceApps`' part about signing in at an account's service. */
export function createFakeAppSignIn(
  log: (method: string, ...args: unknown[]) => void,
  state: () => FakeAppSignIn,
  accesses: () => FakeAppAccess[],
): Pick<
  ApiClient["workspaceApps"],
  "startSignIn" | "completeSignIn" | "signInOutcome" | "signInClients" | "saveSignInClient" | "removeSignInClient"
> {
  const list = (): WorkspaceAppSignInClients => {
    const { clients = [], wanted = [] } = state();
    return structuredClone({ clients, wanted });
  };
  const everySignIn = (change: (signIn: SignIn) => SignIn) => {
    for (const access of accesses())
      access.held = access.held?.map((one) => (one.signIn ? { ...one, signIn: change(one.signIn) } : one));
  };
  /** As the server does: an account other than the ones the person was told of is asked about first. */
  const told = ({ accounts, accountsOf, host }: WorkspaceAppSignInClient, count = 0) => {
    if (accounts === count) return;
    const apps = accountsOf.map(({ name }) => name);
    throw new ApiError(409, "workspace_app.sign_in_client_in_use", "In use", { accounts, apps, host });
  };
  const outcomeOf = (id: string) => {
    const found = state().outcomes?.find((one) => one.id === id);
    if (!found) throw new ApiError(404, "workspace_app.sign_in_over", "Over");
    return structuredClone(found);
  };
  return {
    startSignIn: async (orgId, app, account, input) => {
      log("workspaceApps.startSignIn", orgId, app, account, input);
      const { refusal } = state();
      if (refusal) throw refusal;
      return { url: "https://login.example.com/authorize?state=s-1" };
    },
    completeSignIn: async (orgId, back) => {
      log("workspaceApps.completeSignIn", orgId, back);
      const [first] = state().outcomes ?? [];
      if (!first) throw new ApiError(409, "workspace_app.sign_in_over", "Over");
      return structuredClone(first);
    },
    signInOutcome: async (_orgId, id) => outcomeOf(id),
    signInClients: async () => list(),
    saveSignInClient: async (orgId, id, given) => {
      log("workspaceApps.saveSignInClient", orgId, id, given);
      const now = state();
      const was = now.clients?.find((one) => one.id === id);
      if (was && was.clientId !== given.clientId) told(was, given.accounts);
      const want = now.wanted?.find(({ paste }) => paste.workspace.id === id || paste.app.id === id);
      const forApp = id === PASTE.app.id;
      const saved = {
        ...(was ?? fakeSignInClient({ id, app: forApp ? (want?.app ?? null) : null })),
        clientId: given.clientId,
        hasSecret: given.secret === undefined ? (was?.hasSecret ?? false) : given.secret !== null,
      };
      now.clients = [...(now.clients ?? []).filter((one) => one.id !== id), saved];
      now.wanted = (now.wanted ?? []).filter((one) => one !== want);
      everySignIn((signIn) => ({
        ...signIn,
        client: { id, clientId: given.clientId, name: null, from: forApp ? "app" : "workspace" },
      }));
      return list();
    },
    removeSignInClient: async (orgId, id, accounts) => {
      log("workspaceApps.removeSignInClient", orgId, id, accounts);
      const now = state();
      const was = now.clients?.find((one) => one.id === id);
      if (!was) throw new ApiError(404, "workspace_app.no_sign_in_client_there", "None");
      told(was, accounts);
      now.clients = now.clients?.filter((one) => one !== was);
      everySignIn((signIn) => ({ ...signIn, client: null }));
      return list();
    },
  };
}
