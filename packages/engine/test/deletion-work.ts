/** What the workers do of an app that was deleted, for the tests of it. */
import type { Database } from "@agenteschat/db";
import { type AppErasureDeps, drainOutbox, sweepStoredFiles } from "../src/index";
import type { AppFileDeps } from "../src/workspace-apps/app-files/records";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { APP_DELETE_JOB, runAppDeletion } from "../src/workspace-apps/deletion";
import { appChanged } from "../src/workspace-apps/states";
import type { Fixture } from "./fixtures";

export interface DeletionWork {
  db: Database;
  pubsub: Fixture["pubsub"];
  appSandbox?: AppErasureDeps["appSandbox"];
  blobs: AppFileDeps["blobs"];
}

type Payload = { payload: Record<string, unknown>; orgId: string | null };
const appOf = ({ payload, orgId }: Payload) => ({ id: String(payload.appId), orgId: String(orgId) });

/** Its job and what follows the marking, until nothing is due `ahead` from now, and then their minute. */
export async function workOffDeletion(deps: DeletionWork, ahead = 1000): Promise<void> {
  const jobs = {
    [APP_DELETE_JOB]: (job: Payload) => runAppDeletion(deps, appOf(job)),
    [APP_CHANGED_JOB]: (job: Payload) => appChanged(deps, appOf(job), { state: job.payload.state === true }),
  };
  await drainOutbox(deps.db, jobs, { now: new Date(Date.now() + ahead) });
  await sweepStoredFiles(deps);
}
