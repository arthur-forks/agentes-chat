/**
 * What a person does on a page the platform may have typed a password into (ADR 0411 §10): their presses and keys as the
 * DevTools calls that do the same, and whatever would take something out of the page or bring something in left out. No key
 * copies, cuts or pastes, the clipboard may be the computer's owner's; no other button than the first, for the others
 * have Chrome's own menu or paste; and with Control or Alt held a link would open or save itself elsewhere.
 */
import { BROWSER_LIMITS, type BrowserInputEvent, parseBrowserInputEvent } from "@agenteschat/adapters/machine-protocol";
import { readVisitCommand } from "@agenteschat/adapters/visits";
import { dragDelay, type InputState, type PageCall, pageCalls, relayCommands } from "./browser";
import { RunnerError } from "./errors";

const SHIFT = 8;
/** The most one batch waits so that a drag keeps its pace. */
const LAG_MS = 1000;

/** One of them on its way to the page. `acts`: it may change what a field has. */
export interface HandCalls {
  calls: PageCall[];
  acts: boolean;
  waitMs: number;
}

export function readHands(events: unknown): BrowserInputEvent[] {
  if (!Array.isArray(events) || events.length > BROWSER_LIMITS.inputEvents)
    throw new RunnerError("bad_request", `At most ${BROWSER_LIMITS.inputEvents} events at once`);
  return events.map(parseBrowserInputEvent).filter((one) => one !== null);
}

/** Null: nothing of it reaches the page. */
export function handCalls(event: BrowserInputEvent, state: InputState, now: number, since: number): HandCalls | null {
  if (event.kind === "key" || event.kind === "text") {
    const calls = relayCommands(event, state).flatMap((command) => {
      if (command.action === "input_keyboard") return [];
      if (command.action !== "press") return pageCalls(command) ?? [];
      const key = String(command.key).replace(/ $/, "Space");
      return readVisitCommand({ verb: "press", key }) ? (pageCalls({ action: "press", key }) ?? []) : [];
    });
    return calls.length > 0 ? { calls, acts: true, waitMs: 0 } : null;
  }
  if (event.kind === "mouse" && (event.button === "right" || event.button === "middle")) return null;
  const waitMs = dragDelay(event, state, now, since + LAG_MS);
  const calls = relayCommands({ ...event, modifiers: (event.modifiers ?? 0) & SHIFT }, state).flatMap(
    (command) => pageCalls(command) ?? [],
  );
  const isHovering = event.kind === "mouse" && event.type === "mouseMoved" && !state.buttons;
  return { calls, acts: !isHovering, waitMs };
}
