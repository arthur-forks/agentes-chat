/**
 * App accounts as a running call uses them (ADR 0408 §1 to §3): what `ctx.accounts` gives the app's code, whose secrets go
 * toward an address, and what is taken out of what the code says. Values are opened here, for as long as the one request or
 * the one line needs them, and go nowhere else.
 */
import {
  APP_ACCOUNT_SAID_CHARS,
  APP_SIGNATURES_A_MINUTE,
  APP_VAULT_USE_MS,
  type AppAnswer,
  type AppCaller,
  type AppFailure,
  type AppLogLine,
  createMemoryRateLimiter,
  type KeyWrapper,
  type RateLimiter,
  retryInSeconds,
} from "@agenteschat/adapters";
import { and, asc, type Database, eq, inArray, isNotNull, isNull, ne, or, rowsOf, schema, sql } from "@agenteschat/db";
import { openSecret, sealSecret } from "../../crypto";
import { redactCredentials } from "../../tool-detail";
import { openItemValue } from "../../vault/seal";
import { refusal } from "../database/answers";
import { type AppRef, appItself } from "../database/records";
import { createRenewal, type RenewalDeps } from "../sign-in/renew";
import { type AppSignIn, takesInSignIn } from "../sign-in/service";
import { createSignInWire, type SignInWire } from "../sign-in/wire";
import type { AppVersion } from "../versions";
import {
  type ApprovedAccount,
  approvedAccounts,
  approvedOf,
  type DeclaredAccount,
  heldAs,
  isHeld,
  isOwn,
} from "./approved";
import { isExpired, type KeptCertificate, keptCertificate, signWith } from "./certificates";
import { createHeldAccounts, heldOf, requireKey } from "./held";
import { agreesTo, isLentNowSql, notLent, presentIn, whoseOwn } from "./own";
import { type HeldValue, maskedOf, maskText } from "./stand-ins";
import { type AccountBreak, breakAccount, pointerBreakSql, type VaultPart } from "./state";

const { vaultItems, vaultUses, workspaceAppAccountFields, workspaceAppAccounts, workspaceAppAccountSignIns } = schema;

export type DeclaredAccounts = AppVersion["declaration"]["accounts"];
type FieldRow = typeof workspaceAppAccountFields.$inferSelect;

/** A field that holds a certificate, open. */
export interface OpenField {
  field: string;
  kept: KeptCertificate;
}
/** An account as it is connected now, its values open. */
export interface OpenAccount {
  name: string;
  /** Which of a collection. Empty: there is one. */
  key: string;
  /** Null: one being tried before it is kept (`Trying`). */
  id: string | null;
  revision: string | null;
  /** Whose own it is, with the hosts they agreed to. Null: the workspace shares it. */
  own: { person: string; agreed: readonly string[] } | null;
  broken: AccountBreak | null;
  /** None of a broken one. */
  values: HeldValue[];
  /** Every value there is, a broken one's too: what the app was given before is kept out of what it says now. */
  known: HeldValue[];
  /** Its certificates in the order the app declares them, none of a broken one. No key is a value: nothing gives it to the code. */
  certificates: OpenField[];
  /** Of every field, whether or not its value is there. */
  standIns: string[];
  /** When its sign-in's token ends. Null: it has none, or none that is known to. */
  expiresAt: Date | null;
}

/** An account as a person fills it in, for the app's own check before anything of it is kept. */
export interface Trying {
  account: string;
  /** Which of a collection. Empty: there is one. */
  key: string;
  values: HeldValue[];
  certificates: OpenField[];
}

/** What of accounts a call may use: the ones the Version that runs declares, and of a person's own those of `people`. */
export interface AccountsAsking {
  accounts: DeclaredAccounts;
  caller: AppCaller;
  /** Whoever is behind the call. With nobody there, everyone whose own account its code asked for by name so far. */
  people: Set<string>;
  trying?: Trying;
  /** Every secret opened for the call, by value: kept out of what the call says, whatever became of its account meanwhile. */
  given: Map<string, HeldValue>;
  /** Every account its code got in the call, by id: its Stand-ins go nowhere once the call may not use it any more. */
  handed: Map<string, Handed>;
}
export type Handed = Pick<OpenAccount, "name" | "standIns"> & { isOwn: boolean };
/** One for each call, and the same for all it asks and for what it says in the end. */
export const accountsAsked = (
  { accounts }: Pick<AppVersion["declaration"], "accounts">,
  caller: AppCaller,
  trying?: Trying,
): AccountsAsking => {
  const present = presentIn(caller);
  return { accounts, caller, people: new Set(present ? [present] : []), trying, given: new Map(), handed: new Map() };
};

/** The rows of each account together, which there may be thousands of. */
export function byAccount<R extends { account: { id: string } }>(rows: readonly R[]): R[][] {
  const accounts = new Map<string, R[]>();
  for (const row of rows) {
    const its = accounts.get(row.account.id);
    if (its) its.push(row);
    else accounts.set(row.account.id, [row]);
  }
  return [...accounts.values()];
}

/** The account being tried, which the code gets in place of the one that is connected. */
const isTried = ({ trying }: AccountsAsking, name: string, key = "") => trying?.account === name && trying.key === key;

/** Which of a collection to open: a call uses a few of what may be thousands. Left out of it: none. */
export interface OfMany {
  keys?: readonly string[];
  /** Those whose Stand-in it is. */
  standIns?: readonly string[];
}

const fieldAad = (orgId: string, accountId: string, field: string) =>
  `workspace-app-account|${orgId}|${accountId}|${field}`;

/** A field's columns for a value somebody typed. */
export async function sealField(wrapper: KeyWrapper, orgId: string, accountId: string, field: string, value: string) {
  const sealed = await sealSecret(wrapper, value, fieldAad(orgId, accountId, field));
  return { secretCiphertext: sealed.ciphertext, wrappedDataKey: sealed.wrappedDataKey, kekId: sealed.kekId };
}

/** A typed field's value. Null: it is none, or it doesn't open here. A certificate is none (`keptCertificate`). */
export async function openField(
  wrappers: KeyWrapper[],
  row: Pick<FieldRow, "orgId" | "accountId" | "field" | "secretCiphertext" | "wrappedDataKey" | "kekId">,
): Promise<string | null> {
  const { orgId, accountId, field, secretCiphertext: ciphertext, wrappedDataKey, kekId } = row;
  if (!ciphertext || !wrappedDataKey || !kekId) return null;
  return openSecret(wrappers, { ciphertext, wrappedDataKey, kekId }, fieldAad(orgId, accountId, field)).catch(
    () => null,
  );
}

type ItemRow = typeof vaultItems.$inferSelect;
export const itemsValue = async (keyWrappers: KeyWrapper[], item: ItemRow, part: VaultPart): Promise<string | null> =>
  part === "username" ? item.username : openItemValue({ keyWrappers }, item).catch(() => null);

/** A field's value, typed or of the item it points at. Null: there is none, or it doesn't open here. */
export const readValue = async (keyWrappers: KeyWrapper[], field: FieldRow, item: ItemRow | null) =>
  !field.vaultPart
    ? openField(keyWrappers, field)
    : item && itemsValue(keyWrappers, item, field.vaultPart as VaultPart);

/** What of an item a field may point at (ADR 0144): a name in the clear, or a secret its code never sees. Null: at none. */
export const partFor = (field: DeclaredAccount["fields"][string] | undefined): VaultPart | null =>
  field?.field === "plain" ? "username" : field?.field === "secret" && !field.readable ? "secret" : null;

/** Whether what a field holds is of the kind it is declared as: no certificate turns into a value, nor a value into one. */
export const isOfKind = (
  { certificate, vaultPart }: Pick<FieldRow, "certificate" | "vaultPart">,
  field: DeclaredAccount["fields"][string],
) => (certificate !== null) === (field.field === "certificate") && (vaultPart === null || vaultPart === partFor(field));

/** Why an account wasn't signed in as a Version of its app asks: elsewhere, for less, or at all where a person fills it in. */
export const misfit = (
  { auth, signIn: asked }: DeclaredAccount,
  signedIn: { signIn: AppSignIn } | null,
  hasFields = false,
): "fields" | "sign_in" | null =>
  // What the platform keeps of one is nothing its code signed in with by itself.
  auth === "held"
    ? signedIn || hasFields
      ? "fields"
      : null
    : !asked
      ? signedIn
        ? "fields"
        : null
      : signedIn && takesInSignIn(signedIn.signIn, asked)
        ? null
        : "sign_in";

export interface AppAccountsDeps {
  db: Database;
  keyWrappers: KeyWrapper[];
  /** Counts what is signed. Left out: each process counts its own. */
  rateLimiter?: RateLimiter;
  /** What the server says to the services an app signs in at. */
  wire?: SignInWire;
  log?: RenewalDeps["log"];
}

export function createAppAccounts({
  db,
  keyWrappers,
  rateLimiter = createMemoryRateLimiter(),
  wire = createSignInWire(),
  log,
}: AppAccountsDeps) {
  const held = createHeldAccounts({
    db,
    words: (app, asking, text) => cleaner(app, asking).then((clean) => clean.text(text)),
  });
  const { renew, settled } = createRenewal({ db, keyWrappers, wire, log });
  /**
   * Over the accounts: which of these names the call may use, and of a collection those its code got in the call, beside
   * `of`. `known`: every one there is, of everyone's own too, for what its code may say of them.
   */
  function usableBy(asking: AccountsAsking, names: readonly string[], known: boolean, of: OfMany = {}) {
    const { accounts: declared, caller, people, handed, trying } = asking;
    const own = names.filter((name) => declared[name] && isOwn(declared[name]));
    const many = names.filter((name) => declared[name]?.many);
    const shared = names.filter((name) => !own.includes(name) && !many.includes(name));
    const ofMany = and(
      inArray(workspaceAppAccounts.account, many),
      isNull(workspaceAppAccounts.personUserId),
      ne(workspaceAppAccounts.key, ""),
      // Its place is taken by what is being tried.
      trying
        ? or(ne(workspaceAppAccounts.account, trying.account), ne(workspaceAppAccounts.key, trying.key))
        : undefined,
      known
        ? undefined
        : or(
            inArray(workspaceAppAccounts.id, [...handed.keys()]),
            inArray(workspaceAppAccounts.key, [...(of.keys ?? [])]),
            inArray(
              workspaceAppAccounts.id,
              db
                .select({ id: workspaceAppAccountFields.accountId })
                .from(workspaceAppAccountFields)
                .where(inArray(workspaceAppAccountFields.standIn, [...(of.standIns ?? [])])),
            ),
          ),
    );
    const lent = and(
      inArray(workspaceAppAccounts.personUserId, [...people]),
      isLentNowSql,
      presentIn(caller) ? undefined : eq(workspaceAppAccounts.away, true),
    );
    return or(
      and(
        inArray(workspaceAppAccounts.account, shared),
        isNull(workspaceAppAccounts.personUserId),
        eq(workspaceAppAccounts.key, ""),
      ),
      many.length > 0 ? ofMany : undefined,
      and(inArray(workspaceAppAccounts.account, own), known ? isNotNull(workspaceAppAccounts.personUserId) : lent),
    );
  }

  /**
   * These accounts of the app, each as it is now, and of a person's own only those the call may use. One that stopped
   * working is written down as such. `of`: which of a collection, beside those its code got.
   */
  async function open(
    app: AppRef,
    asking: AccountsAsking,
    approved: readonly ApprovedAccount[],
    names: readonly string[],
    { known = false, of }: { known?: boolean; of?: OfMany } = {},
  ): Promise<OpenAccount[]> {
    const { accounts: declared, trying, given } = asking;
    const tried = names.flatMap((name): OpenAccount[] =>
      trying?.account === name
        ? [
            {
              name,
              key: trying.key,
              id: null,
              revision: null,
              own: null,
              broken: null,
              values: trying.values,
              known: trying.values,
              certificates: trying.certificates,
              standIns: [],
              expiresAt: null,
            },
          ]
        : [],
    );
    const kept = names.filter((name) => name !== trying?.account || declared[name]?.many);
    const rows =
      kept.length > 0
        ? await db
            .select({
              account: workspaceAppAccounts,
              field: workspaceAppAccountFields,
              item: vaultItems,
              signIn: workspaceAppAccountSignIns,
              lost: pointerBreakSql(),
            })
            .from(workspaceAppAccounts)
            .innerJoin(workspaceAppAccountFields, eq(workspaceAppAccountFields.accountId, workspaceAppAccounts.id))
            .leftJoin(vaultItems, eq(vaultItems.id, workspaceAppAccountFields.vaultItemId))
            .leftJoin(workspaceAppAccountSignIns, eq(workspaceAppAccountSignIns.accountId, workspaceAppAccounts.id))
            .where(and(eq(workspaceAppAccounts.appId, appItself(app).id), usableBy(asking, kept, known, of)))
            .orderBy(
              asc(workspaceAppAccounts.account),
              asc(workspaceAppAccounts.id),
              asc(workspaceAppAccountFields.field),
            )
        : [];
    const opened = await Promise.all(
      byAccount(rows).map(async (its) => {
        const { account, signIn } = its[0] as (typeof rows)[number];
        const one: OpenAccount = {
          name: account.account,
          key: account.key,
          id: account.id,
          revision: account.revision,
          own: account.personUserId === null ? null : { person: account.personUserId, agreed: account.agreedHosts },
          broken: account.broken as AccountBreak | null,
          values: [],
          known: [],
          certificates: [],
          standIns: its.map(({ field }) => field.standIn),
          expiresAt: signIn?.expiresAt ?? null,
        };
        const fields = declared[account.account]?.fields ?? {};
        const reach = approvedOf(approved, { account: account.account, own: account.personUserId !== null });
        const asked = declared[account.account];
        let why: AccountBreak | null = asked ? misfit(asked, signIn, true) : null;
        const isMisfit = why !== null;
        const certificates: OpenField[] = [];
        for (const [name, field] of Object.entries(fields)) {
          const row = its.find((row) => row.field.field === name);
          if (!row || !isOfKind(row.field, field)) why ??= "fields";
          else if (row.field.certificate) {
            const opened = await keptCertificate(keyWrappers, row.field);
            if (!opened) why ??= "unreadable";
            else if (isExpired(opened.facts)) why ??= "expired";
            else certificates.push({ field: name, kept: opened.kept });
          } else {
            const value = await readValue(keyWrappers, row.field, row.item);
            if (row.lost) why ??= row.lost;
            else if (value === null) why ??= "unreadable";
            if (value !== null)
              one.known.push({
                field: name,
                standIn: row.field.standIn,
                value,
                kind: heldAs(field, name, reach),
                itemId: row.item?.id,
              });
          }
        }
        if (one.broken) return one;
        if (!why) return { ...one, values: one.known, certificates };
        // Another Version may ask for other fields and still run: the one that goes live says it of the account (`connect.ts`).
        // Nor does a test: the app comes to it by itself.
        if (why !== "fields" && !isMisfit && !app.test)
          await db.transaction((tx) => breakAccount(tx, app, account, why as AccountBreak));
        return { ...one, broken: why };
      }),
    );
    const all = [...tried, ...opened];
    for (const { known } of all) for (const one of known) if (one.kind !== "plain") given.set(one.value, one);
    return all;
  }

  /** An app used these items' values: a line in each one's uses, no more often than anybody would read it. */
  async function noteUse(uses: AppRef, itemIds: readonly string[], host: string | null): Promise<void> {
    const app = appItself(uses);
    for (const itemId of new Set(itemIds)) {
      const origin = host && `https://${host}`;
      const isNew = sql`not exists (select 1 from ${vaultUses} u where u.item_id = ${itemId}
        and u.workspace_app_id = ${app.id} and u.origin is not distinct from ${origin}::text
        and u.created_at > now() - ${APP_VAULT_USE_MS} * interval '1 millisecond')`;
      const noted =
        await db.execute(sql`insert into ${vaultUses} (id, org_id, item_id, action, workspace_app_id, origin)
        select ${Bun.randomUUIDv7()}::uuid, ${app.orgId}::uuid, i.id, 'app', ${app.id}::uuid, ${origin}::text
        from ${vaultItems} i where i.id = ${itemId} and i.org_id = ${app.orgId} and ${isNew} returning 1`);
      if (rowsOf(noted).length > 0)
        await db.update(vaultItems).set({ lastUsedAt: new Date() }).where(eq(vaultItems.id, itemId));
    }
  }

  /**
   * What `get` gives the code: a value it may read as it is, and any other as its Stand-in. `person`: whose, where the
   * account is each person's own and nobody is behind the call. `key`: which of a collection.
   */
  async function get(app: AppRef, asking: AccountsAsking, name: string, person?: string, key?: string) {
    if (heldOf(asking, name))
      return { fields: {}, revision: (await held.get(app, asking, { account: name, key, person })).revision };
    const account = await usable(app, asking, name, person, key);
    if (account.id) asking.handed.set(account.id, { name, standIns: account.standIns, isOwn: account.own !== null });
    const plain = account.values.filter(({ kind }) => kind !== "hidden");
    await noteUse(
      app,
      plain.flatMap(({ itemId }) => itemId ?? []),
      null,
    );
    const fields: Record<string, unknown> = Object.fromEntries(
      account.values.map(({ field, kind, value, standIn }) => [field, kind === "hidden" ? standIn : value]),
    );
    // What is public of it. Its key stays here, for `sign` and for a connection to the account's hosts.
    for (const { field, kept } of account.certificates)
      fields[field] = { certificate: kept.certificate, chain: kept.chain };
    return { fields, revision: account.revision };
  }

  /**
   * What an account's certificate signs for the code, with the account as it is by now. `certificate`: the one the code
   * got, for a signature of another beside it would be nobody's.
   */
  async function signs(
    app: AppRef,
    asking: AccountsAsking,
    {
      account: name,
      key,
      field,
      person,
      scheme,
      certificate: got,
    }: { account: string; key?: string; field: string; person?: string; scheme: string; certificate: string },
    bytes: Uint8Array,
  ): Promise<Uint8Array> {
    const rule = { limit: APP_SIGNATURES_A_MINUTE, windowMs: 60_000 };
    const { allowed, resetAt } = await rateLimiter.consume(`workspace-app-sign:${appItself(app).id}`, rule);
    if (!allowed) throw refusal("rate_limited", { retryable: true, seconds: retryInSeconds(resetAt) });
    const account = await usable(app, asking, name, person, key);
    const certificate = account.certificates.find((one) => one.field === field);
    if (certificate?.kept.certificate !== got) throw refusal("not_bound", { what: `${name}.${field}` });
    return signWith(certificate.kept, scheme, bytes);
  }

  /**
   * A field's value for the platform to type into a page (ADR 0411 §8), which its code never gets, with the hosts whose
   * pages it may be typed on: those the Version declares, a person approved and, of one's own account, its person agreed to.
   * `person`: whose own account it is; none where the workspace shares it. `key`: which of a collection.
   */
  async function toType(
    app: AppRef,
    asking: AccountsAsking,
    { account: name, field, person, key }: { account: string; field: string; person?: string; key?: string },
  ): Promise<{ value: string; hosts: string[]; itemId?: string } | "no_such_field"> {
    const kind = asking.accounts[name]?.fields[field]?.field;
    if (kind !== "secret" && kind !== "plain") return "no_such_field";
    const account = await usable(app, asking, name, person, key);
    const held = account.values.find((one) => one.field === field);
    if (!held) throw refusal("needs_reconnect", { what: name, reason: "fields" });
    return { value: held.value, hosts: await hostsFor(app, asking, account), itemId: held.itemId };
  }

  /** Where the credential of an account that is open may go now, as the Version declares it. */
  async function hostsFor(app: AppRef, asking: AccountsAsking, { name, own }: OpenAccount): Promise<string[]> {
    const reach = approvedOf(await approvedAccounts(db, appItself(app).id), { account: name, own: own !== null });
    return (asking.accounts[name]?.hosts ?? []).filter(
      (host) => agreesTo(reach?.hosts ?? [], host) && (own === null || agreesTo(own.agreed, host)),
    );
  }

  /**
   * An account's certificate for a browser to show (ADR 0411 §9), which its code never gets, with the hosts it may be shown
   * to: the ones of `toType`. The one its connections show, where it has several.
   */
  async function toShow(
    app: AppRef,
    asking: AccountsAsking,
    { account: name, person, key }: { account: string; person?: string; key?: string },
  ): Promise<{ id: string; kept: KeptCertificate; hosts: string[] }> {
    const account = await usable(app, asking, name, person, key);
    const [certificate] = account.certificates;
    if (!certificate || account.id === null) throw refusal("needs_reconnect", { what: name, reason: "fields" });
    const hosts = await hostsFor(app, asking, account);
    return { id: account.id, kept: certificate.kept, hosts };
  }

  /** The account, or the refusal its state is. `key`: which of a collection. */
  async function usable(
    app: AppRef,
    asking: AccountsAsking,
    name: string,
    person?: string,
    key?: string,
  ): Promise<OpenAccount> {
    const declared = Object.hasOwn(asking.accounts, name) ? asking.accounts[name] : undefined;
    if (!declared) throw refusal("not_bound", { what: name });
    requireKey(declared, key);
    const who = isOwn(declared) && asking.trying?.account !== name ? whoseOwn(asking.caller, person) : null;
    if (who) asking.people.add(who);
    const approved = await approvedAccounts(db, appItself(app).id);
    const opened = await open(app, asking, approved, [name], { of: { keys: key === undefined ? [] : [key] } });
    const account = isTried(asking, name, key)
      ? opened.find(({ id }) => id === null)
      : opened.find((one) => one.id !== null && one.key === (key ?? "") && (one.own?.person ?? null) === who);
    if (!account) throw isOwn(declared) ? refusal("not_lent", notLent(name)) : refusal("not_bound", { what: name });
    if (account.broken) throw refusal("needs_reconnect", { what: name, reason: account.broken });
    return account;
  }

  /** The app's code says its account is dead. `revision`: the one it was using, so that a later one stays as it is. */
  async function needsReconnect(
    app: AppRef,
    asking: AccountsAsking,
    {
      account: name,
      reason,
      revision,
      person,
      key,
    }: { account: string; reason: string; revision?: string | null; person?: string; key?: string },
  ): Promise<void> {
    const declared = Object.hasOwn(asking.accounts, name) ? asking.accounts[name] : undefined;
    if (!declared || asking.trying?.account === name) return;
    const say = async (row: { id: string; revision: string }) => {
      const { text } = await cleaner(app, asking);
      const said = text(reason).trim().slice(0, APP_ACCOUNT_SAID_CHARS);
      await db.transaction((tx) => breakAccount(tx, app, row, "app", said || null));
    };
    const who = isOwn(declared) ? whoseOwn(asking.caller, person) : null;
    if (isOwn(declared) && !who) return;
    if (isHeld(declared)) {
      const its = await held.rowOf(app, asking, { account: name, key, person });
      if (its && !its.broken && (!revision || revision === its.revision)) await say(its);
      return;
    }
    requireKey(declared, key);
    // The app's own, which people connected: what a Version that isn't live says of it changes nothing for the live one.
    if (app.test) return;
    const its = { ...asking, people: new Set(who ? [who] : []), handed: new Map() };
    const [row] = await db
      .select({ id: workspaceAppAccounts.id, revision: workspaceAppAccounts.revision })
      .from(workspaceAppAccounts)
      .where(
        and(
          eq(workspaceAppAccounts.appId, app.id),
          usableBy(its, [name], false, { keys: key === undefined ? [] : [key] }),
        ),
      );
    if (row && (!revision || revision === row.revision)) await say(row);
  }

  /** What takes an app's secrets, and whatever else looks like one, out of a text its code wrote. */
  async function cleaner(app: AppRef, asking: AccountsAsking) {
    const names = Object.keys(asking.accounts);
    if (names.length > 0) {
      const approved = await approvedAccounts(db, appItself(app).id);
      await open(app, asking, approved, names);
      // The code may have read a value of anybody's, or of any of a collection, in another call, and say it in this one:
      // only the ones it reads.
      const read = names.filter((name) => {
        const one = asking.accounts[name] as DeclaredAccount;
        const reach = approvedOf(approved, { account: name, own: isOwn(one) });
        return (
          (isOwn(one) || one.many) &&
          Object.entries(one.fields).some(([field, of]) => heldAs(of, field, reach) === "secret")
        );
      });
      if (read.length > 0) await open(app, asking, approved, read, { known: true });
    }
    const masked = maskedOf([...asking.given.values()], "•••");
    return { text: (text: string) => redactCredentials(maskText(text, masked)) };
  }

  /** Words of the app's code that the server is to keep or show, cleaned. Undefined: they can't be, so they are left out. */
  const said = (app: AppRef, asking: AccountsAsking, words: string): Promise<string | undefined> =>
    cleaner(app, asking).then(
      ({ text }) => text(words),
      () => undefined,
    );

  /** An answer with its log cleaned, and the error of one that failed (ADR 0408 §3). What can't be cleaned is left out. */
  async function clean(app: AppRef, asking: AccountsAsking, answer: AppAnswer): Promise<AppAnswer> {
    const { what, appCode, message, ...error } = answer.ok ? ({} as Partial<AppFailure>) : answer.error;
    const words = Object.entries({ what, appCode, message }).filter((one): one is [string, string] => !!one[1]);
    if (answer.logs.length === 0 && words.length === 0) return answer;
    const text = await cleaner(app, asking).then(
      ({ text }) => text,
      () => null,
    );
    const logs = text ? answer.logs.map((line): AppLogLine => ({ ...line, text: text(line.text) })) : [];
    if (answer.ok) return { ...answer, logs };
    const { code, retryable } = answer.error;
    const own = text ? Object.fromEntries(words.map(([field, said]) => [field, text(said)])) : {};
    return { ...answer, logs, error: { ...error, code, retryable, ...own } };
  }

  const { connected, list, remove } = held;
  return {
    open,
    get,
    toType,
    toShow,
    signs,
    needsReconnect,
    connected,
    list,
    remove,
    clean,
    said,
    noteUse,
    renew,
    settled,
  };
}
export type AppAccounts = ReturnType<typeof createAppAccounts>;
