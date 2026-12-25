import { useWorkspaceAppVersion, useWorkspaceAppVersions, type WorkspaceAppVersion } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import { relativeTime } from "@agenteschat/client/lib/format";
import { appToolKindWords } from "@agenteschat/client/lib/workspace-app-tools";
import {
  changeWord,
  FILES_SHOWN,
  goLiveLabel,
  type VersionFile,
  versionBy,
  versionFolders,
  versionParts,
  versionsBeside,
} from "@agenteschat/client/lib/workspace-app-versions";
import {
  Button,
  EmptyState,
  GroupHeading,
  Icon,
  List,
  PageHeader,
  SearchInput,
  Segmented,
  Select,
} from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { softBreaks } from "@/lib/soft-breaks";
import { ExportPackage } from "../dialogs";
import { GoLive } from "./GoLive";
import { VersionChip, VersionParts } from "./VersionParts";

interface Shown {
  app: string;
  number: number;
  /** The Version it is compared with, where the person picked one: else the live one. */
  against?: number;
}

/**
 * A Version read from the top (ADR 0403 §13): what changed, with what has to be approved first, what agents are told, its
 * npm packages and its source by folder. What it needs (§13, 2) comes after what changed, once an app can need anything.
 */
export function AppVersionPage({ app, number, against }: Shown) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data: version, error, refetch } = useWorkspaceAppVersion(org.id, app, number, { against });
  const [going, setGoing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const title = t("workspaceApps.versions.one", { version: number });
  usePageTitle([title, version?.app.name]);
  const back = (
    <Link to="/org/$orgId/app-versions/$app" params={{ orgId: org.id, app }} className="ac-back">
      <Icon name="chevronLeft" />
      {version ? t("workspaceApps.versions.of", { name: version.app.name }) : t("workspaceApps.versions.title")}
    </Link>
  );
  if (!version)
    return (
      <div className="page page--list">
        {back}
        <PageHeader title={title} />
        {!error ? (
          <LoadingList count={6} avatar={false} />
        ) : isGone(error) ? (
          <EmptyState size="page" title={t("errors.said.gone")} />
        ) : (
          <ErrorState error={error} onRetry={() => void refetch()} />
        )}
      </div>
    );
  const label = goLiveLabel(t, version);
  const { state, message, createdAt } = version.version;
  return (
    <div className="page page--list">
      {back}
      <PageHeader
        title={title}
        count={<VersionChip state={state} />}
        meta={[versionBy(t, version.version), relativeTime(t, i18n.language, createdAt)].filter(Boolean).join(" · ")}
        actions={
          (label || version.tries || version.manages) && (
            <>
              {version.manages && (
                <Button icon="download" onClick={() => setExporting(true)}>
                  {t("workspaceApps.package.export")}
                </Button>
              )}
              {version.tries && (
                <Button asChild>
                  <Link
                    to="/org/$orgId/app-tests/$app/$version/$"
                    params={{ orgId: org.id, app: version.app.handle, version: number, _splat: "" }}
                  >
                    {t("workspaceApps.test.open")}
                  </Link>
                </Button>
              )}
              {label && (
                <Button variant="primary" onClick={() => setGoing(true)}>
                  {label}
                </Button>
              )}
            </>
          )
        }
      />
      <p className="app-ver__said">{message}</p>
      <div className="ac-groups">
        <Changed version={version} picked={against} />
        <Told version={version} />
        <Packages version={version} />
        <Source version={version} against={against} />
      </div>
      {going && <GoLive app={app} version={number} here onClose={() => setGoing(false)} />}
      {exporting && <ExportPackage app={version.app} version={number} onClose={() => setExporting(false)} />}
    </div>
  );
}

function Changed({ version, picked }: { version: WorkspaceAppVersion; picked?: number }) {
  const { t, i18n } = useTranslation();
  const files = version.files.filter(({ change }) => change);
  const { parts, same } = versionParts(t, i18n.language, version);
  return (
    <section aria-labelledby="app-ver-changed">
      <GroupHeading
        id="app-ver-changed"
        title={t("workspaceApps.versions.whatChanged")}
        aside={<Compare version={version} />}
      />
      <div className="app-ver__parts">
        <VersionParts parts={parts} request={version.request} />
        {same && <p className="app-ver__quiet">{same}</p>}
        {files.length > 0 && <Files version={version} files={files} against={picked} />}
      </div>
    </section>
  );
}

/** Which Version it is compared with, of the newest ones. */
function Compare({ version }: { version: WorkspaceAppVersion }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const { against, live } = version;
  const app = version.app.handle;
  const numbers = versionsBeside(version, useWorkspaceAppVersions(org.id, app).data?.pages);
  if (numbers.length === 0) return null;
  return (
    <Select
      size="sm"
      aria-label={t("workspaceApps.versions.compare")}
      placeholder={t("workspaceApps.versions.compare")}
      value={against === null ? undefined : String(against)}
      options={numbers.map((one) => ({
        value: String(one),
        label: t("workspaceApps.versions.against", { version: one }),
        ...(one === live ? { description: t("workspaceApps.versions.state.live") } : {}),
      }))}
      onValueChange={(one) =>
        void navigate({
          to: "/org/$orgId/app-versions/$app/$version",
          params: { orgId: org.id, app, version: version.version.number },
          search: Number(one) === live ? {} : { against: Number(one) },
          replace: true,
        })
      }
    />
  );
}

function Told({ version: { description, tools, skills } }: { version: WorkspaceAppVersion }) {
  const { t } = useTranslation();
  const offered = tools.filter(({ agents }) => agents);
  return (
    <section aria-labelledby="app-ver-told">
      <GroupHeading id="app-ver-told" title={t("workspaceApps.versions.told")} />
      <div className="app-ver__parts">
        <p className="app-ver__line">{description}</p>
        {offered.length === 0 ? (
          <p className="app-ver__quiet">{t("workspaceApps.tools.none")}</p>
        ) : (
          <List>
            {offered.map((tool) => (
              <div key={tool.name} className="ac-list__row app-ver__row">
                <b className="app-ver__name">{softBreaks(tool.title, "._")}</b>
                <span className="app-ver__message">{tool.description}</span>
                <span className="app-ver__quiet">
                  {appToolKindWords(t, tool.does)} · {t(`workspaceApps.tools.choice.${tool.asks}`)}
                </span>
              </div>
            ))}
          </List>
        )}
        {skills.length > 0 && (
          <List>
            {skills.map((skill) => (
              <div key={skill.name} className="ac-list__row app-ver__row">
                <b className="app-ver__name">
                  {t("workspaceApps.versions.item", {
                    kind: t("workspaceApps.versions.kind.skill"),
                    name: skill.name,
                  })}
                </b>
                <span className="app-ver__message">{skill.description}</span>
              </div>
            ))}
          </List>
        )}
      </div>
    </section>
  );
}

function Packages({ version: { packages, packagesMore } }: { version: WorkspaceAppVersion }) {
  const { t } = useTranslation();
  if (packages.length === 0) return null;
  return (
    <section aria-labelledby="app-ver-packages">
      <GroupHeading id="app-ver-packages" title={t("workspaceApps.versions.packages")} count={packages.length} />
      <ul className="app-ver__packages">
        {packages.map(({ name, version }) => (
          <li key={name}>
            {softBreaks(name, "/-")} <span className="app-ver__quiet">{version}</span>
          </li>
        ))}
      </ul>
      {packagesMore > 0 && (
        <p className="app-ver__quiet">{t("workspaceApps.versions.packagesMore", { count: packagesMore })}</p>
      )}
    </section>
  );
}

function Source({ version, against }: { version: WorkspaceAppVersion; against?: number }) {
  const { t } = useTranslation();
  const [find, setFind] = useState("");
  const [only, setOnly] = useState<"all" | "changed">("all");
  const folders = versionFolders(version.files, { find, changed: only === "changed" });
  const changes = version.files.some(({ change }) => change);
  return (
    <section aria-labelledby="app-ver-source">
      <GroupHeading
        id="app-ver-source"
        title={t("workspaceApps.versions.source")}
        count={version.files.filter(({ change }) => change !== "removed").length}
      />
      <div className="app-ver__parts">
        <div className="app-ver__bar">
          <SearchInput
            value={find}
            onChange={(event) => setFind(event.target.value)}
            onClear={() => setFind("")}
            aria-label={t("workspaceApps.versions.find")}
            placeholder={t("workspaceApps.versions.find")}
            clearLabel={t("filters.clearSearch")}
          />
          {changes && (
            <Segmented
              label={t("workspaceApps.versions.source")}
              value={only}
              onValueChange={setOnly}
              options={[
                { value: "all", label: t("workspaceApps.versions.all") },
                { value: "changed", label: t("workspaceApps.versions.changedOnly") },
              ]}
            />
          )}
        </div>
        {folders.length === 0 && (
          <p className="app-ver__quiet">
            {t(find ? "workspaceApps.versions.noFiles" : "workspaceApps.versions.noChanged")}
          </p>
        )}
        {folders.map(({ path, files }) => (
          <section key={path} aria-label={path || t("workspaceApps.versions.root")}>
            <GroupHeading
              level={3}
              title={path ? softBreaks(path, "/") : t("workspaceApps.versions.root")}
              count={files.length}
            />
            <Files version={version} files={files} against={against} />
          </section>
        ))}
      </div>
    </section>
  );
}

/** Files, each a link to its page: the first ones, and the rest once asked for. */
function Files({
  version: { app, version },
  files,
  against,
}: {
  version: WorkspaceAppVersion;
  /** Each by its `name`, where its folder is said already. */
  files: readonly (VersionFile & { name?: string })[];
  against?: number;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const [all, setAll] = useState(false);
  // One more than what shows needs no button of its own.
  const shown = all || files.length <= FILES_SHOWN + 1 ? files : files.slice(0, FILES_SHOWN);
  return (
    <>
      <List>
        {shown.map((file) => (
          <div key={file.path} className="ac-list__row app-listed app-ver__file">
            <Link
              to="/org/$orgId/app-versions/$app/$version"
              params={{ orgId: org.id, app: app.handle, version: version.number }}
              search={{ file: file.path, ...(against === undefined ? {} : { against }) }}
              className="app-listed__name"
            >
              {softBreaks(file.name ?? file.path, "/._-")}
            </Link>
            <span className="app-ver__quiet">
              {file.change ? changeWord(t, file.change) : formatBytes(i18n.language, file.size)}
            </span>
          </div>
        ))}
      </List>
      {shown.length < files.length && (
        <Button className="app-ver__more" size="sm" onClick={() => setAll(true)}>
          {t("workspaceApps.versions.showAll", { count: files.length })}
        </Button>
      )}
    </>
  );
}
