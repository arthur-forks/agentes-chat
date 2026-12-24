import {
  useDecideAppTool,
  useWorkspaceApprovalsLevel,
  useWorkspaceAppTools,
  type WorkspaceAppTool,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  isManaged,
  isPausedHere,
  type MadeHere,
  madeHereLine,
  madeHereList,
} from "@agenteschat/client/lib/workspace-app-states";
import { appToolChoices, appToolKindWords, asksNobodyLine } from "@agenteschat/client/lib/workspace-app-tools";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  AppMark,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  ROW_TILE,
  SearchField,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appManageHref } from "../links/logic";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { SeeAll } from "./AppReach";

/**
 * The workspace's own apps, in Settings › Apps, as the web's (ADR 0401 §5, ADR 0408 §11): every one for whoever manages
 * them, else my own, each opening its page, and the Connectors that others made and I may use, which open nothing. The
 * Archived ones are apart, under the rest.
 */
export function AppsMadeHere({ apps }: { apps: MadeHere[] }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const { org } = useOrg();
  const { asked, long, folds, acting, archived } = madeHereList(apps, { query, all });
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
      {acting.length + archived.length === 0 ? (
        <EmptyState size="inline" title={t("common.noMatch", { q: asked })} />
      ) : null}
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
      {folds && !all ? <SeeAll count={apps.length} onPress={() => setAll(true)} /> : null}
      {can(org, "manage_apps") ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow
              label={t("workspaceApps.activity.everyApp")}
              chevron
              onPress={() => router.push("/app-executions")}
            />
          </GroupedList>
        </>
      ) : null}
    </>
  );
}

function MadeRow({ app }: { app: MadeHere }) {
  const { t } = useTranslation();
  const { id, handle, name, description } = app;
  const managed = isManaged(app);
  const facts = [
    managed && app.draft && t("workspaceApps.draft"),
    isPausedHere(app) && t("workspaceApps.paused"),
    managed && app.asks && t("workspaceApps.share.waiting"),
    madeHereLine(t, app),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <GroupedRow
      leading={<AppMark color={workspaceAppColor(id)} name={name} size={ROW_TILE} />}
      label={name}
      labelLines={0}
      subLines={0}
      {...(description ? { sub: description, belowText: facts } : { sub: facts })}
      {...(managed ? { chevron: true, onPress: () => router.push(appManageHref(handle)) } : {})}
    />
  );
}

/**
 * What agents may be given of an app's tools (ADR 0409 §2), as on the web: each one's title in the app's words, what it
 * may do and which agents have it, and at the row's end whether it is offered and asks, changed in the row and saved at
 * once. The app's owner reads and takes back what is offered; of an Archived one, everyone only takes back.
 */
export function AppTools({ app, archived }: { app: string; archived: boolean }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data, isError, refetch } = useWorkspaceAppTools(orgId, app);
  const level = useWorkspaceApprovalsLevel(orgId);
  if (!data) return isError ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={3} />;
  if (data.tools.length + data.pageOnly.length === 0)
    return <EmptyState size="inline" title={t("workspaceApps.tools.none")} />;
  const alone = asksNobodyLine(
    t,
    data.tools.flatMap(({ offered, choice }) => (offered ? [choice] : [])),
    level,
  );
  return (
    <>
      {data.tools.length > 0 ? (
        <>
          <GroupedList>
            {data.tools.map((tool) => (
              <ToolRow key={tool.tool} orgId={orgId} app={app} tool={tool} manages={data.manages && !archived} />
            ))}
          </GroupedList>
          <GroupedFooter>{t(data.manages ? "workspaceApps.tools.hint" : "workspaceApps.tools.ask")}</GroupedFooter>
          {alone ? <GroupedFooter>{alone}</GroupedFooter> : null}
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
  search: { paddingBottom: SPACE[2] },
});
