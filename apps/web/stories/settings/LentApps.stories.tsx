import type { WorkspaceAppAccount, WorkspaceAppEntry } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { fakeSignInAccount } from "../../test/fakes/app-sign-in";
import {
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeAppEntry,
  fakeOwnAccount,
} from "../../test/fakes/workspace-apps";
import { ORG_ID, screen } from "../app";

/* What each Workspace app holds of a person's own, in their settings (ADR 0409 §8): the list, and an app's page. */
const meta = {
  title: "Web/Settings/Lent apps",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/settings_/lent/$app",
      files: ["components/workspace-app/LentApps.tsx", "components/workspace-app/LentApp.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const LONG_NAME = "Orders and invoices of the shops of the whole south region";
const found = (selector: string) =>
  waitFor(() => expect(document.querySelector(selector)).not.toBeNull(), { timeout: 5000 });
const form = { over: "c-1", fields: fakeAppAccount("mail").form?.fields ?? [] };
const mail = fakeOwnAccount("mail", { state: "connected", connectedAs: "ana@example.com", form });

type App = Partial<WorkspaceAppEntry> & { held?: WorkspaceAppAccount[] };
const at = (path: string, apps: Record<string, App>, shown = ".ac-setrow", play?: () => Promise<void>): StoryObj => {
  const entries = Object.entries(apps).map(([id, { held: _, ...over }]) => fakeAppEntry(id, { draft: false, ...over }));
  return screen(`/org/${ORG_ID}/settings/lent${path}`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      workspaceAppList: { on: true, ask: null, apps: entries },
      appAccesses: entries.map(({ id, handle, name }) =>
        fakeAppAccess({ app: { id, handle, name, draft: false }, ...fakeAccounts(...(apps[handle]?.held ?? [])) }),
      ),
    }),
    play: async () => {
      await found(shown);
      await play?.();
    },
  });
};

export const List = at("", {
  orders: { name: "Orders", held: [mail] },
  stock: { name: "Stock", muted: true },
  agenda: { name: "Agenda", held: [fakeOwnAccount("calendar", { state: "needs_reconnect", form })] },
});
/** More than fit, with long names, and one that needs the person. */
export const LongList = at(
  "",
  Object.fromEntries(
    Array.from({ length: 24 }, (_, i) => [
      `app-${i}`,
      {
        name: i % 5 === 0 ? `${LONG_NAME} ${i}` : `App ${i}`,
        muted: i % 3 === 0,
        held:
          i === 10
            ? [
                { ...mail, account: "personal_mailbox_of_the_whole_south_region", state: "needs_reconnect" },
                { ...mail, account: "calendar" },
                { ...mail, account: "drive_of_the_whole_south_region" },
              ]
            : i % 4 === 0
              ? [mail]
              : [],
      },
    ]),
  ),
);
export const NoApps = at("", {}, ".ac-empty");

export const OneApp = at("/orders", { orders: { held: [mail] } });
/** Every state an account can be in, with the longest words. */
export const OneAppWorst = at("/orders", {
  orders: {
    name: LONG_NAME,
    muted: true,
    held: [
      {
        ...mail,
        account: "personal_mailbox_of_the_whole_south_region",
        connectedAs: "ana.maria.souza.de.oliveira@southern-region.shops-and-invoices.example.com",
        hosts: ["imap.southern-region.shops-and-invoices.example.com", "smtp.example.com"],
        own: { away: true, newHosts: ["files.southern-region.shops-and-invoices.example.com"], takenBackAt: null },
      },
      fakeOwnAccount("bank", { state: "needs_reconnect", said: "The password of this account expired", form }),
      fakeOwnAccount("calendar", { own: { takenBackAt: "2026-01-10T11:00:00Z" } }),
      fakeOwnAccount("shop"),
    ],
  },
});
export const AsksNothing = at("/orders", { orders: {} }, ".ac-empty");

const takesBack = async () => {
  const buttons = document.querySelectorAll<HTMLElement>(".ac-setrow .ac-btn");
  const last = buttons.item(buttons.length - 1);
  await userEvent.click(last);
  await found('[role="dialog"] .ac-btn--danger');
};
export const TakingBack = at("/orders", { orders: { held: [mail] } }, ".ac-setrow .ac-btn", takesBack);
export const TakingBackSignedIn = at(
  "/orders",
  {
    orders: {
      name: LONG_NAME,
      held: [{ ...fakeSignInAccount("drive_of_the_whole_south_region"), state: "connected", own: mail.own }],
    },
  },
  ".ac-setrow .ac-btn",
  takesBack,
);
