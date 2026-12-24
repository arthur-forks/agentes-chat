import type { Meta, StoryObj } from "@storybook/react-vite";
import { waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { type FakeListener, fakeEnding, fakeListener } from "../../test/fakes/workspace-app-listeners";
import { ARCHIVED, type FakeAppAccess, fakeAppAccess, fakeAppTools, fakePause } from "../../test/fakes/workspace-apps";
import { NOW, ORG_ID, screen } from "../app";

/* Code of an app's own that keeps running (ADR 0407 §10). */
const meta = {
  title: "Web/Work/App Listener",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-manage/$app/listeners/$listener",
      files: [
        "components/workspace-app/listeners/AppListenerPage.tsx",
        "components/workspace-app/listeners/ListenerChip.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** By what draws it, never by its words: each of these is pictured in German too. */
const shows = (selector: string) => async () => {
  await waitFor(
    () => {
      if (!document.querySelector(selector)) throw new Error(`Nothing matches ${selector}`);
    },
    { timeout: 5000 },
  );
};

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();
const PATH = `/org/${ORG_ID}/app-manage/orders/listeners/l1`;
const at = (one: Partial<FakeListener>, access: Partial<FakeAppAccess> = {}): StoryObj =>
  screen(PATH, {
    state: (s: FakeState): FakeState => ({
      ...s,
      appTools: [fakeAppTools()],
      appAccesses: [fakeAppAccess({ runs: [fakeListener("l1", one)], ...access })],
    }),
    play: shows(".app-record__row, .app-tools .ac-empty"),
  });

const ended = (hours: number, over: Parameters<typeof fakeEnding>[0] = {}) =>
  fakeEnding({ startedAt: ago(hours + 6), endedAt: ago(hours), failure: null, ...over });
const failed = (message: string) => ({ cause: "threw", error: { code: "app_error", message } });
/** One of each way it may end that a person meets. */
const ENDINGS = [
  ended(2, { reason: "threw", failure: failed("The connection was closed by the other side") }),
  ended(9, { reason: "new_version" }),
  ended(26, { reason: "returned", startedAt: ago(26.001) }),
  ended(30, { reason: "memory" }),
  ended(50, { reason: "app", said: "The number was signed out" }),
  ended(74, { reason: "person" }),
];
const LOG = [
  { level: "log", text: "Connected as +55 11 5550-0101", at: ago(1.9) },
  { level: "warn", text: "Reconnecting in 2 s", at: ago(2) },
  { level: "error", text: "The connection was closed by the other side", at: ago(2) },
  { level: "log", text: "3 chats were read", at: ago(26) },
];
const NUMBER: Partial<FakeListener> = {
  key: "+55 11 5550-0101",
  since: ago(1.9),
  status: "Connected, 3 chats open",
  restarts: 1,
  last: { at: ago(2), reason: "threw" },
  endings: ENDINGS,
  log: LOG,
};

/** One that runs, with each way it ended before. */
export const Runs = at(NUMBER);
/** It ended, and starts again in a while. */
export const Waits = at({ ...NUMBER, state: "waiting", since: ago(0), nextAt: ago(-0.002), status: null });
/** It ended five times in a row. */
export const Halted = at({ ...NUMBER, state: "halted", haltedFor: "endings", restarts: 5, status: null });
/** The app's code was ended for its memory five times in a row, so that every one of its Listeners rests. */
export const HaltedTogether = at({
  ...NUMBER,
  ...{ state: "halted", haltedFor: "memory", restarts: 5, together: 12, status: null },
  last: { at: ago(2), reason: "memory" },
});
export const StoppedByAPerson = at({ ...NUMBER, state: "stopped", stoppedBy: "person", status: null });
/** The app's code stopped it, and said why. */
export const StoppedByTheApp = at({
  ...NUMBER,
  ...{ state: "stopped", stoppedBy: "app", stopReason: "The number was signed out", status: null },
});
/** Nobody lets it keep running any more: nothing here starts it. */
export const TakenBack = at({ ...NUMBER, state: "stopped", stoppedBy: "approval", status: null });
export const AppPaused = at({ ...NUMBER, state: "paused", standing: fakePause(["person"]), status: null });
export const Archived = at({ ...NUMBER, state: "paused", standing: ARCHIVED, status: null });
/** It was just started for the first time. */
export const NeverEnded = at({ state: "starting", since: ago(0) });
/** For whoever manages the workspace's apps and isn't in this one's audience: facts, and the way in. */
export const FromOutside = at({ ...NUMBER, readsAll: false });

const LONG_ERROR = [
  "The service answered 503 for https://api.example.com/v3/organizations/south-region/sessions/ses_9f8e7d6c5b4a39281706f5e4d3c2b1a0/stream",
  ...Array.from({ length: 12 }, (_, i) => `    at connect (sessions.ts:${i + 12}:9)`),
].join("\n");
/** The longest names and words of the app's, one that never stays up, and a record and a log that go on. */
export const WorstCase = at(
  {
    listener: "receive_messages_of_every_shop_of_the_whole_south_region_v2",
    key: "bartholomew.featherstonehaugh-cholmondeley+support-of-the-south-region@accounting.example.com",
    ...{ state: "halted", haltedFor: "computing", restarts: 12_000, together: 50, since: ago(400) },
    last: { at: ago(400), reason: "computing" },
    status: `Reading ${"the messages of Maria Fernanda Albuquerque de Vasconcelos e Silva, ".repeat(3)}`,
    endings: Array.from({ length: 80 }, (_, n) =>
      ended(400 + n / 3, n % 3 ? { reason: "threw", failure: failed(LONG_ERROR) } : { reason: "computing" }),
    ),
    log: Array.from({ length: 400 }, (_, n) => ({
      level: n % 5 ? "log" : "error",
      text: n % 5 ? `Message ${n} of 9f8b7c6d5e4f3a2b1c0d9f8b7c6d5e4f3a2b1c0d` : LONG_ERROR,
      at: ago(400 + n / 6),
    })),
  },
  {
    app: {
      id: "app-orders",
      handle: "orders",
      name: "Orders and invoices of the shops of the whole south region",
      draft: false,
    },
  },
);

export const Loading: StoryObj = screen(PATH, {
  prepare: (api) => {
    api.workspaceApps.listener = () => new Promise(() => {});
  },
  reads: 1,
});
export const Gone: StoryObj = screen(PATH, { play: shows(".ac-empty") });
