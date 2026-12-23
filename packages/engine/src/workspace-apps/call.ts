/** Runs one of a Workspace app's tools in the App sandbox, for whoever calls it: a person's page, or an agent. */
import type { AppAnswer, AppCaller, AppCallKind, AppSandbox, BlobStoreResolver } from "@agenteschat/adapters";
import type { Executor } from "@agenteschat/db";
import type { WorkspaceStanding } from "../standing";
import { type AppAskDeps, answerApp } from "./ask";
import { type AppVersion, appVersionProgram } from "./versions";

export interface AppCallDeps extends AppAskDeps {
  db: Executor;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "call">;
}

type AppTool = AppVersion["declaration"]["tools"][number];
export const appToolName = (tool: AppTool) => tool.path.join(".");

/** Why an app is Paused: one of ADR 0414's reasons. `deleting`: the notice is the workspace's own line. */
export type AppPauseReason = "workspace_hold" | "deleting";
export interface AppStanding {
  state: "live" | "paused";
  reason?: AppPauseReason;
}

export function standingOf(standing: WorkspaceStanding): AppStanding {
  if (standing.deletionDueAt) return { state: "paused", reason: "deleting" };
  return standing.state === "active" ? { state: "live" } : { state: "paused", reason: "workspace_hold" };
}

/** Whether a value nests lists and objects past `most`, without going down into it by calls of its own. */
export function valueNestsPast(value: unknown, most: number): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; level.length > 0; depth++) {
    level = level.flatMap((one) => (typeof one === "object" && one !== null ? [Object.values(one)] : [])).flat();
    if (level.length > 0 && depth >= most) return true;
  }
  return false;
}

/** `version` was read from the database, and `tool` is one of its own: whoever calls has checked that the caller may. */
export function callAppTool(
  deps: AppCallDeps,
  version: AppVersion,
  tool: AppTool,
  call: { kind: AppCallKind; input: unknown; caller: AppCaller; signal?: AbortSignal },
): Promise<AppAnswer> {
  const { kind, input, caller, signal } = call;
  const { id, appId, orgId } = version;
  return deps.appSandbox.call({
    version: { id, appId, orgId },
    program: () => appVersionProgram(deps, version),
    kind,
    name: appToolName(tool),
    input,
    caller,
    signal,
    // What the build kept of the tool says whether it only reads, not whoever calls nor the running code. Asking whether
    // a call needs a person changes nothing either.
    ask: answerApp(deps, { id: appId, orgId }, { readOnly: tool.kind === "read" || kind === "approval" }),
  });
}
