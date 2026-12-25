/**
 * The browsers an app may drive (ADR 0411 §2, §5): the Needs and sites its source declares, and what a person approved, on
 * which computer. The sites a Visit is held to are the ones both name.
 */
import { hostTakesIn } from "@agenteschat/adapters";
import { and, asc, type Executor, eq, isNull, schema } from "@agenteschat/db";
import type { AppVersion } from "../versions";

const { machines, workspaceAppBrowsers: browsers } = schema;

/** A browser as the app's source asks for it. */
export interface BrowserNeed {
  need: string;
  label: string;
  sites: string[];
}
/** `adds`: the sites that are new, where it was approved for fewer. */
export interface BrowserToApprove extends BrowserNeed {
  adds?: string[];
}
export const declaredBrowsers = ({ needs }: Pick<AppVersion["declaration"], "needs">): BrowserNeed[] =>
  Object.entries(needs).flatMap(([need, one]) =>
    one.need === "browser" ? [{ need, label: one.label, sites: one.sites }] : [],
  );

export interface ApprovedBrowser {
  need: string;
  machineId: string;
  sites: string[];
}
/** A Need whose computer was removed stands for none: it is asked for again. */
export const approvedBrowsers = (db: Executor, appId: string): Promise<ApprovedBrowser[]> =>
  db
    .select({ need: browsers.need, machineId: browsers.machineId, sites: browsers.sites })
    .from(browsers)
    .innerJoin(machines, and(eq(machines.id, browsers.machineId), isNull(machines.deletedAt)))
    .where(eq(browsers.appId, appId))
    .orderBy(asc(browsers.need));

const isIn = (sites: readonly string[], site: string) => sites.some((one) => hostTakesIn(one, site));

export const browsersToApprove = (
  declared: readonly BrowserNeed[],
  approved: readonly ApprovedBrowser[],
): BrowserToApprove[] =>
  declared.flatMap((one) => {
    const has = approved.find(({ need }) => need === one.need);
    if (!has) return [one];
    const adds = one.sites.filter((site) => !isIn(has.sites, site));
    return adds.length > 0 ? [{ ...one, adds }] : [];
  });

/** The sites the Version that runs declares and a person approved. */
export const sitesOf = (declared: Pick<BrowserNeed, "sites">, approved: readonly string[]) =>
  declared.sites.filter((site) => isIn(approved, site));
