/** Test fake: pages of an app's browser that wait for a person (ADR 0411 §10), same shapes as the server's. */
import {
  type ApiClient,
  ApiError,
  type WorkspaceAppAccess,
  type WorkspaceAppAccessChange,
  type WorkspaceAppBrowserLook,
  type WorkspaceAppHandOff,
  type WorkspaceAppHandOffPage,
  type WorkspaceAppOpenBrowser,
  type WorkspaceAppReachPiece,
} from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

const AT = "2026-12-23T12:00:00.000Z";

export interface FakeHandOffs {
  pages?: WorkspaceAppHandOffPage[];
  /** What their browsers show, or why whoever looks sees nothing. */
  shows?: WorkspaceAppBrowserLook | "hidden" | ApiError;
  /** Who takes one. */
  me?: { id: string; name: string };
  /** What was pressed ends in a field that keeps what it has. */
  keeps?: boolean;
}

export const fakeHandOff = (over: Partial<WorkspaceAppHandOff> = {}): WorkspaceAppHandOff => ({
  ...{ id: "hand-1", state: "waiting", doing: "Solve the captcha of the tax portal", computer: "Office Mac" },
  ...{ app: { id: "app-orders", handle: "orders", name: "Orders", ownerUserId: "u-ana" } },
  ...{ executionId: "e-1", visitId: "visit-1", createdAt: new Date().toISOString() },
  ...{ dueAt: new Date(Date.now() + 20 * 3_600_000).toISOString(), controller: null, takenAt: null, endedAt: null },
  ...over,
});
export const fakeLook = (over: Partial<WorkspaceAppBrowserLook> = {}): WorkspaceAppBrowserLook => ({
  ...{ mark: "m1", data: "aGk=", width: 1280, height: 800, host: "portal.example.com", title: "Sign in" },
  ...over,
});
export const fakeOpenBrowser = (over: Partial<WorkspaceAppOpenBrowser> = {}): WorkspaceAppOpenBrowser => ({
  ...{ id: "visit-1", computer: "Office Mac", openedAt: AT, held: null, waitsFor: null, heldBy: null, heldAt: null },
  ...over,
});

type PersonPiece = Extract<WorkspaceAppReachPiece, { kind: "person" }>;
export const fakePersonPiece = (need: string, over: Partial<PersonPiece> = {}): PersonPiece => ({
  ...{ id: `person:${need}`, kind: "person", need, label: "Solving a captcha", ...over },
});
type Asked = NonNullable<WorkspaceAppAccess["people"]>[number];
export const fakeAskedPerson = (need: string, over: Partial<Asked> = {}): Asked => ({
  ...{ need, label: "Solving a captcha", person: { id: "u-ana", name: "Ana Souza" }, approvedAt: AT, used: true },
  ...over,
});

/** What a change of an app's Reach does to the people it may ask: the pieces it asks for again. */
export function changePeople(access: FakeAppAccess, change: WorkspaceAppAccessChange): WorkspaceAppReachPiece[] {
  const out = access.people?.filter(({ need }) => change.peopleOut?.includes(need)) ?? [];
  access.people = access.people?.filter((one) => !out.includes(one));
  const missing = access.peopleMissing ?? [];
  if (out.length > 0)
    access.peopleMissing = [
      ...missing,
      ...out.flatMap(({ need, label, used }) => (used ? [{ need, label: label ?? "", asked: false }] : [])),
    ];
  const again = missing.filter(({ need }) => change.peopleAgain?.includes(need));
  for (const one of again) one.asked = true;
  return again.map(({ need, label }) => fakePersonPiece(need, { label }));
}

type Served = "handOff" | "takeHandOff" | "leaveHandOff" | "endHandOff" | "lookAtHandOff" | "pressOnHandOff";
export const createFakeHandOffs = (
  log: (method: string, ...args: unknown[]) => void,
  given: () => FakeHandOffs,
): Pick<ApiClient["workspaceApps"], Served | "lookAtVisit"> => {
  const find = (id: string) => {
    const page = given().pages?.find((one) => one.id === id);
    if (!page) throw new ApiError(404, "workspace_app.not_found", "No such hand-off");
    return page;
  };
  const put = (id: string, over: Partial<WorkspaceAppHandOffPage>) => structuredClone(Object.assign(find(id), over));
  const look = async (not: string | undefined) => {
    const { shows = fakeLook() } = given();
    if (shows instanceof ApiError) throw shows;
    if (shows === "hidden") return { hidden: true as const };
    // The server holds one that shows what I have still.
    if (not === shows.mark) await new Promise((done) => setTimeout(done, 200));
    return not === shows.mark ? { same: true as const } : { look: shows };
  };
  const now = () => new Date().toISOString();
  return {
    handOff: async (_orgId, id) => structuredClone(find(id)),
    takeHandOff: async (_orgId, id) => {
      log("workspaceApps.takeHandOff", id);
      if (find(id).state !== "waiting") throw new ApiError(409, "workspace_app.hand_off_taken", "Somebody has it");
      const controller = given().me ?? { id: "u-walter", name: "Walter Neto" };
      return put(id, { state: "held", mine: true, controller, takenAt: now() });
    },
    leaveHandOff: async (_orgId, id) => {
      log("workspaceApps.leaveHandOff", id);
      return put(id, { state: "waiting", mine: false, controller: null, takenAt: null });
    },
    endHandOff: async (_orgId, id, state) => {
      log("workspaceApps.endHandOff", id, state);
      return put(id, { state, mine: false, endedAt: now() });
    },
    lookAtHandOff: async (_orgId, _id, not) => look(not),
    pressOnHandOff: async (_orgId, id, does) => {
      log("workspaceApps.pressOnHandOff", id, does);
      return { kept: given().keeps ?? false };
    },
    lookAtVisit: async (_orgId, app, visit, not) => {
      if (!not) log("workspaceApps.lookAtVisit", app, visit);
      return look(not);
    },
  };
};
