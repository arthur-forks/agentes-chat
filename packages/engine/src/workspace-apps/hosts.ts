/**
 * The outside hosts a Workspace app may call (ADR 0408 §4): the ones the Version that runs declares and a person
 * approved for the app, both. Read anew at each request, so that one taken back or declared no more ends at once.
 */
import { hostOf, hostTakesIn } from "@agenteschat/adapters";
import { asc, type Executor, eq, schema } from "@agenteschat/db";
import type { AppVersion } from "./versions";

const { workspaceAppHosts } = schema;

/** In the place of a host: any public site. */
export const ANY_SITE = "*";

/** A host as it is declared and as it is approved. `postReads`: a read may `POST` to it. */
export interface AppHost {
  host: string;
  postReads: boolean;
}

export const declaredHosts = ({ hosts }: Pick<AppVersion["declaration"], "hosts">): AppHost[] =>
  hosts.map((one) => {
    if (typeof one === "string") return { host: one, postReads: false };
    return "host" in one ? { host: one.host, postReads: one.postReads ?? false } : { host: ANY_SITE, postReads: false };
  });

export const approvedHosts = (db: Executor, appId: string): Promise<AppHost[]> =>
  db
    .select({ host: workspaceAppHosts.host, postReads: workspaceAppHosts.postReads })
    .from(workspaceAppHosts)
    .where(eq(workspaceAppHosts.appId, appId))
    .orderBy(asc(workspaceAppHosts.host));

const takesIn = (one: AppHost, host: string) =>
  one.host === ANY_SITE ? host === ANY_SITE : host !== ANY_SITE && hostTakesIn(one.host, host);

/** What of these isn't approved. A host is asked for by its name also where any public site may be called. */
export const hostsToApprove = (declared: readonly AppHost[], approved: readonly AppHost[]): AppHost[] =>
  declared.filter(
    ({ host, postReads }) => !approved.some((one) => takesIn(one, host) && (one.postReads || !postReads)),
  );

/**
 * What lets an address be called: a host that is both declared and approved, by name, or any public site where that is.
 * Null: nothing does.
 */
export function letOut(
  url: URL,
  declared: readonly AppHost[],
  approved: readonly AppHost[],
): { anySite: boolean; postReads: boolean } | null {
  const host = hostOf(url);
  if (host.includes("*")) return null;
  const naming = (of: readonly AppHost[]) => of.filter((one) => takesIn(one, host));
  const [ours, theirs] = [naming(declared), naming(approved)];
  if (ours.length > 0 && theirs.length > 0) {
    const postReads = [ours, theirs].every((of) => of.some((one) => one.postReads));
    return { anySite: false, postReads };
  }
  const anySite = [declared, approved].every((of) => of.some((one) => one.host === ANY_SITE));
  return anySite ? { anySite, postReads: false } : null;
}
