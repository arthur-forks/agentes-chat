import { ApiError, type WorkspaceAppHandOffPage } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { notification } from "../../test/fakes/notifications";
import { fakeExecution, fakeStep } from "../../test/fakes/workspace-app-executions";
import { type FakeHandOffs, fakeHandOff, fakeLook, fakeOpenBrowser } from "../../test/fakes/workspace-app-hand-offs";
import { fakeAppAccess, fakeAppTools } from "../../test/fakes/workspace-apps";
import { aPage } from "../a-page";
import { NOW, ORG_ID, screen } from "../app";

/* A page of an app's browser that needs a person (ADR 0411 §10): its own page, its notice, and watching a browser. */
const meta = {
  title: "Web/Work/App hand-offs",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-hand-offs/$handOff",
      files: [
        "components/workspace-app/hand-offs/HandOffPage.tsx",
        "components/workspace-app/hand-offs/BrowserStage.tsx",
        "components/workspace-app/hand-offs/Watching.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** By what draws it, never by its words: each of these is pictured in German too. */
const found = async (selector: string): Promise<HTMLElement> =>
  waitFor(
    () => {
      const one = document.querySelector<HTMLElement>(selector);
      if (!one) throw new Error(`Nothing matches ${selector}`);
      return one;
    },
    { timeout: 5000 },
  );
const shows = (selector: string) => async () => {
  await found(selector);
};

const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
/** Who the stories are signed in as. */
const ME = { id: "u-walter", name: "Walter" };
const ANA = { id: "u-ana", name: "Ana Souza" };
const LONG = "Orders and invoices of the shops of the whole south region";
const LONG_NAME = { id: "u-long", name: "Bartholomew Featherstonehaugh-Cholmondeley de Vasconcelos e Silva" };
const LONG_DOING =
  "Type the code that the bank of the south region sent by text message to the phone of whoever signs for the company, then press Continue once and wait for the list of statements. The code is good for ten minutes and is sent again at https://bank-of-the-south-region.accounting.example.com/sign-in/second-step/send-again";
const page = (over: Partial<WorkspaceAppHandOffPage> = {}): WorkspaceAppHandOffPage => ({
  ...fakeHandOff({ createdAt: ago(5), dueAt: ago(-20 * 60) }),
  mine: false,
  ...over,
});
const pictured = (): FakeHandOffs => ({ shows: fakeLook({ data: aPage(1280, 800) }) });
const at = (path: string, state: () => Partial<FakeState>, play: () => Promise<void>): StoryObj =>
  screen(path, {
    state: (s: FakeState): FakeState => ({
      ...s,
      appTools: [fakeAppTools()],
      appAccesses: [fakeAppAccess()],
      ...state(),
    }),
    play,
  });
const its = (over: Partial<WorkspaceAppHandOffPage>, play = shows(".wa-handoff"), hands = pictured) =>
  at(`/org/${ORG_ID}/app-hand-offs/hand-1`, () => ({ appHandOffs: { ...hands(), pages: [page(over)] } }), play);

const HELD = { state: "held", takenAt: ago(2) } as const;
export const Waits = its({});
export const WaitsWorstCase = its({
  doing: LONG_DOING,
  computer: "The old laptop in the stock room of the shop of Porto Alegre",
  app: { ...page().app, name: LONG },
});
export const InControl = its({ ...HELD, mine: true, controller: ME }, shows(".wa-stage img"));
export const InControlWorstCase = its(
  { ...HELD, mine: true, controller: ME, doing: LONG_DOING, app: { ...page().app, name: LONG } },
  shows(".wa-stage img"),
  () => ({
    shows: fakeLook({
      ...{ data: aPage(1280, 800), title: "Statements of all the accounts of the company, by month and by shop" },
      host: "bank-of-the-south-region.quarterly-statements.accounting.example.com",
    }),
  }),
);
/** The computer stopped answering: what was there stays, and nothing pressed goes. */
export const ComputerAway = its({ ...HELD, mine: true, controller: ME }, shows(".wa-handoff"), () => ({
  shows: new ApiError(503, "workspace_app.computer_away", "The computer is away"),
}));
export const SomebodyHasIt = its({ ...HELD, controller: LONG_NAME });
export const Done = its({ state: "done", controller: ANA, takenAt: ago(9), endedAt: ago(3) });
export const NobodyCame = its({ state: "out_of_time", dueAt: ago(1), endedAt: ago(1) });
export const Closed = its({ state: "stopped", computer: null, endedAt: ago(1) });
export const NotThere = at(`/org/${ORG_ID}/app-hand-offs/none`, () => ({}), shows(".page .ac-empty"));

/** Its notice, which waits in the inbox. */
export const InTheInbox = at(
  `/org/${ORG_ID}/notifications?item=0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0009`,
  () => ({
    notifications: [
      notification({
        ...{ id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0009", kind: "workspace_app_hand_off", waiting: true },
        ...{ source: { handoffId: "hand-1", workspaceAppId: "app-orders", label: "Orders" }, updatedAt: ago(5) },
        latest: { text: "Solve the captcha of the tax portal" },
      }),
    ],
    appHandOffs: { pages: [page()] },
  }),
  shows(".ib-row.is-on"),
);
InTheInbox.parameters = { ...InTheInbox.parameters, covers: { route: "/org/$orgId/notifications" } };

const RUN = `/org/${ORG_ID}/app-manage/orders/executions/e-1`;
const run = (browsers = [fakeOpenBrowser()], hands: () => FakeHandOffs = pictured) => ({
  appHandOffs: hands(),
  appActivity: {
    executions: [
      fakeExecution("e-1", {
        ...{ function: "fileReport", title: "Report of November", state: "waiting" as const, browsers, watch: true },
        steps: [fakeStep("sign in"), fakeStep("the captcha", { state: "waiting", endedAt: null })],
      }),
    ],
  },
});
const WAITING = fakeOpenBrowser({ held: "waiting", waitsFor: "person", heldAt: ago(5) });
const TAKEN = fakeOpenBrowser({ held: "person", heldBy: LONG_NAME.name, heldAt: ago(5) });
const EXECUTION = { route: "/org/$orgId/app-manage/$app/executions/$execution" };
export const BrowserOpen = at(
  RUN,
  () =>
    run([
      WAITING,
      fakeOpenBrowser({ id: "visit-2", computer: "The old laptop in the stock room of the shop of Porto Alegre" }),
      { ...TAKEN, id: "visit-3" },
      fakeOpenBrowser({
        id: "visit-4",
        held: "agent",
        heldBy: "Customer care and returns of the whole of the south",
        heldAt: ago(5),
      }),
    ]),
  shows(".page .ac-setrow .ac-btn"),
);
BrowserOpen.parameters = { ...BrowserOpen.parameters, covers: EXECUTION };
export const Watched = at(
  RUN,
  () => run([WAITING]),
  async () => {
    await userEvent.click(await found(".page .ac-setrow .ac-btn"));
    await found('[role="dialog"] .wa-stage img');
  },
);
Watched.parameters = { ...Watched.parameters, covers: EXECUTION };
/** A person has control, so whoever watches sees nothing. */
export const WatchedInPrivate = at(
  RUN,
  () => run([TAKEN], () => ({ shows: "hidden" })),
  async () => {
    await userEvent.click(await found(".page .ac-setrow .ac-btn"));
    await found('[role="dialog"] .wa-stage__dark');
  },
);
WatchedInPrivate.parameters = { ...WatchedInPrivate.parameters, covers: EXECUTION };
