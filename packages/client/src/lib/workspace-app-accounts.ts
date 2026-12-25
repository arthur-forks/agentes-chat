/**
 * The accounts of outside services a Workspace app uses, as a person reads and connects one (ADR 0408 §7), the same on
 * the web and the phone: its words, and a hand on the one dialog it is filled in with. What a person types stays in that
 * dialog and goes to the server alone: not to a page of the app's, nor into any cache.
 */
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
} from "../api/types";
import {
  useConnectAppAccount,
  useWorkspaceAppAccountItems,
  useWorkspaceAppAccounts,
} from "../api/workspace-app-accounts";
import type { VaultItemApp } from "../vault/types";
import { errorText } from "./errors";
import { joinNames, joinSentences, relativeTime } from "./format";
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

/** The button that opens the dialog, by what it does there. */
export const accountAct = ({
  state,
  why,
}: Pick<WorkspaceAppAccount, "state"> & { why?: string | null }): "connect" | "reconnect" | "replace" =>
  state === "connected" ? "replace" : state === "needs_reconnect" && why !== "unpaired" ? "reconnect" : "connect";

export const fieldLabel = ({ label, name }: Pick<WorkspaceAppAccountField, "label" | "name">) => label ?? name;

/** What a field holds already, never the value. */
function keptText(t: TFunction, kept: NonNullable<WorkspaceAppAccountField["kept"]>) {
  if (!kept.vault) return t("workspaceApps.accounts.kept");
  if (kept.item) return t("workspaceApps.accounts.fromVault", { title: kept.item.title });
  return kept.by ? t("workspaceApps.accounts.vaultOf", { name: kept.by.name }) : t("workspaceApps.accounts.vaultSome");
}

/** What a field holds, in words: what the person just gave it, or what it held already. */
export const heldText = (t: TFunction, { item, isChanged, kept }: AccountFieldInHand) =>
  item
    ? t("workspaceApps.accounts.fromVault", { title: item.title })
    : isChanged
      ? t("workspaceApps.accounts.new")
      : kept
        ? keptText(t, kept)
        : t("workspaceApps.accounts.empty");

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
  ask: WorkspaceAppAccount["ask"];
  mayDisconnect: boolean;
}
/** What needs a person comes first: what was taken back, what stopped working, and what nobody connected yet. */
export function accountRows(
  t: TFunction,
  { accounts, accountsMissing }: Pick<WorkspaceAppAccess, "accounts" | "accountsMissing">,
  /** How each stands. Left out: it is being read. */
  now: readonly WorkspaceAppAccount[] | undefined,
): AccountRow[] {
  const missing = accountsMissing.map(
    ({ account, asked }): AccountRow => ({
      account,
      lines: [t("workspaceApps.accounts.missing")],
      missing: true,
      waits: asked,
      act: null,
      lists: false,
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
          ask: null,
          mayDisconnect: false,
        };
      const why = its && accountWhy(t, its);
      const lists = (its?.many?.total ?? 0) > 0;
      return {
        account,
        lines: [
          ...(its ? [accountIs(t, its)] : []),
          ...(why ? [why] : []),
          accountHosts(t, { hosts, held: its?.held }),
          ...(its?.signIn ? [signInClientLine(t, its.signIn)] : []),
          ...(used ? [] : [t("workspaceApps.accounts.unused")]),
        ],
        missing: false,
        waits: false,
        act: its?.mayConnect && !lists ? accountAct(its) : null,
        lists,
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
    /** It is signed in to again on the app's page. One that works needs nothing. */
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
type Given = { value: string } | { item: WorkspaceAppAccountItem };
export interface AccountFieldInHand extends WorkspaceAppAccountField {
  /** What is in its box. */
  value: string;
  /** The Vault item it is to use. */
  item: WorkspaceAppAccountItem | null;
  /** It holds, or was given, something. */
  isSet: boolean;
  isChanged: boolean;
  /** The Vault items that can fill it. */
  items: WorkspaceAppAccountItem[];
}

/** An account the app has, with whatever changes of it while it is on screen. */
export function useAppAccount(orgId: string, app: string, account: string) {
  const { data, ...query } = useWorkspaceAppAccounts(orgId, app);
  return { ...query, account: data?.find((one) => one.account === account) };
}

/**
 * A person's hand on an account they connect or fill in anew: each field typed or pointed at a Vault item, how many are
 * set, and the click. It is over the connection it was opened on: someone else's meanwhile is refused, says so, and is what
 * the next click is over. `done` is the account once the click connected it. `away`: of their own account, that they lend
 * it also when they are away; as it is lent now where nobody says.
 */
export function useAccountForm(t: TFunction, orgId: string, app: string, account: WorkspaceAppAccount, away?: boolean) {
  const [form, setForm] = useState(account.form);
  const [given, setGiven] = useState<Record<string, Given>>({});
  // One that holds nothing yet waits for the person: it is open from the start.
  const [open, setOpen] = useState(form?.fields.find(({ kept }) => kept === null)?.name ?? null);
  const [done, setDone] = useState<WorkspaceAppAccount | null>(null);
  const [failed, setFailed] = useState<{
    check: WorkspaceAppAccountConnected["check"];
    error: string | null;
  } | null>(null);
  const connect = useConnectAppAccount(orgId, app, account.account);
  const accounts = useWorkspaceAppAccounts(orgId, app);
  const takesItems = form?.fields.some(({ takes }) => takes !== null) ?? false;
  const vault = useWorkspaceAppAccountItems(orgId, takesItems);
  // One's own first, then the team's.
  const items = (vault.data ?? []).toSorted((a, b) => Number(b.personal) - Number(a.personal));
  const fields = (form?.fields ?? []).map((field): AccountFieldInHand => {
    const own = given[field.name];
    const [value, item] = own === undefined ? ["", null] : "item" in own ? ["", own.item] : [own.value, null];
    const isChanged = item !== null || value.trim() !== "";
    return {
      ...field,
      value,
      item,
      isChanged,
      isSet: isChanged || field.kept !== null,
      items: items.filter((one) => holds(one, field.takes)),
    };
  });
  const give = (name: string, what: Given | null) => {
    setFailed(null);
    setGiven(({ [name]: _, ...rest }) => (what ? { ...rest, [name]: what } : rest));
  };
  /** What one item fills at once: its username one field, its secret another. A second secret is another's. */
  const fillable = (["username", "secret"] as const).flatMap(
    (part) => fields.find(({ takes }) => takes === part) ?? [],
  );
  const count = fields.filter(({ isSet }) => isSet).length;
  const isChanged = fields.some((field) => field.isChanged);

  /** Whether it is connected by now. */
  const press = async (unchecked: boolean) => {
    if (!form) return false;
    setFailed(null);
    try {
      const answer = await connect.mutateAsync({
        over: form.over,
        fields: Object.fromEntries(
          fields.map(({ name, item, value, isChanged }) => [
            name,
            item ? { item: item.id } : isChanged ? { value } : { keep: true as const },
          ]),
        ),
        ...lendsOf(account, away),
        ...(unchecked && { unchecked }),
      });
      if (answer.check) {
        setFailed({ check: answer.check, error: null });
        return false;
      }
      setGiven({});
      setDone(answer.accounts.find((one) => one.account === account.account) ?? account);
      return true;
    } catch (error) {
      setFailed({ check: null, error: errorText(t, error) });
      if (error instanceof ApiError && error.code === "workspace_app.account_changed") {
        const now = (await accounts.refetch()).data?.find((one) => one.account === account.account);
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
    total: fields.length,
    /** Something was typed or picked, and isn't kept yet. */
    isChanged,
    /** One that works has nothing to connect until something is changed. */
    ready: count === fields.length && (isChanged || account.state !== "connected"),
    busy: connect.isPending,
    /** The click that is on its way is the one without the check. */
    unchecked: connect.isPending && connect.variables.unchecked === true,
    failed,
    done,
    type: (name: string, value: string) => give(name, value === "" ? null : { value }),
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
