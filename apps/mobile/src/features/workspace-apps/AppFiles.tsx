import {
  useDeletedAppFiles,
  usePrepareAppData,
  useRestoreAppFiles,
  useWorkspaceAppFolders,
  type WorkspaceAppData,
  type WorkspaceAppRestore,
  type WorkspaceAppTables,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import { appDataLine, folderName } from "@agenteschat/client/lib/workspace-app-data";
import { deletedLine, fileCount, restoredLine } from "@agenteschat/client/lib/workspace-app-manage";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  EmptyState,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Refreshing,
  SearchField,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appFoldersHref } from "../links/logic";
import { confirmAction, Gap, SettingsPage } from "../settings/parts";
import { useSaveZip } from "../settings/WorkspaceAppsData";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";

/** The files an app keeps for itself (ADR 0415 §11), as on the web: how many, and a zip of them all or of one folder. */
export function FilesKept({
  app,
  files,
  zip,
}: {
  app: string;
  files: WorkspaceAppTables["files"];
  /** What of it I may take out. */
  zip: WorkspaceAppData | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { ask, pending } = useAskFiles(app);
  const making = zip?.files?.download?.state === "making" || pending;
  if (files.count === 0 && !zip?.files?.download) return null;
  return (
    <>
      <GroupedHeader>{t("workspaceApps.manage.files")}</GroupedHeader>
      <GroupedList>
        {files.count > 0 ? (
          <GroupedRow
            label={fileCount(t, i18n.language, files.count)}
            labelLines={0}
            sub={formatBytes(i18n.language, files.bytes)}
          />
        ) : null}
        {files.count > 0 && zip?.files ? (
          <GroupedRow
            label={t("workspaceApps.manage.takeFiles.all")}
            labelLines={0}
            accent
            disabled={making}
            onPress={() => ask(null)}
          />
        ) : null}
        {files.folders && zip?.files ? (
          <GroupedRow
            label={t("workspaceApps.manage.takeFiles.one")}
            labelLines={0}
            chevron
            disabled={making}
            onPress={() => router.push(appFoldersHref(app))}
          />
        ) : null}
        {zip?.files?.download ? <MadeZip app={zip} making={making} onRetry={ask} /> : null}
      </GroupedList>
    </>
  );
}

/** Where the last zip of its files stands, of all of them or of the folder it names. */
function MadeZip({
  app,
  making,
  onRetry,
}: {
  app: WorkspaceAppData;
  making: boolean;
  onRetry: (folder: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const { saving, save } = useSaveZip({ orgId: useOrgId(), app, what: "files" });
  const download = app.files?.download;
  if (!download) return null;
  const { state, folder } = download;
  const of = folder ?? t("workspaceApps.manage.takeFiles.root");
  const act =
    making || state === "making"
      ? null
      : state === "ready"
        ? { label: t("settings.import.download"), onPress: () => void save() }
        : { label: t("common.retry"), onPress: () => onRetry(folder) };
  return (
    <GroupedRow
      label={of}
      labelLines={0}
      sub={act ? appDataLine(t, i18n.language, download) : t("settings.import.apps.preparing")}
      subLines={0}
      {...(act
        ? {
            action: { ...act, said: `${act.label}: ${of}`, disabled: saving },
            onPress: saving ? undefined : act.onPress,
          }
        : {})}
    />
  );
}

/** Asks for a zip of an app's files, `null` all of them. */
function useAskFiles(app: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = usePrepareAppData(useOrgId(), app);
  const ask = (folder: string | null, done?: () => void) =>
    mutate(
      { what: "files", ...(folder ? { folder } : {}) },
      { onSuccess: done, onError: (error) => toast({ title: errorText(t, error), icon: "x" }) },
    );
  return { ask, pending: isPending };
}

/**
 * The folders of an app's files right inside of another, a screen for each level, the one that is open taken out in a zip
 * (ADR 0415 §11). `inside`: null the first level.
 */
export function AppFoldersScreen({ app, inside }: { app: string; inside: string | null }) {
  const { t } = useTranslation();
  const list = useWorkspaceAppFolders(useOrgId(), app, inside);
  const { ask, pending } = useAskFiles(app);
  const folders = list.data?.pages.flatMap((page) => page.folders);
  /** Back to the app's data, over every level that was opened on the way here. */
  const leave = () => router.dismiss((inside ?? "").split("/").length);
  return (
    <SettingsPage
      title={t("workspaceApps.manage.takeFiles.title")}
      subtitle={inside ?? t("workspaceApps.manage.takeFiles.root")}
      onRefresh={list.refetch}
      bottom={
        inside === null ? undefined : (
          <Button
            variant="primary"
            wide
            wrap
            label={t("workspaceApps.manage.takeFiles.this")}
            loading={pending}
            onPress={() => ask(inside, leave)}
          />
        )
      }
    >
      <Gap />
      {folders ? (
        folders.length > 0 ? (
          <GroupedList>
            {folders.map((folder) => (
              <GroupedRow
                key={folder}
                label={folderName(folder)}
                labelLines={0}
                chevron
                onPress={() => router.push(appFoldersHref(app, folder))}
              />
            ))}
          </GroupedList>
        ) : (
          <EmptyState size="inline" title={t("workspaceApps.manage.takeFiles.none")} />
        )
      ) : list.isError ? (
        <LoadFailed onRetry={() => void list.refetch()} />
      ) : (
        <SkeletonList rows={4} />
      )}
      <More list={list} />
    </SettingsPage>
  );
}

/** Under these many a person sees them all, and needs no search. */
const SEARCHED_FROM = 10;

/**
 * The files an app deleted in the last days (ADR 0415 §10), as on the web: one restored on its button, or all that a
 * search finds at once. `keeps`: it has files now, so that none deleted is worth saying.
 */
export function DeletedFiles({ app, keeps }: { app: string; keeps: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const [typed, setTyped] = useState("");
  const [find, setFind] = useState("");
  // Asked for once the typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setFind(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const list = useDeletedAppFiles(orgId, app, find);
  const restore = useRestoreAppFiles(orgId, app);
  const head = list.data?.pages[0];
  const count = head?.count ?? 0;
  const searches = typed !== "" || find !== "";
  // What is listed isn't yet of what was typed.
  const late = list.isPlaceholderData || typed.trim() !== find;
  if (head && !keeps && !searches && count === 0) return null;
  const files = list.data?.pages.flatMap((page) => page.files) ?? [];
  const send = (which: WorkspaceAppRestore, path?: string) =>
    restore.mutate(which, {
      onSuccess: (done) => toast({ title: restoredLine(t, i18n.language, done, path), icon: "check" }),
      onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
    });
  const askAll = (before: string) =>
    confirmAction({
      title: t("workspaceApps.manage.deleted.ask", {
        count,
        files: new Intl.NumberFormat(i18n.language).format(count),
      }),
      text: t("workspaceApps.manage.deleted.askLine"),
      action: t("workspaceApps.manage.deleted.restore"),
      cancel: t("common.cancel"),
      onConfirm: () => send({ find, before }),
    });
  const name = t("workspaceApps.manage.deleted.title");
  const search = t("workspaceApps.manage.deleted.find");
  const again = t("workspaceApps.manage.deleted.restore");
  const now = new Date();
  return (
    <>
      <GroupedHeader hint={{ name: t("common.about", { label: name }), text: t("workspaceApps.manage.deleted.about") }}>
        {name}
      </GroupedHeader>
      {searches || count > SEARCHED_FROM ? (
        <>
          <SearchField value={typed} onChangeText={setTyped} placeholder={search} accessibilityLabel={search} />
          <Gap />
        </>
      ) : null}
      {!head ? (
        list.isError ? (
          <LoadFailed onRetry={() => void list.refetch()} />
        ) : (
          <SkeletonList rows={2} />
        )
      ) : (
        <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
          {files.length === 0 ? (
            <EmptyState size="inline" title={t(`workspaceApps.manage.deleted.${searches ? "notFound" : "none"}`)} />
          ) : (
            <GroupedList>
              {count > 1 ? (
                <GroupedRow
                  label={t(`workspaceApps.manage.deleted.${searches ? "found" : "all"}`)}
                  labelLines={0}
                  accent
                  disabled={late || restore.isPending}
                  onPress={() => askAll(head.asOf)}
                />
              ) : null}
              {files.map((file) => (
                <GroupedRow
                  key={file.id}
                  label={file.path}
                  labelLines={0}
                  sub={deletedLine(t, i18n.language, file, now)}
                  subLines={0}
                  action={{
                    label: again,
                    said: `${again}: ${file.path}`,
                    disabled: restore.isPending,
                    onPress: () => send({ id: file.id }, file.path),
                  }}
                />
              ))}
            </GroupedList>
          )}
          <More list={list} />
        </Refreshing>
      )}
    </>
  );
}

/** Under a page of a list: the next one. */
export function More({
  list,
}: {
  list: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => Promise<unknown> };
}) {
  const { t } = useTranslation();
  if (!list.hasNextPage) return null;
  return (
    <View style={styles.more}>
      <Button
        variant="secondary"
        wide
        label={t("drive.loadMore")}
        loading={list.isFetchingNextPage}
        onPress={() => void list.fetchNextPage()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  more: { marginTop: SPACE[3] },
});
