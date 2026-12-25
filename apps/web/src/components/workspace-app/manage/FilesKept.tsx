import {
  usePrepareAppData,
  useWorkspaceAppFolders,
  type WorkspaceAppData,
  type WorkspaceAppTables,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import { appDataLine, folderAbove, folderName } from "@agenteschat/client/lib/workspace-app-data";
import { fileCount } from "@agenteschat/client/lib/workspace-app-manage";
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Section,
  SettingRow,
  SettingRows,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { SaveZip } from "@/components/WorkspaceAppsData";
import { softBreaks } from "@/lib/soft-breaks";

/** The files an app keeps for itself (ADR 0415 §11): how many, and a zip of them all or of one folder. */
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
  const { org } = useOrg();
  const [picks, setPicks] = useState(false);
  const prepare = usePrepareAppData(org.id, app);
  const download = zip?.files?.download ?? null;
  const making = download?.state === "making" || prepare.isPending;
  const ask = (folder: string | null, done?: () => void) =>
    prepare.mutate({ what: "files", ...(folder && { folder }) }, { onSuccess: done });
  if (files.count === 0 && !download) return null;
  const root = t("workspaceApps.manage.takeFiles.root");
  const of = download?.folder ?? root;
  return (
    <Section title={t("workspaceApps.manage.files")}>
      <Card>
        <SettingRows>
          {files.count > 0 && (
            <SettingRow
              title={fileCount(t, i18n.language, files.count)}
              status={formatBytes(i18n.language, files.bytes)}
              under={prepare.isError && !picks && <Alert>{errorText(t, prepare.error)}</Alert>}
            >
              {zip?.files && (
                <>
                  {files.folders && (
                    <Button variant="ghost" disabled={making} onClick={() => setPicks(true)}>
                      {t("workspaceApps.manage.takeFiles.one")}
                    </Button>
                  )}
                  <Button icon="download" disabled={making} onClick={() => ask(null)}>
                    {t("workspaceApps.manage.takeFiles.all")}
                  </Button>
                </>
              )}
            </SettingRow>
          )}
          {zip && download && (
            <SettingRow
              title={softBreaks(of)}
              status={
                download.state === "making"
                  ? t("settings.import.apps.preparing")
                  : appDataLine(t, i18n.language, download)
              }
            >
              {download.state === "ready" && !making && <SaveZip orgId={org.id} app={zip} what="files" title={of} />}
              {download.state === "failed" && !making && (
                <Button onClick={() => ask(download.folder)} aria-label={`${t("common.retry")}: ${of}`}>
                  {t("common.retry")}
                </Button>
              )}
            </SettingRow>
          )}
        </SettingRows>
      </Card>
      {picks && (
        <FolderPick
          app={app}
          pending={prepare.isPending}
          error={prepare.error}
          onPick={(folder) => ask(folder, () => setPicks(false))}
          onClose={() => {
            setPicks(false);
            prepare.reset();
          }}
        />
      )}
    </Section>
  );
}

/** One of an app's folders, a level at a time, for a zip of what is in it. */
function FolderPick({
  app,
  pending,
  error,
  onPick,
  onClose,
}: {
  app: string;
  pending: boolean;
  error: unknown;
  onPick: (folder: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [inside, setInside] = useState<string | null>(null);
  const list = useWorkspaceAppFolders(org.id, app, inside);
  const folders = list.data?.pages.flatMap((page) => page.folders);
  const above = inside === null ? null : folderAbove(inside);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("workspaceApps.manage.takeFiles.title")}
      subtitle={softBreaks(inside ?? t("workspaceApps.manage.takeFiles.root"))}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogBody>
        {error ? <Alert>{errorText(t, error)}</Alert> : null}
        {inside !== null && (
          <Button variant="link" icon="chevronLeft" className="app-made__all" onClick={() => setInside(above)}>
            {t("workspaceApps.manage.takeFiles.up", {
              folder: above === null ? t("workspaceApps.manage.takeFiles.root") : folderName(above),
            })}
          </Button>
        )}
        {folders ? (
          folders.length > 0 ? (
            <SettingRows dialog>
              {folders.map((folder) => (
                <SettingRow
                  key={folder}
                  title={softBreaks(folderName(folder), "_. -")}
                  onOpen={() => setInside(folder)}
                />
              ))}
            </SettingRows>
          ) : (
            <EmptyState size="inline" title={t("workspaceApps.manage.takeFiles.none")} />
          )
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <LoadingList count={4} avatar={false} />
        )}
        {list.hasNextPage && (
          <Button className="app-made__all" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {t("drive.loadMore")}
          </Button>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          disabled={inside === null}
          loading={pending}
          onClick={() => inside !== null && onPick(inside)}
        >
          {t("workspaceApps.manage.takeFiles.this")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
