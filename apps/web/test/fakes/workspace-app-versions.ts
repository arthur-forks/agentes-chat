/** Test fake — an app's Versions (ADR 0403), same shapes as the server's `…/workspace-apps/{app}/versions` routes. */
import {
  type ApiClient,
  ApiError,
  type WorkspaceAppRebuild,
  type WorkspaceAppVersion,
  type WorkspaceAppVersionFile,
  type WorkspaceAppVersionLine,
  type WorkspaceAppWentLive,
} from "@agenteschat/client";
import { LIVE } from "./workspace-apps";

type Head = Pick<WorkspaceAppVersion, "app" | "manages" | "alone" | "standing" | "live">;
type Rest = Omit<WorkspaceAppVersion, keyof Head | "version" | "against">;
/** One Version: its line, what its page says against the live one, and what its files hold. */
export interface FakeVersion extends WorkspaceAppVersionLine, Partial<Rest> {
  texts?: Record<string, Pick<WorkspaceAppVersionFile, "now" | "before">>;
}
export interface FakeAppVersions extends Head {
  versions: FakeVersion[];
  /** The live one built again for a newer App kit. */
  rebuild?: WorkspaceAppRebuild;
  /** Goes live just before somebody's click arrives. */
  overtakenBy?: number;
  /** What a click comes to; unset: it goes live. */
  went?: WorkspaceAppWentLive;
  /** A click takes as long as this, and comes to what it says. */
  wait?: Promise<WorkspaceAppWentLive>;
}

export const fakeVersion = (number: number, over: Partial<FakeVersion> = {}): FakeVersion => ({
  number,
  message: "Sort the orders by date",
  state: "past",
  by: { user: { id: "u-walter", name: "Walter Neto" }, agent: { id: "a-atlas", name: "Atlas" } },
  createdAt: "2026-12-23T12:00:00.000Z",
  liveAt: null,
  ...over,
});
export const fakeAppVersions = (over: Partial<FakeAppVersions> = {}): FakeAppVersions => ({
  app: { id: "app-orders", handle: "orders", name: "Orders", draft: false },
  manages: true,
  alone: false,
  standing: LIVE,
  live: 7,
  versions: [
    fakeVersion(8, {
      state: "ready",
      message: "Add a tool that cancels an order",
      changes: [
        {
          what: "tool",
          change: "added",
          name: "orders.cancel",
          title: "Cancel an order",
          does: "internal",
          agents: true,
        },
      ],
      tables: { runs: ["0002_cancelled.sql"], stays: [], problem: null },
      files: [
        { path: "index.ts", size: 2048, change: "changed" },
        { path: "migrations/0002_cancelled.sql", size: 64, change: "added" },
        { path: "page.tsx", size: 5120, change: null },
      ],
    }),
    fakeVersion(7, { state: "live", liveAt: "2026-12-22T12:00:00.000Z" }),
    fakeVersion(6, {
      liveAt: "2026-12-20T12:00:00.000Z",
      message: "First page",
      between: [{ number: 7, message: "Sort the orders by date" }],
      tables: { runs: [], stays: ["0002_day.sql"], problem: null },
      files: [
        { path: "index.ts", size: 1024, change: "changed" },
        { path: "migrations/0002_day.sql", size: 64, change: "removed" },
      ],
    }),
  ],
  ...over,
});

export function createFakeAppVersions(
  log: (method: string, ...args: unknown[]) => void,
  all: () => FakeAppVersions[],
): Pick<ApiClient["workspaceApps"], "versions" | "version" | "versionFile" | "makeLive" | "setAlone"> {
  const of = (id: string) => {
    const found = all().find(({ app }) => app.id === id || app.handle === id);
    if (!found) throw new ApiError(404, "workspace_app.not_found", "No such app");
    return found;
  };
  const headOf = ({ app, manages, alone, standing, live }: FakeAppVersions): Head => ({
    ...{ app, manages, alone, standing, live },
  });
  const lineOf = ({
    number,
    message,
    state,
    by,
    createdAt,
    liveAt,
    rebuiltOf,
  }: FakeVersion): WorkspaceAppVersionLine => ({
    ...{ number, message, state, by, createdAt, liveAt, rebuiltOf },
  });
  const versionOf = (app: string, number: number) => {
    const found = of(app).versions.find((one) => one.number === number);
    if (!found) throw new ApiError(404, "workspace_app.no_version", "No such Version");
    return found;
  };
  const turn = (app: FakeAppVersions, number: number) => {
    app.versions = app.versions.map((one) => ({
      ...one,
      state: one.number === number ? "live" : one.number === app.live ? "past" : one.state,
    }));
    app.live = number;
  };
  /** As the server's pages: the newest 30, and older ones `before` a number. */
  const page = (app: FakeAppVersions, before = Number.POSITIVE_INFINITY) => {
    const older = app.versions.filter(({ number }) => number < before);
    const shown = older.slice(0, 30);
    return {
      ...headOf(app),
      rebuild: app.rebuild ?? null,
      versions: shown.map(lineOf),
      next: older.length > shown.length ? (shown.at(-1)?.number ?? null) : null,
    };
  };
  return {
    versions: async (orgId, app, before) => {
      log("workspaceApps.versions", orgId, app, before);
      return structuredClone(page(of(app), before));
    },
    version: async (orgId, app, number, against) => {
      log("workspaceApps.version", orgId, app, number, against);
      const [found, version] = [of(app), versionOf(app, number)];
      const other = against ?? found.live;
      const { texts: _, ...rest } = version;
      return structuredClone({
        changes: [],
        between: [],
        betweenMore: 0,
        tables: { runs: [], stays: [], problem: null },
        waitsFor: [],
        built: true,
        description: "The orders of the shop.",
        tools: [],
        skills: [],
        packages: [],
        packagesMore: 0,
        files: [{ path: "index.ts", size: 2048, change: null }],
        ...rest,
        ...headOf(found),
        version: lineOf(version),
        against: other === number ? null : other,
      });
    },
    versionFile: async (orgId, app, number, { path, against }) => {
      log("workspaceApps.versionFile", orgId, app, number, { path, against });
      const [found, text] = [of(app), versionOf(app, number).texts?.[path]];
      if (!text) throw new ApiError(404, "workspace_app.no_file", "No such file");
      const other = against ?? found.live;
      return structuredClone({ app: found.app, path, against: other === number ? null : other, ...text });
    },
    makeLive: async (orgId, app, number, live, moving) => {
      log("workspaceApps.makeLive", orgId, app, number, live, ...(moving ? [moving] : []));
      const found = of(app);
      if (found.overtakenBy !== undefined) {
        turn(found, found.overtakenBy);
        found.overtakenBy = undefined;
      }
      if (found.live !== live)
        throw new ApiError(409, "workspace_app.live_changed", "Another Version is live", { live: found.live });
      const went = (await found.wait) ?? found.went ?? { state: "live" };
      // One that is asked for shows the request in the place of the click.
      if (went.state === "asked")
        found.versions = found.versions.map((one) =>
          one.number === number ? { ...one, request: went.request, mayAsk: false } : one,
        );
      if (went.state === "live") turn(found, number);
      return went;
    },
    setAlone: async (orgId, app, alone) => {
      log("workspaceApps.setAlone", orgId, app, alone);
      const found = of(app);
      found.alone = alone;
      return structuredClone(page(found));
    },
  };
}

const BUILT_AGAIN = "2026-12-24T03:00:00.000Z";
/** The live Version built again from its own source: number 9, ready, and until when the live one works. */
export const fakeRebuilt = (): Partial<FakeAppVersions> => ({
  versions: [
    fakeVersion(9, {
      ...{ state: "ready", message: "Sort the orders by date", createdAt: BUILT_AGAIN, rebuiltOf: 7 },
      by: { user: null, agent: null },
    }),
    ...fakeAppVersions().versions,
  ],
  rebuild: { version: 7, made: 9, problems: [], until: "2027-12-20T12:00:00.000Z" },
});
/** One that couldn't be built again, and what in its source stopped it. */
export const fakeNotRebuilt = (): Partial<FakeAppVersions> => ({
  rebuild: {
    version: 7,
    made: null,
    problems: [
      "page.tsx, line 12: Property 'tone' does not exist on type 'ButtonProps'.",
      "page.tsx, line 40: Module '@agenteschat/app-kit' has no exported member 'Sheet'.",
    ],
    until: "2027-12-20T12:00:00.000Z",
  },
});
