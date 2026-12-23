/** Runs one of a Workspace app's tools in the App sandbox, for whoever calls it: a person's page today. */
import {
  type AppAnswer,
  type AppCaller,
  type AppCallKind,
  AppRefusal,
  type AppSandbox,
  type BlobStoreResolver,
} from "@agenteschat/adapters";
import type { Executor } from "@agenteschat/db";
import { type AppVersion, appVersionProgram } from "./versions";

export interface AppCallDeps {
  db: Executor;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "call">;
}

/** `version` was read from the database: whoever calls has checked that the caller may use it. */
export function callAppTool(
  deps: AppCallDeps,
  version: AppVersion,
  call: { kind: AppCallKind; tool: string; input: unknown; caller: AppCaller; signal?: AbortSignal },
): Promise<AppAnswer> {
  const { kind, tool, input, caller, signal } = call;
  return deps.appSandbox.call({
    version: { id: version.id, appId: version.appId, orgId: version.orgId },
    program: () => appVersionProgram(deps, version),
    kind,
    name: tool,
    input,
    caller,
    signal,
    // Nothing an app asks for is served yet, and no outside address can be approved.
    ask: (request) => {
      throw new AppRefusal({ code: "host_not_approved", what: new URL(request.url).hostname, retryable: false });
    },
  });
}
