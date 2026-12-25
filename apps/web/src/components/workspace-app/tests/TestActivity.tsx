import { useWorkspaceAppExecutions } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { Button, List, Section } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { ExecutionRow } from "../activity/ActivityParts";
import { TestRuns } from "./TestRuns";

/**
 * What the tests of an app's Versions did (ADR 0412 §10), or of one: each run, and what went on by itself after it, the
 * Listeners and the executions that it started.
 */
export function TestActivity({ app, version }: { app: string; version?: number }) {
  return (
    <div className="app-tools">
      <TestRuns app={app} version={version} />
      <Executions app={app} version={version} />
    </div>
  );
}

function Executions({ app, version }: { app: string; version?: number }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppExecutions(org.id, { app, tests: version ?? "all" });
  const rows = list.data?.pages.flatMap((page) => page.executions) ?? [];
  // Whoever may read none of it is told so where the runs are.
  const failed = !list.data && list.error && !isGone(list.error) ? list.error : null;
  if (rows.length === 0 && !failed) return null;
  return (
    <Section title={t("workspaceApps.activity.executions")}>
      {failed ? (
        <ErrorState error={failed} onRetry={() => void list.refetch()} />
      ) : (
        <List role="list">
          {rows.map(({ app: its, ...line }) => (
            <ExecutionRow key={line.id} app={its} line={line} />
          ))}
        </List>
      )}
      {list.hasNextPage && (
        <Button className="app-ver__more" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t("workspaceApps.activity.list.older")}
        </Button>
      )}
    </Section>
  );
}
