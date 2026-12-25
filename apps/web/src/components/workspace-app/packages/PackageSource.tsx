import type { WorkspaceAppPackageLook } from "@agenteschat/client";
import { formatBytes } from "@agenteschat/client/lib/files";
import { FILES_SHOWN, type VersionFolder, versionFolders } from "@agenteschat/client/lib/workspace-app-versions";
import { Button, GroupHeading, List, SearchInput } from "@agenteschat/ui";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { softBreaks } from "@/lib/soft-breaks";
import { Lines } from "../versions/VersionFilePage";
import "../workspace-app.css";

/** The source of an App package that isn't kept yet, inside the dialog that imports it: its files, or one of them. */
export function PackageSource({
  files,
  path,
  onOpen,
}: {
  files: WorkspaceAppPackageLook["files"];
  /** The file that is open. Null: the list of them. */
  path: string | null;
  onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [find, setFind] = useState("");
  const listed = useMemo(() => files.map(({ path, size }) => ({ path, size, change: null })), [files]);
  const file = useMemo(() => {
    const found = files.find((one) => one.path === path);
    return found && { path: found.path, now: { version: 0, ...found }, before: null };
  }, [files, path]);
  if (file)
    return (
      <section>
        <GroupHeading level={3} title={softBreaks(file.path, "/._-")} />
        <Lines file={file} compared={false} />
      </section>
    );
  const folders = versionFolders(listed, { find });
  return (
    <>
      <section>
        <GroupHeading level={3} title={t("workspaceApps.package.allFiles")} count={files.length} />
        <SearchInput
          value={find}
          onChange={(event) => setFind(event.target.value)}
          onClear={() => setFind("")}
          aria-label={t("workspaceApps.versions.find")}
          placeholder={t("workspaceApps.versions.find")}
          clearLabel={t("filters.clearSearch")}
        />
      </section>
      {folders.length === 0 && <p className="app-ver__quiet">{t("workspaceApps.versions.noFiles")}</p>}
      {folders.map((folder) => (
        <Folder key={folder.path} folder={folder} onOpen={onOpen} />
      ))}
    </>
  );
}

function Folder({ folder: { path, files }, onOpen }: { folder: VersionFolder; onOpen: (path: string) => void }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const title = path || t("workspaceApps.versions.root");
  // One more than what shows needs no button of its own.
  const shown = all || files.length <= FILES_SHOWN + 1 ? files : files.slice(0, FILES_SHOWN);
  return (
    <section aria-label={title}>
      <GroupHeading level={4} title={softBreaks(title, "/")} count={files.length} />
      <List>
        {shown.map((file) => (
          <div key={file.path} className="ac-list__row app-listed app-ver__file">
            <Button variant="bare" className="app-listed__name app-pack__open" onClick={() => onOpen(file.path)}>
              {softBreaks(file.name, "._-")}
            </Button>
            <span className="app-ver__quiet">{formatBytes(i18n.language, file.size)}</span>
          </div>
        ))}
      </List>
      {shown.length < files.length && (
        <Button className="app-ver__more" size="sm" onClick={() => setAll(true)}>
          {t("workspaceApps.versions.showAll", { count: files.length })}
        </Button>
      )}
    </section>
  );
}
