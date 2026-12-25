import type { WorkspaceAppAccount } from "@agenteschat/client";
import { APP_PAGE_FRAME } from "@agenteschat/client/lib/page-text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { fakeSignInAccount } from "../../test/fakes/app-sign-in";
import {
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeHeldAccount,
  fakeOwnAccount,
  fakeWorkspaceApp,
} from "../../test/fakes/workspace-apps";
import { ORG_ID, screen } from "../app";

/* What an app asks of a person's own: the card where its page will be, and over the page from its strip (ADR 0409 §8). */
const meta = {
  title: "Web/Work/App lending",
  tags: ["long-text"],
  parameters: {
    covers: { route: "/org/$orgId/apps/$app/$", files: ["components/workspace-app/Lending.tsx"] },
  },
} satisfies Meta;
export default meta;

/** The server's frame, which the catalog has no server to ask for. */
const frame = URL.createObjectURL(new Blob([APP_PAGE_FRAME], { type: "text/html" }));
const NAME = "Orders";
const LONG_NAME = "Orders and invoices of the shops of the whole south region";
const found = (selector: string) =>
  waitFor(() => expect(document.querySelector(selector)).not.toBeNull(), { timeout: 5000 });

const at = (
  held: WorkspaceAppAccount[],
  { name = NAME, answered, play }: { name?: string; answered?: boolean; play?: () => Promise<void> } = {},
): StoryObj => {
  const { page, ...opened } = fakeWorkspaceApp({
    app: { id: "app-orders", handle: "orders", name, draft: false },
  });
  return screen(`/org/${ORG_ID}/apps/orders`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      openedApps: [{ ...opened, page: page && { ...page, kit: { ...page.kit, frame } } }],
      appAccesses: [
        fakeAppAccess({
          app: opened.app,
          ...fakeAccounts(...held),
          answered: answered ? held.map(({ account }) => account) : [],
        }),
      ],
    }),
    play: play ?? (() => found(".app-page__card .ac-approval")),
  });
};
const reviews = async () => {
  await found(".app-page__frame[data-ready]");
  const review = [...document.querySelectorAll<HTMLElement>(".app-page__strip button")].at(-1);
  if (review) await userEvent.click(review);
  await found('[role="dialog"] .wa-reach__piece');
};

const mail = fakeOwnAccount("mail");
const { own } = mail;
/** Everything at once: long names, many addresses, a field the code reads, one signed in to, one that stopped. */
const WORST: WorkspaceAppAccount[] = [
  fakeOwnAccount("personal_mailbox_of_the_whole_south_region", {
    hosts: [
      "imap.southern-region.shops-and-invoices.example.com",
      "smtp.southern-region.shops-and-invoices.example.com",
    ],
    own: { away: true },
  }),
  { ...fakeSignInAccount("drive"), own },
  fakeOwnAccount("bank", {
    state: "needs_reconnect",
    said: "The password of this account expired on the first day of the month and has to be changed at the service",
    form: { over: "c-1", fields: fakeAppAccount("bank").form?.fields ?? [] },
  }),
  fakeOwnAccount("calendar", {
    state: "connected",
    form: { over: "c-2", fields: [] },
    own: { newHosts: ["calendar-files.southern-region.example.com"] },
  }),
];

/** One account: the buttons answer it, and there is no box. */
export const OneAccount = at([mail]);
/** One its code signs in to by itself: it says that the code reads the sign-in, and Allow leads to its page. */
export const HeldAccount = at([fakeHeldAccount({ own })]);
export const Several = at([mail, { ...fakeSignInAccount("drive"), own }]);
export const LongestCard = at(WORST, { name: LONG_NAME });

/** After "Not now", and on every visit from then on. */
export const NotLent = at([mail], { answered: true, play: () => found(".app-page__frame[data-ready]") });
export const StripLong = at(WORST, {
  name: LONG_NAME,
  answered: true,
  play: () => found(".app-page__frame[data-ready]"),
});
export const ReviewOverThePage = at([mail], { answered: true, play: reviews });
export const LongestReview = at(WORST, { name: LONG_NAME, answered: true, play: reviews });
