/** Runs one of a Workspace app's tools in the App sandbox, for whoever calls it: a person's page today. */
import type { AppAnswer, AppCaller, AppCallKind, AppSandbox, BlobStoreResolver } from "@agenteschat/adapters";
import type { Executor } from "@agenteschat/db";
import { type AppAskDeps, answerApp } from "./ask";
import { type AppVersion, appVersionProgram } from "./versions";

export interface AppCallDeps extends AppAskDeps {
  db: Executor;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "call">;
}

type AppTool = AppVersion["declaration"]["tools"][number];
export const appToolName = (tool: AppTool) => tool.path.join(".");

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
