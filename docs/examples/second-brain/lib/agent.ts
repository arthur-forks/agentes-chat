/** What the agent is asked, and what it means for a person when it doesn't answer. */
import { type Outcome, z } from "@agenteschat/app";

/**
 * What people wrote goes into a brief as lines of their own, so that no line of theirs reads as another's. Cut after that:
 * a text of many short lines grows by it, and a brief that is too long is refused each time it is tried.
 */
export const quoted = (text: string, chars: number) => text.replace(/\s*\n\s*/g, "\n    ").slice(0, chars);

export const Notes = z.object({
  notes: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(120).describe("What it is about, as a line of a list"),
        text: z
          .string()
          .trim()
          .min(1)
          .max(2_000)
          .describe("What somebody who wasn't there has to know, in plain sentences"),
        sources: z.array(z.number().int()).min(1).max(40).describe("The numbers of the messages it rests on"),
      }),
    )
    .max(40),
});

export const Answer = z.object({
  answer: z
    .string()
    .trim()
    .max(4_000)
    .describe("The answer, in the question's language. Empty where the passages don't hold it"),
  sources: z
    .array(z.number().int())
    .max(40)
    .describe("The numbers of the passages it rests on. None where there is no answer"),
});

/** Why there is no answer, for people. Null: there is one. */
export function whyNone(said: Outcome<unknown> | null): string | null {
  if (!said) return "The agent took too long.";
  switch (said.status) {
    case "answered":
      return null;
    case "unavailable":
      return "The agent takes no work from this app. Whoever manages the agent can allow it in its settings.";
    case "out_of_budget":
      return "What this app may spend of the agent's month is used up.";
    case "stopped":
      return "Somebody stopped the agent.";
    case "failed":
      return "The agent gave no answer that could be used.";
  }
}
