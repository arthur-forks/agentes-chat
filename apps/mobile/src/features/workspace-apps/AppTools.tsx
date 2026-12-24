import {
  useDecideAppTool,
  useWorkspaceAppTools,
  type WorkspaceAppTool,
  type WorkspaceAppWithTools,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { appToolChoices, appToolKindWords } from "@agenteschat/client/lib/workspace-app-tools";
import { useTranslation } from "react-i18next";
import {
  AppMark,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { connectorsHref } from "../connectors/nav";
import { SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { WhoCanUse } from "./AppAccess";

const MARK = 30;

/** The workspace's own apps, in Settings › Apps, each opening its tools, as the web's. */
export function AppsMadeHere({ apps }: { apps: readonly WorkspaceAppWithTools[] }) {
  const { t } = useTranslation();
  return (
    <>
      <GroupedHeader>{t("workspaceApps.made")}</GroupedHeader>
      <GroupedList>
        {apps.map(({ id, name, ownerName, offered, tools: total }) => (
          <GroupedRow
            key={id}
            leading={<AppMark color={workspaceAppColor(id)} name={name} size={MARK} />}
            label={name}
            labelLines={0}
            sub={[ownerName, total > 0 ? t("workspaceApps.tools.offeredOf", { offered, total }) : null]
              .filter(Boolean)
              .join(" · ")}
            subLines={0}
            chevron
            onPress={() => router.push(connectorsHref(`/made/${id}`) as never)}
          />
        ))}
      </GroupedList>
    </>
  );
}

/** An app made here: who can use it, what it asks and its tools for agents (`AppTools`), pushed over the list of apps. */
export function AppToolsScreen({ app }: { app: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data } = useWorkspaceAppTools(orgId, app);
  return (
    <SettingsPage title={data?.app.name ?? ""}>
      <WhoCanUse app={app} />
      <GroupedHeader>{t("workspaceApps.tools.title")}</GroupedHeader>
      <AppTools orgId={orgId} app={app} />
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
