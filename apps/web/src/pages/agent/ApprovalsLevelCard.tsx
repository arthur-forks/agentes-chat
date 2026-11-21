import { useSettings, useUpdateAgent } from "@agenteschat/client";
import { followsWorkspace, shownApprovalsLevel } from "@agenteschat/client/lib/approvals-level";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { agentRiskTolerance, workspaceUnaskedRisks } from "@agenteschat/client/lib/risk-tolerance";
import { Card, SettingsSection, Switch } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApprovalsLevelDialog } from "@/components/ApprovalsLevelDialog";
import { PrefRow } from "@/components/NoticePrefs";
import { useOrg } from "@/components/org-context";
import { RiskRows, riskSummary } from "@/components/RiskTolerance";
import { useAgentEdit } from "./context";

/**
 * Ferramentas e acesso → Aprovações (ADR 0173): how much the agent asks before acting, as one line with the choice
 * in sight under its name, "Segue o workspace" while it has no choice of its own. Whoever manages the agent
 * (`managesAgent`) opens the three choices from it. A choice saves at once, outside the page's save bar. Always and
 * never close the dialog. "Só o arriscado" keeps it open on which kinds of risk ask (ADR 0181): the workspace's, or a
 * list of the agent's own. Anyone else reads the line.
 */
export function ApprovalsLevelCard() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const update = useUpdateAgent(org.id, agent.id);
  const settings = useSettings(org.id);
  const [open, setOpen] = useState(false);
  const level = shownApprovalsLevel(agent, update);
  const workspace = workspaceUnaskedRisks(settings.data);
  const risks = agentRiskTolerance(agent, workspace);
  const title = t("approvalsLevel.title");
  const levelWords =
    level === "risky" && risks.unasked.length > 0
      ? `${t("approvalsLevel.risky.title")} · ${riskSummary(t, risks.unasked)}`
      : t(`approvalsLevel.${level}.title`);
  return (
    <Card as="section" aria-label={title}>
      <div className="settings-rows">
        <PrefRow
          id="agent-approvals-level"
          icon="shield"
          label={title}
          status={followsWorkspace(agent) && !update.isPending ? t("approvalsLevel.follows") : levelWords}
          onOpen={managesAgent(agent) ? () => setOpen(true) : undefined}
        />
      </div>
      <ApprovalsLevelDialog
        open={open}
        onOpenChange={setOpen}
        description={t("approvalsLevel.lead", { name: agent.name })}
        value={level}
        saving={update.isPending}
        onChoose={(next) => {
          // The agent shows its level at once; a refusal puts it back.
          update.mutate({ approvalsLevel: next });
          if (next !== "risky") setOpen(false);
        }}
      >
        {level === "risky" && (
          <SettingsSection title={t("riskTolerance.title")} description={t("riskTolerance.lead")}>
            <div className="settings-rows">
              <PrefRow
                id="agent-risk-follow"
                icon="layers"
                label={t("riskTolerance.follow")}
                control={
                  <Switch
                    checked={!risks.own}
                    disabled={update.isPending}
                    onCheckedChange={(follow) => update.mutate({ unaskedRisks: follow ? null : workspace })}
                  />
                }
              />
              <RiskRows
                idPrefix="agent-risk"
                unasked={risks.unasked}
                disabled={update.isPending || !risks.own}
                onChange={(unaskedRisks) => update.mutate({ unaskedRisks })}
              />
            </div>
          </SettingsSection>
        )}
      </ApprovalsLevelDialog>
    </Card>
  );
}
