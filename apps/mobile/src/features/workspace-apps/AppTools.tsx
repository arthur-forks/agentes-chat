import {
  type ManagedWorkspaceApp,
  useDecideAppTool,
  useManagedApps,
  useWorkspaceAppTools,
  type WorkspaceAppTool,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { managedAppLine } from "@agenteschat/client/lib/workspace-app-states";
import { appToolChoices, appToolKindWords } from "@agenteschat/client/lib/workspace-app-tools";
import { appsNamed } from "@agenteschat/client/lib/workspace-apps";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  AppMark,
  Button,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SearchField,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { connectorsHref } from "../connectors/nav";
import { SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { WhoCanUse } from "./AppAccess";
import { Running } from "./AppState";

const MARK = 30;

/** More than these are found by their name, or listed on a press. */
const INLINE = 10;

/**
 * The workspace's own apps, in Settings › Apps, as the web's (ADR 0401 §9): every one for whoever manages them, else my
 * own, each opening its page. The Archived ones are apart, under the rest.
 */
export function AppsMadeHere({ apps }: { apps: ManagedWorkspaceApp[] }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const long = apps.length > INLINE;
  const asked = query.trim();
  const found = long && asked ? appsNamed(apps, asked) : apps;
  const shown = long && !asked && !all ? found.slice(0, INLINE) : found;
  const archived = shown.filter(({ standing }) => standing.state === "archived");
  const acting = shown.filter((app) => !archived.includes(app));
  const more = long && !asked && !all;
  return (
    <>
      <GroupedHeader>{t("workspaceApps.made")}</GroupedHeader>
      {long ? (
        <View style={styles.search}>
          <SearchField
            value={query}
            onChangeText={setQuery}
            placeholder={t("connectors.search")}
            accessibilityLabel={t("connectors.search")}
          />
        </View>
      ) : null}
      {found.length === 0 ? <EmptyState size="inline" title={t("connectors.empty", { q: asked })} /> : null}
      {acting.length > 0 ? (
        <GroupedList>
          {acting.map((app) => (
            <MadeRow key={app.id} app={app} />
          ))}
        </GroupedList>
      ) : null}
      {archived.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.archived")}</GroupedHeader>
          <GroupedList>
            {archived.map((app) => (
              <MadeRow key={app.id} app={app} />
            ))}
          </GroupedList>
        </>
      ) : null}
      {more ? (
        <View style={styles.more}>
          <Button
            variant="text"
            label={t("connectors.personal.seeAll", { count: apps.length })}
            onPress={() => setAll(true)}
          />
        </View>
      ) : null}
    </>
  );
}

function MadeRow({ app }: { app: ManagedWorkspaceApp }) {
  const { t } = useTranslation();
  const { id, name, draft, asks, standing } = app;
  const said = [
    draft && t("workspaceApps.draft"),
    standing.state === "paused" && t("workspaceApps.paused"),
    asks && t("workspaceApps.share.waiting"),
    managedAppLine(t, app),
  ];
  return (
    <GroupedRow
      leading={<AppMark color={workspaceAppColor(id)} name={name} size={MARK} />}
      label={name}
      labelLines={0}
      sub={said.filter(Boolean).join(" · ")}
      subLines={0}
      chevron
      onPress={() => router.push(connectorsHref(`/made/${id}`) as never)}
    />
  );
}

/** An app made here: whether it runs, who can use it, what it asks and its tools for agents (`AppTools`), pushed over the list of apps. */
export function AppToolsScreen({ app }: { app: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data, isError, refetch } = useManagedApps(orgId);
  const made = data?.find(({ id }) => id === app);
  return (
    <SettingsPage title={made?.name ?? ""}>
      {made ? (
        <>
          <Running app={made} />
          {made.standing.state === "archived" ? null : (
            <>
              <WhoCanUse app={app} />
              <GroupedHeader>{t("workspaceApps.tools.title")}</GroupedHeader>
              <AppTools orgId={orgId} app={app} />
            </>
          )}
        </>
      ) : data ? (
        <EmptyState size="inline" title={t("workspaceApps.states.gone.title")} />
      ) : isError ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={3} />
      )}
    </SettingsPage>
  );
}

/**
 * What agents may be given of an app's tools (ADR 0409 §2), as on the web: each one's title in the app's words, what it
 * may do and which agents have it, and at the row's end whether it is offered and asks, changed in the row and saved at
 * once. The app's owner reads and takes back what is offered.
 */
export function AppTools({ orgId, app }: { orgId: string; app: string }) {
  const { t } = useTranslation();
  const { data, isError, refetch } = useWorkspaceAppTools(orgId, app);
  if (!data) return isError ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={3} />;
  if (data.tools.length + data.pageOnly.length === 0)
    return <EmptyState size="inline" title={t("workspaceApps.tools.none")} />;
  return (
    <>
      {data.tools.length > 0 ? (
        <>
          <GroupedList>
            {data.tools.map((tool) => (
              <ToolRow key={tool.tool} orgId={orgId} app={app} tool={tool} manages={data.manages} />
            ))}
          </GroupedList>
          <GroupedFooter>{t(data.manages ? "workspaceApps.tools.hint" : "workspaceApps.tools.ask")}</GroupedFooter>
        </>
      ) : (
        <EmptyState size="inline" title={t("workspaceApps.tools.none")} />
      )}
      {data.pageOnly.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.tools.pageOnly")}</GroupedHeader>
          <GroupedList>
            {data.pageOnly.map((tool) => (
              <GroupedRow key={tool.tool} label={tool.title} labelLines={0} />
            ))}
          </GroupedList>
        </>
      ) : null}
    </>
  );
}

const OFF = "off";

function ToolRow({
  orgId,
  app,
  tool,
  manages,
}: {
  orgId: string;
  app: string;
  tool: WorkspaceAppTool;
  manages: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { agentById } = useDirectory();
  const decide = useDecideAppTool(orgId, app);
  const words = (choice: WorkspaceAppTool["choice"] | typeof OFF) =>
    choice === OFF ? t("workspaceApps.tools.off") : t(`workspaceApps.tools.choice.${choice}`);
  const now = tool.offered ? tool.choice : OFF;
  const pick = async () => {
    const choices = appToolChoices(tool);
    const picked = await pickOne({
      title: tool.title,
      value: now,
      options: [OFF, ...(manages ? choices : [tool.choice])].map((key) => ({ key, label: words(key as typeof now) })),
    });
    const approval = choices.find((choice) => choice === picked);
    if (picked === null || picked === now) return;
    decide.mutate(
      { tool: tool.tool, kind: tool.kind, offered: approval !== undefined, ...(approval ? { approval } : {}) },
      { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) },
    );
  };
  const { count, ids } = tool.agents;
  const having = [
    ...ids.flatMap((id) => agentById.get(id)?.name ?? []),
    ...(count > ids.length ? [t("workspaceApps.tools.moreAgents", { count: count - ids.length })] : []),
  ];
  const kind = appToolKindWords(t, tool.kind);
  return (
    <GroupedRow
      label={tool.title}
      labelLines={0}
      hint={{ name: t("common.about", { label: tool.title }), text: tool.description }}
      status={count > 0 ? `${kind} · ${t("workspaceApps.tools.agents", { count })}` : kind}
      subLines={0}
      {...(having.length > 0 ? { belowText: having.join(", ") } : {})}
      value={words(now)}
      wholeValue
      {...(manages || tool.offered ? { menu: true, disabled: decide.isPending, onPress: () => void pick() } : {})}
    />
  );
}

const styles = StyleSheet.create({
  more: { alignItems: "flex-start", paddingTop: SPACE[2] },
  search: { paddingBottom: SPACE[2] },
});
