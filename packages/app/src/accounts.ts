/** `ctx.accounts`: an app's accounts as the server hears of them. What `get` gives of a secret is its Stand-in. */
import { PLATFORM_URL } from "./sql";
import type { Account, OneAccount, PersonAccount } from "./types";

const ask = async (what: string, body: unknown): Promise<unknown> => {
  const response = await fetch(`${PLATFORM_URL}/accounts/${what}`, { method: "POST", body: JSON.stringify(body) });
  return response.json();
};

/** Whether the server keeps an account of this kind yet: shared or a person's own, typed in or signed in at its service. */
const isServed = ({ many, auth, onChange }: Account) =>
  !many &&
  !onChange &&
  auth.auth !== "held" &&
  Object.values(auth.fields).every(({ field }) => field !== "certificate");
const notYet = (what: string) => async () => {
  throw new Error(`${what} is not served by this server yet`);
};

/** Whose own account is meant, as it goes to the server. A slip here would read as nobody named, and so as another's. */
function named(own: string, who: unknown): { person?: string } {
  if (who === undefined) return {};
  const person = (who as { person?: unknown } | null)?.person;
  if (typeof person !== "string" || !person) throw new TypeError(`${own} takes { person }, with the person's id`);
  return { person };
}

function one(name: string, account: Account): OneAccount<unknown> | PersonAccount<unknown> {
  const own = `ctx.accounts.${name}`;
  if (!isServed(account))
    return { get: notYet(own), needsReconnect: notYet(own), connected: notYet(`${own}.connected`) };
  if (account.scope === "person") {
    const theirs: PersonAccount<unknown> = {
      get: async (who) => ask("get", { account: name, ...named(`${own}.get`, who) }),
      async needsReconnect(reason, who) {
        const whose = named(`${own}.needsReconnect`, who);
        await ask("needs-reconnect", { account: name, reason: String(reason), ...whose });
      },
    };
    return theirs;
  }
  const shared: OneAccount<unknown> = {
    get: () => ask("get", { account: name }),
    async needsReconnect(reason) {
      await ask("needs-reconnect", { account: name, reason: String(reason) });
    },
    connected: notYet(`${own}.connected`),
  };
  return shared;
}

export const accountsOf = (accounts: Record<string, Account> = {}) =>
  Object.freeze(
    Object.fromEntries(Object.entries(accounts).map(([name, account]) => [name, Object.freeze(one(name, account))])),
  );
