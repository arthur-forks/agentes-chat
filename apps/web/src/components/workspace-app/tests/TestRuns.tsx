import { useWorkspaceAppTestRuns, type WorkspaceAppTestRunLine } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { testRunRow } from "@agenteschat/client/lib/workspace-app-test-runs";
import { Button, Chip, EmptyState, Icon, List, PageHeader, Section } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { named } from "../activity/ActivityParts";
import { TestActivity } from "./TestActivity";

/**
 * The Test runs of one Version, at an address of their own: whoever may test it reads what its test did, whether or not
 * they look after the app, whose Activity tab has every Version's (ADR 0412 §10).
 */
export function TestRunsPage({ app, version }: { app: string; version: number }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const head = useWorkspaceAppTestRuns(org.id, app, version).data?.pages[0]?.app;
  const title = t("workspaceApps.test.runs.ofVersion", { version });
  usePageTitle([title, head?.name]);
  return (
    <div className="page page--list">
      <Link to="/org/$orgId/app-versions/$app/$version" params={{ orgId: org.id, app, version }} className="ac-back">
        <Icon name="chevronLeft" />
        {[t("workspaceApps.versions.one", { version }), head?.name].filter(Boolean).join(" · ")}
      </Link>
      <PageHeader title={title} />
      <TestActivity app={app} version={version} />
    </div>
  );
}

/** The newest first, each leading to its page, then what keeps running of them. No `version`: every one's. */
export function TestRuns({ app, version }: { app: string; version?: number }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppTestRuns(org.id, app, version);
  const runs = list.data?.pages.flatMap((page) => page.runs);
  const listeners = list.data?.pages[0]?.listeners ?? [];
  if (!runs)
    return !list.error ? (
      <LoadingList count={6} avatar={false} />
    ) : isGone(list.error) ? (
      <EmptyState size="page" title={t("workspaceApps.states.gone.title")}>
        {t("workspaceApps.states.gone.line")}
      </EmptyState>
    ) : (
      <ErrorState error={list.error} onRetry={() => void list.refetch()} />
    );
  if (runs.length === 0)
    return (
      <EmptyState size="page" title={t("workspaceApps.test.runs.none")}>
        {t("workspaceApps.test.runs.noneLine")}
      </EmptyState>
    );
  return (
    <>
      <Rows app={app} runs={runs} withVersion={version === undefined} />
      {list.hasNextPage && (
        <Button className="app-ver__more" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t("workspaceApps.test.runs.older")}
        </Button>
      )}
      {listeners.length > 0 && (
        <Section title={t("workspaceApps.listeners.title")}>
          <Rows app={app} runs={listeners} withVersion={version === undefined} />
        </Section>
      )}
    </>
  );
}

const Rows = ({ runs, ...of }: { app: string; runs: WorkspaceAppTestRunLine[]; withVersion: boolean }) => (
  <List role="list">
    {runs.map((run) => (
      <TestRunRow key={run.id} {...of} run={run} />
    ))}
  </List>
);

function TestRunRow({ app, run, withVersion }: { app: string; run: WorkspaceAppTestRunLine; withVersion: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { id, title, why, counts, facts, at } = testRunRow(t, i18n.language, run, { withVersion });
  return (
    <li className="ac-list__row app-listed app-ver__row">
      <span className="app-ver__name">
        <Link
          to="/org/$orgId/app-test-runs/$app/$run"
          params={{ orgId: org.id, app, run: id }}
          className="app-listed__name"
        >
          {named(title)}
        </Link>
        {why && (
          <Chip tone="waiting" icon="alert">
            {t("workspaceApps.test.runs.failed")}
          </Chip>
        )}
      </span>
      {why && <span className="app-ver__message">{why}</span>}
      {counts.length > 0 && <span className="app-ver__message">{counts.join(" · ")}</span>}
      <span className="app-ver__quiet" title={at}>
        {facts}
      </span>
    </li>
  );
}
