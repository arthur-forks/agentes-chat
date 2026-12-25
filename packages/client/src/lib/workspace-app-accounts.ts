/**
 * The accounts of outside services a Workspace app uses, as a person reads and connects one (ADR 0408 §7), the same on
 * the web and the phone: its words, and a hand on the one dialog it is filled in with. What a person types stays in that
 * dialog and goes to the server alone: not to a page of the app's, nor into any cache.
 */
import { APP_CERTIFICATE_BYTES } from "@agenteschat/adapters/app-guards";
import type { TFunction } from "i18next";
import { useState } from "react";
import { ApiError } from "../api/http";
import type {
  WorkspaceAppAccess,
  WorkspaceAppAccount,
  WorkspaceAppAccountConnected,
  WorkspaceAppAccountField,
  WorkspaceAppAccountItem,
  WorkspaceAppAccountOfKey,
  WorkspaceAppAccountOfKeyForm,
  WorkspaceAppCertificate,
} from "../api/types";
import {
  useAppAccountKey,
  useConnectAppAccount,
  useReadAppAccountKey,
  useWorkspaceAppAccountItems,
  useWorkspaceAppAccounts,
} from "../api/workspace-app-accounts";
import type { VaultItemApp } from "../vault/types";
import { errorText } from "./errors";
import { formatShortDate, joinNames, joinSentences, relativeTime } from "./format";
import { accountHeld, signInClientLine } from "./workspace-app-reach";

/* Its words. */

const WHY = {
  vault_gone: "vaultGone",
  vault_unshared: "vaultUnshared",
  vault_removed: "vaultRemoved",
  vault_empty: "vaultEmpty",
  unreadable: "unreadable",
  fields: "fields",
  sign_in: "signIn",
  refused: "refused",
  ended: "ended",
  expired: "expired",
  client_refused: "clientRefused",
  client_gone: "clientGone",
  unpaired: "unpaired",
} as const;

/** Why it needs reconnecting. Null: it doesn't, or it is many of a kind, whose list says it of each. */
export function accountWhy(
  t: TFunction,
  { state, why, said, many }: Pick<WorkspaceAppAccount, "state" | "why" | "said" | "many">,
) {
  if (state !== "needs_reconnect" || many) return null;
  if (why === "refused" && said) return t("workspaceApps.accounts.why.refusedSaid", { said });
  if (why !== null && Object.hasOwn(WHY, why)) return t(`workspaceApps.accounts.why.${WHY[why as keyof typeof WHY]}`);
  return said ? t("workspaceApps.accounts.why.said", { said }) : t("workspaceApps.accounts.why.app");
}

/** Where its secret goes, or that the app's own code signs in there and keeps the sign-in (ADR 0408 §8). */
export const accountHosts = (t: TFunction, { hosts, held }: { hosts: readonly string[]; held?: unknown }) =>
  held ? accountHeld(t, hosts) : t("workspaceApps.accounts.goesTo", { hosts: joinNames([...hosts], t) });

/** Under a dialog's title: what the account is for, and what the app's code knows of it. */
export const accountLine = (t: TFunction, app: string, account: Pick<WorkspaceAppAccount, "hosts" | "held">) =>
  account.held
    ? accountHosts(t, account)
    : t("workspaceApps.accounts.line", { app, hosts: joinNames(account.hosts, t) });

/** What it is connected as, or by whom where its app doesn't say. */
export function accountIs(
  t: TFunction,
  account: Pick<WorkspaceAppAccount, "state" | "connectedAs" | "connectedBy" | "many"> & { why?: string | null },
) {
  const { state, connectedAs, connectedBy, many, why } = account;
  if (many && many.total > 0) return manyAre(t, many);
  // Nobody signed in yet, so there is nothing to connect again.
  if (why === "unpaired") return t("workspaceApps.accounts.not");
  if (state !== "connected") return t(`workspaceApps.accounts.${state === "not_connected" ? "not" : "needs"}`);
  if (connectedAs) return t("workspaceApps.accounts.as", { name: connectedAs });
  return connectedBy
    ? t("workspaceApps.accounts.by", { name: connectedBy.name })
    : t("workspaceApps.accounts.connected");
}

/** "12 connected · 2 need reconnecting". */
const manyAre = (t: TFunction, { total, broken }: NonNullable<WorkspaceAppAccount["many"]>) =>
  [
    ...(total > broken ? [t("workspaceApps.accounts.many", { count: total - broken })] : []),
    ...(broken > 0 ? [t("workspaceApps.accounts.manyBroken", { count: broken })] : []),
  ].join(" · ");

/** What an account waits on that connecting it won't settle: a Sign-in client only whoever manages apps can add (ADR 0412 §6). */
export const accountWaits = (t: TFunction, { state, signIn }: Pick<WorkspaceAppAccount, "state" | "signIn">) =>
  state !== "connected" && signIn && !signIn.client && !signIn.registers ? signInClientLine(t, signIn) : null;

/** Many of a kind that people fill in: the app's own code fills the others (ADR 0408 §7, §8). */
export const isFilledMany = ({ many, held }: Pick<WorkspaceAppAccount, "many" | "held">) => !!many && !held;

/** The button that opens the dialog, by what it does there. Of many that people fill in, it adds one. */
export const accountAct = (
  account: Pick<WorkspaceAppAccount, "state" | "many" | "held"> & { why?: string | null },
): "connect" | "reconnect" | "replace" => {
  const { state, why } = account;
  if (isFilledMany(account)) return "connect";
  return state === "connected"
    ? "replace"
    : state === "needs_reconnect" && why !== "unpaired"
      ? "reconnect"
      : "connect";
};

/** An account in its dialog. `key`: the app's own name for it, of one of many of a kind. */
export type AccountInHand = WorkspaceAppAccount & { key?: string };

/** The dialog's title. */
export const accountTitle = (t: TFunction, account: AccountInHand, act: ReturnType<typeof accountAct>) =>
  isFilledMany(account)
    ? t("workspaceApps.accounts.title.add", { account: account.account })
    : t(`workspaceApps.accounts.title.${act}`, {
        account: account.key === undefined ? account.account : (account.connectedAs ?? account.key),
      });

export const fieldLabel = ({ label, name }: Pick<WorkspaceAppAccountField, "label" | "name">) => label ?? name;

/** What a field holds already, never the value. */
function keptText(t: TFunction, kept: NonNullable<WorkspaceAppAccountField["kept"]>) {
  if (!kept.vault) return t("workspaceApps.accounts.kept");
  if (kept.item) return t("workspaceApps.accounts.fromVault", { title: kept.item.title });
  return kept.by ? t("workspaceApps.accounts.vaultOf", { name: kept.by.name }) : t("workspaceApps.accounts.vaultSome");
}

const validUntil = (t: TFunction, locale: string, { to }: WorkspaceAppCertificate) =>
  t("workspaceApps.accounts.validUntil", { date: formatShortDate(locale, to, true) });
/** What may be read of a certificate that is kept: whom it names, who issued it and its last day. */
const certificateLines = (t: TFunction, locale: string, one: WorkspaceAppCertificate) => [
  // Many names of Brazil's end with the number already.
  one.taxId && !one.subject.includes(one.taxId) ? `${one.subject} · ${one.taxId}` : one.subject,
  t("workspaceApps.accounts.issuedBy", { name: one.issuer }),
  validUntil(t, locale, one),
];

/** What a field holds, in words, a line each: what the person just gave it, or what it held already. */
export function heldLines(t: TFunction, locale: string, { item, file, isChanged, kept }: AccountFieldInHand): string[] {
  if (item) return [t("workspaceApps.accounts.fromVault", { title: item.title })];
  if (file) return [file];
  if (isChanged) return [t("workspaceApps.accounts.new")];
  if (kept?.certificate) return certificateLines(t, locale, kept.certificate);
  return [kept ? keptText(t, kept) : t("workspaceApps.accounts.empty")];
}

/** What there is to know of a field whose value the app's code gets, and of a certificate what tells it from another. */
export function fieldHint(t: TFunction, field: Pick<WorkspaceAppAccountField, "label" | "name" | "readable" | "kept">) {
  const { readable, kept } = field;
  const text = readable
    ? t("workspaceApps.accounts.readableHint")
    : kept?.certificate && `SHA-256: ${kept.certificate.fingerprint}`;
  return text ? { name: t("common.about", { label: fieldLabel(field) }), text } : undefined;
}

/** What a Vault item says of an app that uses it: each field that takes it with who picked it there, and when it last did. */
export const itemAppLines = (
  t: TFunction,
  locale: string,
  { fields, lastUsedAt }: VaultItemApp,
  person: (id: string) => string,
  now?: Date,
) => [
  ...fields.map(({ account, field, pointedByUserId: by }) =>
    by ? t("vault.apps.fieldBy", { account, field, name: person(by) }) : t("vault.apps.field", { account, field }),
  ),
  ...(lastUsedAt ? [t("vault.row.used", { when: relativeTime(t, locale, lastUsedAt, now) })] : []),
];

/** What the app's own check of it came to, where it isn't connected for that. */
export const checkText = (t: TFunction, { why, said }: NonNullable<WorkspaceAppAccountConnected["check"]>) =>
  why === "failed" && !said ? t("workspaceApps.accounts.check.silent") : t(`workspaceApps.accounts.check.${why}`);

/** The accounts a card in the chat names, as they stand now: one that waits for its approval stands in the request. */
export const cardAccounts = (now: readonly WorkspaceAppAccount[] | undefined, names: readonly string[]) =>
  // One each person connects for themselves is asked for before the app's page.
  (now ?? []).filter(({ account, approved, used, own }) => names.includes(account) && approved && used && !own);

/** Whether a card has something for it. Of many that people fill in, one that stopped is filled in again from their list. */
export const cardConnects = (account: WorkspaceAppAccount) =>
  account.state === "not_connected" || (account.state === "needs_reconnect" && !isFilledMany(account));

/** The last day of its certificate, for whoever may put another in its place. */
const lastDays = (t: TFunction, locale: string, { form }: Pick<WorkspaceAppAccount, "form">) =>
  (form?.fields ?? []).flatMap(({ kept }) => (kept?.certificate ? [validUntil(t, locale, kept.certificate)] : []));

/** An account as a row of the app's manage page: what it says of itself, and what the reader may do. */
export interface AccountRow {
  account: string;
  lines: string[];
  /** Taken back while the live Version still uses it. `waits`: it is asked for again. */
  missing: boolean;
  waits: boolean;
  /** Null: the reader can't connect it, or not now. */
  act: ReturnType<typeof accountAct> | null;
  /** It is many of a kind, which open in a list of their own, with whatever is done to one. */
  lists: boolean;
  /** That list has none in it yet. */
  isEmpty: boolean;
  ask: WorkspaceAppAccount["ask"];
  mayDisconnect: boolean;
}
/** What needs a person comes first: what was taken back, what stopped working, and what nobody connected yet. */
export function accountRows(
  t: TFunction,
  { accounts, accountsMissing }: Pick<WorkspaceAppAccess, "accounts" | "accountsMissing">,
  /** How each stands. Left out: it is being read. */
  now: readonly WorkspaceAppAccount[] | undefined,
  locale: string,
): AccountRow[] {
  const missing = accountsMissing.map(
    ({ account, asked }): AccountRow => ({
      account,
      lines: [t("workspaceApps.accounts.missing")],
      missing: true,
      waits: asked,
      act: null,
      lists: false,
      isEmpty: false,
      ask: null,
      mayDisconnect: false,
    }),
  );
  const ORDER = { needs_reconnect: 0, not_connected: 1, connected: 2 };
  const rest = accounts
    .map((one) => ({ ...one, its: now?.find(({ account }) => account === one.account) }))
    .sort((a, b) => (a.its && b.its ? ORDER[a.its.state] - ORDER[b.its.state] : 0))
    .map(({ account, hosts, used, its }): AccountRow => {
      // Each person's own is theirs alone to connect and to take back, and whose it is is said to nobody.
      if (its?.own)
        return {
          account,
          lines: [
            t("workspaceApps.reach.accountOwn"),
            accountHosts(t, { hosts, held: its.held }),
            ...(its.signIn ? [signInClientLine(t, its.signIn)] : []),
            ...(used ? [] : [t("workspaceApps.accounts.unused")]),
          ],
          missing: false,
          waits: false,
          act: null,
          lists: false,
          isEmpty: false,
          ask: null,
          mayDisconnect: false,
        };
      const why = its && accountWhy(t, its);
      // One that people fill is added to from its list, also while nothing is in it.
      const lists = !!its && ((its.many?.total ?? 0) > 0 || (isFilledMany(its) && its.mayConnect));
      return {
        account,
        lines: [
          ...(its ? [accountIs(t, its)] : []),
          ...(why ? [why] : []),
          ...(its?.state === "connected" ? lastDays(t, locale, its) : []),
          accountHosts(t, { hosts, held: its?.held }),
          ...(its?.signIn ? [signInClientLine(t, its.signIn)] : []),
          ...(used ? [] : [t("workspaceApps.accounts.unused")]),
        ],
        missing: false,
        waits: false,
        act: its?.mayConnect && !lists ? accountAct(its) : null,
        lists,
        isEmpty: its?.many?.total === 0,
        // One that works is nobody's to ask for.
        ask: its && its.state !== "connected" ? its.ask : null,
        mayDisconnect: its?.mayDisconnect ?? false,
      };
    });
  return [...missing, ...rest];
}

/** One of many of a kind as a row: who it is, by which key of the app's and whom, and why it needs reconnecting. */
export function accountKeyRow(t: TFunction, one: WorkspaceAppAccountOfKey) {
  const state = one.why === null ? ("connected" as const) : ("needs_reconnect" as const);
  const why = accountWhy(t, { ...one, state });
  return {
    title: one.connectedAs ?? one.key,
    lines: [
      ...(why ? [why] : []),
      [
        ...(one.connectedAs !== null && one.connectedAs !== one.key ? [one.key] : []),
        ...(one.connectedBy ? [t("workspaceApps.accounts.by", { name: one.connectedBy.name })] : []),
      ].join(" · "),
    ].filter(Boolean),
    /** It is filled in again, or signed in to again on the app's page. One that works needs nothing. */
    reconnects: one.why !== null && one.mayConnect,
  };
}
/** Under these many a person sees them all, and needs no search. */
export const ACCOUNT_KEYS_SEARCHED_FROM = 10;

/** Before one ends: what stops, and what the service itself keeps, which nothing is called to take back. */
export function accountEnding(
  t: TFunction,
  app: string,
  how: "disconnect" | "takeBack",
  its: Pick<WorkspaceAppAccount, "state" | "signIn" | "held" | "hosts"> | undefined,
) {
  // The app itself signs out, which takes that it may still reach the service.
  if (its?.held && its.state !== "not_connected")
    return t(`workspaceApps.accounts.${how === "disconnect" ? "disconnectingHeld" : "askingHeld"}`, {
      ...{ app, hosts: joinNames(its.hosts, t) },
    });
  const line = t(`workspaceApps.accounts.${how === "disconnect" ? "disconnectingLine" : "askingLine"}`, { app });
  if (!its?.signIn || its.state === "not_connected") return line;
  return joinSentences(t, line, t("workspaceApps.accounts.disconnectingSignIn", { host: its.signIn.host }));
}

/* The dialog. */

/** How a person lends an account of their own as they connect it: to the addresses its dialog names. Nothing of another. */
export const lendsOf = ({ own, hosts }: WorkspaceAppAccount, away = own?.away ?? false) =>
  own ? { lends: { away, hosts } } : {};

/** What a field takes of a Vault item: whether this one has it. */
const holds = (item: WorkspaceAppAccountItem, takes: WorkspaceAppAccountField["takes"]) =>
  takes === "secret" ? item.hasSecret : takes === "username" && !!item.username;

/** What a person gave a field in the dialog. Nothing: what it holds stays, if it holds something. */
type Given =
  | { value: string }
  | { item: WorkspaceAppAccountItem }
  /** A certificate's, in base64, and what opens it. */
  | { file: { name: string; content: string } | null; password: string };
/** A file a person picked, on the web or the phone. */
export interface PickedCertificate {
  name: string;
  size: number;
  base64: () => Promise<string>;
}
export interface AccountFieldInHand extends WorkspaceAppAccountField {
  /** What is in its box: of a certificate, its file's password. */
  value: string;
  /** The name of the certificate's file that was picked. */
  file: string | null;
  /** The Vault item it is to use. */
  item: WorkspaceAppAccountItem | null;
  /** It holds, or was given, something. */
  isSet: boolean;
  isChanged: boolean;
  /** The Vault items that can fill it. */
  items: WorkspaceAppAccountItem[];
}

const fileOf = (given: Given | undefined) => (given && "file" in given ? given.file : null);
const passwordOf = (given: Given | undefined) => (given && "file" in given ? given.password : "");

/** An account the app has, with whatever changes of it while it is on screen. */
export function useAppAccount(orgId: string, app: string, account: string) {
  const { data, ...query } = useWorkspaceAppAccounts(orgId, app);
  return { ...query, account: data?.find((one) => one.account === account) };
}

/** One of many of a kind, as an account by itself. */
const accountOfKey = (many: WorkspaceAppAccount, one: WorkspaceAppAccountOfKeyForm): AccountInHand => ({
  ...many,
  ...one,
  state: one.why === null ? "connected" : "needs_reconnect",
  many: null,
  ask: null,
});

/** What a dialog is opened on: an account, or by its `key` one of many of a kind. */
export function useAccountToFill(orgId: string, app: string, account: string, key?: string) {
  const its = useAppAccount(orgId, app, account);
  const one = useAppAccountKey(orgId, app, account, key);
  if (key === undefined) return its;
  return {
    account: its.account && one.data && accountOfKey(its.account, one.data),
    error: its.error ?? one.error,
    isFetching: its.isFetching || one.isFetching,
    refetch: () => Promise.all([its.refetch(), one.refetch()]),
  };
}

/**
 * A person's hand on an account they connect or fill in anew: each field typed or pointed at a Vault item, how many are
 * set, and the click. It is over the connection it was opened on: someone else's meanwhile is refused, says so, and is what
 * the next click is over. `done` is the account once the click connected it. `away`: of their own account, that they lend
 * it also when they are away; as it is lent now where nobody says. Of many that people fill in, it is one more, and what
 * the app calls it is asked first.
 */
export function useAccountForm(t: TFunction, orgId: string, app: string, account: AccountInHand, away?: boolean) {
  const adds = isFilledMany(account);
  const [named, setNamed] = useState("");
  const key = adds ? named.trim() : account.key;
  const [form, setForm] = useState(account.form);
  const [given, setGiven] = useState<Record<string, Given>>({});
  // One that holds nothing yet waits for the person: it is open from the start.
  const [open, setOpen] = useState(form?.fields.find(({ kept }) => kept === null)?.name ?? null);
  const [done, setDone] = useState<AccountInHand | null>(null);
  const [failed, setFailed] = useState<{
    check: WorkspaceAppAccountConnected["check"];
    error: string | null;
  } | null>(null);
  const connect = useConnectAppAccount(orgId, app, account.account);
  const accounts = useWorkspaceAppAccounts(orgId, app);
  const ofKey = useReadAppAccountKey(orgId, app, account.account);
  const takesItems = form?.fields.some(({ takes }) => takes !== null) ?? false;
  const vault = useWorkspaceAppAccountItems(orgId, takesItems);
  // One's own first, then the team's.
  const items = (vault.data ?? []).toSorted((a, b) => Number(b.personal) - Number(a.personal));
  const fields = (form?.fields ?? []).map((field): AccountFieldInHand => {
    const own = given[field.name];
    const item = own && "item" in own ? own.item : null;
    const file = own && "file" in own ? own.file : null;
    const value = !own || "item" in own ? "" : "file" in own ? own.password : own.value;
    // A file may have no password, and a password without its file is nothing yet.
    const isChanged = item !== null || file !== null || (field.kind !== "certificate" && value.trim() !== "");
    return {
      ...field,
      value,
      item,
      file: file?.name ?? null,
      isChanged,
      isSet: isChanged || field.kept !== null,
      items: items.filter((one) => holds(one, field.takes)),
    };
  });
  const name = (value: string) => {
    setFailed(null);
    setNamed(value);
  };
  const give = (name: string, what: Given | null) => {
    setFailed(null);
    setGiven(({ [name]: _, ...rest }) => (what ? { ...rest, [name]: what } : rest));
  };
  /** What one item fills at once: its username one field, its secret another. A second secret is another's. */
  const fillable = (["username", "secret"] as const).flatMap(
    (part) => fields.find(({ takes }) => takes === part) ?? [],
  );
  const count = fields.filter(({ isSet }) => isSet).length + (adds && key ? 1 : 0);
  const total = fields.length + (adds ? 1 : 0);
  const isChanged = fields.some((field) => field.isChanged) || (adds && key !== "");
  /** As the server has it by now. Undefined: it is gone, or it can't be read. */
  const readAgain = async (list?: WorkspaceAppAccount[]) => {
    if (key === undefined) {
      const now = list ?? (await accounts.refetch()).data;
      return now?.find((one) => one.account === account.account);
    }
    const one = await ofKey(key).catch(() => undefined);
    return one && accountOfKey(account, one);
  };

  /** Whether it is connected by now. */
  const press = async (unchecked: boolean) => {
    if (!form) return false;
    setFailed(null);
    try {
      const answer = await connect.mutateAsync({
        ...(key === undefined ? {} : { key }),
        over: form.over,
        fields: Object.fromEntries(
          fields.map(({ name, item, value, isChanged }) => {
            const own = given[name];
            if (own && "file" in own && own.file) return [name, { file: own.file.content, password: own.password }];
            return [name, item ? { item: item.id } : isChanged ? { value } : { keep: true as const }];
          }),
        ),
        ...lendsOf(account, away),
        ...(unchecked && { unchecked }),
      });
      if (answer.check) {
        setFailed({ check: answer.check, error: null });
        return false;
      }
      setGiven({});
      const now = await readAgain(answer.accounts);
      setDone(now ?? { ...account, state: "connected", many: null, connectedAs: null, connectedBy: null });
      return true;
    } catch (error) {
      // Of several files, which one it is said of.
      const its = fields.filter(({ kind }) => kind === "certificate");
      const of = error instanceof ApiError && its.length > 1 && its.find(({ name }) => name === error.params?.field);
      setFailed({ check: null, error: `${of ? `${fieldLabel(of)}: ` : ""}${errorText(t, error)}` });
      if (error instanceof ApiError && error.code === "workspace_app.account_changed") {
        const now = await readAgain();
        if (now) setForm(now.form);
      }
      return false;
    }
  };

  return {
    /** Null: by now somebody else has it, and it isn't theirs to change. */
    form,
    fields,
    /** A new account shows every field. One filled in before is a row a field, one of them open at a time. */
    asRows: form !== null && form.over !== null,
    open,
    setOpen,
    /** The Vault items for "Fill from a Vault item": none where one could only fill a single field. */
    items: fillable.length > 1 ? items.filter((item) => fillable.some(({ takes }) => holds(item, takes))) : [],
    count,
    total,
    /** What the app is to call it, where it is one more of many. */
    called: adds ? { value: named, set: name } : null,
    /** Something was typed or picked, and isn't kept yet. */
    isChanged,
    /** One that works has nothing to connect until something is changed. */
    ready: count === total && (isChanged || account.state !== "connected"),
    busy: connect.isPending,
    /** The click that is on its way is the one without the check. */
    unchecked: connect.isPending && connect.variables.unchecked === true,
    failed,
    done,
    type: (name: string, value: string) => give(name, value === "" ? null : { value }),
    /** Picks a certificate's file, in place of the one before. Its password stays as it was typed. */
    pickFile: async (name: string, { name: file, size, base64 }: PickedCertificate) => {
      const refuse = (why: "certificateTooLarge" | "certificateUnreadable") =>
        setFailed({ check: null, error: t(`errors.workspaceApps.${why}`) });
      // What is larger is no certificate, and isn't read.
      if (size > APP_CERTIFICATE_BYTES) return refuse("certificateTooLarge");
      const content = await base64().catch(() => null);
      if (!content) return refuse("certificateUnreadable");
      setFailed(null);
      setGiven((now) => ({ ...now, [name]: { file: { name: file, content }, password: passwordOf(now[name]) } }));
    },
    typePassword: (name: string, password: string) => {
      setFailed(null);
      setGiven((now) => ({ ...now, [name]: { file: fileOf(now[name]), password } }));
    },
    use: (name: string, item: WorkspaceAppAccountItem | null) => give(name, item && { item }),
    fill: (item: WorkspaceAppAccountItem) => {
      setFailed(null);
      const its = fillable.flatMap(({ name, takes }) => (holds(item, takes) ? [[name, { item }]] : []));
      setGiven((now) => ({ ...now, ...Object.fromEntries(its) }));
    },
    connect: () => press(false),
    connectUnchecked: () => press(true),
  };
}
export type AccountForm = ReturnType<typeof useAccountForm>;
