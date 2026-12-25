/**
 * A Step that failed for good, whose code says that an agent is to go on from there (ADR 0411 §10): the page it was on goes to
 * that agent, with a brief the platform writes of what went wrong. The Step fails all the same. The body finds the work on the
 * error it catches, waits for it as for any an agent is given, and goes on in that page.
 */
import type { schema } from "@agenteschat/db";
import { givenPage } from "../assignments/ask";
import { giveWork } from "../assignments/give";
import type { AppRef } from "../database";
import { givenBefore } from "../hand-offs/give";
import { inSourceOf } from "../in-source";
import { fitWords } from "../said";
import type { VisitAsking } from "../visits/service";
import { writeOf } from "./ask";
import type { AppExecutionDeps, ExecutionStep } from "./state";

type StepError = schema.WorkspaceAppStepError;
/** For a picture of the page, and for the computer to hold it. */
const TIME_MS = 60_000;

const briefOf = (doing: string, { code, what, reason, appCode, message }: StepError, picture: string | null) =>
  [
    "A step of this app's code failed on the page of its browser that you have now. The page is as the code left it.",
    `What it was doing there: ${doing}`,
    `What went wrong: ${[appCode ?? code, what, reason].filter(Boolean).join(", ")}${message ? `. ${message}` : ""}`,
    ...(picture ? [`The picture ${picture} shows the page just after it failed.`] : []),
    "Finish on that page what the step was doing, as far as you can, and leave the page where the code can go on. In your answer, say what you did, what the page shows now and what is left undone.",
  ].join("\n\n");

/** Null: nobody was given anything, for its code asks for none, it left no page open, or what was tried came to nothing. */
export async function leaveToAgent(
  deps: AppExecutionDeps,
  app: AppRef,
  asking: Omit<VisitAsking, "endsAt">,
  step: ExecutionStep,
  error: StepError,
): Promise<StepError["handedTo"] | null> {
  const asks = step.options?.failure;
  if (!asks || !deps.visits) return null;
  // The same for this failure however often the server begins it again, and another once a person has the Step tried again.
  const once = writeOf(asking.step, ["failure", asks.to, step.tries.at(-1)?.ended ?? null], 0);
  try {
    const before = await givenBefore(deps.db, once);
    if (before !== null) {
      const visit = await givenPage(deps, before);
      return visit === null ? null : { assignment: before, visit };
    }
    const ends = { ...asking, endsAt: Date.now() + TIME_MS };
    return await deps.visits.lendFailed(app, ends, async (page, picture) => {
      // Its own files and lines, as whoever builds the app reads them.
      const failed = await inSourceOf(deps, app.orgId, { ...error });
      const brief = briefOf(asks.doing, failed, picture?.name ?? null);
      const [fit] = await fitWords(deps, app, asking, [brief]);
      if (fit === undefined) throw new Error("what its code said couldn't be read over");
      return giveWork(
        deps,
        app,
        { need: asks.to, brief: fit, files: picture ? [picture.path] : [], answerSchema: null, capNanoUsd: null, page },
        { once, executionId: asking.step.execution, personId: asking.caller.person?.id ?? null },
      );
    });
  } catch (error) {
    deps.log?.warn("a failed Step's page wasn't given to an agent", { stepId: step.id, error: String(error) });
    return null;
  }
}
