/** What every portal here is made of: how one go at it ends, and what they share. A new one is a file beside this. */
import { PlatformError, type Target, type Visit } from "@agenteschat/app";
import type { Why } from "../why";

/** Who the app has to thank for a document. */
export type Help = "itself" | "person" | "agent";

/** How one go at a portal ended. */
export type Got =
  | { is: "got"; path: string; size: number; how?: Help }
  /** Nothing went wrong, it only isn't time. Asked again after this many minutes, and no failure is counted. */
  | { is: "later"; why: Why; minutes: number }
  /** Something did. Tried again, each time later. */
  | { is: "failed"; why: Why }
  /** It asks what only a person answers. `doing` is what they read. */
  | { is: "asks"; doing: string }
  /** What the app looks for isn't on the page. */
  | { is: "changed" }
  /** Trying again changes nothing: a person has to. */
  | { is: "raised"; why: Why };

/** Ends a go from wherever it is. */
export class Ends extends Error {
  constructor(readonly got: Got) {
    super(got.is);
  }
}

export interface Asked {
  /** As "2026-12". */
  month: string;
  /** Where the file goes. */
  path: string;
  /** What the link is called since the page changed, once the agent found it. */
  link: string | null;
}

export interface Portal {
  /** What people call it, and what comes of it. */
  name: string;
  paper: string;
  /** The file's name in the client's folder. */
  file: string;
  /** The app's account for it, in `index.ts`. One for each client, by the client's key. */
  account: "revenue_login" | "city_login" | "fund_login";
  /** Whether it keeps a client signed in from one go to the next. With a certificate there is nothing to keep. */
  keeps: boolean;
  /** What shows only while nobody is signed in. */
  entrance: string;
  /** From any page it is on, a new browser's too, to the file. Done again from its top, it does nothing twice. */
  collect(visit: Visit, asked: Asked): Promise<Got>;
}

export const shows = async (visit: Visit, target: Target) => (await visit.all(target)).rows.length > 0;

/** Goes to a page of the portal's. `its` is on every one of them: what comes without it is some error's page. */
export async function arrive(visit: Visit, url: string, its: string) {
  await visit.goto(url);
  if (!(await shows(visit, its))) throw new Ends({ is: "failed", why: "down" });
  if (await shows(visit, "#closed")) throw new Ends({ is: "later", why: "closed", minutes: 60 });
}

/** Signs in with a user and a password, unless the browser still is. */
export async function signIn(visit: Visit, entrance: string) {
  for (let tries = 0; await shows(visit, entrance); tries++) {
    if (await shows(visit, "#wrong-password")) throw new Ends({ is: "raised", why: "password" });
    if (tries === 2) throw new Ends({ is: "failed", why: "down" });
    await visit.fillSecret('input[name="user"]', "user");
    await visit.fillSecret('input[name="password"]', "password");
    if (await shows(visit, "#captcha"))
      throw new Ends({ is: "asks", doing: "type the letters of the picture and press Sign in" });
    await visit.click({ role: "button", name: "Sign in" });
    await visit.waitFor("#signed-in, #wrong-password, #captcha", { timeout: "2 minutes" });
  }
}

/** Has the file that the page's own link gives, and makes sure that it is one. */
export async function take(visit: Visit, from: Target | { url: string }, path: string): Promise<Got> {
  const { type, size } = await visit.download(from, { path, timeout: "3 minutes" });
  return type === "application/pdf" && size > 0 ? { is: "got", path, size } : { is: "failed", why: "not_pdf" };
}

/** One go, whatever happens in it. Throws only what the platform should try again. */
export async function attempt(portal: Portal, visit: Visit, asked: Asked): Promise<Got> {
  for (let again = false; ; again = true) {
    try {
      return await portal.collect(visit, asked);
    } catch (error) {
      if (again || !isMissing(error)) return gotOf(error, portal);
      // It signed us out in the middle: once more from the top. Else the page itself is another one.
      if (!(await shows(visit, portal.entrance).catch(() => false))) return gotOf(error, portal);
    }
  }
}

const isMissing = (error: unknown) => error instanceof PlatformError && error.code === "element_not_found";

/** What a refusal comes to. */
export function gotOf(error: unknown, { account }: Pick<Portal, "account">): Got {
  if (error instanceof Ends) return error.got;
  if (!(error instanceof PlatformError)) throw error;
  switch (error.code) {
    case "element_not_found":
      return error.reason === "no_download" ? { is: "failed", why: "down" } : { is: "changed" };
    case "needs_reconnect":
      return { is: "raised", why: "account" };
    case "not_bound":
      return error.what === account
        ? { is: "raised", why: "account" }
        : { is: "later", why: "browser", minutes: 60 };
    case "no_browser":
      return { is: "later", why: "browser", minutes: error.reason && error.reason !== "profile_in_use" ? 60 : 15 };
    case "navigation_stalled":
    case "download_failed":
    case "host_not_approved":
    case "message_too_large":
      return { is: "failed", why: "down" };
    case "visit_expired":
    case "unreachable":
      return { is: "failed", why: "cut_off" };
    default:
      throw error;
  }
}
