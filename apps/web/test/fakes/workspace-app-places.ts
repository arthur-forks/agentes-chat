/** Test fake: the places of the workspace an app reads (ADR 0409 §6), same shapes as the server's. */
import type {
  ApiClient,
  ChannelWorkspaceApp,
  FileWorkspaceApp,
  WorkspaceAppAccessChange,
  WorkspaceAppMakes,
  WorkspaceAppReachPiece,
  WorkspaceAppReadPlace,
} from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

/** What each channel and file has of apps, by its id. */
export interface FakeAppPlaces {
  channels?: Record<string, ChannelWorkspaceApp[]>;
  files?: Record<string, FileWorkspaceApp[]>;
}

export const fakeAppHere = (over: Partial<ChannelWorkspaceApp> = {}): ChannelWorkspaceApp => ({
  ...{ id: "app-orders", handle: "orders", name: "Orders", owner: "Walter Neto", opens: true },
  ...{ history: false, paused: false, ...over },
});
export const fakeFileApp = (over: Partial<FileWorkspaceApp> = {}): FileWorkspaceApp => ({
  ...{ id: "app-orders", handle: "orders", name: "Orders", owner: "Walter Neto", shared: false, ...over },
});

type PlacePiece = Extract<WorkspaceAppReachPiece, { kind: "place" }>;
export const fakePlacePiece = (need: string, over: Partial<PlacePiece> = {}): PlacePiece => ({
  ...{ id: `place:${need}`, kind: "place", need, is: "channel", label: "The orders people write there", ...over },
});

/** One place an app was given: a public channel, read since it was, where nothing is said of it. */
export const fakeReadPlace = (need: string, over: Partial<WorkspaceAppReadPlace> = {}): WorkspaceAppReadPlace => ({
  ...{ need, is: "channel", label: "The orders people write there", place: { id: "ch-general", name: "general" } },
  ...{ everywhere: false, history: false, private: false, member: true, stopped: null, used: true, again: false },
  ...{ approvedAt: "2026-12-23T12:00:00.000Z", reads: [0, 0, 3, 8, 5, 0, 0, 12, 40, 38, 21, 4, 0, 17], ...over },
});

/** Something an app may make in the workspace (ADR 0409 §9). */
export const fakeMakes = (what: WorkspaceAppMakes, label = "The month's report") => ({
  ...{ what, label, approvedAt: "2026-12-23T12:00:00.000Z", used: true },
});
/** What a change of an app's Reach does to what it makes: the pieces it asks for again. */
export function changeMakes(access: FakeAppAccess, change: WorkspaceAppAccessChange): WorkspaceAppReachPiece[] {
  const out = access.makes?.filter(({ what }) => change.makesOut?.includes(what)) ?? [];
  access.makes = access.makes?.filter((one) => !out.includes(one));
  const lost = out.flatMap(({ what, label, used }) => (used ? [{ what, label: label ?? "", asked: false }] : []));
  access.makesMissing = [...(access.makesMissing ?? []), ...lost];
  const again = access.makesMissing.filter(({ what }) => change.makesAgain?.includes(what));
  for (const one of again) one.asked = true;
  return again.map(({ what, label }) => ({ id: `makes:${what}`, kind: "makes" as const, what, label }));
}

/** What a change of an app's Reach does to its places: the pieces it asks for again. */
export function changePlaces(access: FakeAppAccess, change: WorkspaceAppAccessChange): WorkspaceAppReachPiece[] {
  const out = access.places?.filter(({ need }) => change.placesOut?.includes(need)) ?? [];
  access.places = access.places?.filter((one) => !out.includes(one));
  const missing = access.placesMissing ?? [];
  if (out.length > 0)
    access.placesMissing = [
      ...missing,
      ...out.flatMap(({ need, is, label, used }) => (used ? [{ need, is, label: label ?? "", asked: false }] : [])),
    ];
  for (const one of access.places ?? [])
    if (change.placesOn?.includes(one.need)) Object.assign(one, { stopped: null, again: false });
  const again = missing.filter(({ need }) => change.placesAgain?.includes(need));
  for (const one of again) one.asked = true;
  return again.map(({ need, is, label }) => fakePlacePiece(need, { is, label }));
}

export const createFakeAppPlaces = (
  log: (method: string, ...args: unknown[]) => void,
  places: () => FakeAppPlaces,
): Pick<ApiClient["workspaceApps"], "inChannel" | "ofFile" | "shareFile"> => ({
  inChannel: async (orgId, channelId) => {
    log("workspaceApps.inChannel", orgId, channelId);
    return structuredClone(places().channels?.[channelId] ?? []);
  },
  ofFile: async (_orgId, id) => structuredClone(places().files?.[id] ?? []),
  shareFile: async (orgId, id, apps) => {
    log("workspaceApps.shareFile", orgId, id, apps);
    const files = places().files?.[id] ?? [];
    for (const one of files) one.shared = apps.includes(one.id);
    return structuredClone(files);
  },
});
