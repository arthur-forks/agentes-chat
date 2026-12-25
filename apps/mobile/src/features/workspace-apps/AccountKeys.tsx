import { useAppAccountKeys, useDisconnectAppAccount, useSettled, type WorkspaceAppAccount } from "@agenteschat/client";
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
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Refreshing,
  SearchField,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { appAccountHref, appAccountOfHref } from "../links/logic";
import { confirmAction, Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { More } from "./AppFiles";
import { useAppName, useAppPageHref } from "./account-parts";

/**
 * Many accounts of one kind that an app keeps by keys of its own (ADR 0408 §7, §8): those that need reconnecting
 * first, each filled in again here, or signed in to again on the app's page where its own code holds it, or
 * disconnected. Several at once, from a file, are added on the web. `app`: its id.
 */
export function AccountKeysScreen({ app, account: name }: { app: string; account: string }) {
  const { t } = useTranslation();
  const appName = useAppName(app);
  const { account, error, isPending, refetch } = useAppAccount(useOrgId(), app, name);
  if (account && appName !== null) return <Keys app={{ id: app, name: appName }} account={account} />;
  return (
    <SettingsPage title={name}>
      {error && !isGone(error) ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : error || !isPending ? (
        <EmptyState size="inline" title={t("errors.said.gone")} />
      ) : (
        <SkeletonList rows={3} />
      )}
    </SettingsPage>
  );
}

function Keys({ app, account }: { app: { id: string; name: string }; account: WorkspaceAppAccount }) {
  const { t } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const pageAt = useAppPageHref(app.id);
  const [typed, setTyped] = useState("");
  // The list is asked for once the typing pauses.
  const find = useSettled(typed, 300).trim();
  const list = useAppAccountKeys(orgId, app.id, account.account, find);
  const { mutate, isPending } = useDisconnectAppAccount(orgId, app.id);
  const keys = list.data?.pages.flatMap((page) => page.keys) ?? [];
  const searches = typed !== "" || find !== "";
  const search = t("workspaceApps.accounts.findMany");
  const isFilled = isFilledMany(account);
  const again = t("workspaceApps.accounts.act.reconnect");
  const ends = t("workspaceApps.accounts.act.disconnect");
  const openPage = () => router.push(pageAt(account.held?.at ?? null));
  const fill = (key: string) => router.push(appAccountOfHref(app.id, account.account, key));
  const disconnect = (key: string, title: string) =>
    confirmAction({
      title: t("workspaceApps.accounts.disconnecting", { account: title }),
      text: accountEnding(t, app.name, "disconnect", account),
      action: ends,
      cancel: t("common.cancel"),
      onConfirm: () =>
        mutate(
          { account: account.account, key },
          { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) },
        ),
    });
  return (
    <SettingsPage
      title={account.account}
      subtitle={accountLine(t, app.name, account)}
      onRefresh={() => list.refetch()}
      bottom={
        account.mayConnect ? (
          <Button
            variant="primary"
            wide
            wrap
            label={t(`workspaceApps.accounts.${isFilled ? "addOne" : "openPage"}`)}
            onPress={() => (isFilled ? router.push(appAccountHref(app.id, account.account)) : openPage())}
          />
        ) : undefined
      }
    >
      {(account.many?.total ?? 0) > 0 ? <GroupedHeader>{accountIs(t, account)}</GroupedHeader> : <Gap />}
      {searches || (account.many?.total ?? 0) > ACCOUNT_KEYS_SEARCHED_FROM ? (
        <>
          <SearchField value={typed} onChangeText={setTyped} placeholder={search} accessibilityLabel={search} />
          <Gap />
        </>
      ) : null}
      {!list.data ? (
        list.isError ? (
          <LoadFailed onRetry={() => void list.refetch()} />
        ) : (
          <SkeletonList rows={3} />
        )
      ) : (
        <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
          {keys.length === 0 ? (
            <EmptyState size="inline" title={t(`workspaceApps.accounts.${searches ? "noneFound" : "not"}`)} />
          ) : (
            <GroupedList>
              {keys.map((one) => {
                const { title, lines, reconnects } = accountKeyRow(t, one);
                return (
                  <GroupedRow
                    key={one.key}
                    label={title}
                    labelLines={0}
                    sub={lines.join("\n")}
                    subLines={0}
                    {...(reconnects
                      ? {
                          action: {
                            label: again,
                            said: `${again}: ${title}`,
                            onPress: () => (isFilled ? fill(one.key) : openPage()),
                          },
                        }
                      : {})}
                    {...(one.mayDisconnect
                      ? {
                          actions: {
                            label: t("connectors.actionsName", { name: title }),
                            items: [
                              ...(isFilled && one.mayConnect && !reconnects
                                ? [
                                    {
                                      icon: "key" as const,
                                      label: t("workspaceApps.accounts.act.replace"),
                                      onPress: () => fill(one.key),
                                    },
                                  ]
                                : []),
                              {
                                icon: "link" as const,
                                label: ends,
                                disabled: isPending,
                                onPress: () => disconnect(one.key, title),
                              },
                            ],
                          },
                        }
                      : {})}
                  />
                );
              })}
            </GroupedList>
          )}
          <More list={list} />
          {account.many?.columns ? <GroupedFooter>{t("workspaceApps.accounts.several.onWeb")}</GroupedFooter> : null}
        </Refreshing>
      )}
    </SettingsPage>
  );
}
