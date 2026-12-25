/**
 * The certificate that a Visit's browser shows (ADR 0411 §9), which its account holds. The key is on the computer for as long
 * as the Visit is open: which browsers show one, to which addresses, and whether that is still so.
 */
import { randomBytes, X509Certificate } from "node:crypto";
import { hostTakesIn, type VisitCertificateFile } from "@agenteschat/adapters";
import { sql } from "@agenteschat/db";
import type { DeclaredAccount } from "../accounts/approved";
import { type KeptCertificate, packCertificate } from "../accounts/certificates";
import { isLentNowSql } from "../accounts/own";
import { browsers, visits } from "./state";

const isIn = (hosts: readonly string[], host: string) => hosts.some((one) => hostTakesIn(one, host));
const isExact = (host: string) => !host.includes("*");

/** By their exact names, the ones that are an account's and a browser's both: Chrome is told no pattern. */
export const shownTo = (hosts: readonly string[], sites: readonly string[]): string[] => [
  ...new Set([
    ...hosts.filter((host) => isExact(host) && isIn(sites, host)),
    ...sites.filter((site) => isExact(site) && isIn(hosts, site)),
  ]),
];

/** Whether a browser of these sites shows this account's certificate. */
export const showsCertificate = (
  { fields, hosts }: Pick<DeclaredAccount, "fields" | "hosts">,
  sites: readonly string[],
) => Object.values(fields).some(({ field }) => field === "certificate") && shownTo(hosts, sites).length > 0;

/** What Chrome tells one by: the common name of whom it names. Null: it has none, or several. */
function commonName(certificate: string): string | null {
  const [name, ...more] = new X509Certificate(certificate).subject
    .split("\n")
    .flatMap((part) => (part.startsWith("CN=") ? [part.slice(3)] : []));
  return name === undefined || more.length > 0 ? null : name.replace(/\\(.)/g, "$1");
}

/** A file of it for one Visit, with a password of its own. Null: this server has no program that makes one. */
export async function packedFor(orgId: string, kept: KeptCertificate): Promise<VisitCertificateFile | null> {
  const password = randomBytes(32).toString("base64url");
  const file = await packCertificate(kept, password, { orgId });
  return file && { file: file.toString("base64"), password, name: commonName(kept.certificate) };
}

/**
 * Of an open Visit: what its browser shows is still the app's to show there. The account is connected, lent where it is a
 * person's own, and approved both by itself and for this browser.
 */
export const mayShowSql = sql`(${visits.certificateAccountId} is null or exists (
  select 1 from workspace_app_accounts
  join workspace_app_account_reach r on r.app_id = workspace_app_accounts.app_id
    and r.account = workspace_app_accounts.account and r.own = (workspace_app_accounts.person_user_id is not null)
  join ${browsers} b on b.app_id = workspace_app_accounts.app_id and b.need = ${visits.need}
    and b.certificates ? workspace_app_accounts.account
  where workspace_app_accounts.id = ${visits.certificateAccountId} and workspace_app_accounts.broken is null
    and (workspace_app_accounts.person_user_id is null or ${isLentNowSql})))`;
