import {
  useAgents,
  useDecideAppTool,
  useWorkspaceApprovalsLevel,
  useWorkspaceAppTools,
  type WorkspaceAppTool,
  type WorkspaceAppToolDecision,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { appToolChoices, appToolKindWords, asksNobodyLine } from "@agenteschat/client/lib/workspace-app-tools";
import {
  Card,
  Disclosure,
  EmptyState,
  Section,
  Select,
  SettingNote,
  SettingRow,
  SettingRows,
  Switch,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ErrorState, LoadingList } from "@/components/Loading";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import "./app-tools.css";

/**
 * What agents may be given of an app's tools (ADR 0409 §2): each one's title in the app's words, what it may do,
 * whether it is offered, whether a call asks, and the agents that have it. Whoever manages the workspace's apps
 * decides, the app's owner reads and takes back; of an Archived one, both only take back. Which agent has which tool is
 * set on the agent, by whoever manages it.
 */
export function AppTools({ orgId, app, archived }: { orgId: string; app: string; archived: boolean }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useWorkspaceAppTools(orgId, app);
  const level = useWorkspaceApprovalsLevel(orgId);
  if (!data)
    return error ? (
      <ErrorState error={error} onRetry={() => void refetch()} />
    ) : (
      <LoadingList count={3} avatar={false} />
    );
  const title = t("workspaceApps.tools.title");
  const alone = asksNobodyLine(
    t,
    data.tools.flatMap(({ offered, choice }) => (offered ? [choice] : [])),
    level,
  );
  return (
    <>
      <Section title={title} info={{ name: t("common.about", { label: title }), text: t("workspaceApps.tools.hint") }}>
        {data.tools.length > 0 ? (
          <Card>
            <SettingRows>
              {data.tools.map((tool) => (
                <ToolRow key={tool.tool} orgId={orgId} app={app} tool={tool} manages={data.manages && !archived} />
              ))}
            </SettingRows>
          </Card>
        ) : (
          <EmptyState size="inline" title={t("workspaceApps.tools.none")} />
        )}
        {alone && (
          <SettingNote icon="info" live>
            {alone}
          </SettingNote>
        )}
        {!data.manages && data.tools.length > 0 && (
          <SettingNote icon="lock">{t("workspaceApps.tools.ask")}</SettingNote>
        )}
      </Section>
      {data.pageOnly.length > 0 && (
        <Section title={t("workspaceApps.tools.pageOnly")}>
          <Card>
            <SettingRows>
              {data.pageOnly.map((tool) => (
                <SettingRow key={tool.tool} title={softBreaks(tool.title, "._")} />
              ))}
            </SettingRows>
          </Card>
        </Section>
      )}
    </>
  );
}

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
  const decide = useDecideAppTool(orgId, app);
  // What was asked for shows at once, and goes back if it wasn't taken.
  const asked = decide.isPending ? decide.variables : undefined;
  const offered = asked?.offered ?? tool.offered;
  const choice = asked?.approval ?? tool.choice;
  const set = (decision: Omit<WorkspaceAppToolDecision, "kind">) =>
    decide.mutate(
      { tool: tool.tool, kind: tool.kind, ...decision },
      { onError: (error) => toast.show(errorText(t, error), "error") },
    );
  return (
    <SettingRow
      fit
      title={softBreaks(tool.title, "._")}
      hint={{ name: t("common.about", { label: tool.title }), text: tool.description }}
      status={appToolKindWords(t, tool.kind)}
      under={tool.agents.count > 0 && <Having orgId={orgId} agents={tool.agents} />}
    >
      {offered && (
        <Select
          size="sm"
          aria-label={t("workspaceApps.tools.choice.label", { tool: tool.title })}
          value={choice}
          options={appToolChoices(tool).map((value) => ({ value, label: t(`workspaceApps.tools.choice.${value}`) }))}
          disabled={!manages || decide.isPending}
          onValueChange={(approval) => set({ offered: true, approval })}
        />
      )}
      <Switch
        aria-label={t("workspaceApps.tools.offer", { tool: tool.title })}
        checked={offered}
        disabled={!(manages || offered) || decide.isPending}
        onCheckedChange={(on) => set({ offered: on })}
      />
    </SettingRow>
  );
}

/** The agents that have a tool, behind their count. */
function Having({ orgId, agents }: { orgId: string; agents: WorkspaceAppTool["agents"] }) {
  const { t } = useTranslation();
  const all = useAgents(orgId).data ?? [];
  const shown = all.filter(({ id }) => agents.ids.includes(id));
  const more = agents.count - agents.ids.length;
  return (
    <Disclosure summary={t("workspaceApps.tools.agents", { count: agents.count })}>
      <ul className="app-tools__agents">
        {shown.map((agent) => (
          <li key={agent.id}>
            <AgentAvatar agentId={agent.id} name={agent.name} size="xs" />
            <Link
              to="/org/$orgId/agents/$agentId"
              params={{ orgId, agentId: agent.id }}
              search={{ tab: "access" }}
              className="ac-link"
            >
              {agent.name}
            </Link>
          </li>
        ))}
        {more > 0 && <li>{t("workspaceApps.tools.moreAgents", { count: more })}</li>}
      </ul>
    </Disclosure>
  );
}
