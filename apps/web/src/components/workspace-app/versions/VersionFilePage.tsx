import { useWorkspaceAppVersionFile, type WorkspaceAppVersionFile } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import { fileDiff, ROWS_SHOWN, sideRows } from "@agenteschat/client/lib/workspace-app-versions";
import { Button, Diff, EmptyState, Icon, PageHeader, Segmented } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { softBreaks } from "@/lib/soft-breaks";
import "./versions.css";

interface Shown {
  app: string;
  version: number;
  path: string;
  against?: number;
}

/** One file of a Version's source: what changed in it, or as it is. Its lines wrap. */
export function VersionFilePage({ app, version, path, against }: Shown) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: file, error, refetch } = useWorkspaceAppVersionFile(org.id, app, version, { path, against });
  const title = t("workspaceApps.versions.one", { version });
  usePageTitle([path, title, file?.app.name]);
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/app-versions/$app/$version"
        params={{ orgId: org.id, app, version }}
        search={against === undefined ? {} : { against }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {title}
      </Link>
      {file ? (
        <File file={file} />
      ) : (
        <>
          <PageHeader title={softBreaks(path, "/._-")} />
          {!error ? (
            <LoadingList count={8} avatar={false} />
          ) : isGone(error) ? (
            <EmptyState size="page" title={t("errors.said.gone")} />
          ) : (
            <ErrorState error={error} onRetry={() => void refetch()} />
          )}
        </>
      )}
    </div>
  );
}

function File({ file }: { file: WorkspaceAppVersionFile }) {
  const { t, i18n } = useTranslation();
  const { path, now, before, against } = file;
  const [as, setAs] = useState<"against" | "alone">("against");
  const compared = against !== null && as === "against";
  const size = (now ?? before)?.size;
  return (
    <>
      <PageHeader title={softBreaks(path, "/._-")} meta={size === undefined ? "" : formatBytes(i18n.language, size)} />
      {against !== null && (
        <Segmented
          label={t("workspaceApps.versions.compare")}
          value={as}
          onValueChange={setAs}
          options={[
            { value: "against", label: t("workspaceApps.versions.against", { version: against }) },
            { value: "alone", label: t("workspaceApps.versions.asItIs") },
          ]}
        />
      )}
      <Lines key={as} file={file} compared={compared} />
    </>
  );
}

function Lines({ file: { path, now, before }, compared }: { file: WorkspaceAppVersionFile; compared: boolean }) {
  const { t } = useTranslation();
  const [most, setMost] = useState(ROWS_SHOWN);
  const rows = useMemo(() => (compared ? fileDiff(before, now) : now && sideRows(now)), [compared, before, now]);
  if (!compared && !now) return <p className="app-ver__quiet">{t("workspaceApps.versions.wasNot")}</p>;
  if (!rows) return <p className="app-ver__quiet">{t("workspaceApps.versions.notText")}</p>;
  if (compared && rows.every(({ kind }) => kind === "same" || kind === "fold"))
    return <p className="app-ver__quiet">{t("workspaceApps.versions.sameFile")}</p>;
  const cut = now?.cut || (compared && before?.cut);
  return (
    <>
      <Diff
        code
        aria-label={path}
        lines={rows.slice(0, most)}
        addedLabel={t("proposals.added")}
        removedLabel={t("proposals.removed")}
        folded={(count) => t("proposals.sameLines", { count })}
      />
      {most < rows.length ? (
        <Button className="app-ver__more" onClick={() => setMost(most + ROWS_SHOWN)}>
          {t("workspaceApps.versions.showMore")}
        </Button>
      ) : (
        cut && <p className="app-ver__quiet">{t("workspaceApps.versions.cut")}</p>
      )}
    </>
  );
}
