import { useManagedApps, useWorkspaceAppExecution, type WorkspaceAppExecution } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import {
  executionActs,
  executionFacts,
  executionTitle,
  haltedNotice,
  logText,
} from "@agenteschat/client/lib/workspace-app-activity";
import { managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import { appActs, appStandingLine } from "@agenteschat/client/lib/workspace-app-states";
import { Card, EmptyState, Icon, Notice, PageHeader, SettingNote, SettingRow, SettingRows } from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { AppActs } from "../AppState";
import { AppText, DecisionButtons, Failure, named, Outsider, StateChip } from "./ActivityParts";
import { ExecutionSteps } from "./ExecutionSteps";
import "../app-tools.css";

/**
 * One execution of an app (ADR 0405 §11), for the app's owner and whoever manages the workspace's apps: how it stands and
 * what may be decided on it, why it Halted, what started it, and its Steps. `app`: the app's handle or its id. `step`: the
 * Step that is picked.
 */
export function ExecutionPage({ app, id, step }: { app: string; id: string; step: string | undefined }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: execution, error, refetch } = useWorkspaceAppExecution(org.id, app, id);
  usePageTitle([
    execution ? executionTitle(execution) : t("workspaceApps.activity.execution.one"),
    execution?.app.name,
  ]);
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/app-manage/$app"
        params={{ orgId: org.id, app: execution?.app.handle ?? app }}
        search={{ tab: "activity" }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {execution?.app.name ?? t("workspaceApps.manage.tabs.activity")}
      </Link>
      {execution ? (
        <Execution execution={execution} step={step} />
      ) : (
        <>
          <PageHeader title={t("workspaceApps.activity.execution.one")} />
          {!error ? (
            <LoadingList count={6} avatar={false} />
          ) : isGone(error) ? (
            <EmptyState size="page" title={t("workspaceApps.activity.execution.gone")} />
          ) : (
            <ErrorState error={error} onRetry={() => void refetch()} />
          )}
        </>
      )}
    </div>
  );
}

function Execution({ execution, step }: { execution: WorkspaceAppExecution; step: string | undefined }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const { app, id, state, readsAll, detailed, link, input, result, log } = execution;
  const acts = executionActs(t, execution);
  const halted = haltedNotice(t, i18n.language, execution);
  const said = (key: "input" | "result" | "log") => t(`workspaceApps.activity.execution.${key}`);
  return (
    <>
      <PageHeader
        title={named(executionTitle(execution))}
        count={<StateChip state={state} />}
        meta={t("workspaceApps.activity.execution.of", { app: app.name })}
        actions={acts.length > 0 && <DecisionButtons app={app.handle} acts={acts} count={1} />}
      />
      <Stopped app={app.id} ended={execution.endedAt !== null} />
      {halted && (
        <Notice tone="warn" icon="stop" title={`${halted.why}.`}>
          {halted.line}
        </Notice>
      )}
      {!readsAll && <Outsider app={app.id} />}
      {halted?.failure && <Failure failure={halted.failure} />}
      <Card>
        <SettingRows>
          {executionFacts(t, i18n.language, execution).map(({ key, title, value, execution: other }) =>
            other ? (
              <SettingRow
                key={key}
                title={title}
                value={value}
                onOpen={() =>
                  void navigate({
                    to: "/org/$orgId/app-manage/$app/executions/$execution",
                    params: { orgId: org.id, app: app.handle, execution: other },
                  })
                }
              />
            ) : (
              <SettingRow key={key} title={title} value={value} />
            ),
          )}
          {link && (
            <SettingRow
              title={t("workspaceApps.activity.execution.link")}
              value={
                <Link
                  to="/org/$orgId/apps/$app/$"
                  params={{ orgId: org.id, app: app.handle, _splat: link.replace(/^\//, "") }}
                  className="ac-link"
                >
                  {named(link)}
                </Link>
              }
            />
          )}
          {input && <SettingRow title={said("input")} under={<AppText {...input} json label={said("input")} />} />}
          {result && <SettingRow title={said("result")} under={<AppText {...result} json label={said("result")} />} />}
          {log && log.lines.length > 0 && (
            <SettingRow
              title={said("log")}
              under={<AppText text={logText(i18n.language, log)} cut={log.cut} label={said("log")} />}
            />
          )}
        </SettingRows>
      </Card>
      {detailed ? (
        <ExecutionSteps execution={execution} picked={step} />
      ) : (
        <SettingNote icon="clock">{t("workspaceApps.activity.execution.gone30", { id })}</SettingNote>
      )}
    </>
  );
}

/** Over what an app that doesn't act has in flight: why it doesn't, and the way back where the person has it. */
function Stopped({ app, ended }: { app: string; ended: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data } = useManagedApps(org.id);
  const managed = data && managedAppNamed(data, app);
  const line = managed && !ended && appStandingLine(t, managed, { workspace: org.name, locale: i18n.language });
  if (!line) return null;
  return (
    <Notice
      icon={managed.standing.state === "archived" ? "archiveBox" : "pause"}
      action={
        appActs(managed.standing).includes("resume") && (
          <span className="ac-acts">
            <AppActs app={managed} acts={["resume"]} />
          </span>
        )
      }
    >
      {line}
    </Notice>
  );
}
