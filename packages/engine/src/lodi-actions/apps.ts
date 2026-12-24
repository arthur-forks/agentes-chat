import { NotFoundError } from "../errors";
import type { ActionDeps, WorkspaceAction } from "../workspace-actions";
import { managedApps } from "../workspace-apps/managed";
import type { AppState } from "../workspace-apps/standing";
import { APP_STATE_ACTS, type AppStateAct, changeAppState } from "../workspace-apps/states";
import { AlreadySoError, fromTo, str } from "./shared";

/** What each act leaves the app as, and the one that puts it back. */
const ENDS: Record<AppStateAct, { back: AppStateAct; so: (now: AppState) => boolean }> = {
  pause: { back: "resume", so: ({ state, reasons }) => state === "archived" || reasons.includes("person") },
  resume: { back: "pause", so: ({ resumable }) => !resumable },
  archive: { back: "restore", so: ({ state }) => state === "archived" },
  restore: { back: "archive", so: ({ state }) => state !== "archived" },
};

async function standingOf(deps: Pick<ActionDeps, "db">, userId: string, orgId: string, id: string) {
  const [app] = await managedApps(deps.db, { orgId, userId }, id);
  if (!app) throw new NotFoundError("The app is gone", "action.target_gone");
  return app;
}

const appStateAction: WorkspaceAction = {
  id: "app_state",
  does: "Pause a Workspace app (people can read it, nothing can be changed and it does nothing by itself), resume it, archive it (nothing runs and nobody sees it, its data is kept) or restore an archived one. Its owner, or whoever manages the workspace's apps.",
  input: {
    type: "object",
    properties: {
      app: { type: "string", minLength: 1, maxLength: 200, description: "Its name or its handle." },
      act: { enum: [...APP_STATE_ACTS] },
    },
    required: ["app", "act"],
    additionalProperties: false,
  },
  mode: "now",
  // Its owner may too: what they may is what they find here, and the call checks again.
  needs: null,
  async resolve(ctx, person, input) {
    const wanted = str(input.app).toLowerCase();
    const apps = await managedApps(ctx.db, { orgId: ctx.orgId, userId: person });
    const byHandle = apps.find(({ handle }) => handle === wanted);
    const named = byHandle ? [byHandle] : apps.filter(({ name }) => name.toLowerCase() === wanted);
    const [app] = named;
    if (!app) {
      const theirs = apps.map(({ name, handle }) => `${name} (${handle})`).join(", ") || "none";
      return `They look after no app "${str(input.app)}". Theirs: ${theirs}. Only its owner and whoever manages the workspace's apps may do this.`;
    }
    if (named.length > 1)
      return `Several apps are called "${str(input.app)}": ${named.map(({ handle }) => handle).join(", ")}. Ask which one, and give its handle.`;
    return { input: { appId: app.id, act: input.act }, words: { app: app.name, variant: str(input.act) } };
  },
  async run(deps, actorId, orgId, input) {
    const act = input.act as AppStateAct;
    const { id, name, standing } = await standingOf(deps, actorId, orgId, str(input.appId));
    if (ENDS[act].so(standing))
      throw new AlreadySoError(
        act === "resume" && standing.reason
          ? `${name} is paused by agentes.chat (${standing.reason}), which no person's resume ends`
          : `${name} already is like that`,
      );
    const now = await changeAppState(deps, { orgId, userId: actorId, app: id }, act, { agentId: deps.byAgentId });
    // What the platform pauses it for goes on until its own cause is over.
    const waits = act === "resume" && now.state === "paused";
    return {
      target: { type: "workspace", id, title: name },
      words: { app: name, variant: waits ? "resume_waits" : act },
      before: { act: ENDS[act].back },
      after: { act },
    };
  },
  async revert(deps, actorId, a, direction, changedSince) {
    const [, to] = fromTo(a, direction);
    const act = to.act as AppStateAct;
    const { id, standing } = await standingOf(deps, actorId, a.orgId, a.targetId);
    if (ENDS[act].so(standing)) throw changedSince();
    await changeAppState(deps, { orgId: a.orgId, userId: actorId, app: id }, act);
    return undefined;
  },
};

export const APP_ACTIONS: readonly WorkspaceAction[] = [appStateAction];
