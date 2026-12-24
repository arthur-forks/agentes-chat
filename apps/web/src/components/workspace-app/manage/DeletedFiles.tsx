import { useDeletedAppFiles, useRestoreAppFiles, type WorkspaceAppRestore } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { deletedLine, restoredLine } from "@agenteschat/client/lib/workspace-app-manage";
import {
  Button,
  Card,
  EmptyState,
  Refreshing,
  SearchField,
  Section,
  SettingRow,
  SettingRows,
  Toolbar,
} from "@agenteschat/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { TakeBack } from "./TakeBack";

/** Under these many a person sees them all, and needs no search. */
const SEARCHED_FROM = 10;

/**
 * The files an app deleted in the last days (ADR 0415 §10), the last one first: one restored on its button, or all that a
 * search finds at once. `keeps`: it has files now, so that none deleted is worth saying.
 */
export function DeletedFiles({ app, keeps }: { app: string; keeps: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const [find, setFind] = useState("");
  const [asks, setAsks] = useState(false);
  // The list is asked for once the person stopped typing.
  useEffect(() => {
    const timer = setTimeout(() => setFind(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const list = useDeletedAppFiles(org.id, app, find);
  const restore = useRestoreAppFiles(org.id, app);
  const head = list.data?.pages[0];
  const count = head?.count ?? 0;
  const searches = typed !== "" || find !== "";
  // What is listed isn't yet of what was typed.
  const late = list.isPlaceholderData || typed.trim() !== find;
  if (head && !keeps && !searches && count === 0) return null;
  const files = list.data?.pages.flatMap((page) => page.files) ?? [];
  const send = (which: WorkspaceAppRestore, path?: string) =>
    restore.mutate(which, {
      onSuccess: (done) => toast.show(restoredLine(t, i18n.language, done, path)),
      onError: (error) => toast.show(errorText(t, error), "error"),
      onSettled: () => setAsks(false),
    });
  const all = t(`workspaceApps.manage.deleted.${searches ? "found" : "all"}`);
  const name = t("workspaceApps.manage.deleted.title");
  const search = t("workspaceApps.manage.deleted.find");
  const now = new Date();
  return (
    <Section
      title={name}
      info={{ name: t("common.about", { label: name }), text: t("workspaceApps.manage.deleted.about") }}
    >
      {(searches || count > 1) && (
        <Toolbar
          label={name}
          search={
            (searches || count > SEARCHED_FROM) && (
              <SearchField
                aria-label={search}
                placeholder={search}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onClear={() => setTyped("")}
                clearLabel={t("filters.clearSearch")}
              />
            )
          }
          actions={
            <Button size="sm" disabled={count === 0 || late || restore.isPending} onClick={() => setAsks(true)}>
              {all}
            </Button>
          }
        />
      )}
      {!head ? (
        list.error ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <LoadingList count={2} avatar={false} />
        )
      ) : (
        <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
          {files.length === 0 ? (
            <EmptyState size="inline" title={t(`workspaceApps.manage.deleted.${searches ? "notFound" : "none"}`)} />
          ) : (
            <Card>
              <SettingRows>
                {files.map((file) => (
                  <SettingRow
                    key={file.id}
                    title={softBreaks(file.path)}
                    status={deletedLine(t, i18n.language, file, now)}
                  >
                    <Button
                      size="sm"
                      disabled={restore.isPending}
                      loading={restore.isPending && "id" in restore.variables && restore.variables.id === file.id}
                      onClick={() => send({ id: file.id }, file.path)}
                      aria-label={`${t("workspaceApps.manage.deleted.restore")}: ${file.path}`}
                    >
                      {t("workspaceApps.manage.deleted.restore")}
                    </Button>
                  </SettingRow>
                ))}
              </SettingRows>
            </Card>
          )}
          {list.hasNextPage && (
            <Button
              className="app-ver__more"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t("drive.loadMore")}
            </Button>
          )}
        </Refreshing>
      )}
      {asks && head && (
        <TakeBack
          title={t("workspaceApps.manage.deleted.ask", {
            count,
            files: new Intl.NumberFormat(i18n.language).format(count),
          })}
          line={t("workspaceApps.manage.deleted.askLine")}
          action={t("workspaceApps.manage.deleted.restore")}
          lets
          pending={restore.isPending}
          onConfirm={() => send({ find, before: head.asOf })}
          onClose={() => setAsks(false)}
        />
      )}
    </Section>
  );
}
