/** Test fake: the browsers an app drives on a connected computer (ADR 0411), same shapes as the server's. */
import type {
  ApiClient,
  AppBrowserProfiles,
  AppOnComputer,
  WorkspaceAppAccess,
  WorkspaceAppAccessChange,
  WorkspaceAppComputer,
  WorkspaceAppReachPiece,
} from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

/** The workspace's computers as an app's browser may run on them, and the apps on each by the computer's id. */
export interface FakeAppComputers {
  computers?: WorkspaceAppComputer[];
  apps?: Record<string, AppOnComputer[]>;
  /** The browser profiles that apps keep on each. */
  profiles?: Record<string, AppBrowserProfiles[]>;
}

type BrowserPiece = Extract<WorkspaceAppReachPiece, { kind: "browser" }>;
export const fakeBrowserPiece = (need: string, over: Partial<BrowserPiece> = {}): BrowserPiece => ({
  ...{ id: `browser:${need}`, kind: "browser", need, label: "Filing the monthly report" },
  ...{ sites: ["portal.example.com"], ...over },
});
/** One that is on and lets apps. */
export const fakeAppComputer = (name: string, over: Partial<WorkspaceAppComputer> = {}): WorkspaceAppComputer => ({
  ...{ id: `computer-${name.toLowerCase().replaceAll(" ", "-")}`, name, online: true, why: null, ...over },
});
type GivenBrowser = NonNullable<WorkspaceAppAccess["browsers"]>[number];
export const fakeGivenBrowser = (need: string, over: Partial<GivenBrowser> = {}): GivenBrowser => ({
  ...{
    need,
    label: "Filing the monthly report",
    sites: ["portal.example.com"],
    computer: fakeAppComputer("Office Mac"),
  },
  ...{ approvedAt: "2026-12-23T12:00:00.000Z", openedAt: null, used: true, ...over },
});

/** What a change of an app's Reach does to its browsers: the pieces it asks for again. */
export function changeBrowsers(access: FakeAppAccess, change: WorkspaceAppAccessChange): WorkspaceAppReachPiece[] {
  const out = access.browsers?.filter(({ need }) => change.browsersOut?.includes(need)) ?? [];
  access.browsers = access.browsers?.filter((one) => !out.includes(one));
  const missing = access.browsersMissing ?? [];
  if (out.length > 0)
    access.browsersMissing = [
      ...missing,
      ...out.flatMap(({ need, label, sites, used }) =>
        used ? [{ need, label: label ?? "", sites, asked: false }] : [],
      ),
    ];
  const again = missing.filter(({ need }) => change.browsersAgain?.includes(need));
  for (const one of again) one.asked = true;
  return again.map(({ need, label, sites }) => fakeBrowserPiece(need, { label, sites }));
}

export const createFakeAppComputers = (
  log: (method: string, ...args: unknown[]) => void,
  given: () => FakeAppComputers,
): Pick<ApiClient["workspaceApps"], "computers" | "onComputer" | "browserProfiles" | "deleteBrowserProfiles"> => ({
  computers: async (orgId) => {
    log("workspaceApps.computers", orgId);
    return structuredClone(given().computers ?? []);
  },
  onComputer: async (_orgId, machineId) => structuredClone(given().apps?.[machineId] ?? []),
  browserProfiles: async (_orgId, machineId) => structuredClone(given().profiles?.[machineId] ?? []),
  deleteBrowserProfiles: async (_orgId, machineId, which) => {
    log("workspaceApps.deleteBrowserProfiles", machineId, which);
    return { later: given().profiles?.[machineId]?.some(({ profiles }) => profiles === null) ?? false };
  },
});
