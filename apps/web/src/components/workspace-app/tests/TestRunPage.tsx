import { useWorkspaceAppTestRun, type WorkspaceAppTestRun } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { failureSaid, logText } from "@agenteschat/client/lib/workspace-app-activity";
import { visitRows } from "@agenteschat/client/lib/workspace-app-browsers";
import { realCallRows, testRunRow, testRunTitle } from "@agenteschat/client/lib/workspace-app-test-runs";
import { EmptyState, Icon, PageHeader, Section } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { AppText, Failure, named, Outsider } from "../activity/ActivityParts";
import { BrowserCommands } from "../activity/BrowserCommands";
import { OutsideCalls } from "../activity/OutsideCalls";
import { NotReached } from "./NotReached";

/**
 * One Test run (ADR 0412 §10): what nobody got, as it would have looked, then what really happened, then what the code
 * was given, answered and logged. `app`: the app's handle or its id.
 */
export function TestRunPage({ app, id }: { app: string; id: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: run, error, refetch } = useWorkspaceAppTestRun(org.id, app, id);
  usePageTitle([run ? testRunTitle(t, run) : t("workspaceApps.test.runs.one"), run?.app.name]);
  return (
    <div className="page page--list">
      {run ? (
        <Link
          to="/org/$orgId/app-test-runs/$app"
          params={{ orgId: org.id, app: run.app.handle }}
          search={{ version: run.version }}
          className="ac-back"
        >
          <Icon name="chevronLeft" />
          {t("workspaceApps.test.runs.ofVersion", { version: run.version })}
        </Link>
      ) : (
        <Link to="/org/$orgId/app-versions/$app" params={{ orgId: org.id, app }} className="ac-back">
          <Icon name="chevronLeft" />
          {t("workspaceApps.versions.title")}
        </Link>
      )}
      {run ? (
        <Run run={run} />
      ) : (
        <>
          <PageHeader title={t("workspaceApps.test.runs.one")} />
          {!error ? (
            <LoadingList count={6} avatar={false} />
          ) : isGone(error) ? (
            <EmptyState size="page" title={t("workspaceApps.test.runs.gone")} />
          ) : (
            <ErrorState error={error} onRetry={() => void refetch()} />
          )}
        </>
      )}
    </div>
  );
}

function Run({ run }: { run: WorkspaceAppTestRun }) {
  const { t, i18n } = useTranslation();
  const { app, version, failure, readsAll, notReached, given, answered, lines } = run;
  const { title, facts } = testRunRow(t, i18n.language, run);
  const calls = realCallRows(t, i18n.language, run);
  const commands = visitRows(t, i18n.language, run);
  const texts = [
    { key: "input", text: given, json: true },
    { key: "result", text: answered, json: true },
    { key: "log", text: lines && lines.length > 0 ? logText(i18n.language, { lines, cut: false }) : null },
  ] as const;
  return (
    <>
      <PageHeader title={named(title)} meta={facts} />
      <div className="app-act__whole">
        {!readsAll && <Outsider app={app.id} />}
        {failure && <Failure failure={failureSaid(t, failure)} />}
        <NotReached rows={notReached} app={app} version={version} />
        <Section title={t("workspaceApps.test.runs.real")}>
          {calls.length > 0 ? (
            <OutsideCalls calls={calls} />
          ) : (
            commands.length === 0 && <p className="app-ver__quiet">{t("workspaceApps.test.runs.noCalls")}</p>
          )}
          {commands.length > 0 && <BrowserCommands commands={commands} label={t("browser.title")} />}
        </Section>
        {texts.map(({ key, text, ...how }) => {
          const label = t(`workspaceApps.activity.execution.${key}`);
          return (
            text !== null && (
              <Section key={key} title={label}>
                <AppText {...how} text={text} label={label} />
              </Section>
            )
          );
        })}
      </div>
    </>
  );
}
