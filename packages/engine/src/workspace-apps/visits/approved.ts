/**
 * The browsers an app may drive (ADR 0411 §2, §5): the Needs and sites its source declares, and what a person approved, on
 * which computer. The sites a Visit is held to are the ones both name.
 */
import { hostTakesIn } from "@agenteschat/adapters";
import { and, asc, type Executor, eq, isNull, schema } from "@agenteschat/db";
import type { AppVersion } from "../versions";
import { showsCertificate } from "./certificates";

const { machines, workspaceAppBrowsers: browsers } = schema;

/** A browser as the app's source asks for it. */
export interface BrowserNeed {
  need: string;
  label: string;
  sites: string[];
  /** The accounts whose certificate it shows there (ADR 0411 §9): its key is on the computer for as long as it is open. */
  certificates?: string[];
}
/** `adds`: the sites that are new, where it was approved before: none where only a certificate is. */
export interface BrowserToApprove extends BrowserNeed {
  adds?: string[];
}
export const declaredBrowsers = ({
  needs,
  accounts,
}: Pick<AppVersion["declaration"], "needs" | "accounts">): BrowserNeed[] =>
  Object.entries(needs).flatMap(([need, one]) => {
    if (one.need !== "browser") return [];
    const { label, sites } = one;
    const shown = Object.entries(accounts).flatMap(([name, its]) => (showsCertificate(its, sites) ? [name] : []));
    return [{ need, label, sites, ...(shown.length > 0 ? { certificates: shown } : {}) }];
  });

export interface ApprovedBrowser {
  need: string;
  machineId: string;
  sites: string[];
  certificates: string[];
}
/** A Need whose computer was removed stands for none: it is asked for again. */
export const approvedBrowsers = (db: Executor, appId: string): Promise<ApprovedBrowser[]> =>
  db
    .select({
      ...{ need: browsers.need, machineId: browsers.machineId },
      ...{ sites: browsers.sites, certificates: browsers.certificates },
    })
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
    const isShown = (one.certificates ?? []).every((name) => has.certificates.includes(name));
    return adds.length > 0 || !isShown ? [{ ...one, adds }] : [];
  });

/** The sites the Version that runs declares and a person approved. */
export const sitesOf = (declared: Pick<BrowserNeed, "sites">, approved: readonly string[]) =>
  declared.sites.filter((site) => isIn(approved, site));
