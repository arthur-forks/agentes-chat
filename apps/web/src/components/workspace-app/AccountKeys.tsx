import { useAppAccountKeys, useDisconnectAppAccount, type WorkspaceAppAccount } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  ACCOUNT_KEYS_SEARCHED_FROM,
  accountEnding,
  accountKeyRow,
  accountLine,
} from "@agenteschat/client/lib/workspace-app-accounts";
import {
  Button,
  Card,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Refreshing,
  SearchField,
  SettingRow,
  SettingRows,
} from "@agenteschat/ui";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useOpenAppPage } from "@/hooks/useOpenAppPage";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { TakeBack } from "./manage/TakeBack";
import "./connect-account.css";

/**
 * Many accounts of one kind that an app keeps by keys of its own (ADR 0408 §8), such as the team's phones: those that need
 * reconnecting first, each signed in to again on the app's page, or disconnected.
 */
export function AccountKeys({
  app,
  account,
  onClose,
}: {
  app: { id: string; name: string };
  account: WorkspaceAppAccount;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const openPage = useOpenAppPage(org.id, app.id);
  const [typed, setTyped] = useState("");
  const [find, setFind] = useState("");
  const [ending, setEnding] = useState<{ key: string; title: string } | null>(null);
  // The list is asked for once the person stopped typing.
  useEffect(() => {
    const timer = setTimeout(() => setFind(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const list = useAppAccountKeys(org.id, app.id, account.account, find);
  const disconnect = useDisconnectAppAccount(org.id, app.id);
  const keys = list.data?.pages.flatMap((page) => page.keys) ?? [];
  const searches = typed !== "" || find !== "";
  const search = t("workspaceApps.accounts.findMany");
  // One dialog at a time: the question takes the list's place, which is there again after it.
  if (ending)
    return (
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
    );
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={softBreaks(account.account, "._")}
      description={softBreaks(accountLine(t, app.name, account), "._")}
      closeLabel={t("common.close")}
    >
      <DialogBody>
        <div className="wa-account__many">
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
              <LoadingList count={3} avatar={false} />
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
                      const button = (act: "reconnect" | "disconnect", onClick: () => void) => (
                        <Button
                          size="sm"
                          variant={act === "reconnect" ? "primary" : undefined}
                          aria-label={`${t(`workspaceApps.accounts.act.${act}`)}: ${title}`}
                          onClick={onClick}
                        >
                          {t(`workspaceApps.accounts.act.${act}`)}
                        </Button>
                      );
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
                          {reconnects && button("reconnect", () => openPage(account.held?.at ?? null))}
                          {one.mayDisconnect && button("disconnect", () => setEnding({ key: one.key, title }))}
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
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.close")}</Button>
        {account.held && account.mayConnect && (
          <Button variant="primary" onClick={() => openPage(account.held?.at ?? null)}>
            {t("workspaceApps.accounts.openPage")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}
