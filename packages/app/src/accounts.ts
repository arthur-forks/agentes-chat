/**
 * `ctx.accounts`: an app's accounts as the server hears of them. What `get` gives of a secret is its Stand-in, and of a
 * certificate what is public of it, with a `sign` that the server answers.
 */
import { PLATFORM_URL } from "./sql";
import type { Account, CertificateHandle, ManyAccounts, OneAccount, PersonAccount } from "./types";

const ask = async (what: string, body: unknown): Promise<unknown> => {
  const response = await fetch(`${PLATFORM_URL}/accounts/${what}`, { method: "POST", body: JSON.stringify(body) });
  return response.json();
};

/**
 * Whether the server keeps an account of this kind yet: shared or a person's own, filled in, signed in at its service or
 * held by the app's own code, and a collection only where it is shared and signs in at no service.
 */
const isServed = ({ scope, many, auth }: Account) => !many || (scope === "app" && auth.auth !== "oauth2");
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
/** Which of a collection. */
function keyed(own: string, key: unknown): { key: string } {
  if (typeof key !== "string" || !key.trim()) throw new TypeError(`${own} takes the account's key first, a string`);
  return { key };
}
function signedInAs(own: string, who: unknown): { as: string } {
  const as = (who as { as?: unknown } | null | undefined)?.as;
  if (typeof as !== "string" || !as.trim())
    throw new TypeError(`${own} takes { as }, the name people know the account by`);
  return { as };
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  // As many as one call takes for its arguments.
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(text);
}

/** Which account is meant, as `get` asked for it: `sign` asks of the same one. */
type Which = { account: string; key?: string; person?: string };
function certificateOf(own: string, which: Which, field: string, given: unknown): CertificateHandle {
  const { certificate, chain } = given as Awaited<ReturnType<CertificateHandle["read"]>>;
  return Object.freeze({
    async sign(bytes: Uint8Array, scheme: string) {
      if (!(bytes instanceof Uint8Array) || typeof scheme !== "string")
        throw new TypeError(`${own}.${field}.sign takes the bytes, a Uint8Array, and how, such as "rsa-pkcs1-sha256"`);
      const body = { ...which, field, certificate, scheme, bytes: toBase64(bytes) };
      return Uint8Array.from(atob((await ask("sign", body)) as string), (one) => one.charCodeAt(0));
    },
    read: async () => ({ certificate, chain: [...chain] }),
  });
}
/** What an account holds, as the code gets it. */
async function held(own: string, { auth }: Account, which: Which): Promise<unknown> {
  const values = (await ask("get", which)) as Record<string, unknown>;
  for (const [field, { field: kind }] of Object.entries(auth.fields))
    if (kind === "certificate" && values[field]) values[field] = certificateOf(own, which, field, values[field]);
  return values;
}

function one(name: string, account: Account): OneAccount<unknown> | PersonAccount<unknown> | ManyAccounts<unknown> {
  const own = `ctx.accounts.${name}`;
  if (!isServed(account)) {
    const not = (what: string) => notYet(`${own}.${what}`);
    return {
      get: notYet(own),
      needsReconnect: notYet(own),
      connected: not("connected"),
      list: not("list"),
      remove: not("remove"),
    };
  }
  /** Only the app's own code can say so, of a sign-in it made. */
  const connected = async (body: () => { as: string }) => {
    if (account.auth.auth !== "held")
      throw new TypeError(`${own}.connected is for an account with auth: held(), and people connect this one`);
    await ask("connected", { account: name, ...body() });
  };
  if (account.many) {
    const many: ManyAccounts<unknown> = {
      get: async (key) => held(own, account, { account: name, ...keyed(`${own}.get`, key) }),
      list: () => ask("list", { account: name }) as ReturnType<ManyAccounts<unknown>["list"]>,
      async remove(key) {
        await ask("remove", { account: name, ...keyed(`${own}.remove`, key) });
      },
      connected: (key, who) =>
        connected(() => ({ ...keyed(`${own}.connected`, key), ...signedInAs(`${own}.connected`, who) })),
      async needsReconnect(key, reason) {
        await ask("needs-reconnect", {
          account: name,
          reason: String(reason),
          ...keyed(`${own}.needsReconnect`, key),
        });
      },
    };
    return many;
  }
  if (account.scope === "person") {
    const theirs: PersonAccount<unknown> = {
      get: async (who) => held(own, account, { account: name, ...named(`${own}.get`, who) }),
      connected: (as, who) =>
        connected(() => ({ ...signedInAs(`${own}.connected`, as), ...named(`${own}.connected`, who) })),
      async needsReconnect(reason, who) {
        const whose = named(`${own}.needsReconnect`, who);
        await ask("needs-reconnect", { account: name, reason: String(reason), ...whose });
      },
    };
    return theirs;
  }
  const shared: OneAccount<unknown> = {
    get: () => held(own, account, { account: name }),
    connected: (who) => connected(() => signedInAs(`${own}.connected`, who)),
    async needsReconnect(reason) {
      await ask("needs-reconnect", { account: name, reason: String(reason) });
    },
  };
  return shared;
}

export const accountsOf = (accounts: Record<string, Account> = {}) =>
  Object.freeze(
    Object.fromEntries(Object.entries(accounts).map(([name, account]) => [name, Object.freeze(one(name, account))])),
  );
