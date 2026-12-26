import { useManagedApps, useWorkspaceAppExecution, type WorkspaceAppExecution } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import {
  executionActs,
  executionFacts,
  executionTitle,
  haltedNotice,
  logText,
} from "@agenteschat/client/lib/workspace-app-activity";
import { appPath } from "@agenteschat/client/lib/workspace-app-address";
import { managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import { appActs, appStandingLine } from "@agenteschat/client/lib/workspace-app-states";
import { appTestPath } from "@agenteschat/client/lib/workspace-app-test";
import { EmptyState, Icon, Notice, PageHeader, Section, SettingNote } from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AppLink } from "@/chat/AppLink";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { AppActs } from "../AppState";
import { AskBuilder, useAppBuilder } from "../conversation/AskBuilder";
import { OpenBrowsers } from "../hand-offs/Watching";
import { NotReached } from "../tests/NotReached";
import { AppText, DecisionButtons, Failure, named, Outsider, StateChip } from "./ActivityParts";
import { ExecutionSteps } from "./ExecutionSteps";
import "../app-tools.css";

/**
 * One execution of an app (ADR 0405 §11), for the app's owner and whoever manages the workspace's apps, and one of a test
 * for whoever may change the app too: how it stands and
 * what may be decided on it, why it Halted, what started it, and its Steps. `app`: the app's handle or its id. `step`: the
 * Step that is picked. `watch`: the browser of it that is watched.
 */
export function ExecutionPage({
  app,
  id,
  step,
  watch,
}: {
  app: string;
  id: string;
  step: string | undefined;
  watch?: string;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: execution, error, refetch } = useWorkspaceAppExecution(org.id, app, id);
  usePageTitle([
    execution ? executionTitle(execution) : t("workspaceApps.activity.execution.one"),
    execution?.app.name,
  ]);
  return (
    <div className="page page--list">
      {execution?.isTest ? (
        // Whoever may only change the app reads a test's too, and has no page to look after it on.
        <Link
          to="/org/$orgId/app-test-runs/$app"
          params={{ orgId: org.id, app: execution.app.handle }}
          search={{ version: execution.version }}
          className="ac-back"
        >
          <Icon name="chevronLeft" />
          {t("workspaceApps.test.runs.ofVersion", { version: execution.version })}
        </Link>
      ) : (
        <Link
          to="/org/$orgId/app-manage/$app"
          params={{ orgId: org.id, app: execution?.app.handle ?? app }}
          search={{ tab: "activity" }}
          className="ac-back"
        >
          <Icon name="chevronLeft" />
          {execution?.app.name ?? t("workspaceApps.manage.tabs.activity")}
        </Link>
      )}
      {execution ? (
        <Execution execution={execution} step={step} watch={watch} />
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

function Execution({
  execution,
  step,
  watch,
}: {
  execution: WorkspaceAppExecution;
  step: string | undefined;
  watch: string | undefined;
}) {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { app, state, version, readsAll, detailed, link, input, result, log, isTest, notReached } = execution;
  const acts = executionActs(t, execution);
  const halted = haltedNotice(t, i18n.language, execution);
  const builder = useAppBuilder(halted ? app.id : null);
  const texts = [
    ...(input ? [{ key: "input", title: t("workspaceApps.activity.execution.input"), json: true, ...input }] : []),
    ...(result ? [{ key: "result", title: t("workspaceApps.activity.execution.result"), json: true, ...result }] : []),
    ...(log && log.lines.length > 0
      ? [
          {
            key: "log",
            title: t("workspaceApps.activity.execution.log"),
            text: logText(i18n.language, log),
            cut: log.cut,
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader
        title={named(executionTitle(execution))}
        count={<StateChip state={state} />}
        meta={[
          t("workspaceApps.activity.execution.of", { app: app.name }),
          ...(isTest ? [t("workspaceApps.test.title", { version })] : []),
        ].join(" · ")}
        actions={acts.length > 0 && <DecisionButtons app={app.handle} acts={acts} count={1} />}
      />
      {/* Where a Step doesn't fit beside them, its address shows it without these (`ExecutionSteps`). */}
      <div className="app-act__whole" data-picked={step ? "" : undefined}>
        <Stopped app={app.id} ended={execution.endedAt !== null} />
        {halted && (
          <Notice
            tone="warn"
            icon="stop"
            title={`${halted.why}.`}
            action={
              builder && (
                <AskBuilder
                  size="sm"
                  app={app.id}
                  ask={{ execution: execution.id }}
                  onAsked={(message) =>
                    void navigate({
                      to: "/org/$orgId/app-conversation/$app",
                      params: { orgId: org.id, app: app.handle },
                      search: { m: message },
                    })
                  }
                />
              )
            }
          >
            {halted.line}
          </Notice>
        )}
        {!readsAll && <Outsider app={app.id} />}
        {isTest && notReached && <NotReached rows={notReached} app={app} version={version} />}
        {halted?.failure && <Failure failure={halted.failure} />}
        <dl className="app-act__facts">
          {executionFacts(t, i18n.language, execution).map(({ key, title, value, execution: other }) => (
            <div key={key}>
              <dt>{title}</dt>
              <dd>
                {other ? (
                  <Link
                    to="/org/$orgId/app-manage/$app/executions/$execution"
                    params={{ orgId: org.id, app: app.handle, execution: other }}
                    className="ac-link"
                  >
                    {named(value)}
                  </Link>
                ) : (
                  named(value)
                )}
              </dd>
            </div>
          ))}
          {link && (
            <div>
              <dt>{t("workspaceApps.activity.execution.link")}</dt>
              <dd>
                {/* Not the router's own: it writes a "?" of the app's as a letter of the path. */}
                <AppLink
                  path={isTest ? appTestPath(org.id, app.handle, version, link) : appPath(org.id, app.handle, link)}
                  className="ac-link"
                >
                  {named(link)}
                </AppLink>
              </dd>
            </div>
          )}
        </dl>
        <OpenBrowsers
          execution={execution}
          watch={watch}
          onWatch={(visit) =>
            void navigate({
              to: "/org/$orgId/app-manage/$app/executions/$execution",
              params: { orgId: org.id, app: app.handle, execution: execution.id },
              search: { ...(step ? { step } : {}), ...(visit ? { watch: visit } : {}) },
              replace: true,
            })
          }
        />
        {texts.map(({ key, title, ...text }) => (
          <Section key={key} title={title}>
            <AppText {...text} label={title} />
          </Section>
        ))}
      </div>
      {detailed ? (
        <ExecutionSteps execution={execution} picked={step} />
      ) : (
        <SettingNote icon="clock">{t("workspaceApps.activity.execution.gone30")}</SettingNote>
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
