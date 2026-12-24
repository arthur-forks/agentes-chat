/**
 * An app's account that is connected by signing in at its service (ADR 0408 §6), the same on the web and the phone: its
 * words, the way back to an app of ours, and a hand on leaving for the service and on what the person came back with.
 */
import type { TFunction } from "i18next";
import { useState } from "react";
import { ApiError } from "../api/http";
import type { WorkspaceAppAccount, WorkspaceAppSignInClient, WorkspaceAppSignInOutcome } from "../api/types";
import {
  type AppSignInBack,
  useConnectAppAccount,
  useStartAppSignIn,
  useWorkspaceAppAccounts,
} from "../api/workspace-app-accounts";
import { errorText } from "./errors";
import { joinNames, joinSentences, relativeTime } from "./format";
import { checkText, lendsOf } from "./workspace-app-accounts";

/** What a link to the phone's or the desktop app says of itself in `state` (packages/engine connectors/oauth-return.ts). */
const LINK_STATE = "app_sign_in";
/** What such a link's `state` is of a sign-in under way. */
export const signInBackStates = (state: string) => [LINK_STATE, `${LINK_STATE}:${state}`];
/** A sign-in that came back by such a link, still to be finished or over. Null: it is another's. */
export function signInBackOf({ state, code }: { state?: string | null; code?: string | null }): AppSignInBack | null {
  if (!state || !code) return null;
  if (state === LINK_STATE) return { id: code };
  return state.startsWith(`${LINK_STATE}:`) ? { finish: { state: state.slice(LINK_STATE.length + 1), code } } : null;
}

/** An account with how it signs in, where that is how it is connected. */
export type SignInAccount = WorkspaceAppAccount & { signIn: NonNullable<WorkspaceAppAccount["signIn"]> };
export const signsIn = (account: WorkspaceAppAccount): account is SignInAccount => Boolean(account.signIn);

const ENDED = [
  "denied",
  "wrong_service",
  "refused",
  "client_refused",
  "unreachable",
  "changed",
  "not_allowed",
] as const;
const CHECKS = { check_failed: "failed", check_timed_out: "timed_out", check_unavailable: "unavailable" } as const;

/** Why a sign-in didn't connect the account, with what the service or the app's check said. Null: it did. */
export function signInEnd(
  t: TFunction,
  { ended, said }: Pick<WorkspaceAppSignInOutcome, "ended" | "said">,
  host: string,
): { text: string; said: string | null } | null {
  if (ended === "connected") return null;
  if (Object.hasOwn(CHECKS, ended))
    return { text: checkText(t, { why: CHECKS[ended as keyof typeof CHECKS], said }), said };
  // An end this build doesn't know yet: the plainest one.
  const known = ENDED.find((one) => one === ended) ?? "refused";
  return { text: t(`workspaceApps.signIn.ended.${known}`, { host }), said };
}

/**
 * A person's hand on an account they sign in to. `outcome`: what they came back with, which may wait for them to try the
 * app's check once more or to go on without it. `leave` takes them to the service.
 */
export function useSignInHand(
  t: TFunction,
  orgId: string,
  app: string,
  account: SignInAccount,
  {
    outcome,
    returnTo,
    leave,
    away: whenAway,
  }: {
    outcome?: WorkspaceAppSignInOutcome;
    returnTo: string;
    leave: (url: string) => void | Promise<void>;
    /** Of their own account: they lend it also when they are away. As it is lent now where nobody says. */
    away?: boolean;
  },
) {
  const { host, client, registers } = account.signIn;
  const over = account.form?.over ?? null;
  const [done, setDone] = useState<WorkspaceAppAccount | null>(null);
  const [failed, setFailed] = useState(() => outcome && signInEnd(t, outcome, host));
  const [waits, setWaits] = useState(outcome?.waits ?? false);
  /** The service was asked for a client of the app's own and gave none. */
  const [refused, setRefused] = useState<{ said: string | null } | null>(null);
  /** The person is at the service, or what they came back with is being read. */
  const [away, setAway] = useState(false);
  const start = useStartAppSignIn(orgId, app, account.account);
  const connect = useConnectAppAccount(orgId, app, account.account);
  const accounts = useWorkspaceAppAccounts(orgId, app);

  const begin = async () => {
    setFailed(null);
    setRefused(null);
    try {
      const { url } = await start.mutateAsync({ over, returnTo, ...lendsOf(account, whenAway) });
      setAway(true);
      await leave(url);
    } catch (error) {
      if (error instanceof ApiError && error.code === "workspace_app.no_sign_in_client") {
        const said = typeof error.params?.said === "string" ? error.params.said : null;
        if (error.params?.registers === true) setRefused({ said });
      } else setFailed({ text: errorText(t, error), said: null });
      // Someone was first, or the client is gone: the dialog shows how it stands by now.
      if (error instanceof ApiError && error.status === 409) void accounts.refetch();
    } finally {
      setAway(false);
    }
  };
  /** What they came back with, tried again. */
  const settle = async (unchecked: boolean) => {
    if (!outcome) return;
    setFailed(null);
    try {
      const answer = await connect.mutateAsync({ over, signedIn: outcome.id, ...(unchecked && { unchecked }) });
      if (answer.check) return setFailed({ text: checkText(t, answer.check), said: answer.check.said });
      setDone(answer.accounts.find((one) => one.account === account.account) ?? account);
    } catch (error) {
      setWaits(false);
      setFailed({ text: errorText(t, error), said: null });
    }
  };
  return {
    host,
    /** The account once it is connected, now or as they came back. */
    done: done ?? (outcome?.ended === "connected" ? account : null),
    failed,
    refused,
    /** There is a client to sign in with, or the service may still give one. */
    ready: client !== null || (registers && !refused),
    waits,
    busy: start.isPending || away || connect.isPending,
    leaving: start.isPending || away,
    unchecked: connect.isPending && connect.variables.unchecked === true,
    signIn: begin,
    retry: () => settle(false),
    connectUnchecked: () => settle(true),
    /** A client was saved for it: what was said of the one before is over. */
    renew: () => {
      setFailed(null);
      setRefused(null);
    },
  };
}

/* The workspace's Sign-in clients. */

/** What the list says of one: which it is and for whom, the accounts that work with it, and where it came from. */
export function signInClientLines(
  t: TFunction,
  locale: string,
  client: WorkspaceAppSignInClient,
  now?: Date,
): string[] {
  const { app, name, accounts, accountsOf, savedBy, savedAt } = client;
  return [
    t(`workspaceApps.clients.${client.hasSecret ? "hasSecret" : "noSecret"}`, { client: client.clientId }),
    client.registered
      ? t("workspaceApps.clients.registered", { app: app?.name ?? "" })
      : app
        ? t("workspaceApps.clients.only", { app: app.name })
        : t("workspaceApps.clients.all"),
    ...(name ? [t("workspaceApps.clients.named", { name })] : []),
    accounts > 0
      ? t("workspaceApps.clients.accounts", { count: accounts, apps: appNames(t, accountsOf) })
      : t("workspaceApps.clients.unused"),
    ...(savedBy
      ? [t("workspaceApps.clients.saved", { name: savedBy.name, when: relativeTime(t, locale, savedAt, now) })]
      : []),
  ];
}
/** Before one is removed: what stops, and what stays at the service. */
export const signInClientRemoval = (
  t: TFunction,
  { accounts, accountsOf, host, registered }: WorkspaceAppSignInClient,
) =>
  joinSentences(
    t,
    accounts > 0
      ? t("workspaceApps.clients.removingLine", { count: accounts, apps: appNames(t, accountsOf) })
      : t("workspaceApps.clients.removingUnused"),
    t(`workspaceApps.clients.${registered ? "removingItself" : "removingThere"}`, { host }),
  );

const appNames = (t: TFunction, apps: WorkspaceAppSignInClient["apps"]) =>
  joinNames(
    apps.map(({ name }) => name),
    t,
  );
