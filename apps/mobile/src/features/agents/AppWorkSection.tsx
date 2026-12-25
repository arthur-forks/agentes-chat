import { type Agent, type AgentAppWorkChange, useAgentAppWork, useChangeAgentAppWork } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AppWorkRow, appWorkRows, WORK_SHARES } from "@agenteschat/client/lib/workspace-app-agents";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useTranslation } from "react-i18next";
import { AppMark, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, ROW_TILE, useToast } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";

/**
 * The Workspace apps that may give the agent work (ADR 0409 §12), as the web's card: whoever manages it switches each on,
 * and says how much of its budget the app may spend and how far the agent may go. Nothing while no app may.
 */
export function AppWorkSection({ agent }: { agent: Agent }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const work = useAgentAppWork(orgId, agent.id);
  const { mutate, isPending } = useChangeAgentAppWork(orgId, agent.id);
  const { data } = work;
  const title = t("settings.workspaceApps.title");
  if (!data && work.isError)
    return (
      <>
        <GroupedHeader>{title}</GroupedHeader>
        <LoadFailed busy={work.isFetching} onRetry={() => void work.refetch()} />
      </>
    );
  if (!data || data.apps.length === 0) return null;
  const share = t("workspaceApps.work.share");
  const level = t("workspaceApps.work.level");
  const off = !data.manages || isPending;
  const save = (app: string, change: AgentAppWorkChange) =>
    mutate({ app, ...change }, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) });
  const pickShare = async (row: AppWorkRow) => {
    const picked = await pickOne({
      title: share,
      value: String(row.share),
      options: WORK_SHARES.map((value) => ({ key: String(value), label: `${value}%` })),
    });
    if (picked && Number(picked) !== row.share) save(row.id, { share: Number(picked) });
  };
  const pickLevel = async (row: AppWorkRow) => {
    const picked = await pickOne({
      title: level,
      value: row.level,
      options: row.levels.map((key) => ({ key, label: t(`workspaceApps.work.${key}`) })),
    });
    const next = row.levels.find((one) => one === picked);
    if (next && next !== row.level) save(row.id, { level: next });
  };
  return (
    <>
      <GroupedHeader hint={{ name: t("common.about", { label: title }), text: t("workspaceApps.work.hint") }}>
        {title}
      </GroupedHeader>
      <GroupedList>
        {appWorkRows(t, i18n.language, data).flatMap((row) => [
          <GroupedRow
            key={row.id}
            leading={<AppMark color={workspaceAppColor(row.id)} name={row.name} size={ROW_TILE} />}
            label={row.name}
            labelLines={0}
            {...(row.waits ? { sub: t("workspaceApps.work.waits"), subLines: 0 } : {})}
            toggle={row.isOn}
            disabled={off}
            onPress={() => save(row.id, { isOn: !row.isOn })}
          />,
          ...(row.isOn
            ? [
                <GroupedRow
                  key={`share ${row.id}`}
                  label={share}
                  labelLines={0}
                  {...(row.line ? { sub: row.line, subLines: 0 } : {})}
                  value={`${row.share}%`}
                  menu={data.manages}
                  disabled={off}
                  onPress={() => void pickShare(row)}
                />,
                <GroupedRow
                  key={`level ${row.id}`}
                  label={level}
                  labelLines={0}
                  {...(row.level === "act" ? { sub: t("workspaceApps.work.actLine"), subLines: 0 } : {})}
                  value={t(`workspaceApps.work.${row.level}`)}
                  wholeValue
                  {...(row.levels.length > 1
                    ? { menu: data.manages, disabled: off, onPress: () => void pickLevel(row) }
                    : {})}
                />,
              ]
            : []),
        ])}
      </GroupedList>
      {data.onPlan ? <GroupedFooter>{t("workspaceApps.work.onPlan")}</GroupedFooter> : null}
    </>
  );
}
