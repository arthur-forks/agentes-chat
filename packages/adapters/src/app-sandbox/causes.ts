/** Why something failed that nobody but the operator can act on, for the log. */
export type SayCause = (cause: string, times: number) => void;

const EVERY_MS = 10_000;

/** What to call an error in a log: its code where it has one, for its text may hold what a call carried. */
export const causeOf = (error: unknown): string =>
  error instanceof Error ? ((error as { code?: string }).code ?? error.name) : typeof error;

/**
 * Tells each cause at once, and then every 10 s at most, with how often it came since: what breaks for one call breaks
 * for hundreds a second.
 */
export function tellCauses(say: SayCause): (cause: string) => void {
  const told = new Map<string, number>();
  return (cause) => {
    const since = told.get(cause);
    told.set(cause, (since ?? 0) + 1);
    if (since !== undefined) return;
    say(cause, 1);
    setTimeout(() => {
      const more = (told.get(cause) ?? 1) - 1;
      told.delete(cause);
      if (more > 0) say(cause, more);
    }, EVERY_MS).unref();
  };
}
