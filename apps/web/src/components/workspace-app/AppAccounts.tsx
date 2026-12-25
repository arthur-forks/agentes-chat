import {
  useChangeAppAccess,
  useDisconnectAppAccount,
  useWorkspaceAppAccounts,
  type WorkspaceAppAccess,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AccountRow, accountEnding, accountRows } from "@agenteschat/client/lib/workspace-app-accounts";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import { sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, MenuItem, MoreMenu, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { AskFor } from "./AskFor";
import { ConnectAccount } from "./ConnectAccount";
import { SeeAll } from "./manage/SeeAll";
import { TakeBack } from "./manage/TakeBack";
import { RequestDialog } from "./ReachRequest";

/**
 * The accounts of outside services an app uses (ADR 0408 §7): how each stands, connecting it or asking who may, and
 * taking it back. One taken back that the live Version still uses stays in sight, to be asked for again.
 */
export function AppAccounts({ access, archived }: { access: WorkspaceAppAccess; archived: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { app } = access;
  const accounts = useWorkspaceAppAccounts(org.id, app.id, access.accounts.length > 0).data;
  const change = useChangeAppAccess(org.id, app.id);
  const disconnect = useDisconnectAppAccount(org.id, app.id);
  const [all, setAll] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [ending, setEnding] = useState<{ account: string; how: "disconnect" | "takeBack" } | null>(null);
  const [request, setRequest] = useState<string | null>(null);
  const failed = (error: unknown) => toast.show(errorText(t, error), "error");
  const rows = accountRows(t, access, accounts, i18n.language);
  if (rows.length === 0) return null;
  const { shown, folds } = folded(rows, all);
  const askAgain = (account: string) =>
    change.mutate(
      { accountsAgain: [account] },
      {
        onSuccess: ({ request, decides }) => {
          if (request && decides) setRequest(request.id);
          else if (request) toast.show(sentTo(t, request.decider));
        },
        onError: failed,
      },
    );
  const end = ({ account, how }: NonNullable<typeof ending>) => {
    const then = { onSuccess: () => setEnding(null), onError: failed };
    if (how === "disconnect") disconnect.mutate({ account }, then);
    else change.mutate({ accountsOut: [account] }, then);
  };
  const title = t("workspaceApps.reach.groups.account");
  const row = (one: AccountRow) => {
    const { account, act, ask, mayDisconnect, missing } = one;
    const named = (what: string) => `${what}: ${account}`;
    return (
      <SettingRow
        key={account}
        fit
        title={softBreaks(account, "._")}
        status={one.lines.map((line, i) => (
          <Fragment key={line}>
            {i > 0 && <br />}
            {softBreaks(line, "._")}
          </Fragment>
        ))}
        value={one.waits ? t("workspaceApps.share.waiting") : undefined}
      >
        {missing && !one.waits && !archived && (
          <Button
            size="sm"
            aria-label={named(t("workspaceApps.versions.ask"))}
            loading={change.isPending && change.variables.accountsAgain?.includes(account)}
            disabled={change.isPending}
            onClick={() => askAgain(account)}
          >
            {t("workspaceApps.versions.ask")}
          </Button>
        )}
        {act && (
          <Button
            size="sm"
            variant={act === "replace" ? undefined : "primary"}
            aria-label={named(t(`workspaceApps.accounts.act.${act}`))}
            onClick={() => setConnecting(account)}
          >
            {t(`workspaceApps.accounts.act.${act}`)}
          </Button>
        )}
        {one.lists && (
          <Button asChild size="sm">
            <Link
              to="/org/$orgId/app-manage/$app/accounts/$account"
              params={{ orgId: org.id, app: app.handle, account }}
              aria-label={named(t(one.isEmpty ? "workspaceApps.accounts.addFirst" : "workspaceApps.accounts.seeMany"))}
            >
              {t(one.isEmpty ? "workspaceApps.accounts.addFirst" : "workspaceApps.accounts.seeMany")}
            </Link>
          </Button>
        )}
        {ask && <AskFor ask={ask} size="sm" />}
        {!missing && (
          <MoreMenu label={t("connectors.actionsName", { name: account })}>
            {mayDisconnect && (
              <MenuItem icon="link" onSelect={() => setEnding({ account, how: "disconnect" })}>
                {t("workspaceApps.accounts.act.disconnect")}
              </MenuItem>
            )}
            <MenuItem danger icon="trash" onSelect={() => setEnding({ account, how: "takeBack" })}>
              {t("workspaceApps.outside.takeBack")}
            </MenuItem>
          </MoreMenu>
        )}
      </SettingRow>
    );
  };
  return (
    <Section title={title} info={{ name: t("common.about", { label: title }), text: t("workspaceApps.accounts.hint") }}>
      <Card>
        <SettingRows>{shown.map(row)}</SettingRows>
      </Card>
      {folds && <SeeAll count={rows.length} all={all} onChange={setAll} />}
      {connecting && <ConnectAccount app={app} account={connecting} onClose={() => setConnecting(null)} />}
      {ending && (
        <TakeBack
          title={t(`workspaceApps.accounts.${ending.how === "disconnect" ? "disconnecting" : "asking"}`, {
            app: app.name,
            account: ending.account,
          })}
          line={accountEnding(
            t,
            app.name,
            ending.how,
            accounts?.find(({ account }) => account === ending.account),
          )}
          action={t(
            ending.how === "disconnect" ? "workspaceApps.accounts.act.disconnect" : "workspaceApps.outside.takeBack",
          )}
          pending={disconnect.isPending || change.isPending}
          onConfirm={() => end(ending)}
          onClose={() => setEnding(null)}
        />
      )}
      {request && <RequestDialog id={request} onClose={() => setRequest(null)} />}
    </Section>
  );
}
