import type { WorkspaceAppFiring } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { type FakeSchedule, fakeFiring, fakeSchedule } from "../../test/fakes/workspace-app-schedules";
import { ARCHIVED, type FakeAppAccess, fakeAppAccess, fakeAppTools, fakePause } from "../../test/fakes/workspace-apps";
import { NOW, ORG_ID, screen } from "../app";

/* One time an app's code runs by itself (ADR 0406 §2, §10). */
const meta = {
  title: "Web/Work/App schedule",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-manage/$app/schedules/$schedule",
      files: [
        "components/workspace-app/schedules/AppSchedulePage.tsx",
        "components/workspace-app/schedules/ScheduleChip.tsx",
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
const PATH = `/org/${ORG_ID}/app-manage/orders/schedules/`;
const at = (one: FakeSchedule, access: Partial<FakeAppAccess> = {}): StoryObj =>
  screen(`${PATH}${encodeURIComponent(one.schedule)}`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      appTools: [fakeAppTools()],
      appAccesses: [fakeAppAccess({ timed: [one], ...access })],
    }),
    play: shows(".app-record__row, .app-tools .ac-empty"),
  });

const ran = (hours: number, over: Partial<WorkspaceAppFiring> = {}) =>
  fakeFiring({ slot: ago(hours), startedAt: ago(hours), endedAt: ago(hours), ...over });
const failed = (message: string | null): WorkspaceAppFiring["failure"] => ({
  cause: "threw",
  error: message === null ? null : { code: "app_error", message },
});
const started = (count: number, ...titles: string[]): WorkspaceAppFiring["executions"] => ({
  count,
  first: titles.map((title, n) => ({ id: `e${n}`, function: "fulfil", title })),
});
/** One of each thing that may become of a time it ran. */
const RECORD = [
  ran(0.02, { outcome: "going", ms: null, endedAt: null }),
  ran(1, { outcome: "retrying", attempts: 2, dueAt: ago(-0.1), ms: null, failure: failed("The bank is closed") }),
  ran(2, { outcome: "started", executions: started(3, "Order 48213", "Order 48214", "Order 48215") }),
  ran(3, { skipped: 1, ms: 78_400 }),
  ran(9, { missed: 5 }),
  ran(24, { outcome: "failed", attempts: 5, failure: failed("No stock left") }),
  ran(25, { outcome: "halted", executions: started(1, "Order 48200") }),
  ran(48, { outcome: "left", why: "not_declared", ms: null }),
];
const hourly = (over: Partial<FakeSchedule> = {}) =>
  fakeSchedule("shelves", {
    timing: { cron: "0 * * * *", timezone: "America/Sao_Paulo" },
    nextAt: ago(-0.9),
    last: { slot: ago(0.02), outcome: "going" },
    firings: RECORD,
    ...over,
  });

/** One that runs, with each thing that became of it in its record. */
export const Runs = at(hourly());
/** agentes.chat paused it, for it kept failing. */
export const Paused = at(hourly({ pausedAt: ago(2), missed: 2, firings: RECORD.slice(5) }));
/** Somebody switched it off. */
export const Off = at(hourly({ offAt: ago(30), nextAt: null, firings: RECORD.slice(5) }));
export const AppPaused = at(hourly({ standing: fakePause(["person"]), missed: 1 }));
export const Archived = at(hourly({ standing: ARCHIVED }));
/** The live Version has none of the name any more. */
export const NoLongerDeclared = at(hourly({ timing: null, nextAt: null }));
/** It is of a Version that just went live. */
export const NotRunYet = at(hourly({ last: null, firings: [] }));
/** For whoever manages the workspace's apps and isn't in this one's audience: no error's words, and the way in. */
export const FromOutside = at(
  hourly({ readsAll: false, firings: [ran(24, { outcome: "failed", attempts: 5, failure: failed(null) })] }),
);

const LONG = "reconcile_invoices_of_every_shop_of_the_whole_south_region_v2";
/** The longest names, a cron no words fit, the longest error, and a record that goes on. */
export const WorstCase = at(
  fakeSchedule(LONG, {
    timing: { cron: "7,11,29 6-21/5 1,15 1-6 1-5", timezone: "America/Argentina/ComodRivadavia" },
    pausedAt: ago(400),
    missed: 12_000,
    firings: Array.from({ length: 80 }, (_, n) =>
      ran(n / 3, {
        outcome: n % 3 ? "failed" : "halted",
        missed: n % 3 ? 1200 : 0,
        skipped: 900,
        attempts: 5,
        ms: 118_400,
        failure:
          n % 3 === 1
            ? failed(
                "The payment 9f8b7c6d5e4f3a2b1c0d9f8b7c6d5e4f3a2b1c0d belongs to no order of any shop this app knows, so nobody can be told about it until the order is written down by hand",
              )
            : null,
        executions:
          n % 3
            ? started(0)
            : started(
                10_000,
                "Order 48213 of Maria Fernanda Albuquerque de Vasconcelos e Silva, paid in three parts, to be sent to the shop of Porto Alegre",
                "bartholomew.featherstonehaugh-cholmondeley@example.com",
                "Li",
              ),
      }),
    ),
  }),
  {
    app: {
      id: "app-orders",
      handle: "orders",
      name: "Orders and invoices of the shops of the whole south region",
      draft: false,
    },
  },
);

export const Loading: StoryObj = screen(`${PATH}shelves`, {
  prepare: (api) => {
    api.workspaceApps.schedule = () => new Promise(() => {});
  },
  reads: 1,
});
export const Gone: StoryObj = screen(`${PATH}shelves`, { play: shows(".ac-empty") });
