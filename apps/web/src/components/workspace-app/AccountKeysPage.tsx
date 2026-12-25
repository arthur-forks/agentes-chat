import {
  type ManagedWorkspaceApp,
  useAppAccountKeys,
  useDisconnectAppAccount,
  useManagedApps,
  useSettled,
  type WorkspaceAppAccount,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import {
  ACCOUNT_KEYS_SEARCHED_FROM,
  accountEnding,
  accountIs,
  accountKeyRow,
  accountLine,
  isFilledMany,
  useAppAccount,
} from "@agenteschat/client/lib/workspace-app-accounts";
import { managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import {
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Refreshing,
  SearchField,
  SettingRow,
  SettingRows,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useOpenAppPage } from "@/hooks/useOpenAppPage";
import { usePageTitle } from "@/lib/page-title";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { AddSeveral } from "./AddSeveral";
import { ConnectAccount } from "./ConnectAccount";
import { TakeBack } from "./manage/TakeBack";
import "./connect-account.css";

/**
 * Many accounts of one kind that an app keeps by keys of its own (ADR 0408 §7, §8), such as the team's phones or a
 * company's clients at a portal, for whoever looks after the app: those that need reconnecting first, each filled in again
 * here, or signed in to again on the app's page where its own code holds it, or disconnected. `app`: its handle or its id.
 */
export function AccountKeysPage({ app, account: name }: { app: string; account: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const apps = useManagedApps(org.id);
  const managed = apps.data && managedAppNamed(apps.data, app);
  const its = useAppAccount(org.id, managed?.id ?? app, name);
  const error = apps.error ?? its.error;
  const isMissing = (apps.data && !managed) || (!its.account && !its.isPending && !its.error);
  usePageTitle([name, managed?.name]);
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/app-manage/$app"
        params={{ orgId: org.id, app: managed?.handle ?? app }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {managed?.name ?? t("workspaceApps.manage.tabs.reach")}
      </Link>
      {managed && its.account?.many ? (
        <Keys app={managed} account={its.account} />
      ) : (
        <>
          <PageHeader title={softBreaks(name, "._")} />
          {isMissing || its.account || (error && isGone(error)) ? (
            <EmptyState size="page" title={t("errors.said.gone")} />
          ) : error ? (
            <ErrorState error={error} onRetry={() => void (apps.error ? apps : its).refetch()} />
          ) : (
            <LoadingList count={6} avatar={false} />
          )}
        </>
      )}
    </div>
  );
}

function Keys({ app, account }: { app: ManagedWorkspaceApp; account: WorkspaceAppAccount }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const openPage = useOpenAppPage(org.id, app.id);
  const [typed, setTyped] = useState("");
  const [ending, setEnding] = useState<{ key: string; title: string } | null>(null);
  /** The dialog that is open: one more, one of them anew, or several from a file. */
  const [filling, setFilling] = useState<{ of?: string } | "several" | null>(null);
  const isFilled = isFilledMany(account);
  // The list is asked for once the typing pauses.
  const find = useSettled(typed, 300).trim();
  const list = useAppAccountKeys(org.id, app.id, account.account, find);
  const disconnect = useDisconnectAppAccount(org.id, app.id);
  const keys = list.data?.pages.flatMap((page) => page.keys) ?? [];
  const searches = typed !== "" || find !== "";
  const search = t("workspaceApps.accounts.findMany");
  const act = (what: "reconnect" | "replace" | "disconnect", title: string, onClick: () => void) => {
    const words = t(`workspaceApps.accounts.act.${what}`);
    return (
      <Button
        size="sm"
        variant={what === "reconnect" ? "primary" : undefined}
        aria-label={`${words}: ${title}`}
        onClick={onClick}
      >
        {words}
      </Button>
    );
  };
  return (
    <>
      <PageHeader
        title={softBreaks(account.account, "._")}
        meta={softBreaks(accountLine(t, app.name, account), "._")}
        actions={
          account.mayConnect &&
          (isFilled ? (
            <>
              {account.many?.columns && (
                <Button onClick={() => setFilling("several")}>{t("workspaceApps.accounts.several.open")}</Button>
              )}
              <Button variant="primary" onClick={() => setFilling({})}>
                {t("workspaceApps.accounts.addOne")}
              </Button>
            </>
          ) : (
            <Button onClick={() => openPage(account.held?.at ?? null)}>{t("workspaceApps.accounts.openPage")}</Button>
          ))
        }
      />
      <div className="wa-account__many">
        {(account.many?.total ?? 0) > 0 && (
          <p className="wa-account__count" aria-live="polite">
            {accountIs(t, account)}
          </p>
        )}
        {(searches || (account.many?.total ?? 0) > ACCOUNT_KEYS_SEARCHED_FROM) && (
          <SearchField
            aria-label={search}
            placeholder={search}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onClear={() => setTyped("")}
            clearLabel={t("filters.clearSearch")}
          />
        )}
        {!list.data ? (
          list.error ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <LoadingList count={6} avatar={false} />
          )
        ) : (
          <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
            {keys.length === 0 ? (
              <EmptyState size="inline" title={t(`workspaceApps.accounts.${searches ? "noneFound" : "not"}`)} />
            ) : (
              <Card>
                <SettingRows>
                  {keys.map((one) => {
                    const { title, lines, reconnects } = accountKeyRow(t, one);
                    return (
                      <SettingRow
                        key={one.key}
                        fit
                        title={softBreaks(title, "._")}
                        status={lines.map((line, i) => (
                          <Fragment key={line}>
                            {i > 0 && <br />}
                            {softBreaks(line, "._")}
                          </Fragment>
                        ))}
                      >
                        {isFilled
                          ? one.mayConnect &&
                            act(reconnects ? "reconnect" : "replace", title, () => setFilling({ of: one.key }))
                          : reconnects && act("reconnect", title, () => openPage(account.held?.at ?? null))}
                        {one.mayDisconnect && act("disconnect", title, () => setEnding({ key: one.key, title }))}
                      </SettingRow>
                    );
                  })}
                </SettingRows>
              </Card>
            )}
            {list.hasNextPage && (
              <Button
                className="wa-account__more"
                loading={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t("drive.loadMore")}
              </Button>
            )}
          </Refreshing>
        )}
      </div>
      {filling === "several" ? (
        <AddSeveral app={app} account={account} onClose={() => setFilling(null)} />
      ) : (
        filling && <ConnectAccount app={app} account={account.account} {...filling} onClose={() => setFilling(null)} />
      )}
      {ending && (
        <TakeBack
          title={softBreaks(t("workspaceApps.accounts.disconnecting", { account: ending.title }), "._")}
          line={accountEnding(t, app.name, "disconnect", account)}
          action={t("workspaceApps.accounts.act.disconnect")}
          pending={disconnect.isPending}
          onConfirm={() =>
            disconnect.mutate(
              { account: account.account, key: ending.key },
              { onSuccess: () => setEnding(null), onError: (error) => toast.show(errorText(t, error), "error") },
            )
          }
          onClose={() => setEnding(null)}
        />
      )}
    </>
  );
}
