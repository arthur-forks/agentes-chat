import {
  type AgentAppWorkChange,
  type AppAgentLevel,
  useAgentAppWork,
  useChangeAgentAppWork,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AppWorkRow, appWorkRows, WORK_SHARES } from "@agenteschat/client/lib/workspace-app-agents";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, Card, Meter, Select, SettingNote, SettingRow, SettingRows, Switch } from "@agenteschat/ui";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { CardHead, useAgentEdit } from "./context";

/**
 * The Workspace apps that may give the agent work (ADR 0409 §12): whoever manages it switches each on, says how much of its
 * budget the app may spend and how far the agent may go. Saved at once, outside the page's save bar; everyone else reads
 * it. Nothing while no app may.
 */
export function AppWorkCard() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const toast = useToast();
  const work = useAgentAppWork(org.id, agent.id);
  const { mutate, isPending } = useChangeAgentAppWork(org.id, agent.id);
  const { data } = work;
  const title = t("settings.workspaceApps.title");
  if (!data && work.isError)
    return (
      <Card as="section" className="agp-card" aria-labelledby="agp-app-work">
        <CardHead id="agp-app-work" icon="apps" title={title} />
        <ErrorState error={work.error} onRetry={() => void work.refetch()} />
      </Card>
    );
  if (!data || data.apps.length === 0) return null;
  const locked = !data.manages || isPending;
  const save = (app: string, change: AgentAppWorkChange) =>
    mutate({ app, ...change }, { onError: (error) => toast.show(errorText(t, error), "error") });
  return (
    <Card as="section" className="agp-card" aria-labelledby="agp-app-work">
      <CardHead
        id="agp-app-work"
        icon="apps"
        title={title}
        hint={{ name: t("common.about", { label: title }), text: t("workspaceApps.work.hint") }}
      />
      <SettingRows>
        {appWorkRows(t, i18n.language, data).map((row) => (
          <Fragment key={row.id}>
            <SettingRow
              title={row.name}
              lead={<AppMark color={workspaceAppColor(row.id)} name={row.name} size={20} />}
              status={row.waits ? t("workspaceApps.work.waits") : undefined}
            >
              <Switch checked={row.isOn} disabled={locked} onCheckedChange={(isOn) => save(row.id, { isOn })} />
            </SettingRow>
            {row.isOn && <Terms row={row} locked={locked} onChange={(change) => save(row.id, change)} />}
          </Fragment>
        ))}
      </SettingRows>
      {data.onPlan && (
        <SettingNote icon="info" quiet>
          {t("workspaceApps.work.onPlan")}
        </SettingNote>
      )}
    </Card>
  );
}

/** What an app that is on may do with the agent. */
function Terms({
  row,
  locked,
  onChange,
}: {
  row: AppWorkRow;
  locked: boolean;
  onChange: (change: AgentAppWorkChange) => void;
}) {
  const { t } = useTranslation();
  const share = t("workspaceApps.work.share");
  const level = t("workspaceApps.work.level");
  return (
    <>
      <SettingRow
        nested
        title={share}
        under={
          row.line && (
            <>
              <Meter value={row.percent ?? 0} max={100} label={`${share}: ${row.name}`} />
              <span className="small muted tabular">{row.line}</span>
            </>
          )
        }
      >
        <Select
          size="sm"
          aria-label={`${share}: ${row.name}`}
          value={String(row.share)}
          disabled={locked}
          options={WORK_SHARES.map((value) => ({ value: String(value), label: `${value}%` }))}
          onValueChange={(value) => onChange({ share: Number(value) })}
        />
      </SettingRow>
      <SettingRow nested title={level} status={row.level === "act" ? t("workspaceApps.work.actLine") : undefined}>
        {row.levels.length > 1 ? (
          <Select
            size="sm"
            aria-label={`${level}: ${row.name}`}
            value={row.level}
            disabled={locked}
            options={row.levels.map((value) => ({ value, label: t(`workspaceApps.work.${value}`) }))}
            onValueChange={(value: AppAgentLevel) => onChange({ level: value })}
          />
        ) : (
          <span className="small muted">{t(`workspaceApps.work.${row.level}`)}</span>
        )}
      </SettingRow>
    </>
  );
}
