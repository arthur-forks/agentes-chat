/** Test fake — an app's schedules (ADR 0406 §10), same shapes as the server's `…/workspace-apps/{app}/schedules` routes. */
import {
  type ApiClient,
  ApiError,
  type WorkspaceAppFiring,
  type WorkspaceAppSchedule,
  type WorkspaceAppScheduleLine,
} from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

/** One schedule: what its page says beside what is the app's, and the times it ran, the newest first. */
export interface FakeSchedule extends Omit<WorkspaceAppSchedule, "app"> {
  firings: WorkspaceAppFiring[];
}

const AT = "2026-12-23T12:00:00.000Z";
const NEXT = "2026-12-24T12:00:00.000Z";

export const fakeSchedule = (schedule: string, over: Partial<FakeSchedule> = {}): FakeSchedule => ({
  schedule,
  timing: { cron: "0 9 * * *", timezone: "America/Sao_Paulo" },
  nextAt: NEXT,
  missed: 0,
  offAt: null,
  pausedAt: null,
  last: { slot: AT, outcome: "done" },
  readsAll: true,
  standing: { state: "live", reasons: [], resumable: false, by: null },
  firings: [],
  ...over,
});
export const fakeFiring = (over: Partial<WorkspaceAppFiring> = {}): WorkspaceAppFiring => ({
  id: crypto.randomUUID(),
  slot: AT,
  outcome: "done",
  missed: 0,
  skipped: 0,
  why: null,
  startedAt: AT,
  endedAt: AT,
  ms: 840,
  attempts: 0,
  dueAt: null,
  failure: null,
  executions: { count: 0, first: [] },
  ...over,
});
export const scheduleLine = (one: FakeSchedule): WorkspaceAppScheduleLine => ({
  schedule: one.schedule,
  timing: one.timing,
  nextAt: one.pausedAt || one.standing.state !== "live" ? null : one.nextAt,
  missed: one.missed,
  offAt: one.offAt,
  pausedAt: one.pausedAt,
  last: one.last,
});

const PAGE = 30;
export function createFakeSchedules(
  log: (method: string, ...args: unknown[]) => void,
  accessOf: (app: string) => FakeAppAccess,
  refusal: () => ApiError | undefined,
): Pick<ApiClient["workspaceApps"], "schedule" | "firings" | "changeSchedule"> {
  const find = (app: string, schedule: string) => {
    const access = accessOf(app);
    const found = access.timed?.find((one) => one.schedule === schedule);
    if (!found) throw new ApiError(404, "workspace_app.no_schedule", "No such schedule");
    return { app: access.app, found };
  };
  return {
    schedule: async (orgId, which, schedule) => {
      log("workspaceApps.schedule", orgId, which, schedule);
      const { app, found } = find(which, schedule);
      const { readsAll, standing } = found;
      return structuredClone({
        ...scheduleLine(found),
        readsAll,
        standing,
        app: { id: app.id, handle: app.handle, name: app.name },
      });
    },
    firings: async (orgId, app, schedule, before) => {
      log("workspaceApps.firings", orgId, app, schedule, before);
      const { firings } = find(app, schedule).found;
      const from = before ? firings.findIndex(({ id }) => id === before) + 1 : 0;
      const shown = firings.slice(from, from + PAGE);
      return structuredClone({
        firings: shown,
        next: firings.length > from + PAGE ? (shown.at(-1)?.id ?? null) : null,
      });
    },
    changeSchedule: async (orgId, app, schedule, act) => {
      log("workspaceApps.changeSchedule", orgId, app, schedule, act);
      const refused = refusal();
      if (refused) throw refused;
      const off = act === "switch_off";
      Object.assign(find(app, schedule).found, {
        ...{ offAt: off ? AT : null, nextAt: off ? null : NEXT },
        ...{ pausedAt: null, missed: 0 },
      });
    },
  };
}
