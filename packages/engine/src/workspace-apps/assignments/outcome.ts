/** How an Assignment ended, as the app's code hears it (ADR 0409 §12): the value its wait ends with, as JSON. */
import type { Assignment } from "./state";

/** Why one failed, in words for the app's author, who may match on what comes before the colon. */
const REASONS: Partial<Record<NonNullable<Assignment["why"]>, string>> = {
  answer_does_not_fit: "answer_does_not_fit: the agent was told twice what doesn't fit the schema, and it still didn't",
  no_answer: "no_answer: the agent ended without handing in an answer",
  run_failed: "run_failed: the agent's run stopped on an error",
  visit_expired: "visit_expired: the browser it was to work in closed before the agent began",
  confidential: "confidential: the agent read something confidential, and nothing of that leaves its conversation",
};

type Ended = Pick<Assignment, "state" | "why" | "answer" | "answerFiles">;
/** Only of one that ended. */
export function outcomeOf({ state, why, answer, answerFiles }: Ended): string {
  if (state === "answered") {
    const files = answerFiles.map(({ id: _, ...file }) => file);
    return `{"status":"answered","answer":${answer ?? "null"},"files":${JSON.stringify(files)}}`;
  }
  return JSON.stringify(
    state === "failed"
      ? { status: state, reason: REASONS[why ?? "run_failed"] ?? REASONS.run_failed }
      : { status: state },
  );
}
