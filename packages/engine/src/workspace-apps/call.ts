/** Runs one of a Workspace app's tools in the App sandbox, for whoever calls it: a person's page, or an agent. */
import type { AppAnswer, AppCaller, AppCallKind, AppSandbox, BlobStoreResolver } from "@agenteschat/adapters";
import type { Executor } from "@agenteschat/db";
import { type AppAskDeps, answerApp } from "./ask";
import { AppFilesLostError } from "./files";
import { declaredHosts } from "./hosts";
import { type AppStanding, pauseReason } from "./standing";
import { type AppVersion, appVersionProgram } from "./versions";

export interface AppCallDeps extends AppAskDeps {
  db: Executor;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "call">;
}

type AppTool = AppVersion["declaration"]["tools"][number];
export const appToolName = (tool: AppTool) => tool.path.join(".");

/** Whether a value nests lists and objects past `most`, without going down into it by calls of its own. */
export function valueNestsPast(value: unknown, most: number): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; level.length > 0; depth++) {
    level = level.flatMap((one) => (typeof one === "object" && one !== null ? [Object.values(one)] : [])).flat();
    if (level.length > 0 && depth >= most) return true;
  }
  return false;
}

/**
 * What a Paused app answers (ADR 0401 §7): a read, called from a page with a person behind it. Everything else is refused,
 * whatever calls: a page, an agent, and later a schedule, an App webhook or a Listener. An Archived one answers nothing.
 */
const answersStill = ({ state }: AppStanding, kind: AppCallKind, { via, person }: AppCaller) =>
  state === "paused" && kind === "read" && via === "page" && !!person;

/**
 * `version` was read from the database, and `tool` is one of its own: whoever calls has checked that the caller may. With
 * the app's standing as it is now, which this holds the call to.
 */
export async function callAppTool(
  deps: AppCallDeps,
  version: AppVersion,
  tool: AppTool,
  standing: AppStanding,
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
  const pause = pauseReason(standing);
  if (pause && !answersStill(standing, kind, caller))
    return { ok: false, error: { code: "paused", reason: pause, retryable: false }, logs: [] };
  const { id, appId, orgId } = version;
  const answer = deps.appSandbox.call({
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
        hosts: declaredHosts(version.declaration),
        reads,
        pause,
      },
    ),
  });
  // Paused for it from now on, if it wasn't yet: also a read has nothing to run.
  return answer.catch((error) => {
    if (!(error instanceof AppFilesLostError)) throw error;
    return { ok: false, error: { code: "paused", reason: "files", retryable: false }, logs: [] };
  });
}
