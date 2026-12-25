/**
 * What a person lends a Workspace app of their own (ADR 0408 §7, ADR 0409 §8), the same on the web and the phone: their
 * hand on the card before its page, the strip over it, and what their settings say each app holds. What is lent is an
 * account of theirs so far: another kind of thing gets its rows here, in the card and in `holdsLine`.
 */
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useAnswerAppLending, useHoldAppAccount, useLendAppAccount, useWorkspaceAppsLent } from "../api/lending";
import { useWorkspaceApps } from "../api/queries";
import type { WorkspaceAppAccount, WorkspaceAppLending, WorkspaceAppLent, WorkspaceAppPage } from "../api/types";
import { errorText } from "./errors";
import { joinNames, joinSentences, relativeTime } from "./format";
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

/* The card, and the same over the page from its strip. */

/** One account on the card. */
export interface LendRow {
  account: OwnAccount;
  /** What the person has to know of it before they allow it, the choice's own line last. */
  lines: string[];
  /** Something is asked of it, and it can be left out: it has a box. */
  boxed: boolean;
  on: boolean;
  /** The level chosen, or the one it has: also when they are away. */
  away: boolean;
}

/** An account by its name, and whether it is lent also when they are away. */
export interface Lent {
  account: string;
  away: boolean;
}
const lentAs = ({ account, away }: LendRow): Lent => ({ account: account.account, away });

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
 * A person's hand on what an app asks of theirs. Everything starts ticked, at the level it has or "While I use it".
 * `allow` lends the ticked ones: one connected already at once, and each of the others through its own dialog, `connecting`,
 * one after another. It answers what there is to connect, for the phone, whose dialogs are screens: they take that list
 * along, and the hand is told `left`. `onDone` once nothing ticked is left to connect, or on `notNow`. One the app holds
 * itself has no dialog: `onDone` gets the page of the app where the person signs in.
 */
export function useLendingHand(
  t: TFunction,
  orgId: string,
  app: { id: string },
  accounts: OwnAccount[],
  onDone: (at?: string | null) => void,
) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [levels, setLevels] = useState<Readonly<Record<string, boolean>>>({});
  const [queue, setQueue] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const lend = useLendAppAccount(orgId, app.id);
  const hold = useHoldAppAccount(orgId, app.id);
  const answer = useAnswerAppLending(orgId, app.id);
  /** Where the ones just let are signed in to, once the dialogs of the others are through. */
  const [signsAt, setSignsAt] = useState<string | null>(null);
  // One thing alone is answered by the buttons.
  const boxes = accounts.length > 1;
  const rows = accounts.map((account): LendRow => {
    const away = levels[account.account] ?? account.own.away;
    const boxed = boxes && !isWhole(account);
    return {
      account,
      lines: lendLines(t, account, away),
      boxed,
      on: !boxed || !off.has(account.account),
      away,
    };
  });
  /** What pressing "Allow" would change. */
  const asked = rows.filter(({ account, on, away }) => on && (!isWhole(account) || away !== account.own.away));
  const toConnect = asked.filter(({ account }) => account.state !== "connected" && !account.held);
  /** What they said no to: a no is an answer, and the card asks for it no more. One left on its way asks again. */
  const answered = (names: string[]) => {
    if (names.length > 0) answer.mutate(names);
  };
  const unlent = rows.filter(({ account }) => account.state === "not_connected");
  const [first] = queue;
  const next = first === undefined ? undefined : rows.find(({ account }) => account.account === first);
  return {
    rows,
    count: asked.length,
    /** The app has all it asks for. */
    settled: accounts.every(isWhole),
    busy: lend.isPending || hold.isPending,
    failed,
    tick: (account: string, on: boolean) => {
      const now = new Set(off);
      if (on) now.delete(account);
      else now.add(account);
      setOff(now);
    },
    choose: (account: string, away: boolean) => setLevels((now) => ({ ...now, [account]: away })),
    allow: async (): Promise<Lent[]> => {
      setFailed(null);
      const at = asked.find(({ account }) => account.held && account.state !== "connected")?.account.held?.at ?? null;
      setSignsAt(at);
      try {
        for (const { account: its, away } of asked) {
          const { account, state, hosts, held, form } = its;
          if (form?.over && (held || state === "connected"))
            await lend.mutateAsync({ account, over: form.over, away, hosts });
          else if (held) await hold.mutateAsync({ account, away, hosts });
        }
      } catch (error) {
        setFailed(errorText(t, error));
        return [];
      }
      answered(unlent.filter(({ on }) => !on).map(({ account }) => account.account));
      if (toConnect.length === 0) onDone(at);
      else setQueue(toConnect.map(({ account }) => account.account));
      return toConnect.map(lentAs);
    },
    notNow: () => {
      answered(unlent.map(({ account }) => account.account));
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

export const lendingTitle = (t: TFunction, app: string, count: number) =>
  t("workspaceApps.lending.title", { app, count });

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
export const lendingStrip = (t: TFunction, app: string, lending: WorkspaceAppLending | null | undefined) =>
  lending ? t(`workspaceApps.lending.strip.${STRIPS[lending.why]}`, { app, account: lending.account }) : null;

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
    .filter(({ accounts }) => !filters.includes("holds") || accounts.length > 0)
    .filter(({ muted }) => !filters.includes("muted") || muted)
    .toSorted((a, b) => Number(needsMe(b)) - Number(needsMe(a)));
}
export const needsMe = ({ accounts }: WorkspaceAppLent) => accounts.some(({ needsReconnect }) => needsReconnect);

/** What an app holds of mine, in one line. */
export const holdsLine = (t: TFunction, { accounts }: Pick<WorkspaceAppLent, "accounts">) =>
  accounts.length === 0
    ? t("workspaceApps.lending.holdsNothing")
    : t("workspaceApps.lending.holds", {
        count: accounts.length,
        accounts: joinNames(
          accounts.map(({ account }) => account),
          t,
        ),
      });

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
          lines: [
            own.takenBackAt
              ? t("workspaceApps.lending.takenBack", { when: relativeTime(t, locale, own.takenBackAt, now) })
              : t("workspaceApps.lending.notLent"),
          ],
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
