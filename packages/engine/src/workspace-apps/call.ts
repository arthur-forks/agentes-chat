/** Runs one of a Workspace app's tools in the App sandbox, for whoever calls it: a person's page, or an agent. */
import type { AppAnswer, AppCaller, AppCallKind, AppSandbox, BlobStoreResolver } from "@agenteschat/adapters";
import type { Executor } from "@agenteschat/db";
import { appsPause, orgStanding } from "../standing";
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
export type AppPauseReason = NonNullable<ReturnType<typeof appsPause>>;
export interface AppStanding {
  state: "live" | "paused";
  reason?: AppPauseReason;
}

export async function appStanding(db: Executor, orgId: string): Promise<AppStanding> {
  const reason = appsPause(await orgStanding(db, orgId));
  return reason ? { state: "paused", reason } : { state: "live" };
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
  call: {
    kind: AppCallKind;
    input: unknown;
    caller: AppCaller;
    signal?: AbortSignal;
    /** Hears the tables and views it reads. */
    reads?: (tables: string[]) => void;
  },
): Promise<AppAnswer> {
  const { kind, input, caller, signal, reads } = call;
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
    ask: answerApp(
      deps,
      { id: appId, orgId },
      {
        readOnly: tool.kind === "read" || kind === "approval",
        caller,
        reads,
      },
    ),
  });
}
