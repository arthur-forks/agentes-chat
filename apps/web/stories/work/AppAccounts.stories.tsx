import {
  ApiError,
  type WorkspaceAppAccount,
  type WorkspaceAppAccountItem,
  type WorkspaceAppCertificate,
  type WorkspaceAppSeveralLine,
} from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fireEvent, userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import {
  type FakeAppAccess,
  fakeAccountField,
  fakeAccountOfKey,
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeAppHost,
  fakeAppTools,
  fakeCertificate,
  fakeFilledAccounts,
  fakeHeldAccount,
  fakeManyAccounts,
} from "../../test/fakes/workspace-apps";
import { NOW, ORG_ID, screen } from "../app";

/* The accounts of outside services an app uses (ADR 0408 §7): on its manage page, and in the dialog they are connected in. */
const meta = {
  title: "Web/Work/App accounts",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-manage/$app",
      files: ["components/workspace-app/AppAccounts.tsx", "components/workspace-app/ConnectAccount.tsx"],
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
/** Opens the dialog of the first account there is a button for. */
const opens = async () => {
  // The row's menu is there before how its account stands is.
  await press('[role="tabpanel"] .ac-setrow button.ac-btn:not([aria-haspopup])');
  await found('[role="dialog"] .ac-notice, [role="dialog"] input, [role="dialog"] .ac-setrow');
};
const type = async (nth: number, value: string) =>
  fireEvent.change(await found<HTMLInputElement>('[role="dialog"] input', nth), { target: { value } });
const connects = () => press('[role="dialog"] button[type="submit"]');
/** The dialog filled in and sent. */
const sent = async () => {
  await opens();
  await type(0, "ana@example.com");
  await type(1, "not a real password");
  await connects();
};

const LONG = "Orders and invoices of the shops of the whole south region";
const ANA = { id: "u-ana", name: "Ana Souza" };
const connectedAt = NOW.toISOString();
const KEPT = { item: null, vault: false, by: null };
const kept = (over: Partial<WorkspaceAppAccount> = {}): Partial<WorkspaceAppAccount> => ({
  state: "connected",
  connectedAs: "Ana's shop",
  connectedBy: ANA,
  connectedAt,
  mayDisconnect: true,
  form: {
    over: "c-1",
    fields: [
      fakeAccountField("user", { label: "User", kind: "plain", readable: true, takes: "username", kept: KEPT }),
      fakeAccountField("password", {
        label: "Password",
        kept: { item: { title: "Shop login" }, vault: true, by: ANA },
      }),
    ],
  },
  ...over,
});
const ITEMS: WorkspaceAppAccountItem[] = [
  { id: "vi-1", title: "Shop login", kind: "login", username: "ana@example.com", hasSecret: true, personal: false },
  { id: "vi-2", title: "My own key", kind: "key", username: null, hasSecret: true, personal: true },
];

const at = (
  accounts: WorkspaceAppAccount[],
  {
    access,
    items = [],
    name = "Orders",
    refusal,
    play = async () => {
      await found('[role="tabpanel"] .ac-setrow');
    },
  }: {
    access?: Partial<FakeAppAccess>;
    items?: WorkspaceAppAccountItem[];
    name?: string;
    /** What the server refuses a change with. */
    refusal?: ApiError;
    play?: () => Promise<void>;
  } = {},
): StoryObj => {
  const app = { id: "app-orders", handle: "orders", name };
  return screen(`/org/${ORG_ID}/app-manage/orders`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      accountItems: items,
      workspaceAppRefusal: refusal,
      appTools: [fakeAppTools({ app })],
      appAccesses: [fakeAppAccess({ app: { ...app, draft: false }, ...fakeAccounts(...accounts), ...access })],
    }),
    play,
  });
};

/** One of each: stopped working, never connected, connected, and one its live Version no longer uses. */
export const EachStanding = at(
  [
    fakeAppAccount("mail", kept({ state: "needs_reconnect", why: "app", said: "The password expired on Tuesday" })),
    fakeAppAccount("bank"),
    fakeAppAccount("shop", kept()),
    fakeAppAccount("old_shop", kept({ used: false })),
  ],
  {
    access: {
      hosts: [fakeAppHost("maps.example.com")],
      accountsMissing: [{ account: "stock", hosts: ["stock.example.com"], asked: false }],
    },
  },
);

/** For who manages the apps and not this one: its owner is asked, by name. */
export const SomeoneElses = at(
  [
    fakeAppAccount("mail", { state: "needs_reconnect", why: "vault_gone", mayConnect: false, form: null, ask: ANA }),
    fakeAppAccount("shop", { mayConnect: false, form: null, ask: ANA }),
  ],
  { access: { owner: ANA } },
);

const SERVICE = "accounts_payable.reconciliation_with_the_bank_of_the_south_region";
const FAR = [
  "*.quarterly-statements-with-the-bank-of-the-south-region.accounting.example.com",
  "sign-in.example.com:8443",
  "files.example.com",
];
const worst = fakeAppAccount(SERVICE, {
  ...kept({
    state: "needs_reconnect",
    why: "app",
    said: `Der Zugang wurde gesperrt. ${"Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen ".repeat(4)}`,
    connectedAs: "The shop of Maria Fernanda Albuquerque de Vasconcelos e Silva at the harbour, second floor",
    connectedBy: { id: "u-1", name: "Maria Fernanda Albuquerque de Vasconcelos e Silva" },
  }),
  hosts: FAR,
  form: {
    over: "c-1",
    fields: [
      fakeAccountField("identifier_of_the_customer_at_the_accounting_portal_of_the_region", {
        kind: "plain",
        readable: true,
        kept: KEPT,
      }),
      fakeAccountField("password", {
        label: "The password of the user that only reads, as the bank's manager sent it by post",
        kept: { item: null, vault: true, by: { id: "u-1", name: "Maria Fernanda Albuquerque de Vasconcelos e Silva" } },
      }),
      fakeAccountField("k", { label: "K", readable: true }),
    ],
  },
});
const LONG_ITEMS: WorkspaceAppAccountItem[] = [
  {
    id: "vi-long",
    title: "Quarterly tax filing portal for the regional subsidiaries and their auditors",
    kind: "login",
    username: "accounts.payable.regional.subsidiaries.team@example.com",
    hasSecret: true,
    personal: false,
  },
  ...ITEMS,
];
/** The longest names there are, with what a service said of it, among enough of them to fold. */
export const WorstCase = at([worst, ...Array.from({ length: 24 }, (_, n) => fakeAppAccount(`region_${n + 1}`))], {
  name: LONG,
});

/** The dialog as it opens: where the secrets go, and which field the app's code reads. */
export const Connecting = at([fakeAppAccount("shop")], { play: opens });
/** With Vault items that fit: one for every field, or one for each. */
export const ConnectingFromTheVault = at([fakeAppAccount("shop")], {
  items: ITEMS,
  play: async () => {
    await opens();
    await press('[role="dialog"] .wa-account__box [role="combobox"]', -1);
    await press('[role="option"]');
  },
});
export const Connected = at([fakeAppAccount("shop")], {
  play: async () => {
    await sent();
    await found('[role="dialog"] .ac-notice');
  },
});
/** The app's own check said no: what the service answered, and a way in without it. */
export const TheCheckFailed = at([fakeAppAccount("shop")], {
  access: { check: () => ({ why: "failed", said: "401: this user has no access to the shop" }) },
  play: async () => {
    await sent();
    await found('[role="dialog"] .ac-notice');
  },
});
/** One filled in before, with a field opened to hold something else. */
export const Replacing = at([fakeAppAccount("shop", kept())], {
  items: ITEMS,
  play: async () => {
    await opens();
    await press('[role="dialog"] .ac-setrow .ac-btn', -1);
    await found('[role="dialog"] .ac-setrow input');
  },
});
/** One that stopped working, at its longest. */
export const ReconnectingWorstCase = at([worst], {
  name: LONG,
  items: LONG_ITEMS,
  access: { check: () => ({ why: "failed", said: worst.said }) },
  play: async () => {
    await opens();
    // The one that holds nothing yet is open, and nothing connects before it is filled in.
    await type(0, "not a real key");
    await connects();
    await found('[role="dialog"] .wa-account__said');
    await press('[role="dialog"] .ac-setrow .ac-btn', -1);
  },
});
/** The longest one, filled in for the first time. */
export const ConnectingWorstCase = at(
  [
    {
      ...worst,
      state: "not_connected",
      why: null,
      said: null,
      connectedAs: null,
      connectedBy: null,
      form: worst.form && {
        over: null,
        fields: worst.form.fields.map((field) => ({ ...field, kept: null })),
      },
    },
  ],
  { name: LONG, items: LONG_ITEMS, play: opens },
);

/** A certificate: its file and the file's password, then what may be read of it. */
const COMPANY = { label: "Company certificate", kind: "certificate", takes: null } as const;
const signs = (kept?: WorkspaceAppCertificate, label: string = COMPANY.label) => ({
  over: kept ? "c-1" : null,
  fields: [
    fakeAccountField("company", { ...COMPANY, label, kept: kept ? { ...KEPT, certificate: kept } : null }),
    fakeAccountField("password", { label: "Password", kept: kept ? KEPT : null }),
  ],
});
const picks = async (name: string) => {
  const files = [new File(["not a real certificate"], name)];
  fireEvent.change(await found('[role="dialog"] input[type="file"]'), { target: { files } });
  await waitFor(() => {
    if (!document.querySelector('[role="dialog"]')?.outerHTML.includes(name)) throw new Error(`${name} isn't picked`);
  });
};
export const Certificate = at([fakeAppAccount("bank", { form: signs() })], { play: opens });
export const CertificateRefused = at([fakeAppAccount("bank", { form: signs() })], {
  refusal: new ApiError(400, "workspace_app.certificate_password", "Wrong password"),
  play: async () => {
    await opens();
    await picks("example-company-2026.pfx");
    await type(-1, "not a real password");
    await connects();
    await found('[role="dialog"] .ac-notice');
  },
});
export const CertificateKept = at([fakeAppAccount("bank", kept({ form: signs(fakeCertificate()) }))], { play: opens });
export const CertificateExpired = at([
  fakeAppAccount("bank", kept({ state: "needs_reconnect", why: "expired", form: signs(fakeCertificate()) })),
]);
/** The longest names, and a file of a longer one picked over it. */
export const CertificateWorstCase = at(
  [
    fakeAppAccount(
      SERVICE,
      kept({
        ...{ state: "needs_reconnect", why: "expired", hosts: FAR },
        form: signs(
          fakeCertificate({
            subject: "COMPANHIA DE ENGENHARIA E SANEAMENTO DA REGIAO METROPOLITANA DO LITORAL SUL LTDA:11222333000181",
            issuer: "Autoridade Certificadora Exemplo da Secretaria dos Registros do Estado do Litoral Sul v5",
          }),
          "The certificate of the company that pays, as the accountant of the region exported it",
        ),
      }),
    ),
  ],
  {
    name: LONG,
    play: async () => {
      await opens();
      await press('[role="dialog"] .ac-setrow .ac-btn', 0);
      await picks("companhia_de_engenharia_e_saneamento_da_regiao_metropolitana_do_litoral_sul_2026_final.pfx");
    },
  },
);

/** Asked before it is disconnected, and before it is taken from the app. */
const asks = (nth: number) => async () => {
  fireEvent.keyDown(await found('[role="tabpanel"] .ac-setrow button[aria-haspopup="menu"]'), { key: "Enter" });
  await press('[role="menuitem"]', nth);
  await found('[role="dialog"]');
};
export const Disconnecting = at([fakeAppAccount("shop", kept())], { play: asks(0) });
export const TakingItBack = at([worst], { name: LONG, play: asks(-1) });

/** One the app signs in to by itself: made on the app's own page, so nothing is filled in here. */
export const Held = at([fakeHeldAccount()]);
export const HeldConnecting = at([fakeHeldAccount()], { play: opens });
export const HeldDropped = at(
  [
    fakeHeldAccount({
      ...{ state: "needs_reconnect", why: "app", said: "The phone was removed from the service" },
      ...{ connectedAs: "+55 11 5555 0101", connectedBy: ANA, connectedAt, mayDisconnect: true },
    }),
  ],
  { play: opens },
);
const PHONES = [
  fakeAccountOfKey("reception", { why: "app", said: "The phone was removed from the service" }),
  ...["workshop", "shop", "night-shift"].map((key) => fakeAccountOfKey(key)),
];
const REGIONS = Array.from({ length: 120 }, (_, n) =>
  fakeAccountOfKey(`bartholomew.featherstonehaugh-cholmondeley+shop-${n}@accounting.example.com`, {
    connectedAs: n % 3 ? "The shop of Maria Fernanda Albuquerque de Vasconcelos e Silva at the harbour" : null,
    connectedBy: { id: "u-1", name: "Maria Fernanda Albuquerque de Vasconcelos e Silva" },
    ...(n < 2 ? { why: "app", said: worst.said } : {}),
  }),
);
/** The page of the ones it signed in to by keys of its own, which the row that stands for them all leads to. */
const listed = (
  keys: Parameters<typeof fakeManyAccounts>[0],
  {
    name = "Orders",
    over = {},
    access = fakeManyAccounts(keys, over),
    play,
  }: { name?: string; over?: Partial<WorkspaceAppAccount>; access?: Partial<FakeAppAccess>; play?: Play } = {},
): StoryObj => {
  const app = { id: "app-orders", handle: "orders", name };
  return {
    ...screen(`/org/${ORG_ID}/app-manage/orders/accounts/${access.accounts?.[0]?.account ?? "phone"}`, {
      state: (s: FakeState): FakeState => ({
        ...s,
        appTools: [fakeAppTools({ app })],
        appAccesses: [fakeAppAccess({ app: { ...app, draft: false }, ...access })],
      }),
      play: play ?? (async () => void (await found(".page .ac-setrow"))),
    }),
    parameters: {
      layout: "fullscreen",
      covers: {
        route: "/org/$orgId/app-manage/$app/accounts/$account",
        files: ["components/workspace-app/AccountKeysPage.tsx", "components/workspace-app/AddSeveral.tsx"],
      },
    },
  };
};
type Play = () => Promise<void>;
export const Many = at([], { access: fakeManyAccounts(PHONES) });
export const ManyListed = listed(PHONES);
export const ManyListedWorstCase = listed(REGIONS, { name: LONG, over: { account: SERVICE, hosts: FAR } });
/** Everything it had was disconnected. */
export const NoneLeft = listed([], { play: async () => void (await found(".page .ac-empty")) });
/** A search that finds none of them. */
export const ManyNotFound = listed(REGIONS, {
  play: async () => {
    fireEvent.change(await found<HTMLInputElement>('.page input[type="search"], .page input'), {
      target: { value: "no such phone" },
    });
    await found(".page .ac-empty");
  },
});
/** Asked before one of them is disconnected. */
export const ManyDisconnecting = listed(PHONES, {
  play: async () => {
    await press(".page .ac-setrow .ac-btn", -1);
    await found('[role="dialog"] .ac-btn--danger');
  },
});

/* Many that people fill in, such as a company's clients at a portal. */
const CLIENTS = [
  fakeAccountOfKey("harbour", { connectedAs: null, why: "app", said: "The password expired on Tuesday" }),
  ...["bakery", "garage", "school"].map((key) => fakeAccountOfKey(key, { connectedAs: `Client of the ${key}` })),
];
const filled = (
  keys: typeof CLIENTS,
  {
    play,
    several,
    ...over
  }: Parameters<typeof fakeFilledAccounts>[1] & Pick<FakeAppAccess, "several"> & { play?: Play },
  name?: string,
) => listed(keys, { access: { ...fakeFilledAccounts(keys, over), several }, name, play });
export const Filled = filled(CLIENTS, {});
/** As many as there can be, the ones that need a person first. */
export const FilledFull = filled(
  [
    ...CLIENTS.slice(0, 1),
    ...Array.from({ length: 1999 }, (_, n) =>
      fakeAccountOfKey(`client-${n + 1}`, { connectedAs: `Client number ${n + 1}` }),
    ),
  ],
  {},
);
export const FilledNone = filled([], { play: async () => void (await found(".page .ac-empty")) });
export const FilledWorstCase = filled(REGIONS, { account: SERVICE, hosts: FAR }, LONG);
export const AddingOne = filled(CLIENTS, {
  play: async () => {
    await press(".ac-pagehead__actions .ac-btn", -1);
    await found('[role="dialog"] input');
  },
});
export const ReconnectingOne = filled(CLIENTS, {
  play: async () => {
    await press(".page .ac-setrow .ac-btn");
    await found('[role="dialog"] .ac-setrow');
  },
});

/** "Add several": from a CSV file and, here, the certificates it names. */
const LABEL = "The certificate of the company that pays, as the accountant exported it";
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
} satisfies Parameters<typeof fakeFilledAccounts>[1];
const severalOpens = async () => {
  await press(".ac-pagehead__actions .ac-btn");
  await found('[role="dialog"] .wa-several__columns');
};
const severalStarts =
  (csv: string, ...certificates: string[]) =>
  async () => {
    await severalOpens();
    const picks = (nth: number, names: string[]) =>
      found('[role="dialog"] input[type="file"]', nth).then((input) =>
        fireEvent.change(input, { target: { files: names.map((name) => new File(["nothing"], name)) } }),
      );
    await picks(0, [csv]);
    if (certificates.length > 0) await picks(1, certificates);
    await waitFor(() => {
      if (!document.querySelector('[role="dialog"]')?.outerHTML.includes(csv)) throw new Error("The file isn't picked");
    });
    await press('[role="dialog"] .ac-btn--primary');
    await found('[role="dialog"] .wa-several__counts, [role="dialog"] .ac-fillbar');
  };
const CAME: WorkspaceAppSeveralLine[] = [
  { kind: "read", total: 240, unnamed: 0 },
  ...Array.from({ length: 128 }, (_, n) => ({
    ...({ kind: "connected", row: n + 2, key: `client-${n}`, unchecked: false } as const),
  })),
  {
    ...{ kind: "failed", row: 131, key: "harbour", refusal: null },
    check: { why: "failed", said: "401: this user has no access to the portal" },
  },
  {
    ...{ kind: "failed", row: 132, key: "" },
    refusal: { code: "workspace_app.account_field_missing", params: { field: "password" } },
    check: null,
  },
];
export const SeveralChoosing = filled(CLIENTS, { ...SIGNS, play: severalOpens });
export const SeveralGoing = filled(CLIENTS, {
  ...SIGNS,
  several: { lines: CAME, goes: true },
  play: severalStarts("clients.csv", "north.pfx", "south.pfx"),
});
export const SeveralOver = filled(CLIENTS, {
  several: { lines: [...CAME, { kind: "over", stopped: { code: "workspace_app.accounts_no_answer" } }] },
  play: severalStarts("clients.csv"),
});
export const SeveralRefused = filled(CLIENTS, {
  ...SIGNS,
  several: {
    lines: [],
    refused: new ApiError(400, "workspace_app.accounts_file_quote", "A quotation mark is out of place", { row: 131 }),
  },
  play: async () => {
    await severalStarts("clients.csv", "north.pfx")().catch(() => {});
    await found('[role="dialog"] .ac-notice');
  },
});
const LONG_KEY = "bartholomew.featherstonehaugh-cholmondeley+shop@accounting.example.com";
/** Its longest names, and more lines that failed than are shown at once. */
export const SeveralWorstCase = filled(
  REGIONS,
  {
    ...{ account: SERVICE, hosts: FAR, columns: ["key", ...worstColumns(), LABEL, `${LABEL} password`] },
    form: signs(undefined, LABEL),
    several: {
      lines: [
        { kind: "read", total: 2000, unnamed: 1312 },
        ...Array.from(
          { length: 75 },
          (_, n): WorkspaceAppSeveralLine => ({
            ...{ kind: "failed", row: 1900 + n, key: `${n}-${LONG_KEY}` },
            ...(n % 2
              ? {
                  refusal: { code: "workspace_app.accounts_file_not_chosen", params: { field: "company" } },
                  check: null,
                }
              : { refusal: null, check: { why: "failed", said: worst.said } }),
          }),
        ),
        { kind: "connected", row: 1980, key: "last", unchecked: true },
        { kind: "had", row: 1981, key: "first" },
        { kind: "over", stopped: { code: "workspace_app.accounts_broke_off" } },
      ],
    },
    play: severalStarts(
      "clients_of_the_accounts_payable_team_of_the_south_region_2026_final_checked_twice.csv",
      "a.pfx",
    ),
  },
  LONG,
);
export const SeveralWorstCaseChoosing = filled(
  REGIONS,
  {
    ...{ account: SERVICE, hosts: FAR, columns: ["key", ...worstColumns(), LABEL, `${LABEL} password`] },
    form: signs(undefined, LABEL),
    play: severalOpens,
  },
  LONG,
);
function worstColumns() {
  return (worst.form?.fields ?? []).map(({ label, name }) => label ?? name);
}
