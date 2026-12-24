/** Test fake — an app's Listeners (ADR 0407 §10), same shapes as the server's `…/workspace-apps/{app}/listeners` routes. */
import {
  type ApiClient,
  ApiError,
  type WorkspaceAppAccessChange,
  type WorkspaceAppListener,
  type WorkspaceAppListenerEndings,
  type WorkspaceAppListenerLine,
  type WorkspaceAppListenerLog,
  type WorkspaceAppNeed,
  type WorkspaceAppReachPiece,
} from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

type Ending = WorkspaceAppListenerEndings["endings"][number];
type LogLine = NonNullable<WorkspaceAppListenerLog["lines"]>[number];
/** One of them: what its page says beside what is the app's, how it ended and what it logged, the newest first. */
export interface FakeListener extends Omit<WorkspaceAppListener, "app"> {
  endings: Ending[];
  log: LogLine[];
}

const AT = "2026-12-23T12:00:00.000Z";

export const fakeListener = (id: string, over: Partial<FakeListener> = {}): FakeListener => ({
  id,
  listener: "whatsapp",
  key: null,
  state: "running",
  since: AT,
  nextAt: null,
  stoppedBy: null,
  stopReason: null,
  haltedFor: null,
  restarts: 0,
  last: null,
  status: null,
  readsAll: true,
  standing: { state: "live", reasons: [], resumable: false, by: null },
  together: 1,
  endings: [],
  log: [],
  ...over,
});
export const fakeEnding = (over: Partial<Ending> = {}): Ending => ({
  id: crypto.randomUUID(),
  startedAt: "2026-12-23T09:00:00.000Z",
  endedAt: AT,
  reason: "threw",
  said: null,
  failure: { cause: "threw", error: { code: "app_error", message: "The connection dropped" } },
  ...over,
});
type ListenerPiece = Extract<WorkspaceAppReachPiece, { kind: "listener" }>;
export const fakeListenerPiece = (listener: string, over: Partial<ListenerPiece> = {}): ListenerPiece => ({
  id: `listener:${listener}`,
  kind: "listener",
  listener,
  hosts: [],
  ...over,
});

export const listenerLine = (one: FakeListener): WorkspaceAppListenerLine => ({
  id: one.id,
  listener: one.listener,
  key: one.key,
  state: one.state,
  since: one.since,
  nextAt: one.nextAt,
  stoppedBy: one.stoppedBy,
  stopReason: one.readsAll ? one.stopReason : null,
  haltedFor: one.haltedFor,
  restarts: one.restarts,
  last: one.last,
  status: one.readsAll ? one.status : null,
});

/** What of them waits for a person: a Listener's that kept ending, or every one Halted for what the code used. */
export function listenerNeeds(runs: readonly FakeListener[]): WorkspaceAppNeed[] {
  const groups = new Map<string, Extract<WorkspaceAppNeed, { kind: "listener" }>>();
  for (const { id, listener, state, haltedFor, since } of runs) {
    if (state !== "halted" || !haltedFor) continue;
    const key = haltedFor === "endings" ? listener : haltedFor;
    const group = groups.get(key);
    if (group) group.count++;
    else
      groups.set(key, {
        ...{ kind: "listener", why: haltedFor, count: 1, since, first: id },
        listener: haltedFor === "endings" ? listener : null,
      });
  }
  return [...groups.values()];
}

/** What a change of what an app may reach does to its Listeners: the pieces it asks for again. */
export function changeListeners(access: FakeAppAccess, change: WorkspaceAppAccessChange): WorkspaceAppReachPiece[] {
  const out = access.listeners?.filter(({ listener }) => change.listenersOut?.includes(listener)) ?? [];
  if (out.length > 0) {
    access.listeners = access.listeners?.filter((one) => !out.includes(one));
    access.listenersMissing = [
      ...(access.listenersMissing ?? []),
      ...out.flatMap(({ listener, used }) => (used ? [{ listener, asked: false }] : [])),
    ];
  }
  const again = access.listenersMissing?.filter(({ listener }) => change.listenersAgain?.includes(listener)) ?? [];
  for (const one of again) one.asked = true;
  return again.map(({ listener }) => fakeListenerPiece(listener));
}

const PAGE = 30;
export function createFakeListeners(
  log: (method: string, ...args: unknown[]) => void,
  accessOf: (app: string) => FakeAppAccess,
  refusal: () => ApiError | undefined,
): Pick<ApiClient["workspaceApps"], "listener" | "listenerEndings" | "listenerLog" | "changeListener"> {
  const find = (app: string, id: string) => {
    const access = accessOf(app);
    const found = access.runs?.find((one) => one.id === id);
    if (!found) throw new ApiError(404, "workspace_app.no_listener", "No such Listener");
    return { app: access.app, found };
  };
  return {
    listener: async (orgId, which, id) => {
      log("workspaceApps.listener", orgId, which, id);
      const { app, found } = find(which, id);
      const { readsAll, standing, together } = found;
      return structuredClone({
        ...listenerLine(found),
        ...{ readsAll, standing, together },
        app: { id: app.id, handle: app.handle, name: app.name },
      });
    },
    listenerEndings: async (orgId, app, id, before) => {
      log("workspaceApps.listenerEndings", orgId, app, id, before);
      const { endings, readsAll } = find(app, id).found;
      const from = before ? endings.findIndex((one) => one.id === before) + 1 : 0;
      const shown = endings.slice(from, from + PAGE);
      return structuredClone({
        endings: readsAll
          ? shown
          : shown.map((one) => ({ ...one, said: null, failure: one.failure && { ...one.failure, error: null } })),
        next: endings.length > from + PAGE ? (shown.at(-1)?.id ?? null) : null,
      });
    },
    listenerLog: async (orgId, app, id, before) => {
      log("workspaceApps.listenerLog", orgId, app, id, before);
      const { log: lines, readsAll } = find(app, id).found;
      if (!readsAll) return { lines: null, next: null };
      const from = Number(before ?? 0);
      const next = from + PAGE;
      return structuredClone({
        lines: lines.slice(from, next).reverse(),
        next: lines.length > next ? String(next) : null,
      });
    },
    changeListener: async (orgId, app, id, act) => {
      log("workspaceApps.changeListener", orgId, app, id, act);
      const refused = refusal();
      if (refused) throw refused;
      const stops = act === "stop";
      Object.assign(find(app, id).found, {
        ...{ state: stops ? "stopped" : "starting", stoppedBy: stops ? "person" : null, stopReason: null },
        ...{ haltedFor: null, nextAt: null, since: AT },
      });
    },
  };
}
