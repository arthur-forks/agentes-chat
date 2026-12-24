/** Words that an app's code wrote, made fit for the server to keep or to show (ADR 0408 §3, ADR 0406 §3). */
import type { AccountsAsking, AppAccounts } from "./accounts/service";
import type { AppRef } from "./database";
import { withoutAddresses } from "./webhooks/address";

export interface SaidDeps {
  /** Null, or left out: this server keeps no App accounts, and so no secrets of them. */
  accounts?: Pick<AppAccounts, "said"> | null;
}

/** No word of an app's holds a NUL, and a line end stops whatever looks for a secret in one from reading on into the next. */
const BETWEEN = "\n\0\n";

/** The secrets of the app's accounts and the addresses of its webhooks taken out of each. One that can't be cleaned is left out. */
export async function fitWords(
  { accounts }: SaidDeps,
  app: AppRef,
  asking: AccountsAsking,
  words: readonly (string | null | undefined)[],
): Promise<(string | undefined)[]> {
  const given = words.flatMap((word) => word ?? []);
  if (given.length === 0) return words.map(() => undefined);
  const clean = async (text: string) => {
    const said = accounts ? await accounts.said(app, asking, text) : text;
    return said === undefined ? undefined : withoutAddresses(said);
  };
  // All at once: each time the app's accounts are opened anew.
  let fit: (string | undefined)[] = (await clean(given.join(BETWEEN)))?.split(BETWEEN) ?? given.map(() => undefined);
  if (fit.length !== given.length) {
    fit = [];
    for (const one of given) fit.push(await clean(one));
  }
  return words.map((word) => (word === null || word === undefined ? undefined : fit.shift()));
}
