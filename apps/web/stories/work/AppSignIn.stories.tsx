import {
  ApiError,
  type WorkspaceAppAccount,
  type WorkspaceAppSignInClient,
  type WorkspaceAppSignInOutcome,
} from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fireEvent, userEvent, waitFor } from "storybook/test";
import { setSignInReturn } from "../../src/lib/app-sign-in-return";
import type { FakeState } from "../../test/fake-api";
import {
  type FakeAppSignIn,
  fakeSignInAccount,
  fakeSignInClient,
  fakeSignInOutcome,
  PASTE,
} from "../../test/fakes/app-sign-in";
import { fakeAccounts, fakeAppAccess, fakeAppTools } from "../../test/fakes/workspace-apps";
import { NOW, ORG_ID, screen } from "../app";

/* Signing in at an account's service (ADR 0408 §6): the dialog, the form its Sign-in client is pasted in, and the list. */
const meta = {
  title: "Web/Work/App sign-in",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-manage/$app",
      files: [
        "components/workspace-app/SignInAccount.tsx",
        "components/workspace-app/SignInClientForm.tsx",
        "components/workspace-app/SignInClients.tsx",
        "components/workspace-app/SignInReturn.tsx",
        "components/workspace-app/AskFor.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** By what draws it, never by its words: each of these is pictured in German too. `nth` from the end: -1 is the last. */
const found = async <E extends HTMLElement = HTMLElement>(selector: string, nth = 0): Promise<E> =>
  waitFor(
    () => {
      const one = [...document.querySelectorAll<E>(selector)].at(nth);
      if (!one) throw new Error(`Nothing matches ${selector}`);
      return one;
    },
    { timeout: 5000 },
  );
const press = async (selector: string, nth?: number) => userEvent.click(await found(selector, nth));
const opens = async () => {
  await press('[role="tabpanel"] .ac-setrow button.ac-btn:not([aria-haspopup])');
  await found('[role="dialog"] .ac-dialog__foot, [role="dialog"] .ac-btn--primary');
};
const pastes = async () => {
  await opens();
  await press('[role="dialog"] .ac-btn--primary');
  await found('[role="dialog"] input[type="password"]');
};

const LONG_HOST = "accounts.identity.southern-region.shops-and-invoices.example.com";
const LONG_TOKENS = "oauth-token-exchange.southern-region.shops-and-invoices.example.net";
const LONG_ID = "1029384756-a8s7d6f5g4h3j2k1l0qwertyuiopzxcvbnm.apps.clients.example.com";
const LONG_NAME = "Orders and invoices of the shops of the whole south region";
const SCOPES = [
  "https://www.example.com/auth/drive.file.readonly",
  "https://www.example.com/auth/calendar.events.public.readonly",
  "offline_access",
  "openid",
];
const ORDERS = { id: "app-orders", handle: "orders", name: "Orders" };
const LONG_APP = { id: "app-orders", handle: "orders", name: LONG_NAME };

const at = (
  account: WorkspaceAppAccount,
  {
    signIn = {},
    app = ORDERS,
    back,
    play = opens,
  }: {
    signIn?: FakeAppSignIn;
    app?: typeof ORDERS;
    back?: WorkspaceAppSignInOutcome;
    play?: () => Promise<void>;
  } = {},
): StoryObj => {
  const story = screen(`/org/${ORG_ID}/app-manage/orders`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      appSignIn: back ? { ...signIn, outcomes: [back] } : signIn,
      appTools: [fakeAppTools({ app })],
      appAccesses: [fakeAppAccess({ app: { ...app, draft: false }, ...fakeAccounts(account) })],
    }),
    play: async () => {
      // As the page does when its address says someone came back.
      setSignInReturn(back?.id ?? null);
      await (back ? found('[role="dialog"] .ac-notice') : play());
    },
  });
  return story;
};
const settings = (signIn: FakeAppSignIn, play?: () => Promise<void>): StoryObj =>
  screen(`/org/${ORG_ID}/settings/connectors`, {
    state: (s: FakeState): FakeState => ({ ...s, appSignIn: signIn }),
    play: async () => {
      setSignInReturn(null);
      const row = await found(".ac-setrow button[aria-haspopup]", -1);
      row.scrollIntoView({ block: "center" });
      await play?.();
    },
  });

/** What is asked at the service and as which client, before leaving. */
export const BeforeLeaving = at(fakeSignInAccount("drive"));
/** Long words everywhere, and a client the app has of its own. */
export const BeforeLeavingLong = at(
  fakeSignInAccount(
    "drive_of_the_whole_south_region",
    {
      host: LONG_HOST,
      tokenHost: LONG_TOKENS,
      scopes: SCOPES,
      client: { id: PASTE.app.id, clientId: LONG_ID, name: null, from: "app" },
    },
    { state: "needs_reconnect", why: "refused", said: "invalid_grant: the token has been expired or revoked" },
  ),
  { app: LONG_APP },
);
/** No client yet, for whoever manages apps. */
export const NoClient = at(fakeSignInAccount("drive", { client: null }));
/** And for anyone else. */
export const NoClientToAsk = at(
  fakeSignInAccount("drive", {
    client: null,
    paste: null,
    manager: { id: "u-ana", name: "Maria Aparecida dos Santos Albuquerque" },
  }),
);
/** No client yet, and the app gets one from the service by itself. */
export const Registering = at(fakeSignInAccount("drive", { client: null, registers: true }));
/** The service wouldn't give it one: what it said, and the way to the form. */
export const RegistrationRefused = at(
  fakeSignInAccount("drive", { client: null, registers: true, host: LONG_HOST, tokenHost: LONG_TOKENS }),
  {
    signIn: {
      refusal: new ApiError(409, "workspace_app.no_sign_in_client", "None", {
        host: LONG_HOST,
        registers: true,
        said: "invalid_client_metadata: new clients are registered by the administrators of the south region only",
      }),
    },
    play: async () => {
      await opens();
      await press('[role="dialog"] .ac-btn--primary');
      await found('[role="dialog"] .wa-account__said');
    },
  },
);
/** The form one is pasted in. */
export const Pasting = at(fakeSignInAccount("drive", { client: null }), { play: pastes });
/** The secret goes elsewhere, and what is saved already is about to be replaced under other accounts. */
export const ReplacingLong = at(
  fakeSignInAccount("drive", { host: LONG_HOST, tokenHost: LONG_TOKENS, scopes: SCOPES, client: null }),
  {
    app: LONG_APP,
    signIn: {
      clients: [
        fakeSignInClient({
          host: LONG_HOST,
          tokenHost: LONG_TOKENS,
          clientId: LONG_ID,
          scopes: SCOPES,
          accounts: 1284,
          accountsOf: [LONG_APP, { id: "app-2", handle: "crm", name: "Clients and contracts" }],
        }),
      ],
    },
    play: async () => {
      await pastes();
      fireEvent.change(await found('[role="dialog"] .ac-input:not([type="password"])'), {
        target: { value: "another-client" },
      });
      await press('[role="dialog"] button[type="submit"]');
      await found('[role="dialog"] .ac-btn--danger');
    },
  },
);
const connected = {
  state: "connected",
  connectedAs: "ana.maria.souza@shops-and-invoices.example.com",
  connectedAt: NOW.toISOString(),
} as const;
/** Back from the service, connected. */
export const Connected = at(fakeSignInAccount("drive", {}, connected), { back: fakeSignInOutcome() });
/** Back, and the app's own check of the account said no: tried again, or kept without it. */
export const CheckFailed = at(fakeSignInAccount("drive", { host: LONG_HOST }), {
  back: fakeSignInOutcome({
    ended: "check_failed",
    said: "The drive answered 403: this account has no folder shared with the south region",
    waits: true,
  }),
});
/** Back, and the service didn't take the client. */
export const ClientRefused = at(fakeSignInAccount("drive"), {
  back: fakeSignInOutcome({ ended: "client_refused", said: "invalid_client" }),
});

const CLIENTS: WorkspaceAppSignInClient[] = [
  fakeSignInClient({ accounts: 2, accountsOf: [ORDERS] }),
  fakeSignInClient({
    id: "c-2",
    host: LONG_HOST,
    tokenHost: LONG_TOKENS,
    clientId: LONG_ID,
    hasSecret: false,
    app: LONG_APP,
    accounts: 1284,
    accountsOf: [LONG_APP],
    savedBy: { id: "u-maria", name: "Maria Aparecida dos Santos Albuquerque" },
  }),
  fakeSignInClient({
    id: "c-3",
    host: "id.example.org",
    clientId: "dcr_8f2b",
    name: "Orders · Acme",
    registered: true,
    savedBy: null,
    app: ORDERS,
    accounts: 0,
  }),
];
/** The workspace's Sign-in clients: two that are wanted, a shared one, one app's own and one the app got by itself. */
export const Clients = settings({
  clients: CLIENTS,
  wanted: [
    {
      host: "login.other.example.com",
      tokenHost: "login.other.example.com",
      app: ORDERS,
      account: "mail",
      scopes: ["mail.read"],
      registers: false,
      paste: PASTE,
    },
    {
      host: LONG_HOST,
      tokenHost: LONG_HOST,
      app: LONG_APP,
      account: "calendar",
      scopes: SCOPES,
      registers: true,
      paste: PASTE,
    },
  ],
});
/** Before one is removed: the accounts that stop, and what is left to do at the service. */
export const Removing = settings({ clients: CLIENTS.slice(1, 2) }, async () => {
  await press(".ac-setrow button[aria-haspopup]", -1);
  await press('[role="menuitem"]', -1);
  await found('[role="dialog"], [role="alertdialog"]');
});
