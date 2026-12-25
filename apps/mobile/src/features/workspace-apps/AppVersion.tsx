import {
  useWorkspaceAppVersion,
  useWorkspaceAppVersionFile,
  useWorkspaceAppVersions,
  type WorkspaceAppVersion,
  type WorkspaceAppVersionFile,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import { relativeTime } from "@agenteschat/client/lib/format";
import { appToolKindWords } from "@agenteschat/client/lib/workspace-app-tools";
import {
  changeWord,
  FILES_SHOWN,
  fileShown,
  goLiveLabel,
  useGoLive,
  type VersionFile,
  type VersionPart,
  versionBy,
  versionFolders,
  versionParts,
  versionState,
  versionsBeside,
} from "@agenteschat/client/lib/workspace-app-versions";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  CodeWords,
  DiffView,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Notice,
  SearchField,
  Segmented,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appRequestHref, appTestHref, appVersionHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { goBack, successHaptic } from "../shared/parts";

/** Which Version of which app, and the one it is compared with where the person picked one: else the live one. */
interface At {
  app: string;
  number: number;
  against?: number;
}

/** A Version, or one of its parts, each a screen of its own on the phone (ADR 0403 §13). */
export function AppVersionRoute({ at, part, file }: { at: At; part?: string; file?: string }) {
  if (file) return <FileScreen at={at} path={file} />;
  if (part === "live") return <GoLiveScreen {...at} />;
  if (part === "told") return <ToldScreen at={at} />;
  if (part === "packages") return <PackagesScreen at={at} />;
  if (part === "source") return <SourceScreen at={at} />;
  return <AppVersionScreen at={at} />;
}

/** A screen about one Version, once it was read: `draw` gets it. */
function OfVersion({
  at: { app, number, against },
  title,
  bottom,
  draw,
}: {
  at: At;
  title: string;
  bottom?: (version: WorkspaceAppVersion) => ReactNode;
  draw: (version: WorkspaceAppVersion) => ReactNode;
}) {
  const { data: version, error, refetch } = useWorkspaceAppVersion(useOrgId(), app, number, { against });
  return (
    <SettingsPage title={title} subtitle={version?.app.name} onRefresh={refetch} bottom={version && bottom?.(version)}>
      {version ? draw(version) : <Unread error={error} retry={() => void refetch()} />}
    </SettingsPage>
  );
}

function Unread({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useTranslation();
  if (!error) return <SkeletonList rows={6} />;
  return isGone(error) ? <EmptyState size="inline" title={t("errors.said.gone")} /> : <LoadFailed onRetry={retry} />;
}

/** Its parts as rows that push, under what changed. What it needs gets its row once an app can need anything. */
function AppVersionScreen({ at }: { at: At }) {
  const { t, i18n } = useTranslation();
  const { app, number } = at;
  const go = (part: "told" | "packages" | "source" | "live") =>
    router.push(appVersionHref(app, number, { part, against: at.against }));
  return (
    <OfVersion
      at={at}
      title={t("workspaceApps.versions.one", { version: number })}
      bottom={(version) => {
        const label = goLiveLabel(t, version);
        if (!label && !version.tries) return null;
        return (
          <View style={styles.acts}>
            {label ? <Button variant="primary" wide label={label} onPress={() => go("live")} /> : null}
            {version.tries ? (
              <Button
                variant="secondary"
                wide
                label={t("workspaceApps.test.open")}
                onPress={() => router.push(appTestHref(app, number))}
              />
            ) : null}
          </View>
        );
      }}
      draw={(version) => {
        const { version: line, packages } = version;
        const stands = versionState(t, line.state);
        const files = version.files.filter(({ change }) => change !== "removed").length;
        const { parts, same } = versionParts(t, i18n.language, version);
        return (
          <>
            <Gap />
            <GroupedList>
              <GroupedRow
                label={line.message}
                labelLines={0}
                sub={[versionBy(t, line), relativeTime(t, i18n.language, line.createdAt)].filter(Boolean).join(" · ")}
                subLines={0}
                {...(stands ? { belowText: stands } : {})}
              />
              <CompareRow at={at} version={version} />
            </GroupedList>
            <Parts parts={parts} request={version.request} />
            {same ? <GroupedFooter>{same}</GroupedFooter> : null}
            <Gap />
            <GroupedList>
              <GroupedRow label={t("workspaceApps.versions.told")} labelLines={0} chevron onPress={() => go("told")} />
              {packages.length > 0 ? (
                <GroupedRow
                  label={t("workspaceApps.versions.packages")}
                  value={String(packages.length)}
                  figure
                  chevron
                  onPress={() => go("packages")}
                />
              ) : null}
              <GroupedRow
                label={t("workspaceApps.versions.source")}
                value={String(files)}
                figure
                chevron
                onPress={() => go("source")}
              />
            </GroupedList>
          </>
        );
      }}
    />
  );
}

/** Which Version it is compared with, of the newest ones. */
function CompareRow({ at, version }: { at: At; version: WorkspaceAppVersion }) {
  const { t } = useTranslation();
  const { against, live } = version;
  const others = versionsBeside(version, useWorkspaceAppVersions(useOrgId(), at.app).data?.pages);
  if (others.length === 0) return null;
  const pick = async () => {
    const picked = await pickOne({
      title: t("workspaceApps.versions.compare"),
      value: String(against ?? ""),
      options: others.map((one) => ({
        key: String(one),
        label: t("workspaceApps.versions.one", { version: one }),
        ...(one === live ? { sub: t("workspaceApps.versions.state.live") } : {}),
      })),
    });
    if (picked === null) return;
    router.setParams({ against: Number(picked) === live ? undefined : picked });
  };
  return (
    <GroupedRow
      label={t("workspaceApps.versions.compare")}
      value={against === null ? "" : t("workspaceApps.versions.one", { version: against })}
      menu
      onPress={() => void pick()}
    />
  );
}

/**
 * What a Version changes, in words: each part a heading over its points. The same before it goes live. Under what it waits
 * for, the app's request that asks for that.
 */
function Parts({
  parts,
  request,
  onChoose,
}: {
  parts: VersionPart[];
  request?: string | null;
  onChoose?: (names: string[], on: boolean) => void;
}) {
  const { t } = useTranslation();
  return parts.map(({ key, title, points, alert, all }) => (
    <View key={key}>
      <GroupedHeader>{title}</GroupedHeader>
      <GroupedList>
        {points.map(({ key, text, notes = [], choice }) => (
          <GroupedRow
            key={key}
            label={text.replaceAll("`", "")}
            labelLines={0}
            {...(alert && !choice ? { labelTone: "amber" as const } : {})}
            {...(choice || notes.length > 0 ? { sub: choice?.label ?? notes.join(" · "), subLines: 0 } : {})}
            {...(choice ? { toggle: choice.on, onPress: () => onChoose?.([choice.name], !choice.on) } : {})}
          />
        ))}
        {all ? (
          <GroupedRow accent label={all.label} labelLines={0} onPress={() => onChoose?.(all.names, true)} />
        ) : null}
        {key === "waits" && request ? (
          <GroupedRow
            label={t("workspaceApps.reach.see")}
            labelLines={0}
            chevron
            onPress={() => router.push(appRequestHref(request))}
          />
        ) : null}
      </GroupedList>
    </View>
  ));
}

/** What changes as a Version goes live, or as an app goes back to one, and its button (ADR 0403 §6). */
function GoLiveScreen({ app, number }: At) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const hand = useGoLive(t, i18n.language, { orgId: useOrgId(), app, number });
  const { label, busy, refused, lead, note } = hand;
  const press = async () => {
    const ended = await hand.press();
    if (!ended) return;
    if (ended.done) {
      successHaptic();
      toast({ title: ended.text, icon: "check" });
    } else if (!ended.open) toast({ title: ended.text, icon: "x" });
    // Whoever left it meanwhile is on another screen by now.
    if (!ended.done || !ended.open) return;
    if (ended.asks) router.replace(appRequestHref(ended.asks));
    else goBack();
  };
  return (
    <SettingsPage
      title={hand.title}
      subtitle={lead ?? undefined}
      locked={busy}
      bottom={
        label ? (
          <Button
            variant="primary"
            wide
            label={label}
            loading={busy}
            disabled={hand.reading}
            onPress={() => void press()}
          />
        ) : undefined
      }
    >
      {hand.version ? (
        <>
          {refused ? (
            <Notice tone="danger" icon="info" style={styles.refused}>
              <Text variant="footnote">
                <CodeWords text={refused} />
              </Text>
            </Notice>
          ) : null}
          <Parts parts={hand.parts} request={hand.version.request} onChoose={hand.choose} />
          {note ? <GroupedFooter>{note}</GroupedFooter> : null}
          <Gap />
          <GroupedList>
            <GroupedRow
              label={t("workspaceApps.versions.readSource")}
              labelLines={0}
              chevron
              onPress={() => router.push(appVersionHref(app, number, { part: "source" }))}
            />
          </GroupedList>
        </>
      ) : (
        <Unread error={hand.error} retry={() => void hand.refetch()} />
      )}
    </SettingsPage>
  );
}

function ToldScreen({ at }: { at: At }) {
  const { t } = useTranslation();
  return (
    <OfVersion
      at={at}
      title={t("workspaceApps.versions.told")}
      draw={({ description, tools, skills }) => {
        const offered = tools.filter(({ agents }) => agents);
        return (
          <>
            <Gap />
            <GroupedList>
              <GroupedRow label={description} labelLines={0} />
            </GroupedList>
            {offered.length > 0 ? (
              <>
                <Gap />
                <GroupedList>
                  {offered.map((tool) => (
                    <GroupedRow
                      key={tool.name}
                      label={tool.title}
                      labelLines={0}
                      sub={tool.description}
                      subLines={0}
                      belowText={`${appToolKindWords(t, tool.does)} · ${t(`workspaceApps.tools.choice.${tool.asks}`)}`}
                    />
                  ))}
                </GroupedList>
              </>
            ) : (
              <GroupedFooter>{t("workspaceApps.tools.none")}</GroupedFooter>
            )}
            {skills.length > 0 ? (
              <>
                <GroupedHeader>{t("workspaceApps.versions.kind.skill")}</GroupedHeader>
                <GroupedList>
                  {skills.map((skill) => (
                    <GroupedRow
                      key={skill.name}
                      label={skill.name}
                      labelLines={0}
                      sub={skill.description}
                      subLines={0}
                    />
                  ))}
                </GroupedList>
              </>
            ) : null}
          </>
        );
      }}
    />
  );
}

function PackagesScreen({ at }: { at: At }) {
  const { t } = useTranslation();
  return (
    <OfVersion
      at={at}
      title={t("workspaceApps.versions.packages")}
      draw={({ packages, packagesMore }) => (
        <>
          <Gap />
          <GroupedList>
            {packages.map(({ name, version }) => (
              <GroupedRow key={name} label={name} labelLines={0} value={version} figure />
            ))}
          </GroupedList>
          {packagesMore > 0 ? (
            <GroupedFooter>{t("workspaceApps.versions.packagesMore", { count: packagesMore })}</GroupedFooter>
          ) : null}
        </>
      )}
    />
  );
}

function SourceScreen({ at }: { at: At }) {
  const { t } = useTranslation();
  const [find, setFind] = useState("");
  const [only, setOnly] = useState("all");
  return (
    <OfVersion
      at={at}
      title={t("workspaceApps.versions.source")}
      draw={(version) => {
        const folders = versionFolders(version.files, { find, changed: only === "changed" });
        return (
          <>
            <View style={styles.bar}>
              <SearchField value={find} onChangeText={setFind} placeholder={t("workspaceApps.versions.find")} />
              {version.files.some(({ change }) => change) ? (
                <Segmented
                  wide
                  value={only}
                  onChange={setOnly}
                  items={[
                    { key: "all", label: t("workspaceApps.versions.all") },
                    { key: "changed", label: t("workspaceApps.versions.changedOnly") },
                  ]}
                />
              ) : null}
            </View>
            {folders.length === 0 ? (
              <GroupedFooter>
                {t(find ? "workspaceApps.versions.noFiles" : "workspaceApps.versions.noChanged")}
              </GroupedFooter>
            ) : null}
            {folders.map(({ path, files }) => (
              <View key={path}>
                <GroupedHeader>{path || t("workspaceApps.versions.root")}</GroupedHeader>
                <Files at={at} files={files} />
              </View>
            ))}
          </>
        );
      }}
    />
  );
}

/** A folder's files, each a row that opens it: the first ones, and the rest once asked for. */
function Files({
  at: { app, number, against },
  files,
}: {
  at: At;
  files: readonly (VersionFile & { name: string })[];
}) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  // One more than what shows needs no row of its own.
  const shown = all || files.length <= FILES_SHOWN + 1 ? files : files.slice(0, FILES_SHOWN);
  return (
    <GroupedList>
      {[
        ...shown.map((file) => (
          <GroupedRow
            key={file.path}
            label={file.name}
            labelLines={0}
            value={file.change ? changeWord(t, file.change) : formatBytes(i18n.language, file.size)}
            chevron
            onPress={() => router.push(appVersionHref(app, number, { file: file.path, against }))}
          />
        )),
        ...(shown.length < files.length
          ? [
              <GroupedRow
                key="all"
                accent
                label={t("workspaceApps.versions.showAll", { count: files.length })}
                onPress={() => setAll(true)}
              />,
            ]
          : []),
      ]}
    </GroupedList>
  );
}

/** How many rows of a file the phone draws at once: each is a view of its own. */
const LINES_SHOWN = 300;

/** One file of its source: what changed in it, or as it is. Its lines wrap. */
function FileScreen({ at: { app, number, against }, path }: { at: At; path: string }) {
  const { t } = useTranslation();
  const { data: file, error, refetch } = useWorkspaceAppVersionFile(useOrgId(), app, number, { path, against });
  const [as, setAs] = useState("against");
  return (
    <SettingsPage title={path.slice(path.lastIndexOf("/") + 1)} subtitle={path}>
      {file ? (
        <>
          {file.against === null ? (
            <Gap />
          ) : (
            <View style={styles.bar}>
              <Segmented
                wide="fit"
                value={as}
                onChange={setAs}
                items={[
                  { key: "against", label: t("workspaceApps.versions.against", { version: file.against }) },
                  { key: "alone", label: t("workspaceApps.versions.asItIs") },
                ]}
              />
            </View>
          )}
          <Lines key={as} file={file} compared={file.against !== null && as === "against"} />
        </>
      ) : (
        <Unread error={error} retry={() => void refetch()} />
      )}
    </SettingsPage>
  );
}

function Lines({ file: { now, before }, compared }: { file: WorkspaceAppVersionFile; compared: boolean }) {
  const { t } = useTranslation();
  const [most, setMost] = useState(LINES_SHOWN);
  const { rows, instead, cut } = useMemo(() => fileShown(t, { now, before }, compared), [t, compared, before, now]);
  return (
    <>
      {instead ? (
        <GroupedFooter>{instead}</GroupedFooter>
      ) : (
        <DiffView lines={rows.slice(0, most)} folded={(count) => t("proposals.sameLines", { count })} />
      )}
      {most < rows.length ? (
        <View style={styles.bar}>
          <Button
            variant="secondary"
            wide
            label={t("workspaceApps.versions.showMore")}
            onPress={() => setMost(most + LINES_SHOWN)}
          />
        </View>
      ) : cut ? (
        <GroupedFooter>{t("workspaceApps.versions.cut")}</GroupedFooter>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  acts: { gap: SPACE[2] },
  bar: { gap: SPACE[2], marginVertical: SPACE[3] },
  refused: { marginTop: SPACE[3] },
});
