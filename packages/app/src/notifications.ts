/** `ctx.notifications` (ADR 0409 §11): what an app's code raises and resolves, as the server hears it. */
import { PLATFORM_URL } from "./sql";
import type { Notifications } from "./types";

async function ask(what: "raise" | "resolve", body: unknown): Promise<void> {
  const response = await fetch(`${PLATFORM_URL}/notifications/${what}`, { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new TypeError(`the platform doesn't take this for notifications.${what}`);
}

/** `nthOf`: counts what a Step asks for, so that asking again on a retry raises nothing twice. */
export const notificationsWith = (nthOf?: (what: string) => number): Notifications => {
  const nth = (what: string, key: string) => nthOf?.(JSON.stringify(["notifications", what, key]));
  return {
    raise: async ({ key, to, title, line, link, waits }) =>
      ask("raise", { key, to, title, line, link, waits, nth: nth("raise", key) }),
    resolve: async (key) => ask("resolve", { key, nth: nth("resolve", key) }),
  };
};
