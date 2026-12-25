/**
 * Work that Workspace apps give agents (ADR 0409 §12): a job after each thing that changes one, and a look each minute for
 * what no job says. Off where there is no App sandbox.
 */
import type { OutboxJob } from "../../outbox";
import type { AppRef } from "../database";
import { type AssignmentDeps, appsWithAssignments, moveAssignments } from "./line";

export { ASSIGNMENT_JOB } from "./state";
export type { AssignmentDeps };

export interface AppAssignments {
  deps: AssignmentDeps;
  /** Job `ASSIGNMENT_JOB`. */
  run(job: OutboxJob): Promise<void>;
  /** The app's state is another, or its workspace's: what waited for that goes on. */
  goOn(app: AppRef): Promise<void>;
  sweep(): Promise<void>;
}

export function createAppAssignments(deps: AssignmentDeps): AppAssignments {
  return {
    deps,
    run: ({ payload, orgId }) => moveAssignments(deps, { id: String(payload.appId), orgId: String(orgId) }),
    goOn: (app) => moveAssignments(deps, app),
    async sweep() {
      // One app's trouble keeps no other's work standing.
      for (const app of await appsWithAssignments(deps))
        await moveAssignments(deps, app).catch((error) =>
          deps.log?.warn("a Workspace app's work for agents was not brought on", {
            appId: app.id,
            error: String(error),
          }),
        );
    },
  };
}
