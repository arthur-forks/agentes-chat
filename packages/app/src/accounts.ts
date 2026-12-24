/** `ctx.accounts`: an app's accounts as the server hears of them. What `get` gives of a secret is its Stand-in. */
import { PLATFORM_URL } from "./sql";
import type { Account, OneAccount } from "./types";

const ask = async (what: string, body: unknown): Promise<unknown> => {
  const response = await fetch(`${PLATFORM_URL}/accounts/${what}`, { method: "POST", body: JSON.stringify(body) });
  return response.json();
};

/** Whether the server keeps an account of this kind yet: one the workspace shares, typed in or signed in at its service. */
const isServed = ({ scope, many, auth, onChange }: Account) =>
  scope === "app" &&
  !many &&
  !onChange &&
  auth.auth !== "held" &&
  Object.values(auth.fields).every(({ field }) => field !== "certificate");
const notYet = (what: string) => async () => {
  throw new Error(`${what} is not served by this server yet`);
};

function one(name: string, account: Account): OneAccount<unknown> {
  const own = `ctx.accounts.${name}`;
  if (!isServed(account))
    return { get: notYet(own), needsReconnect: notYet(own), connected: notYet(`${own}.connected`) };
  return {
    get: () => ask("get", { account: name }),
    async needsReconnect(reason) {
      await ask("needs-reconnect", { account: name, reason: String(reason) });
    },
    connected: notYet(`${own}.connected`),
  };
}

export const accountsOf = (accounts: Record<string, Account> = {}) =>
  Object.freeze(
    Object.fromEntries(Object.entries(accounts).map(([name, account]) => [name, Object.freeze(one(name, account))])),
  );
