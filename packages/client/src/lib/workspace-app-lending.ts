/**
 * What a person lends a Workspace app of their own (ADR 0408 §7, ADR 0409 §7, §8), the same on the web and the phone:
 * their hand on the card before its page, the strip over it, what their settings say each app holds, and what one read in
 * their name. Lent are accounts of theirs, and what they can see of the workspace: another kind of thing gets its rows
 * here, in the card and in `holdsLine`.
 */
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import {
  useAnswerAppLending,
  useHoldAppAccount,
  useLendAppAccount,
  useLendAppView,
  useWorkspaceAppsLent,
  useWorkspaceAppView,
} from "../api/lending";
import { useWorkspaceApps } from "../api/queries";
import type {
  WorkspaceAppAccount,
  WorkspaceAppLending,
  WorkspaceAppLent,
  WorkspaceAppPage,
  WorkspaceAppView,
  WorkspaceAppViewRead,
  WorkspaceAppViewReadKind,
} from "../api/types";
import { useWorkspaceAppAccounts } from "../api/workspace-app-accounts";
import { errorText } from "./errors";
import { formatInt, formatShortDate, joinNames, joinSentences, relativeTime, wasAt } from "./format";
import { accountHosts, accountIs, accountWhy, fieldLabel } from "./workspace-app-accounts";
import { fieldsSaid } from "./workspace-app-reach";
import { appsNamed } from "./workspace-apps";

/** An account each person connects for themselves, as its own person reads it. */
export type OwnAccount = WorkspaceAppAccount & { own: NonNullable<WorkspaceAppAccount["own"]> };
export const isOwnAccount = (account: WorkspaceAppAccount): account is OwnAccount => Boolean(account.own);
/** The ones the app may ask of the person now: approved, and its live Version uses them. */
export const askedOwn = (accounts: readonly WorkspaceAppAccount[] | undefined): OwnAccount[] =>
  (accounts ?? []).filter(isOwnAccount).filter(({ approved, used }) => approved && used);

/**
 * Whether the app has all it asks of this one: connected, and agreed to at every address it goes to. Of one the app holds
 * itself, that it may: signing in is asked by its own page.
 */
const isWhole = ({ state, why, own }: OwnAccount) =>
  (state === "connected" || why === "unpaired") && own.newHosts.length === 0;

/** What an app asks of the person's own: accounts of theirs, and what they can see of the workspace. */
export interface Asked {
  accounts: OwnAccount[];
  /** Null: it doesn't ask for that. */
  view: WorkspaceAppView | null;
}
export const asksNothing = ({ accounts, view }: Asked) => accounts.length === 0 && !view;

/** What a person can see, where a question is about one thing alone and an account goes by its name: no account has this one. */
export const THE_VIEW = "@view";
/** What a refused read of it says it wanted, which a page hands back as it asks to have the question opened. */
const VIEW_PARTS = ["channels", "files", "wiki", "tasks", "workspace"];

function onlyOf(asked: Asked, only: string): Asked {
  const accounts = asked.accounts.filter(({ account }) => account === only);
  // An account may have the name of such a part: it is meant while there is something to ask of it.
  const isView = only === THE_VIEW || (VIEW_PARTS.includes(only) && accounts.every(isWhole));
  return isView ? { accounts: [], view: asked.view } : { accounts, view: null };
}

/** What the app asks of the person now. `only`: of one thing, by an account's name or `THE_VIEW`. */
export function useLendingAsked(orgId: string, app: string, only?: string) {
  const accounts = useWorkspaceAppAccounts(orgId, app);
  const view = useWorkspaceAppView(orgId, app);
  const all: Asked | undefined = accounts.data &&
    view.data && { accounts: askedOwn(accounts.data), view: view.data.label === null ? null : view.data };
  return {
    asked: all && only !== undefined ? onlyOf(all, only) : all,
    error: accounts.error ?? view.error,
    refetch: () => {
      void accounts.refetch();
      void view.refetch();
    },
  };
}

/* The card, and the same over the page from its strip. */

/** One thing on the card. */
export interface LendRow {
  /** The account's name in the app, or `THE_VIEW`. */
  id: string;
  title: string;
  /** What the person has to know of it before they allow it, the choice's own line last. */
  lines: string[];
  /** Something is asked of it, and it can be left out: it has a box. */
  boxed: boolean;
  on: boolean;
  /** The level chosen, or the one it has: also when they are away. */
  away: boolean;
  /** Of what they can see, whether what was there before is read too. Null: there is no such choice. */
  history: boolean | null;
}

/** An account by its name, and whether it is lent also when they are away. */
export interface Lent {
  account: string;
  away: boolean;
}

function viewLines(t: TFunction, { label }: WorkspaceAppView, away: boolean): string[] {
  return [
    ...(label === null ? [] : [t("workspaceApps.reads.for", { label: fieldsSaid(t, [label]) })]),
    t("workspaceApps.lending.view.line"),
    t("workspaceApps.reach.privateLine"),
    t(`workspaceApps.lending.${away ? "awayLine" : "inUseLine"}`),
  ];
}

function lendLines(t: TFunction, account: OwnAccount, away: boolean): string[] {
  const { form, own } = account;
  const read = (form?.fields ?? []).filter(({ readable }) => readable).map(fieldLabel);
  const why = accountWhy(t, account);
  const level = t(`workspaceApps.lending.${away ? "awayLine" : "inUseLine"}`);
  if (account.held) return [...(why ? [why] : []), accountHosts(t, account), t("workspaceApps.accounts.onPage"), level];
  return [
    ...(why ? [why] : []),
    read.length > 0
      ? t("workspaceApps.lending.ownReads", { fields: fieldsSaid(t, read) })
      : t("workspaceApps.lending.own"),
    accountHosts(t, account),
    ...(account.state === "connected" && own.newHosts.length > 0
      ? [t("workspaceApps.lending.newHost", { hosts: joinNames(own.newHosts, t) })]
      : []),
    level,
  ];
}

/**
 * A person's hand on what an app asks of theirs. Everything starts ticked, at the level it has or "While I use it", and
 * what they can see "From now on". `allow` lends the ticked ones: what they can see and an account connected already at once, and each of the others through its own dialog, `connecting`,
 * one after another. It answers what there is to connect, for the phone, whose dialogs are screens: they take that list
 * along, and the hand is told `left`. `onDone` once nothing ticked is left to connect, or on `notNow`. One the app holds
 * itself has no dialog: `onDone` gets the page of the app where the person signs in.
 */
export function useLendingHand(
  t: TFunction,
  orgId: string,
  app: { id: string },
  { accounts, view }: Asked,
  onDone: (at?: string | null) => void,
) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [levels, setLevels] = useState<Readonly<Record<string, boolean>>>({});
  const [far, setFar] = useState<boolean | null>(null);
  const [queue, setQueue] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const lend = useLendAppAccount(orgId, app.id);
  const hold = useHoldAppAccount(orgId, app.id);
  const lendView = useLendAppView(orgId, app.id);
  const answer = useAnswerAppLending(orgId, app.id);
  /** Where the ones just let are signed in to, once the dialogs of the others are through. */
  const [signsAt, setSignsAt] = useState<string | null>(null);
  // One thing alone is answered by the buttons.
  const boxes = accounts.length + (view ? 1 : 0) > 1;
  const standing = (id: string, whole: boolean) => {
    const boxed = boxes && !whole;
    return { id, boxed, on: !boxed || !off.has(id) };
  };
  const its = accounts.map((account) => {
    const { account: name, own } = account;
    const away = levels[name] ?? own.away;
    const row: LendRow = {
      ...standing(name, isWhole(account)),
      title: name,
      lines: lendLines(t, account, away),
      away,
      history: null,
    };
    return { account, row };
  });
  const viewRow = ((): LendRow | null => {
    if (!view) return null;
    const away = levels[THE_VIEW] ?? view.lent?.away ?? false;
    return {
      ...standing(THE_VIEW, view.lent !== null),
      title: t("workspaceApps.lending.view.name"),
      lines: viewLines(t, view, away),
      away,
      history: far ?? view.lent?.history ?? false,
    };
  })();
  /** What pressing "Allow" would change. */
  const asked = its.filter(({ account, row }) => row.on && (!isWhole(account) || row.away !== account.own.away));
  const lends =
    viewRow?.on && (viewRow.away !== view?.lent?.away || viewRow.history !== view.lent.history)
      ? { away: viewRow.away, history: viewRow.history ?? false }
      : null;
  const toConnect = asked.filter(({ account }) => account.state !== "connected" && !account.held);
  const unlent = its.filter(({ account }) => account.state === "not_connected");
  /** What they said no to: a no is an answer, and the card asks for it no more. One left on its way asks again. */
  const answered = (saidNo: (row: LendRow) => boolean) => {
    const names = unlent.filter(({ row }) => saidNo(row)).map(({ row }) => row.id);
    const isView = viewRow !== null && !view?.lent && saidNo(viewRow);
    if (names.length > 0 || isView) answer.mutate({ accounts: names, view: isView });
  };
  const [first] = queue;
  const next = first === undefined ? undefined : its.find(({ row }) => row.id === first);
  const lentAs = ({ row }: { row: LendRow }): Lent => ({ account: row.id, away: row.away });
  return {
    rows: [...(viewRow ? [viewRow] : []), ...its.map(({ row }) => row)],
    count: asked.length + (lends ? 1 : 0),
    /** The app has all it asks for. */
    settled: accounts.every(isWhole) && (!view || view.lent !== null),
    busy: lend.isPending || hold.isPending || lendView.isPending,
    failed,
    tick: (id: string, on: boolean) => {
      const now = new Set(off);
      if (on) now.delete(id);
      else now.add(id);
      setOff(now);
    },
    choose: (id: string, away: boolean) => setLevels((now) => ({ ...now, [id]: away })),
    /** Whether what was there before is read too. */
    readHistory: setFar,
    allow: async (): Promise<Lent[]> => {
      setFailed(null);
      const at = asked.find(({ account }) => account.held && account.state !== "connected")?.account.held?.at ?? null;
      setSignsAt(at);
      try {
        if (lends) await lendView.mutateAsync(lends);
        for (const {
          account: { account, state, hosts, held, form },
          row: { away },
        } of asked) {
          if (form?.over && (held || state === "connected"))
            await lend.mutateAsync({ account, over: form.over, away, hosts });
          else if (held) await hold.mutateAsync({ account, away, hosts });
        }
      } catch (error) {
        setFailed(errorText(t, error));
        return [];
      }
      answered(({ on }) => !on);
      if (toConnect.length === 0) onDone(at);
      else setQueue(toConnect.map(({ row }) => row.id));
      return toConnect.map(lentAs);
    },
    notNow: () => {
      answered(() => true);
      onDone();
    },
    /** The app's page where they sign in to what they let it hold, once the rest is connected. Null: there is none. */
    signsAt,
    /** The account whose dialog is open now, and the level it is lent at. */
    connecting: next ? lentAs(next) : null,
    connected: () => {
      const rest = queue.slice(1);
      setQueue(rest);
      if (rest.length === 0) onDone(signsAt);
    },
    /** They closed its dialog: the card stands, with what they had chosen. */
    left: () => setQueue([]),
  };
}
export type LendingHand = ReturnType<typeof useLendingHand>;

/** Runs the latest `then` once `when` comes to hold: the person was asked, and there is nothing left to ask. */
export function useOnceSo(when: boolean, then: () => void) {
  const latest = useRef(then);
  latest.current = then;
  useEffect(() => {
    if (when) latest.current();
  }, [when]);
}

export function lendingTitle(t: TFunction, app: string, { accounts, view }: Asked) {
  if (!view) return t("workspaceApps.lending.title", { app, count: accounts.length });
  return t(`workspaceApps.lending.view.${accounts.length === 0 ? "title" : "both"}`, { app });
}

/**
 * Whether an app's card stands before its page: only as the person opens it, for something that comes up while the page
 * is open is a strip. `settle` is once they answered.
 */
export function useLendingCard(opened: Pick<WorkspaceAppPage, "app" | "page" | "lending"> | undefined) {
  const [past, setPast] = useState<string | null>(null);
  const id = opened?.app.id;
  const asks = opened?.page && opened.lending?.shows === "card";
  if (opened && id !== undefined && !asks && past !== id) setPast(id);
  return { shows: Boolean(asks) && past !== id, settle: () => setPast(id ?? null) };
}

const STRIPS = { not_lent: "notLent", needs_reconnect: "needsReconnect", new_host: "newHost" } as const;
/** What the strip over the page says. Null: nothing is asked. */
export function lendingStrip(t: TFunction, app: string, lending: WorkspaceAppLending | null | undefined) {
  if (!lending) return null;
  const { why, account } = lending;
  return account === null
    ? t("workspaceApps.lending.view.strip", { app })
    : t(`workspaceApps.lending.strip.${STRIPS[why]}`, { app, account });
}

/* What each app holds of mine, in my own settings. */

/** My own list of apps and what each holds. Whether one is muted is as the sidebar has it, which changes at once. */
export function useLentApps(orgId: string) {
  const query = useWorkspaceAppsLent(orgId);
  const mine = useWorkspaceApps(orgId).data?.apps;
  return {
    ...query,
    data: query.data?.map((one) => ({
      ...one,
      muted: mine?.find(({ id }) => id === one.app.id)?.muted ?? one.muted,
    })),
  };
}

export const LENT_FILTERS = ["holds", "muted"] as const;
export type LentFilter = (typeof LENT_FILTERS)[number];
/** The apps a search and the filters that are on leave, those that need the person first. */
export function lentList(
  apps: readonly WorkspaceAppLent[],
  { query, filters }: { query: string; filters: readonly LentFilter[] },
): WorkspaceAppLent[] {
  const named = apps.map((one) => ({ ...one, name: one.app.name }));
  const found = query.trim() ? appsNamed(named, query) : named;
  return found
    .filter((one) => !filters.includes("holds") || holdsAny(one))
    .filter(({ muted }) => !filters.includes("muted") || muted)
    .toSorted((a, b) => Number(needsMe(b)) - Number(needsMe(a)));
}
const holdsAny = ({ accounts, view }: Pick<WorkspaceAppLent, "accounts" | "view">) =>
  accounts.length > 0 || Boolean(view);
export const needsMe = ({ accounts }: WorkspaceAppLent) => accounts.some(({ needsReconnect }) => needsReconnect);

/** What an app holds of mine, in one line. */
export function holdsLine(t: TFunction, one: Pick<WorkspaceAppLent, "accounts" | "view">) {
  const { accounts, view } = one;
  if (!holdsAny(one)) return t("workspaceApps.lending.holdsNothing");
  const names = accounts.map(({ account }) => account);
  return [
    ...(view ? [t("workspaceApps.lending.view.holds")] : []),
    ...(names.length > 0
      ? [t("workspaceApps.lending.holds", { count: names.length, accounts: joinNames(names, t) })]
      : []),
  ].join(" · ");
}

/** An account of mine as a row of its app's page in my settings. */
export interface OwnAccountRow {
  account: OwnAccount;
  lines: string[];
  /** The app holds it: it can be taken back. */
  held: boolean;
  /**
   * What its button opens: the level or a new address on the card, or its own dialog, which for one the app holds itself
   * leads to the app's page. Null: neither, for now.
   */
  act: "change" | "connect" | "reconnect" | null;
}
export function ownAccountRows(
  t: TFunction,
  locale: string,
  accounts: readonly WorkspaceAppAccount[],
  now?: Date,
): OwnAccountRow[] {
  const ORDER = { needs_reconnect: 0, connected: 1, not_connected: 2 };
  return accounts
    .filter(isOwnAccount)
    .toSorted((a, b) => ORDER[a.state] - ORDER[b.state])
    .map((account) => {
      const { state, own, form, approved, used } = account;
      if (state === "not_connected")
        return {
          account,
          lines: [unlentLine(t, locale, own.takenBackAt, now)],
          held: false,
          act: null,
        };
      const why = accountWhy(t, account);
      const unpaired = account.why === "unpaired";
      return {
        account,
        lines: [
          accountIs(t, { ...account, connectedBy: null }),
          ...(why ? [why] : []),
          t(`workspaceApps.lending.${own.away ? "away" : "inUse"}`),
          accountHosts(t, account),
          ...(own.newHosts.length > 0
            ? [t("workspaceApps.lending.newHost", { hosts: joinNames(own.newHosts, t) })]
            : []),
          ...(used ? [] : [t("workspaceApps.accounts.unused")]),
        ],
        held: true,
        act: !form || !approved || !used ? null : state === "connected" ? "change" : unpaired ? "connect" : "reconnect",
      };
    });
}

/** What a person's own reads as, on its app's page in their settings, while it isn't lent. */
const unlentLine = (t: TFunction, locale: string, takenBackAt: string | null, now?: Date) =>
  takenBackAt
    ? t("workspaceApps.lending.takenBack", { when: relativeTime(t, locale, takenBackAt, now) })
    : t("workspaceApps.lending.notLent");

/** What the app may read in my name, as a row of its page in my settings. Null: it never asked, or no more. */
export function ownViewRow(t: TFunction, locale: string, view: WorkspaceAppView, now?: Date) {
  const { label, lent, takenBackAt } = view;
  if (!lent)
    return label === null && !takenBackAt
      ? null
      : { lines: [unlentLine(t, locale, takenBackAt, now)], held: false, changes: false };
  return {
    lines: [
      t("workspaceApps.lending.view.holds"),
      t(`workspaceApps.lending.${lent.away ? "away" : "inUse"}`),
      lent.history
        ? t("workspaceApps.reach.history")
        : `${t("workspaceApps.reach.fromNow")} (${formatShortDate(locale, lent.readsFrom, true)})`,
      ...(label === null ? [t("workspaceApps.reads.unused")] : []),
    ],
    /** It can be taken back. */
    held: true,
    /** How it is lent can be changed: the app asks for it still. */
    changes: label !== null,
  };
}

/** Before one is taken back: what stops now, what may remain, and what the service itself keeps. */
export function takingLine(
  t: TFunction,
  app: string,
  { signIn, held, hosts }: Pick<OwnAccount, "signIn" | "held" | "hosts">,
) {
  if (held) return t("workspaceApps.accounts.disconnectingHeld", { app, hosts: joinNames(hosts, t) });
  const line = t("workspaceApps.lending.takingLine", { app });
  return signIn ? joinSentences(t, line, t("workspaceApps.accounts.disconnectingSignIn", { host: signIn.host })) : line;
}

/* What it read in my name, which nobody else is shown (ADR 0409 §7). */

/** The kinds that list is narrowed to, each with its words. */
export const VIEW_READ_KINDS = {
  channel: "shell.channels",
  files: "drive.files",
  wiki: "wiki.title",
  tasks: "issues.title",
} as const satisfies Record<WorkspaceAppViewReadKind, string>;

/** Where it read: a channel by its name, or which part of the workspace. */
function readPlace(t: TFunction, { kind, channel }: WorkspaceAppViewRead) {
  if (kind !== "channel") return t(VIEW_READ_KINDS[kind]);
  if (!channel) return t("workspaceApps.lending.view.channels");
  return channel.name === null ? t("workspaceApps.lending.view.left") : `#${channel.name}`;
}

/** What started it, in the app's own word for that. */
function readStarter(t: TFunction, { by, name }: NonNullable<WorkspaceAppViewRead["away"]>) {
  // Of the app's other events its code has a name, and people none.
  if (by === "event") return t(`workspaceApps.${name ? "activity.execution.via.other" : "lending.view.message"}`);
  if (by === "schedule" || by === "webhook") return t(`workspaceApps.activity.execution.via.${by}`, { name }).trim();
  if (by === "agent" || !name) return t(`workspaceApps.activity.execution.via.${by === "agent" ? by : "other"}`);
  const kind = t(`workspaceApps.versions.kind.${by === "listener" ? by : "durable"}`);
  return t("workspaceApps.versions.item", { kind, name });
}

const READ_ENDS = {
  going: "workspaceApps.schedules.ran.state.going",
  done: "workspaceApps.schedules.ran.state.done",
  failed: "workspaceApps.schedules.ran.state.failed",
  halted: "workspaceApps.schedules.ran.state.halted",
  stopped: "agentPage.activity.canceled",
} as const;

/** One line of that list, and the facts of one read while I was away, which it opens. Null: I was using the app. */
export function viewReadRow(t: TFunction, locale: string, read: WorkspaceAppViewRead, now?: Date) {
  const { id, lastAt, reads, items, away } = read;
  const by = away && readStarter(t, away);
  const amount = t("workspaceApps.lending.view.amount", {
    items: formatInt(locale, items),
    reads: formatInt(locale, reads),
  });
  const last = wasAt(t, locale, lastAt, now);
  return {
    id,
    title: readPlace(t, read),
    lines: [by ? t("workspaceApps.lending.view.away", { by }) : t("workspaceApps.lending.view.using"), amount],
    last,
    facts: away && [
      { key: "by", title: t("workspaceApps.activity.execution.startedBy"), value: by ?? "" },
      { key: "last", title: t("workspaceApps.lending.view.last"), value: last },
      ...(away.ended
        ? [{ key: "ended", title: t("workspaceApps.lending.view.ended"), value: t(READ_ENDS[away.ended]) }]
        : []),
      { key: "amount", title: t("workspaceApps.lending.view.amounts"), value: amount },
    ],
  };
}
export type ViewReadRow = ReturnType<typeof viewReadRow>;
